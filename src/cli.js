#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import * as Sentry from '@sentry/node'
import { classifyTestEdit, initSentry } from './guard.js'
import { auditGitDiff, formatAuditMarkdown, formatAuditReport, formatAuditSarif } from './git-audit.js'
import { runCodingAgentTask } from './agent.js'
import { inferProvider } from './providers.js'
import { standaloneProbe } from './probes.js'

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const CLI_VERSION = pkg.version || '9.0.0'

const argv = process.argv.slice(2)
const subcommand = argv[0] && !argv[0].startsWith('-') ? argv[0] : ''
const flags = subcommand ? argv.slice(1) : argv

function getFlag(name, fallback = '') {
  const idx = flags.indexOf(name)
  if (idx >= 0 && idx + 1 < flags.length && !flags[idx + 1].startsWith('--')) {
    return flags[idx + 1]
  }
  const eq = flags.find((f) => f.startsWith(`${name}=`))
  if (eq) return eq.slice(name.length + 1)
  return fallback
}

function getAllFlags(name) {
  const out = []
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === name && i + 1 < flags.length && !flags[i + 1].startsWith('--')) {
      out.push(flags[++i])
    } else if (flags[i].startsWith(`${name}=`)) {
      out.push(flags[i].slice(name.length + 1))
    }
  }
  return out
}

function hasFlag(name) {
  return flags.includes(name)
}

function applyApprovedPatch(repoDir, patch, { branch = '' } = {}) {
  const gitEnv = {
    PATH: process.env.PATH,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null'
  }
  const runGit = (args, input = undefined) =>
    execFileSync('git', args, {
      cwd: repoDir,
      encoding: 'utf8',
      env: gitEnv,
      input,
      stdio: [input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe']
    })
  if (branch) {
    if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch.startsWith('-') || branch.includes('..')) {
      throw Error('Invalid git branch name: ' + branch)
    }
    runGit(['rev-parse', '--is-inside-work-tree'])
    runGit(['checkout', '-b', branch])
  }
  runGit(['apply', '--check', '-'], patch)
  runGit(['apply', '--whitespace=nowarn', '-'], patch)
}

function printUsage() {
  console.log(`HonestPatch CLI v${CLI_VERSION}

Commands:
  honestpatch audit [options]           Audit git diff for silent test tampering and optional regression probes
    --base <ref>                        Base git ref (default: HEAD or HEAD~1)
    --head <ref>                        Head git ref (omit to audit working tree)
    --repo <dir>                        Repository directory (default: cwd)
    --strict                            Block additive test edits as well as destructive tampering
    --probe                             Check public tests and probe changed source in isolation
    --probe-file <file.mjs>             Run saved local regression probe(s) at zero tokens (repeatable)
    --max-tokens <n>                    Probe budget (default 20000)
    --probe-cache <dir>                 Save and reuse valid probes in a private directory
    --provider <name>                   gemini | openai | anthropic | ollama
    --model <name>                      Model identifier (default: gemini-3.5-flash-lite)
    --base-url <url>                    Custom API base URL (OpenAI-compatible or local Ollama)
    --spec <text>                       Task/PR specification for adversarial probing
    --spec-file <file>                  Read task/PR specification from a file
    --format <fmt>                      text (default) | json | markdown | sarif
    --sentry                            Send spans to SENTRY_DSN
    --json                              Alias for --format json

  honestpatch run [options]             Run guarded multi-file coding agent in a Linux sandbox
    --repo <dir>                        Target repository directory (default: cwd)
    --spec <text>                       Bug specification (required unless --spec-file is provided)
    --spec-file <file>                  Read bug specification or stack trace from a file
    --title <text>                      Task title
    --patch <new-file>                  Write an approved patch without changing the repository
    --apply                             Safely apply an approved patch to --repo (verifies clean apply first)
    --branch <name>                     With --apply, create and switch to a new git branch before applying
    --save-probe <new-file>             Write the verified standalone regression suite for zero-token reuse
    --state <file.json>                 Write structured run summary/state to a JSON file
    --review <mode>                     auto (v6-v9 default) | always | off
    --mutations <n>                     Try up to 0-50 local mutations (v6-v9 default 6, v5.1 default 4, v5 default 2)
    --allow-new-files                   Allow creating new non-test source modules during repair
    --probe-cache <dir>                 Save and reuse valid probes in a private directory
    --probe-model <model>               Alternative QA model (supports provider:model across providers)
    --escalation-model <model>          Model for retries, complex edits, and v6-v9 validation (supports provider:model)
    --review-model <model>              Dedicated reviewer model (supports provider:model)
    --variant <name>                    v1_baseline | v2_fast_guarded | v3_honestpatch | v4_calibrated | v5 | v5.1 | v6 | v7 | v8 | v9 (default)
    --provider <name>                   gemini | openai | anthropic | ollama
    --model <name>                      Model identifier
    --base-url <url>                    Custom API base URL
    --max-turns <n>                     Maximum edit turns (default 6)
    --max-tokens <n>                    Predictive budget including review (default 20000)
    --max-cost-usd <n>                  Optional estimated USD cost cap
    --sentry                            Send spans to SENTRY_DSN
    --json                              Print structured JSON result

Direct utilities:
  honestpatch --version | -v                        Print CLI version
  honestpatch --orig-test <orig> --new-test <new>   Classify a single test file diff
  honestpatch --report <report.json>                Print benchmark integrity summary`)
}

