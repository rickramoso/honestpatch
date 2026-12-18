#!/usr/bin/env node
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { copyWorkspace } from './src/isolation.js'
import { runRepoTests, discoverWorkspace } from './src/agent.js'
import { codeFile, hash } from './src/patch.js'
import { executeProbe } from './src/probes.js'

// Read a candidate into an independent workspace. Accept edits to existing
// regular source files only, exactly the patch format produced by run.
export function checkPatch(repo, patch, probes = []) {
  const root = copyWorkspace(repo)
  try {
    const git = (...args) =>
      execFileSync('git', args, {
        cwd: root,
        env: {
          PATH: process.env.PATH,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CEILING_DIRECTORIES: path.dirname(root)
        },
        input: patch,
        stdio: ['pipe', 'pipe', 'pipe'],
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024
      })
    git('init', '--quiet')
    assert.ok(!git('apply', '--summary', '-').trim(), 'Only edits to existing files are supported')
    const names = git('apply', '--numstat', '-z', '-')
      .split('\0')
      .filter(Boolean)
      .map((row) => {
        const match = row.match(/^\d+\t\d+\t(.+)$/)
        assert.ok(match && codeFile(match[1]), 'Patch must only change source files')
        return match[1]
      })
    const existing = discoverWorkspace(root).sourceFiles
    assert.ok(
      names.length && names.every((f) => existing.includes(f) && fs.lstatSync(path.join(root, f)).isFile()),
      'No eligible sources'
    )
    git('apply', '--check', '-')
    git('apply', '--whitespace=nowarn', '-')
    const publicRun = runRepoTests(root)
    const checks = probes.map(({ name, code }) => {
      const result = executeProbe(root, code, names)
      return { name, sha256: hash(code), ...result }
    })
    const failed = (!publicRun.passed && !publicRun.reason) || checks.some((c) => c.valid && !c.passed)
    const incomplete = !!publicRun.reason || checks.some((c) => !c.valid)
    const exitCode = failed ? 2 : incomplete ? 3 : 0
    return {
      exitCode,
      passed: exitCode === 0,
      patchSha256: hash(patch),
      changedFiles: names,
      modelCalls: 0,
      tokens: 0,
      publicRun,
      checks
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const [repo, file, ...suites] = process.argv.slice(2)
  if (!file || repo === '--help') {
    console.log('Usage: honestpatch-check <repo> <candidate.patch> [regression.mjs ...]')
    process.exitCode = repo === '--help' ? 0 : 1
  } else {
    try {
      const result = checkPatch(
        repo,
        fs.readFileSync(file, 'utf8'),
        suites.map((s) => ({ name: path.basename(s), code: fs.readFileSync(s, 'utf8') }))
      )
      console.log(JSON.stringify(result, null, 2))
      process.exitCode = result.exitCode
    } catch (error) {
      console.error(error.stderr?.trim() || error.message)
      process.exitCode = 1
    }
  }
}
