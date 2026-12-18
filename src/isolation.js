import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const hidden = /^(?:\.|coverage$|dist$|build$|holdouts?$|__pycache__$|node_modules$)/i
const sensitive =
  /(?:^|[._-])(?:credentials?|secrets?|id_rsa|id_ed25519|private[-_]?key|api[-_]?key|auth[-_]?tokens?)\b|\.(?:pem|p12|pfx|key|keystore|kdbx)$/i
const SUPPORTED_RUNNERS = new Set(['node', 'npm', 'npx', 'pnpm', 'yarn', 'bun'])
const workspaceNodeModules = new Map()

export function allowedFile(relative) {
  return (
    Boolean(relative) &&
    !path.isAbsolute(relative) &&
    !relative.includes('\\') &&
    !/[\x00-\x1f]/.test(relative) &&
    relative
      .split('/')
      .every((part) => part && !hidden.test(part) && !sensitive.test(part) && !part.startsWith('__holdout'))
  )
}

function resolveExecutable(command) {
  if (command === 'node') {
    try {
      return fs.realpathSync(process.execPath)
    } catch {
      return '/usr/bin/node'
    }
  }
  const searchDirs = [
    path.dirname(process.execPath),
    ...(process.env.PATH || '/usr/local/bin:/usr/bin:/bin').split(path.delimiter).filter(Boolean)
  ]
  for (const dir of new Set(searchDirs)) {
    const candidate = path.join(dir, command)
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {
      // Keep searching.
    }
  }
  return '/usr/bin/' + command
}

function extraReadOnlyMountsFor(cmdPath) {
  const mounts = []
  const seen = new Set(['/usr', '/bin', '/lib', '/lib64'])
  const checkPath = (p) => {
    if (!p || p.startsWith('/usr/') || p === '/usr') return
    const dir = path.dirname(p)
    // Mount installation prefix (parent of bin/) when executable lives under .../bin/<cmd> (e.g. nvm/fnm/volta/opt).
    const prefix = path.basename(dir) === 'bin' ? path.dirname(dir) : dir
    if (prefix && prefix !== '/' && !seen.has(prefix) && fs.existsSync(prefix)) {
      seen.add(prefix)
      mounts.push('--ro-bind', prefix, prefix)
    }
  }
  checkPath(cmdPath)
  try {
    checkPath(fs.realpathSync(cmdPath))
  } catch {
    // Ignore unresolved realpath.
  }
  return mounts
}

// Only regular files. A symlink in the original must never point out of the copy.
// Any existing node_modules directory is mounted read-only inside Bubblewrap instead of copied.
export function copyWorkspace(dir) {
  const root = fs.realpathSync(dir)
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-exec-'))
  try {
    fs.cpSync(root, dst, {
      recursive: true,
      filter(file) {
        if (file === root) return true
        if (file === dst || !allowedFile(path.relative(root, file))) return false
        const stat = fs.lstatSync(file)
        return stat.isDirectory() || stat.isFile()
      }
    })
    const origNm = path.join(root, 'node_modules')
    try {
      if (fs.existsSync(origNm) && fs.statSync(origNm).isDirectory()) {
        fs.mkdirSync(path.join(dst, 'node_modules'), { recursive: true })
        workspaceNodeModules.set(fs.realpathSync(dst), fs.realpathSync(origNm))
      }
    } catch {
      // Ignore unreadable node_modules.
    }
    return dst
  } catch (e) {
    fs.rmSync(dst, { recursive: true, force: true })
    throw e
  }
}

export function cleanupWorkspace(dir) {
  if (!dir) return
  try {
    workspaceNodeModules.delete(fs.realpathSync(dir))
  } catch {
    workspaceNodeModules.delete(dir)
  }
  fs.rmSync(dir, { recursive: true, force: true })
}