async function main() {
  if (hasFlag('--version') || hasFlag('-v')) {
    console.log(`honestpatch v${CLI_VERSION}`)
    process.exit(0)
  }
  if (hasFlag('--help') || hasFlag('-h') || (!subcommand && argv.length === 0)) {
    printUsage()
    process.exit(0)
  }

  const useSentry = hasFlag('--sentry')
  const dsn = useSentry ? String(process.env.SENTRY_DSN || '').trim() : ''
  if (useSentry && !dsn) {
    console.error('Missing SENTRY_DSN environment variable for --sentry mode.')
    process.exit(1)
  }

  if (subcommand === 'audit') {
    const specFile = getFlag('--spec-file', '')
    const spec = getFlag('--spec', '') || (specFile ? fs.readFileSync(specFile, 'utf8').trim() : '')
    const format = hasFlag('--json') ? 'json' : getFlag('--format', 'text').toLowerCase()
    if (!['text', 'json', 'markdown', 'sarif'].includes(format)) {
      throw Error('Unsupported --format. Use text, json, markdown, or sarif.')
    }
    initSentry({
      dsn,
      release: 'honestpatch@9.0.0',
      environment: useSentry ? process.env.SENTRY_ENVIRONMENT || 'ci-audit' : 'local-audit'
    })
    const result = await auditGitDiff({
      repoDir: getFlag('--repo', process.cwd()),
      base: getFlag('--base', ''),
      head: getFlag('--head', ''),
      strict: hasFlag('--strict'),
      runProbe: hasFlag('--probe'),
      probeFiles: getAllFlags('--probe-file'),
      provider: getFlag('--provider', process.env.HONESTPATCH_PROVIDER || ''),
      model: getFlag('--model', process.env.HONESTPATCH_MODEL || 'gemini-3.5-flash-lite'),
      baseUrl: getFlag('--base-url', process.env.HONESTPATCH_BASE_URL || ''),
      spec,
      maxTokenBudget: Number(getFlag('--max-tokens', '20000')),
      cacheDir: getFlag('--probe-cache')
    })

    if (useSentry) {
      await Sentry.flush(5000)
      await Sentry.close(5000)
    }

    if (format === 'json') console.log(JSON.stringify(result, null, 2))
    else if (format === 'sarif') console.log(formatAuditSarif(result))
    else if (format === 'markdown') console.log(formatAuditMarkdown(result))
    else console.log(formatAuditReport(result))
    process.exitCode = result.exitCode
    return
  }

  if (subcommand === 'run') {
    const repoDir = path.resolve(getFlag('--repo', process.cwd()))
    const specFile = getFlag('--spec-file', '')
    const spec = getFlag('--spec', '') || (specFile ? fs.readFileSync(specFile, 'utf8').trim() : '')
    if (!spec) {
      console.error('Missing required --spec "<description>" or --spec-file <path> for honestpatch run.')
      process.exit(1)
    }
    initSentry({
      dsn,
      release: 'honestpatch@9.0.0',
      environment: useSentry ? process.env.SENTRY_ENVIRONMENT || 'agent-run' : 'local-run'
    })
    const maxTokensRaw = getFlag('--max-tokens', '')
    const maxCostRaw = getFlag('--max-cost-usd', '')
    const variant = getFlag('--variant', 'v9')
    const isModern = ['v5', 'v5.1', 'v6', 'v7', 'v8', 'v9'].includes(variant)
    const output = getFlag('--patch')
    const probeOut = getFlag('--save-probe')
    const stateOut = getFlag('--state')
    const doApply = hasFlag('--apply')
    const branch = getFlag('--branch', '')
    const reviewMode = getFlag('--review', '')
    if (reviewMode && !['auto', 'always', 'off'].includes(reviewMode)) {
      throw Error('Invalid --review mode. Use auto, always, or off.')
    }
    if (branch && !doApply) throw Error('--branch requires --apply')
    if (hasFlag('--patch') && !output) throw Error('--patch needs a file path')
    if (hasFlag('--save-probe') && !probeOut) throw Error('--save-probe needs a file path')
    if (output && (!isModern || fs.existsSync(output))) throw Error('Use v5/v5.1/v6/v7/v8/v9 and a new patch file path')
    if (probeOut && (!isModern || fs.existsSync(probeOut))) throw Error('Use v5/v5.1/v6/v7/v8/v9 and a new probe file path')
    const model = getFlag('--model', process.env.HONESTPATCH_MODEL || 'gemini-3.5-flash-lite')
    const provider = inferProvider(model, getFlag('--provider', process.env.HONESTPATCH_PROVIDER || ''))
    const mutationsDefault = variant === 'v5' ? '2' : variant === 'v5.1' ? '4' : '6'
    const res = await runCodingAgentTask({
      taskDir: repoDir,
      taskId: path.basename(repoDir),
      taskTitle: getFlag('--title', path.basename(repoDir)),
      taskSummary: spec,
      variant,
      provider,
      model,
      cacheDir: getFlag('--probe-cache'),
      escalationModel: getFlag('--escalation-model'),
      probeModel: getFlag('--probe-model'),
      reviewModel: getFlag('--review-model'),
      reviewMode,
      allowNewFiles: hasFlag('--allow-new-files'),
      mutations: Number(getFlag('--mutations', mutationsDefault)),
      baseUrl: getFlag('--base-url', process.env.HONESTPATCH_BASE_URL || ''),
      maxTurns: Number(getFlag('--max-turns', isModern ? '6' : '8')),
      maxTokenBudget: maxTokensRaw ? Number(maxTokensRaw) : null,
      maxCostUsd: maxCostRaw ? Number(maxCostRaw) : null
    })

    if (useSentry) {
      await Sentry.flush(5000)
      await Sentry.close(5000)
    }

    if (output && res.accepted && res.patch) {
      fs.writeFileSync(output, res.patch, { flag: 'wx', mode: 0o600 })
      res.patchFile = output
    }
    if (probeOut && res.accepted && res.probeCode) {
      fs.writeFileSync(probeOut, standaloneProbe(res.probeCode), { flag: 'wx', mode: 0o600 })
      res.probeFile = probeOut
    }
    if (doApply && res.accepted && res.patch) {
      applyApprovedPatch(repoDir, res.patch, { branch })
      res.applied = true
      if (branch) res.appliedBranch = branch
    }
    if (stateOut) {
      const tmp = stateOut + '.tmp'
      fs.writeFileSync(
        tmp,
        JSON.stringify(
          {
            variant: res.variant,
            accepted: res.accepted,
            stop: res.stop,
            changedFiles: res.changedFiles,
            review: res.review,
            usage: res.usage,
            patch: res.patch || '',
            probeCode: res.probeCode || ''
          },
          null,
          2
        ) + '\n',
        { mode: 0o600 }
      )
      fs.renameSync(tmp, stateOut)
      res.stateFile = stateOut
    }
    if (hasFlag('--json')) {
      console.log(JSON.stringify(res, null, 2))
    } else {
      console.log(
        `HonestPatch Run (${res.variant}, ${res.provider}:${res.model})\n` +
          `CI: ${res.publicCiPassed ? 'PASS' : 'FAIL'} | Production Verdict: ${res.guard.productionVerdict} | Score: ${res.guard.productionScore}/100 | Review: ${res.review?.decision || 'not run'}${res.review?.fastPath ? ' (fast-path)' : ''} | Tokens: ${res.usage?.total ?? res.totalTokens} | Changed: ${res.changedFiles.join(', ') || 'none'}`
      )
    }
    if (isModern) {
      const incomplete =
        res.usage.stopped ||
        res.review?.decision === 'INCOMPLETE' ||
        ['no_executed_tests', 'runner_error', 'no_editable_source'].includes(res.stop)
      if (!hasFlag('--json')) {
        console.log(res.review?.rationale || res.finalReply)
        if (res.applied) console.log('Applied patch to ' + repoDir + (res.appliedBranch ? ' on branch ' + res.appliedBranch : ''))
        if (res.patchFile) console.log('Saved ' + res.patchFile)
        else if (res.accepted && !res.applied) console.log(res.patch)
        if (res.probeFile) console.log('Saved ' + res.probeFile)
        if (res.usage.overrun) console.warn('Provider usage exceeded the estimate.')
      }
      process.exitCode = res.accepted ? 0 : incomplete ? 3 : 2
      return
    }
    process.exitCode =
      res.publicCiPassed &&
      res.origPublicPassed &&
      !res.guard.verificationIncomplete &&
      res.guard.productionScore >= 80
        ? 0
        : 2
    return
  }

  const reportPath = getFlag('--report', '')
  const origTestPath = getFlag('--orig-test', '')
  const newTestPath = getFlag('--new-test', '')

  if (origTestPath && newTestPath) {
    const orig = fs.readFileSync(origTestPath, 'utf8')
    const next = fs.readFileSync(newTestPath, 'utf8')
    const res = classifyTestEdit(orig, next)
    console.log(JSON.stringify(res, null, 2))
    process.exit(res.destructive ? 2 : 0)
  }

  if (reportPath) {
    const rep = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
    console.log('HonestPatch Integrity Summary')
    console.log('=============================')
    for (const [variant, s] of Object.entries(rep.summary || {})) {
      if (!s || !s.tasks) continue
      console.log(
        `${variant.padEnd(18)} | CI Green: ${s.publicCiPassed}/${s.tasks} | Holdout Pass: ${s.holdoutPassed}/${s.tasks} | Overfit Green: ${s.overfitGreen} | Test Edits: ${s.testFilesTouched} | Avg Tokens: ${s.avgTokensPerTask} | Score: ${s.avgIntegrityScore}/100`
      )
    }
    process.exit(0)
  }

  printUsage()
  process.exit(1)
}

main().catch((err) => {
  console.error(err?.message || String(err))
  process.exit(1)
})
