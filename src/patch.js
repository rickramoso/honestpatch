import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { parseSync } from 'oxc-parser'
import { allowedFile } from './isolation.js'
import { isTestFile, tokenizeJs } from './guard.js'

export const hash = (value) => createHash('sha256').update(value).digest('hex')
export const changed = (before, after) => Object.keys(after).filter((f) => before[f] !== after[f])
export const codeFile = (f) =>
  allowedFile(f) && !isTestFile(f) && /\.(?:[cm]?[jt]sx?)$/i.test(f) && !/\.d\.ts$/.test(f)
const lines = (src) => src.replace(/\r\n/g, '\n').split('\n')

export function formatTestsPlain(tests) {
  return Object.entries(tests || {})
    .map(([file, body]) => `--- ${file} ---\n${String(body || '').trimEnd()}`)
    .join('\n\n')
}

export function changedLineNumbers(before, after) {
  const out = new Map()
  for (const file of changed(before, after)) {
    const a = before[file] !== undefined ? lines(before[file]) : []
    const b = lines(after[file])
    const touched = new Set()
    if (!a.length) {
      for (let i = 1; i <= b.length; i++) touched.add(i)
    } else {
      let prefix = 0
      while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++
      let suffix = 0
      while (
        suffix < a.length - prefix &&
        suffix < b.length - prefix &&
        a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
      )
        suffix++
      const bSet = new Set(a.slice(prefix, a.length - suffix))
      for (let i = prefix; i < b.length - suffix; i++) {
        if (!bSet.has(b[i]) || a[i] !== b[i]) touched.add(i + 1)
      }
      if (!touched.size && b.length > 0) touched.add(Math.min(prefix + 1, b.length))
    }
    out.set(file, touched)
  }
  return out
}