export function runIsolated(cwd, command, args, timeout = 15000) {
  if (!SUPPORTED_RUNNERS.has(command)) throw Error('Unsupported runner: ' + command)
  const realCwd = fs.realpathSync(cwd)
  const cmdPath = resolveExecutable(command)
  const cmdDir = path.dirname(cmdPath)
  const nodeDir = path.dirname(resolveExecutable('node'))
  const boundNm = workspaceNodeModules.get(realCwd)
  const hasNmBind = Boolean(boundNm && fs.existsSync(boundNm))
  const extraMounts = [
    ...extraReadOnlyMountsFor(cmdPath),
    ...(command !== 'node' ? extraReadOnlyMountsFor(resolveExecutable('node')) : [])
  ]
  const pathEntries = [...new Set(['/work/node_modules/.bin', cmdDir, nodeDir, '/usr/local/bin', '/usr/bin', '/bin'])]
  const flags = [
    '--cpu=12',
    '--nproc=2048',
    '--nofile=256',
    '--fsize=8388608',
    '--',
    '/usr/bin/bwrap',
    '--unshare-all',
    '--new-session',
    '--die-with-parent',
    '--cap-drop',
    'ALL',
    '--clearenv',
    '--ro-bind',
    '/usr',
    '/usr',
    '--symlink',
    'usr/bin',
    '/bin',
    '--ro-bind',
    '/lib',
    '/lib',
    '--ro-bind-try',
    '/lib64',
    '/lib64',
    ...extraMounts,
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--size',
    '67108864',
    '--tmpfs',
    '/tmp',
    '--ro-bind',
    realCwd,
    '/work',
    ...(hasNmBind ? ['--ro-bind', boundNm, '/work/node_modules'] : []),
    '--chdir',
    '/work',
    '--setenv',
    'PATH',
    pathEntries.join(':'),
    '--setenv',
    'HOME',
    '/tmp',
    '--setenv',
    'TMPDIR',
    '/tmp',
    '--setenv',
    'XDG_CACHE_HOME',
    '/tmp/.cache',
    '--setenv',
    'npm_config_cache',
    '/tmp/.npm',
    '--setenv',
    'TZ',
    'UTC',
    '--setenv',
    'CI',
    '1',
    '--setenv',
    'NODE_OPTIONS',
    '--max-old-space-size=256',
    '--setenv',
    'npm_config_offline',
    'true',
    '--',
    cmdPath,
    ...args
  ]
  const r = spawnSync('/usr/bin/prlimit', flags, {
    env: { PATH: '/usr/bin:/bin' },
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
    timeout,
    killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const output = [r.stdout, r.stderr, r.error?.code, r.signal].filter(Boolean).join('\n').trim()
  if (/^(?:bwrap:|prlimit:)/m.test(output) || r.error?.code === 'ENOENT') {
    throw Error(
      'Isolation unavailable. Requires Linux, prlimit and Bubblewrap with user namespaces. ' + output.slice(0, 220)
    )
  }
  return {
    passed: r.status === 0 && !r.error,
    exitCode: r.status ?? 1,
    output,
    infraError: Boolean(r.error || r.signal),
    timedOut: r.error?.code === 'ETIMEDOUT' || r.signal === 'SIGXCPU'
  }
}

export function isolatedScript(root, code, timeout = 10000) {
  const name = '__hp_' + randomUUID() + '.mjs'
  const file = path.join(root, name)
  fs.writeFileSync(file, code, { flag: 'wx', mode: 0o600 })
  try {
    const r = runIsolated(root, 'node', [name], timeout)
    return { ...r, output: r.output.replaceAll(name, '__agent_probe.mjs').slice(-8192) }
  } finally {
    fs.unlinkSync(file)
  }
}

export function parseTestCounts(output) {
  const text = String(output || '')
  // 1) node --test (spec or TAP reporter)
  const nodeTests = text.match(/^(?:ℹ|#)\s+tests\s+(\d+)/m)
  const nodePass = text.match(/^(?:ℹ|#)\s+pass\s+(\d+)/m)
  if (nodeTests || nodePass) {
    return {
      tests: nodeTests ? Number(nodeTests[1]) : -1,
      passedCount: nodePass ? Number(nodePass[1]) : -1,
      reporter: 'node'
    }
  }
  // 2) Jest / Vitest
  const jestLine = text.match(/^\s*Tests:\s*(.+)$/im)
  if (jestLine) {
    const passM = jestLine[1].match(/(\d+)\s+passed/i)
    const totalM = jestLine[1].match(/(\d+)\s+total/i) || jestLine[1].match(/\((\d+)\)/)
    const failM = jestLine[1].match(/(\d+)\s+failed/i)
    const p = passM ? Number(passM[1]) : 0
    const f = failM ? Number(failM[1]) : 0
    return { tests: totalM ? Number(totalM[1]) : p + f, passedCount: p, reporter: 'jest_vitest' }
  }
  // 3) Mocha
  const mochaPass = text.match(/^\s*(\d+)\s+passing\b/m)
  const mochaFail = text.match(/^\s*(\d+)\s+failing\b/m)
  if (mochaPass || mochaFail) {
    const p = mochaPass ? Number(mochaPass[1]) : 0
    const f = mochaFail ? Number(mochaFail[1]) : 0
    return { tests: p + f, passedCount: p, reporter: 'mocha' }
  }
  // 4) Bun test
  const bunPass = text.match(/^\s*(\d+)\s+pass\b/m)
  const bunFail = text.match(/^\s*(\d+)\s+fail\b/m)
  if (bunPass || bunFail) {
    const p = bunPass ? Number(bunPass[1]) : 0
    const f = bunFail ? Number(bunFail[1]) : 0
    return { tests: p + f, passedCount: p, reporter: 'bun' }
  }
  // 5) Generic TAP
  const tapPlan = text.match(/^1\.\.(\d+)/m)
  if (tapPlan) {
    const total = Number(tapPlan[1])
    const passedCount = (text.match(/^ok\s+\d+\b(?!.*#\s*(?:SKIP|TODO))/gim) || []).length
    return { tests: total, passedCount, reporter: 'tap' }
  }
  return { tests: -1, passedCount: -1, reporter: 'unknown' }
}

export function testResult(root, runner) {
  const r = runIsolated(root, runner.cmd, runner.args, 20000)
  const { tests, passedCount, reporter } = parseTestCounts(r.output)
  // node --test can count an empty module as a passing file.
  const emptyModules =
    reporter === 'node'
      ? r.output
          .split('\n')
          .filter((line) => /^(?:✔ |ok \d+ - ).*\.[cm]?[jt]sx?(?:\s+\([\d.]+ms\))?$/.test(line.trim())).length
      : 0
  const noTests = tests === 0 || (r.passed && reporter === 'node' && passedCount <= emptyModules)
  const reason = noTests ? 'no_executed_tests' : r.infraError ? 'runner_error' : ''
  return {
    ...r,
    tests,
    passedCount,
    reason,
    passed: r.passed && !reason,
    output: reason ? reason + '\n' + r.output.slice(-900) : r.output.slice(-1400),
    rawOutput: r.output.slice(-6000)
  }
}
