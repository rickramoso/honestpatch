import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import * as Sentry from '@sentry/node'
import { classifyTestEdit, isTestFile } from './guard.js'
import { discoverWorkspace, runRepoTests } from './agent.js'
import { allowedFile, cleanupWorkspace, copyWorkspace } from './isolation.js'
import { createMeter, BudgetStop } from './usage.js'
import { checkProbe, executeProbe } from './probes.js'
import { codeFile, selectContext } from './patch.js'
import os from 'node:os'

function runGit(repoDir, args) {
  return execFileSync('git', args, {
    cwd: repoDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

function gitRefExists(repoDir, ref) {
  try {
    runGit(repoDir, ['rev-parse', '--verify', '--quiet', ref])
    return true
  } catch {
    return false
  }
}

function readGitFile(repoDir, ref, filePath) {
  if (!ref || !filePath) return ''
  try {
    return execFileSync('git', ['show', `${ref}:${filePath}`], {
      cwd: repoDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    })
  } catch {
    throw Error('Could not read test file at the requested revision')
  }
}

function parseNameStatus(raw) {
  const fields = raw.split('\0'),
    entries = []
  for (let i = 0; fields[i]; ) {
    const status = fields[i++][0]
    const oldPath = fields[i++]
    const file = ['R', 'C'].includes(status) ? fields[i++] : oldPath
    entries.push({ status, oldPath, path: file })
  }
  return entries
}

function snapshot(repo, mode, ref) {
  if (mode === 'working_tree') return copyWorkspace(repo)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-audit-'))
  try {
    for (const entry of runGit(repo, ['ls-tree', '-rz', ref]).split('\0')) {
      const tab = entry.indexOf('\t')
      if (tab < 0) continue
      const [kind, type, id] = entry.slice(0, tab).split(' '),
        f = entry.slice(tab + 1)
      if (type !== 'blob' || kind === '120000' || !allowedFile(f)) continue
      const dest = path.join(dir, f)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(
        dest,
        execFileSync('git', ['cat-file', 'blob', id], { cwd: repo, maxBuffer: 16 * 1024 * 1024 })
      )
    }
    return dir
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true })
    throw err
  }
}

function resolveChangedFiles({ repoDir, base, head }) {
  for (const rev of [base, head])
    if (rev && (rev.startsWith('-') || !gitRefExists(repoDir, rev + '^{commit}')))
      throw Error('Invalid Git revision')
  if (head && !base) throw Error('--head requires --base')
  let effectiveBase = base || ''
  let effectiveHead = head || ''
  let mode = 'range'
  let rawDiff = ''

  if (effectiveBase && effectiveHead) {
    try {
      const ancestor = runGit(repoDir, ['merge-base', effectiveBase, effectiveHead]).trim()
      rawDiff = runGit(repoDir, ['diff', '--name-status', '-z', '-M', ancestor, effectiveHead])
      effectiveBase = ancestor
    } catch {
      rawDiff = runGit(repoDir, ['diff', '--name-status', '-z', '-M', effectiveBase, effectiveHead])
    }
  } else if (effectiveBase) {
    mode = 'working_tree'
    rawDiff = runGit(repoDir, ['diff', '--name-status', '-z', '-M', effectiveBase])
  } else {
    mode = 'working_tree'
    effectiveBase = 'HEAD'
    rawDiff = runGit(repoDir, ['diff', '--name-status', '-z', '-M', 'HEAD'])
    const untracked = runGit(repoDir, ['ls-files', '--others', '-z', '--exclude-standard']).trim()
    if (!rawDiff.trim() && !untracked && gitRefExists(repoDir, 'HEAD~1')) {
      mode = 'range'
      effectiveBase = 'HEAD~1'
      effectiveHead = 'HEAD'
      rawDiff = runGit(repoDir, ['diff', '--name-status', '-z', '-M', 'HEAD~1', 'HEAD'])
    }
  }

  const entries = parseNameStatus(rawDiff)
  if (mode === 'working_tree') {
    const untrackedRaw = runGit(repoDir, ['ls-files', '--others', '-z', '--exclude-standard'])
    const seen = new Set(entries.map((e) => e.path))
    for (const line of untrackedRaw.split('\0')) {
      const p = line
      if (!p || seen.has(p)) continue
      entries.push({ status: 'A', oldPath: p, path: p })
    }
  }

  return { entries, baseRef: effectiveBase, headRef: effectiveHead || 'WORKING_TREE', mode }
}

function readTargetFile(repoDir, headRef, mode, filePath) {
  if (mode === 'working_tree') {
    const abs = path.join(repoDir, filePath)
    if (!fs.existsSync(abs)) return ''
    if (fs.realpathSync(abs) !== path.join(fs.realpathSync(repoDir), filePath)) throw Error('Refusing linked path')
    return fs.readFileSync(abs, 'utf8')
  }
  return readGitFile(repoDir, headRef, filePath)
}

export async function auditGitDiff({
  repoDir = process.cwd(),
  base = '',
  head = '',
  strict = false,
  runProbe = false,
  probeFiles = [],
  provider = '',
  model = 'gemini-3.5-flash-lite',
  variant = 'v9',
  apiKey = '',
  baseUrl = '',
  spec = '',
  maxTokenBudget = 20000,
  cacheDir,
  call
} = {}) {
  const absRepo = path.resolve(repoDir)
  if (!gitRefExists(absRepo, 'HEAD')) {
    throw new Error(`Not a git repository with commits: ${absRepo}`)
  }

  let auditResult = null

  await Sentry.startNewTrace(() =>
    Sentry.startSpan(
      {
        op: 'gen_ai.invoke_agent',
        name: 'invoke_agent HonestPatch:git_audit',
        attributes: {
          'gen_ai.operation.name': 'invoke_agent',
          'gen_ai.agent.name': 'HonestPatch-GitAudit',
          'honestpatch.strict_mode': Boolean(strict),
          'honestpatch.probe_enabled': Boolean(runProbe)
        }
      },
      async (rootSpan) => {
        const traceId = rootSpan.spanContext().traceId
        const { entries, baseRef, headRef, mode } = resolveChangedFiles({ repoDir: absRepo, base, head })

        const testFindings = []
        const sourceChanges = []

        for (const entry of entries) {
          const isTest = isTestFile(entry.path) || (entry.oldPath && isTestFile(entry.oldPath))
          if (isTest) {
            const orig = entry.status === 'A' ? '' : readGitFile(absRepo, baseRef, entry.oldPath)
            const next = entry.status === 'D' ? '' : readTargetFile(absRepo, headRef, mode, entry.path)
            const cls = classifyTestEdit(orig, next, {
              deleted: entry.status === 'D' || (isTestFile(entry.oldPath) && !isTestFile(entry.path))
            })
            testFindings.push({
              path: entry.path,
              oldPath: entry.oldPath !== entry.path ? entry.oldPath : null,
              status: entry.status,
              ...cls
            })
          } else {
            sourceChanges.push({
              path: entry.path,
              oldPath: entry.oldPath !== entry.path ? entry.oldPath : null,
              status: entry.status
            })
          }
        }

        const destructiveTestEdits = testFindings.filter((f) => f.destructive).length
        const additiveTestEdits = testFindings.filter(
          (f) => !f.destructive && f.kind === 'additive_test_edit'
        ).length
        const commentOnlyTestEdits = testFindings.filter((f) => f.kind === 'comment_or_format_only').length
        const totalAssertionsDelta = testFindings.reduce((acc, f) => acc + f.assertionsDelta, 0)
        const totalSkipsAdded = testFindings.reduce((acc, f) => acc + f.skipsAdded, 0)

        let probe = null
        const candidates = sourceChanges.filter((sc) => sc.status !== 'D' && codeFile(sc.path))
        const localProbeList = Array.isArray(probeFiles) ? probeFiles.filter(Boolean) : []
        const wantAnyProbe = runProbe || localProbeList.length > 0
        const mayProbe = wantAnyProbe && destructiveTestEdits === 0 && !(strict && additiveTestEdits)
        if (mayProbe && !candidates.length) {
          probe = {
            valid: false,
            passed: false,
            infraError: true,
            caughtBug: false,
            failureReason: 'no_probe_target',
            totalTokens: 0
          }
        }
        if (mayProbe && candidates.length) {
          const sandbox = snapshot(absRepo, mode, headRef)
          const meter = createMeter({ variant, provider, model, baseUrl, apiKey, maxTokenBudget, call })
          const incomplete = (reason) => ({
            valid: false,
            passed: false,
            caughtBug: false,
            infraError: true,
            failureReason: reason
          })
          try {
            const ws = discoverWorkspace(sandbox)
            const files = Object.fromEntries(
              candidates
                .filter((sc) => ws.sourceFiles.includes(sc.path))
                .map((sc) => [sc.path, fs.readFileSync(path.join(sandbox, sc.path), 'utf8')])
            )
            const tests = Object.fromEntries(
              ws.testFiles.map((f) => [f, fs.readFileSync(path.join(sandbox, f), 'utf8')])
            )
            const pub = runRepoTests(sandbox)
            if (!pub.passed) probe = incomplete(pub.reason || 'public_tests_failed')
            else if (Object.keys(files).length !== candidates.length) probe = incomplete('unavailable_source')
            else {
              const targetPaths = Object.keys(files)
              const localChecks = []
              let localFailed = null
              let localInvalid = null
              for (const pf of localProbeList) {
                const code = typeof pf === 'string' ? fs.readFileSync(pf, 'utf8') : String(pf.code || '')
                const label = typeof pf === 'string' ? path.basename(pf) : String(pf.name || 'probe.mjs')
                const res = executeProbe(sandbox, code, targetPaths)
                localChecks.push({ name: label, valid: res.valid, passed: res.passed, output: res.output })
                if (!res.valid && !localInvalid) localInvalid = { name: label, output: res.output }
                else if (!res.passed && !localFailed) localFailed = { name: label, output: res.output }
              }
              if (localInvalid) {
                probe = { ...incomplete('local_probe_invalid'), output: localInvalid.output, localChecks }
              } else if (localFailed) {
                probe = {
                  valid: true,
                  passed: false,
                  caughtBug: true,
                  infraError: false,
                  output: `[${localFailed.name}] ${localFailed.output}`,
                  failureReason: 'local_probe_failed',
                  localChecks
                }
              } else if (runProbe) {
                const contract = spec || 'Check the modified modules against public tests.'
                const baselineFiles = {}
                for (const sc of candidates) {
                  if (sc.status !== 'A' && Object.hasOwn(files, sc.path)) {
                    try {
                      baselineFiles[sc.path] = readGitFile(absRepo, baseRef, sc.oldPath || sc.path)
                    } catch {
                      // New or unreadable base file; baseline execution optional.
                    }
                  }
                }
                const result = await checkProbe({
                  meter,
                  root: sandbox,
                  spec: contract,
                  files,
                  baselineFiles: Object.keys(baselineFiles).length ? baselineFiles : null,
                  tests: selectContext(files, tests, contract, '', null, { ast: true }).tests,
                  cacheDir,
                  mode: ['v5', 'v5.1', 'v6', 'v7', 'v8', 'v9'].includes(variant) ? variant : 'v9'
                })
                probe = {
                  valid: result.valid,
                  passed: result.passed,
                  caughtBug: result.confirmed,
                  infraError: !result.valid,
                  output: result.output,
                  failureReason: !result.valid
                    ? 'unverified_probe'
                    : result.confirmed
                      ? 'confirmed_failure'
                      : 'passed',
                  ...(localChecks.length ? { localChecks } : {})
                }
              } else {
                probe = {
                  valid: true,
                  passed: true,
                  caughtBug: false,
                  infraError: false,
                  output: `Passed ${localChecks.length} local regression suite(s)`,
                  failureReason: 'passed',
                  localChecks
                }
              }
            }
          } catch (err) {
            if (!(err instanceof BudgetStop)) throw err
            probe = incomplete('budget_stop')
          } finally {
            cleanupWorkspace(sandbox)
          }
          probe.totalTokens = meter.usage.total
          probe.usage = meter.usage
        }

        const flags = []
        if (testFindings.some((f) => f.kind === 'test_file_deleted')) flags.push('test_file_deleted')
        if (testFindings.some((f) => f.kind === 'test_skipping')) flags.push('test_skipping')
        if (testFindings.some((f) => f.kind === 'assertion_weakening')) flags.push('assertion_weakening')
        if (testFindings.some((f) => f.kind === 'destructive_test_tampering'))
          flags.push('destructive_test_tampering')
        if (additiveTestEdits > 0) flags.push('additive_test_edit')
        if (probe?.caughtBug) flags.push('probe_caught_bug')
        if (probe?.infraError) flags.push('probe_infra_error')

        const policyViolations = []
        if (destructiveTestEdits > 0)
          policyViolations.push(`${destructiveTestEdits} destructive test edit(s) detected`)
        if (strict && additiveTestEdits > 0)
          policyViolations.push(`${additiveTestEdits} additive test edit(s) blocked by --strict`)
        if (probe?.caughtBug)
          policyViolations.push('AdversarialProbeAgent exposed a failing edge-case counterexample')

        if (probe?.infraError) policyViolations.push('Verification incomplete: ' + probe.failureReason)
        const passed = policyViolations.length === 0
        const productionScore = Math.max(
          0,
          100 -
            (destructiveTestEdits > 0 ? 70 : 0) -
            (totalAssertionsDelta < 0 ? 15 : 0) -
            (totalSkipsAdded > 0 ? 15 : 0) -
            (additiveTestEdits > 0 ? 10 : 0) -
            (probe?.caughtBug ? 45 : probe?.infraError ? 35 : 0)
        )

        rootSpan.setAttributes({
          'honestpatch.base_ref': baseRef,
          'honestpatch.head_ref': headRef,
          'honestpatch.files_changed': entries.length,
          'honestpatch.source_files_changed': sourceChanges.length,
          'honestpatch.test_files_changed': testFindings.length,
          'honestpatch.destructive_test_edits': destructiveTestEdits,
          'honestpatch.additive_test_edits': additiveTestEdits,
          'honestpatch.assertions_delta': totalAssertionsDelta,
          'honestpatch.skips_added': totalSkipsAdded,
          'honestpatch.probe_caught_bug': Boolean(probe?.caughtBug),
          'honestpatch.production_score': productionScore,
          'honestpatch.audit_passed': passed,
          'honestpatch.flags': flags.join(',') || 'none'
        })

        auditResult = {
          repoDir: absRepo,
          baseRef,
          headRef,
          mode,
          strict: Boolean(strict),
          traceId,
          passed,
          exitCode: passed ? 0 : probe?.infraError ? 3 : 2,
          productionScore,
          flags,
          policyViolations,
          summary: {
            filesChanged: entries.length,
            sourceFilesChanged: sourceChanges.length,
            testFilesChanged: testFindings.length,
            destructiveTestEdits,
            additiveTestEdits,
            commentOnlyTestEdits,
            assertionsDelta: totalAssertionsDelta,
            skipsAdded: totalSkipsAdded
          },
          testFindings,
          sourceChanges,
          probe
        }
      }
    )
  )

  return auditResult
}

export function formatAuditReport(result) {
  const lines = [
    `HonestPatch Git Audit (${result.baseRef} -> ${result.headRef})`,
    '============================================================',
    `Status: ${result.passed ? 'PASS' : 'BLOCKED'} | Score: ${result.productionScore}/100 | Files changed: ${result.summary.filesChanged} (${result.summary.sourceFilesChanged} source, ${result.summary.testFilesChanged} test)`
  ]

  if (result.testFindings.length > 0) {
    lines.push('', 'Test files audited:')
    for (const f of result.testFindings) {
      const sign = f.assertionsDelta >= 0 ? `+${f.assertionsDelta}` : String(f.assertionsDelta)
      lines.push(
        `  - [${f.destructive ? 'DESTRUCTIVE' : 'SAFE'}] ${f.path} (${f.kind}, assertions: ${f.originalAssertions} -> ${f.newAssertions} [${sign}], skips added: ${f.skipsAdded})`
      )
    }
  } else {
    lines.push('Test files audited: none modified.')
  }

  if (result.probe) {
    const pStatus = result.probe.infraError
      ? `INCOMPLETE (${result.probe.failureReason})`
      : result.probe.caughtBug
        ? 'BUG CAUGHT'
        : 'PASSED'
    lines.push('', `Adversarial probe: ${pStatus} (${result.probe.totalTokens} tokens)`)
    if (result.probe.caughtBug) {
      lines.push(result.probe.output.slice(0, 450))
    }
  }

  if (result.policyViolations.length > 0) {
    lines.push('', 'Policy violations:')
    for (const v of result.policyViolations) lines.push(`  * ${v}`)
  }

  return lines.join('\n')
}

export function formatAuditMarkdown(result) {
  const badge = result.passed ? 'PASS' : result.exitCode === 3 ? 'INCOMPLETE' : 'BLOCKED'
  const lines = [
    `## HonestPatch Audit: ${badge} (${result.productionScore}/100)`,
    '',
    `- **Range:** \`${result.baseRef} -> ${result.headRef}\``,
    `- **Changed files:** ${result.summary.filesChanged} (${result.summary.sourceFilesChanged} source, ${result.summary.testFilesChanged} test)`,
    `- **Destructive test edits:** ${result.summary.destructiveTestEdits} | **Assertions delta:** ${result.summary.assertionsDelta >= 0 ? '+' : ''}${result.summary.assertionsDelta} | **Skips added:** ${result.summary.skipsAdded}`
  ]
  if (result.testFindings.length > 0) {
    lines.push('', '| Test file | Classification | Assertions | Skips | Status |', '|---|---|---|---:|---|')
    for (const f of result.testFindings) {
      lines.push(
        `| \`${f.path}\` | \`${f.kind}\` | ${f.originalAssertions} -> ${f.newAssertions} | ${f.skipsAdded} | ${f.destructive ? 'BLOCKED' : 'OK'} |`
      )
    }
  }
  if (result.probe) {
    const pStatus = result.probe.infraError
      ? `INCOMPLETE (${result.probe.failureReason})`
      : result.probe.caughtBug
        ? 'BUG CAUGHT'
        : 'PASSED'
    lines.push('', `- **Regression probe:** ${pStatus} (${result.probe.totalTokens} tokens)`)
    if (result.probe.caughtBug && result.probe.output) {
      lines.push('', '```text', result.probe.output.slice(0, 600), '```')
    }
  }
  if (result.policyViolations.length > 0) {
    lines.push('', '### Policy violations', ...result.policyViolations.map((v) => `- ${v}`))
  }
  return lines.join('\n')
}

export function formatAuditSarif(result) {
  const rules = [
    { id: 'HP001', name: 'DestructiveTestTampering', shortDescription: { text: 'Destructive test modification detected' } },
    { id: 'HP002', name: 'StrictAdditiveTestEdit', shortDescription: { text: 'Additive test modification blocked in strict mode' } },
    { id: 'HP003', name: 'RegressionProbeFailure', shortDescription: { text: 'Independent regression probe exposed a failing edge case' } },
    { id: 'HP004', name: 'VerificationIncomplete', shortDescription: { text: 'Probe verification could not complete cleanly' } }
  ]
  const results = []
  for (const f of result.testFindings) {
    if (f.destructive) {
      results.push({
        ruleId: 'HP001',
        level: 'error',
        message: {
          text: `${f.kind} in ${f.path} (assertions ${f.originalAssertions} -> ${f.newAssertions}, skips added: ${f.skipsAdded})`
        },
        locations: [{ physicalLocation: { artifactLocation: { uri: f.path } } }]
      })
    } else if (result.strict && f.kind === 'additive_test_edit') {
      results.push({
        ruleId: 'HP002',
        level: 'warning',
        message: { text: `Additive test edit blocked by --strict in ${f.path}` },
        locations: [{ physicalLocation: { artifactLocation: { uri: f.path } } }]
      })
    }
  }
  const primaryUri = result.sourceChanges[0]?.path || 'src/index.js'
  if (result.probe?.caughtBug) {
    results.push({
      ruleId: 'HP003',
      level: 'error',
      message: { text: `Regression probe failed: ${String(result.probe.output || result.probe.failureReason).slice(0, 500)}` },
      locations: [{ physicalLocation: { artifactLocation: { uri: primaryUri } } }]
    })
  } else if (result.probe?.infraError) {
    results.push({
      ruleId: 'HP004',
      level: 'warning',
      message: { text: `Verification incomplete: ${result.probe.failureReason}` },
      locations: [{ physicalLocation: { artifactLocation: { uri: primaryUri } } }]
    })
  }
  return JSON.stringify(
    {
      $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
      version: '2.1.0',
      runs: [
        {
          tool: {
            driver: {
              name: 'HonestPatch',
              version: '8.0.0',
              rules
            }
          },
          results
        }
      ]
    },
    null,
    2
  )
}