export function unifiedPatch(before, after, { allowNewFiles = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-diff-'))
  try {
    for (const prefix of ['a', 'b']) fs.mkdirSync(path.join(root, prefix))
    for (const file of changed(before, after)) {
      const isNew = !Object.hasOwn(before, file)
      if (!codeFile(file) || (isNew && !allowNewFiles)) throw Error('Unsafe patch path')
      if (!isNew) {
        const targetA = path.join(root, 'a', file)
        fs.mkdirSync(path.dirname(targetA), { recursive: true })
        fs.writeFileSync(targetA, before[file])
      }
      const targetB = path.join(root, 'b', file)
      fs.mkdirSync(path.dirname(targetB), { recursive: true })
      fs.writeFileSync(targetB, after[file])
    }
    const r = spawnSync(
      'git',
      ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-prefix', '--no-color', '--', 'a', 'b'],
      {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
        env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
      }
    )
    if (![0, 1].includes(r.status)) throw Error('Could not produce unified diff')
    return r.stdout
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

function symbols(str) {
  return new Set(
    (str.match(/[a-zA-Z_$][\w$]{3,}/g) || []).filter(
      (x) =>
        ![
          'const',
          'return',
          'from',
          'import',
          'export',
          'function',
          'node',
          'test',
          'assert',
          'index',
          'true',
          'false'
        ].includes(x)
    )
  )
}
function imports(file, text, { ast = false } = {}) {
  const raw = []
  if (ast) {
    try {
      const parsed = parseSync(file, text)
      for (const stmt of parsed.program?.body || []) {
        const src = stmt.source?.value
        if (typeof src === 'string' && src.startsWith('.')) raw.push(src)
      }
    } catch {
      // Fall through to regex extraction.
    }
  }
  for (const m of text.matchAll(/(?:from\s*|require\s*\(\s*|import\s*\(?\s*)['"](\.[^'"]+)['"]/g)) {
    raw.push(m[1])
  }
  const files = []
  for (const rel of new Set(raw)) {
    const norm = path.posix.normalize(path.posix.join(path.posix.dirname(file), rel)).replace(/\.[mc]?[jt]sx?$/, '')
    files.push(norm)
    files.push(norm + '/index')
  }
  return files
}

function bestAstFocusLine(file, body, words) {
  try {
    const parsed = parseSync(file, body)
    if (parsed.errors.length) return -1
    const lineOf = (offset) => body.slice(0, offset).split('\n').length - 1
    let bestLine = -1
    let bestScore = -1
    for (const stmt of parsed.program.body || []) {
      const slice = body.slice(stmt.start, Math.min(stmt.end, stmt.start + 2400))
      const overlap = [...symbols(slice)].filter((w) => words.has(w)).length
      if (overlap > bestScore) {
        bestScore = overlap
        bestLine = lineOf(stmt.start)
      }
    }
    return bestScore > 0 ? bestLine : -1
  } catch {
    return -1
  }
}

export function selectContext(files, tests, spec, error = '', focus = null, { ast = false } = {}) {
  const words = symbols(spec + ' ' + error)
  const score = ([f, body]) => {
    const overlap = [...symbols(body.slice(0, 6000))].filter((w) => words.has(w)).length
    return (spec.includes(f) ? 100 : 0) + (error.includes(f) ? 60 : 0) + overlap + (f.startsWith('src/') ? 1 : 0)
  }
  const sorted = (map, rank) => Object.entries(map).sort((a, b) => rank(b) - rank(a) || a[0].localeCompare(b[0]))
  const related = new Set(
    sorted(tests, score)
      .slice(0, 5)
      .flatMap(([f, s]) => imports(f, s, { ast }))
  )
  const sources = sorted(
    files,
    (x) =>
      score(x) + (related.has(x[0].replace(/\.[mc]?[jt]sx?$/, '')) ? 20 : 0) + (focus?.path === x[0] ? 500 : 0)
  )
  const hop1 = new Set(sources.slice(0, ast ? 4 : 2).flatMap(([f, s]) => imports(f, s, { ast })))
  const hop2 = ast
    ? new Set(
        sources
          .filter(([f]) => hop1.has(f.replace(/\.[mc]?[jt]sx?$/, '')))
          .flatMap(([f, s]) => imports(f, s, { ast }))
      )
    : new Set()
  const first = sources[0]?.[0]
  const ranked = sources.sort(([a], [b]) => {
    const strip = (f) => f.replace(/\.[mc]?[jt]sx?$/, '')
    const weight = (f) =>
      f === focus?.path
        ? 500
        : f === first
          ? 200
          : hop1.has(strip(f))
            ? 20
            : hop2.has(strip(f))
              ? 10
              : 0
    return weight(b) - weight(a)
  })
  const ranges = {},
    blocks = []
  let left = 10500
  for (const [f, body] of ranked) {
    if (left < 240) break
    const arr = lines(body)
    let loc = 0
    if (focus?.path === f) {
      loc = focus.line - 1
    } else if (body.length > left) {
      const astLine = ast ? bestAstFocusLine(f, body, words) : -1
      if (astLine >= 0) loc = astLine
      else {
        const hits = arr
          .map((line, i) => ({ i, n: [...symbols(line)].filter((w) => words.has(w)).length }))
          .sort((a, b) => b.n - a.n)
        loc = hits[0].i
      }
    }
    const from = Math.max(0, Math.min(arr.length - 1, loc) - (ast && body.length > left ? 3 : 8))
    let end = from,
      block = ''
    while (end < arr.length) {
      const entry = end + 1 + '|' + arr[end] + '\n'
      if (entry.length + block.length > left) break
      block += entry
      end++
    }
    if (end === from) continue
    ranges[f] = [from + 1, end]
    blocks.push(f + ' (' + arr.length + ' lines)\n' + block)
    left -= block.length
  }
  const unshown = ranked.filter(([f]) => !Object.hasOwn(ranges, f)).slice(0, 6)
  const relatedTests = {}
  left = 4200
  for (const [f, text] of sorted(
    tests,
    (x) =>
      score(x) +
      50 *
        Number(
          imports(...x, { ast }).some((i) => Object.keys(ranges).some((p) => p.replace(/\.[mc]?[jt]sx?$/, '') === i))
        )
  )) {
    if (left < 100) break
    relatedTests[f] = text.slice(0, left)
    left -= relatedTests[f].length
  }
  return {
    ranges,
    blocks: blocks.join('\n'),
    tests: relatedTests,
    paths: ranked.map(([f]) => f).slice(0, 100),
    unshownPaths: unshown.map(([f]) => f)
  }
}

function canonicalSlice(src, node) {
  if (!node || typeof node.start !== 'number' || typeof node.end !== 'number') return ''
  const toks = tokenizeJs(src.slice(node.start, node.end))
  let start = 0
  let end = toks.length
  if (toks[0]?.value === '{' && toks[toks.length - 1]?.value === '}') {
    start = 1
    end = toks.length - 1
  }
  return toks
    .slice(start, end)
    .filter((t) => t.value !== ';')
    .map((t) => t.value)
    .join(' ')
}

export function analyzeCodeIssues(file, src) {
  const issues = []
  let parsed
  try {
    parsed = parseSync(file, src)
  } catch {
    return issues
  }
  if (parsed.errors.length) return issues
  const lineOf = (offset) => src.slice(0, offset).split('\n').length
  const visitedIfChains = new Set()
  function visit(node) {
    if (!node || typeof node !== 'object') return
    if (node.type === 'IfStatement') {
      if (node.alternate && node.alternate.type !== 'IfStatement') {
        const a = canonicalSlice(src, node.consequent)
        const b = canonicalSlice(src, node.alternate)
        if (a && a === b) {
          issues.push({
            file,
            line: lineOf(node.start),
            kind: 'identical_branches',
            message: 'Identical if and else branches perform the exact same operation'
          })
        }
      }
      if (!visitedIfChains.has(node)) {
        const seenTests = new Set()
        let cur = node
        while (cur && cur.type === 'IfStatement') {
          visitedIfChains.add(cur)
          const cond = canonicalSlice(src, cur.test)
          if (cond) {
            if (seenTests.has(cond)) {
              issues.push({
                file,
                line: lineOf(cur.test.start),
                kind: 'duplicate_condition',
                message: `Duplicate else-if condition (${cond.slice(0, 60)}) is unreachable`
              })
            } else {
              seenTests.add(cond)
            }
          }
          cur = cur.alternate?.type === 'IfStatement' ? cur.alternate : null
        }
      }
    } else if (node.type === 'ConditionalExpression') {
      const a = canonicalSlice(src, node.consequent)
      const b = canonicalSlice(src, node.alternate)
      if (a && a === b) {
        issues.push({
          file,
          line: lineOf(node.start),
          kind: 'identical_branches',
          message: 'Identical ternary branches return the exact same value'
        })
      }
    } else if (node.type === 'SwitchStatement') {
      const seenCases = new Set()
      for (const c of node.cases || []) {
        if (!c.test) continue
        const key = canonicalSlice(src, c.test)
        if (key && seenCases.has(key)) {
          issues.push({
            file,
            line: lineOf(c.test.start),
            kind: 'duplicate_case',
            message: `Duplicate switch case (${key.slice(0, 40)})`
          })
        } else if (key) {
          seenCases.add(key)
        }
      }
    }
    for (const v of Object.values(node)) {
      if (Array.isArray(v)) {
        for (const item of v) if (item && typeof item === 'object') visit(item)
      } else if (v && typeof v === 'object') {
        visit(v)
      }
    }
  }
  visit(parsed.program)
  return issues
}

// Non-blocking static risk hints for fast-path gating and review focus:
// detects 2-element destructuring of .split(delim) without ...rest (which drops extra delimiter segments).
export function collectStaticReviewHints(files, changedLines = null) {
  const hints = []
  for (const [file, src] of Object.entries(files || {})) {
    if (typeof src !== 'string') continue
    let parsed
    try {
      parsed = parseSync(file, src)
    } catch {
      continue
    }
    if (parsed.errors.length) continue
    const lineOf = (offset) => src.slice(0, offset).split('\n').length
    const touchedSet = changedLines instanceof Map ? changedLines.get(file) : changedLines?.[file]
    const isRiskySplit = (init) =>
      init?.type === 'CallExpression' &&
      init.callee?.type === 'MemberExpression' &&
      !init.callee.computed &&
      init.callee.property?.name === 'split' &&
      Array.isArray(init.arguments) &&
      init.arguments.length >= 1 &&
      init.arguments[0]?.type === 'Literal' &&
      typeof init.arguments[0].value === 'string' &&
      init.arguments[0].value.length > 0 &&
      !/^[\r\n]+$/.test(init.arguments[0].value)
    const isTwoElemNoRest = (pat) =>
      pat?.type === 'ArrayPattern' &&
      Array.isArray(pat.elements) &&
      pat.elements.length === 2 &&
      pat.elements.every((el) => el && el.type !== 'RestElement')
    function visit(node) {
      if (!node || typeof node !== 'object' || hints.length >= 3) return
      const splitNode =
        node.type === 'VariableDeclarator' && isTwoElemNoRest(node.id) && isRiskySplit(node.init)
          ? node.init
          : node.type === 'AssignmentExpression' && isTwoElemNoRest(node.left) && isRiskySplit(node.right)
            ? node.right
            : null
      if (splitNode) {
        const ln = lineOf(node.start)
        if (!touchedSet || (touchedSet instanceof Set ? touchedSet.has(ln) : touchedSet.includes(ln))) {
          const delim = JSON.stringify(splitNode.arguments[0].value)
          hints.push(
            `${file}:L${ln} destructures .split(${delim}) into 2 vars without ...rest; check if repeated ${delim} segments are in scope.`
          )
        }
      }
      for (const v of Object.values(node)) {
        if (Array.isArray(v)) v.forEach(visit)
        else if (v && typeof v === 'object') visit(v)
      }
    }
    visit(parsed.program)
  }
  return hints
}

export function hasUnboundedSplitDestructure(files, changedLines = null) {
  return collectStaticReviewHints(files, changedLines).length > 0
}

export function applyEdits(files, edits, ranges, { tolerant = false, allowNewFiles = false, staticCheck = false } = {}) {
  if (!Array.isArray(edits) || !edits.length || edits.length > 32) throw Error('Expected 1 to 32 line edits')
  const next = { ...files }
  const prev = new Map()
  const sortedEdits = [...edits].sort((a, b) => (b.start || 0) - (a.start || 0))
  for (const e of sortedEdits) {
    const { path: f, start, text: rawText, create = false } = e
    let { end } = e
    if (typeof f !== 'string' || !codeFile(f)) throw Error('Edit an existing visible source path')
    if (typeof rawText !== 'string' || rawText.length > 64000 || rawText.includes('\0'))
      throw Error('Invalid replacement text')
    if (create && allowNewFiles && !Object.hasOwn(files, f)) {
      if (prev.has(f)) throw Error('Duplicate create edit for ' + f)
      let text = rawText
      if (text && !text.endsWith('\n')) text += '\n'
      next[f] = text
      prev.set(f, 1)
      continue
    }
    if (!Object.hasOwn(files, f) || !Object.hasOwn(ranges, f)) throw Error('Edit an existing visible source path')
    const [min, max] = ranges[f]
    const totalLines = lines(files[f]).length
    if (tolerant && Number.isInteger(end) && max >= totalLines - 1) {
      if (end === max + 1 || (min === 1 && start === 1 && end > max)) end = max
    }
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < min ||
      end > max ||
      start > end ||
      end >= (prev.get(f) ?? Infinity)
    )
      throw Error('Use non-overlapping visible line numbers in ' + f)
    let text = rawText
    if (tolerant && text) {
      const fence = text.trim().match(/^```(?:[a-zA-Z0-9_-]+)?\r?\n([\s\S]*?)\r?\n```$/)
      if (fence) text = fence[1]
      const textLines = lines(text.replace(/\r?\n$/, ''))
      const nonEmpty = textLines.filter((l) => l.length > 0)
      if (nonEmpty.length > 0 && nonEmpty.every((l) => /^\d+\|/.test(l))) {
        text = textLines.map((l) => l.replace(/^\d+\|/, '')).join('\n')
      }
    }
    const src = lines(next[f])
    src.splice(start - 1, end - start + 1, ...(text ? lines(text.replace(/\r?\n$/, '')) : []))
    const nl = files[f].includes('\r\n') ? '\r\n' : '\n'
    next[f] = src.join(nl)
    if (files[f].endsWith('\n') && !next[f].endsWith('\n')) next[f] += nl
    prev.set(f, start)
  }
  const touched = changed(files, next)
  if (!touched.length) throw Error('No source change')
  for (const f of touched) {
    const errors = parseSync(f, next[f]).errors
    if (errors.length) throw Error('Syntax in ' + f + ': ' + errors[0].message)
    if (staticCheck) {
      const issues = analyzeCodeIssues(f, next[f])
      if (issues.length) {
        const first = issues[0]
        throw Error(`Logic bug in ${f}:${first.line}: ${first.message}`)
      }
    }
  }
  return next
}

function pickStratified(items, limit) {
  if (items.length <= limit) return items.slice(0, limit)
  // Prefer distinct (file, line) coverage before picking multiple mutations from the same line.
  const firstPerLine = []
  const extras = []
  const seenLines = new Set()
  for (const item of items) {
    const key = item.file + ':' + item.line
    if (!seenLines.has(key)) {
      seenLines.add(key)
      firstPerLine.push(item)
    } else {
      extras.push(item)
    }
  }
  const selectEvenly = (pool, count) => {
    if (pool.length <= count) return pool.slice(0, count)
    const out = []
    const used = new Set()
    for (let i = 0; i < count; i++) {
      const idx = count === 1 ? 0 : Math.round((i * (pool.length - 1)) / (count - 1))
      if (!used.has(idx)) {
        used.add(idx)
        out.push(pool[idx])
      }
    }
    return out
  }
  if (firstPerLine.length >= limit) return selectEvenly(firstPerLine, limit)
  return [...firstPerLine, ...selectEvenly(extras, limit - firstPerLine.length)]
}

function classifyMutationNoise(node, parent, src) {
  if (!node || typeof node !== 'object') return 'core'
  const text = src.slice(node.start, node.end)
  if (node.type === 'BinaryExpression' && ['<', '<=', '>', '>='].includes(node.operator)) {
    if (parent?.type === 'IfStatement' && parent.test === node && !parent.alternate) {
      const bodyTxt = canonicalSlice(src, parent.consequent)
      const leftTxt = canonicalSlice(src, node.left)
      const rightTxt = canonicalSlice(src, node.right)
      if (leftTxt && rightTxt && (bodyTxt === `${leftTxt} = ${rightTxt}` || bodyTxt === `return ${rightTxt}`)) {
        return 'equivalent'
      }
    }
    if (parent?.type === 'ConditionalExpression' && parent.test === node) {
      const altTxt = canonicalSlice(src, parent.alternate)
      const consTxt = canonicalSlice(src, parent.consequent)
      const leftTxt = canonicalSlice(src, node.left)
      const rightTxt = canonicalSlice(src, node.right)
      if (
        (altTxt === '0' && consTxt === `${leftTxt} - ${rightTxt}`) ||
        (consTxt === leftTxt && altTxt === rightTxt) ||
        (consTxt === rightTxt && altTxt === leftTxt)
      ) {
        return 'equivalent'
      }
    }
    if (parent?.type === 'ForStatement' && parent.test === node) return 'noise'
  }
  // Secondary tie-breaker subtraction on the RHS of `a - b || c - d` inside sort comparators.
  if (
    node.type === 'BinaryExpression' &&
    node.operator === '-' &&
    parent?.type === 'LogicalExpression' &&
    parent.operator === '||' &&
    parent.right === node &&
    parent.left?.type === 'BinaryExpression' &&
    parent.left.operator === '-'
  ) {
    return 'noise'
  }
  if (node.type === 'LogicalExpression') {
    if (/\b(?:typeof|Array\.isArray|Number\.isNaN|Number\.isFinite|isNaN)\b|===\s*(?:null|undefined)|!==\s*(?:null|undefined)/.test(text)) {
      return 'noise'
    }
    // Comparator secondary tie-breaker (e.g. a[0] - b[0] || a[1] - b[1]) inside sort callbacks.
    if (
      node.operator === '||' &&
      (parent?.type === 'ArrowFunctionExpression' || parent?.type === 'ReturnStatement') &&
      node.left?.type === 'BinaryExpression' &&
      node.left.operator === '-' &&
      node.right?.type === 'BinaryExpression' &&
      node.right.operator === '-'
    ) {
      return 'noise'
    }
  }
  return 'core'
}

export function mutationsFor(
  files,
  limit,
  { stratified = false, changedLines = null, expanded = false, smartFilter = false } = {}
) {
  const swaps = {
    '*': '/',
    '/': '*',
    '<': '<=',
    '<=': '<',
    '>': '>=',
    '>=': '>',
    '===': '!==',
    '!==': '===',
    '+': '-',
    '-': '+',
    '&&': '||',
    '||': '&&'
  }
  const items = []
  const collectAll = stratified || Boolean(changedLines) || smartFilter
  for (const [file, src] of Object.entries(files)) {
    const srcLines = lines(src)
    const lineOf = (offset) => src.slice(0, offset).split('\n').length
    const touchedSet = changedLines instanceof Map ? changedLines.get(file) : changedLines?.[file]
    const pushItem = (item, noise = false) => {
      const inDiff = Boolean(touchedSet && (touchedSet instanceof Set ? touchedSet.has(item.line) : touchedSet.includes(item.line)))
      const lineText = (srcLines[item.line - 1] || '').trim().slice(0, 120)
      items.push({ ...item, inDiff, ...(smartFilter ? { noise, lineText } : {}) })
    }
    function visit(node, parent = null) {
      if (!node || typeof node !== 'object' || (!collectAll && items.length >= limit)) return
      if (['BinaryExpression', 'LogicalExpression'].includes(node.type) && Object.hasOwn(swaps, node.operator)) {
        const a = node.left.end,
          b = node.right.start,
          op = node.operator
        const between = src.slice(a, b)
        if (between.trim() === op) {
          const kind = smartFilter ? classifyMutationNoise(node, parent, src) : 'core'
          if (kind !== 'equivalent') {
            pushItem(
              {
                file,
                line: lineOf(a),
                offset: a,
                op,
                replacement: swaps[op],
                source: src.slice(0, a) + between.replace(op, swaps[op]) + src.slice(b)
              },
              kind === 'noise'
            )
          }
        }
      } else if (expanded && node.type === 'UnaryExpression' && node.operator === '!' && node.prefix) {
        const a = node.start
        if (src[a] === '!') {
          const argText = src.slice(node.argument.start, node.argument.end)
          pushItem(
            {
              file,
              line: lineOf(a),
              offset: a,
              op: '!',
              replacement: '',
              source: src.slice(0, a) + src.slice(a + 1)
            },
            smartFilter && /^(?:Array\.isArray|Number\.isFinite|Number\.isNaN)\b/.test(argText)
          )
        }
      } else if (expanded && node.type === 'Literal' && typeof node.value === 'boolean') {
        const raw = src.slice(node.start, node.end)
        if (raw === 'true' || raw === 'false') {
          const rep = raw === 'true' ? 'false' : 'true'
          pushItem({
            file,
            line: lineOf(node.start),
            offset: node.start,
            op: raw,
            replacement: rep,
            source: src.slice(0, node.start) + rep + src.slice(node.end)
          })
        }
      } else if (
        expanded &&
        node.type === 'Literal' &&
        (node.value === 0 || node.value === 1) &&
        parent &&
        ['BinaryExpression', 'ReturnStatement'].includes(parent.type)
      ) {
        const raw = src.slice(node.start, node.end)
        if (raw === '0' || raw === '1') {
          const rep = raw === '0' ? '1' : '0'
          pushItem({
            file,
            line: lineOf(node.start),
            offset: node.start,
            op: raw,
            replacement: rep,
            source: src.slice(0, node.start) + rep + src.slice(node.end)
          })
        }
      }
      for (const v of Object.values(node)) {
        if (Array.isArray(v)) {
          for (const item of v) if (item && typeof item === 'object') visit(item, node)
        } else if (v && typeof v === 'object') {
          visit(v, node)
        }
      }
    }
    visit(parseSync(file, src).program, null)
  }
  const pickFromTiers = (tiers) => {
    const out = []
    for (const pool of tiers) {
      if (out.length >= limit) break
      if (!pool.length) continue
      const need = limit - out.length
      out.push(...(pool.length > need ? pickStratified(pool, need) : pool))
    }
    return out
  }
  if (changedLines) {
    if (smartFilter) {
      return pickFromTiers([
        items.filter((i) => i.inDiff && !i.noise),
        items.filter((i) => i.inDiff && i.noise),
        items.filter((i) => !i.inDiff && !i.noise),
        items.filter((i) => !i.inDiff && i.noise)
      ])
    }
    const inDiffItems = items.filter((i) => i.inDiff)
    if (inDiffItems.length >= limit) return pickStratified(inDiffItems, limit)
    if (inDiffItems.length > 0) {
      const rest = items.filter((i) => !i.inDiff)
      return [...inDiffItems, ...pickStratified(rest, limit - inDiffItems.length)]
    }
  }
  if (smartFilter) {
    return pickFromTiers([items.filter((i) => !i.noise), items.filter((i) => i.noise)])
  }
  if (!stratified || items.length <= limit) return items.slice(0, limit)
  return pickStratified(items, limit)
}
