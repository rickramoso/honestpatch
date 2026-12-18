import fs from 'node:fs'
import path from 'node:path'

const reportPath = path.resolve('report.json')
if (!fs.existsSync(reportPath)) {
  console.error('Missing report.json. Run bench.js first.')
  process.exit(1)
}

const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
const v9LivePath = path.resolve('benchmarks/v9-sentry-live.json')
const v9Live = fs.existsSync(v9LivePath) ? JSON.parse(fs.readFileSync(v9LivePath, 'utf8')) : null

function readJsonOptional(rel) {
  const p = path.resolve(rel)
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null
}

const pairedBenchmarks = {
  main35: readJsonOptional('benchmarks/v9-35lite/summary.json'),
  unseen35: readJsonOptional('benchmarks/v9-35lite/unseen/summary.json'),
  main31: readJsonOptional('benchmarks/v9-flash-lite/summary.json'),
  unseen31: readJsonOptional('benchmarks/v9-flash-lite/unseen/summary.json'),
  historical: readJsonOptional('benchmarks/summary.json')
}

function readPngDimensions(buf) {
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') {
    return { width: 1280, height: 720 }
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  }
}

function loadFontFaceCss() {
  const fontsDir = path.resolve('assets/fonts')
  const specs = [
    { file: 'BricolageGrotesque-Bold.woff2', family: 'Bricolage Grotesque', weight: 700 },
    { file: 'WorkSans-Regular.woff2', family: 'Work Sans', weight: 400 },
    { file: 'WorkSans-Bold.woff2', family: 'Work Sans', weight: 700 },
    { file: 'RedHatMono-Regular.woff2', family: 'Red Hat Mono', weight: 400 },
    { file: 'RedHatMono-Bold.woff2', family: 'Red Hat Mono', weight: 700 }
  ]
  const blocks = []
  for (const spec of specs) {
    const fp = path.join(fontsDir, spec.file)
    if (!fs.existsSync(fp)) continue
    const b64 = fs.readFileSync(fp).toString('base64')
    blocks.push(
      `@font-face{font-family:'${spec.family}';font-style:normal;font-weight:${spec.weight};font-display:swap;src:url(data:font/woff2;base64,${b64}) format('woff2');}`
    )
  }
  return blocks.join('\n')
}

const evidenceDir = path.resolve('evidence')
const evidenceImages = []
if (fs.existsSync(evidenceDir)) {
  const meta = {
    'overview.png': {
      title: 'Sentry AI Agents Overview (sentry-challenge-prod)',
      tag: 'Live Telemetry',
      desc: 'Initial 48-trace Sentry Cloud capture across v1, v2, v3, AdversarialProbeAgent, and PRReviewer (168 Gemini calls, 269,387 tokens, 122 tool calls, 0 APM errors), followed by 24 live v4 traces and 8 live v9.0 traces (80 live traces total) in the same environment.'
    },
    'waterfall-v1.png': {
      title: 'Sentry Waterfall: v1_baseline on 07-retry-after',
      tag: 'Silent Overfit',
      desc: 'Trace b6fe13e8c6924040a0f46295b84aabab ran 58.59 s across 22 spans and 7 sequential model turns. Public CI exited 0 while invalid Retry-After strings returned 0 ms.'
    },
    'conversations.png': {
      title: 'Sentry Agent Activity: nested AdversarialProbeAgent',
      tag: 'Multi-Agent Span',
      desc: 'Trace cda7d59e4f74459b99660934fb84bd57 shows AdversarialProbeAgent running run_property_probe in 41.80 ms and catching the 0 ms fallback defect.'
    },
    'waterfall-v3.png': {
      title: 'Sentry Waterfall: v3_honestpatch on 07-retry-after',
      tag: 'Rescued Holdout',
      desc: '28.52 s end-to-end trace with batched inspect_workspace, nested probe verification, and final patch passing all hidden holdout assertions.'
    },
    'architecture.png': {
      title: 'HonestPatch v9.0 Multi-Agent Instrumentation Architecture',
      tag: 'System Topology',
      desc: 'End-to-end span hierarchy from Bubblewrap isolation and AST/mutation gates to black-box probe arbitration, oracle-free review, and Sentry Cloud telemetry.'
    }
  }
  for (const file of Object.keys(meta)) {
    const fp = path.join(evidenceDir, file)
    if (fs.existsSync(fp)) {
      const buf = fs.readFileSync(fp)
      const dims = readPngDimensions(buf)
      evidenceImages.push({
        file,
        ...meta[file],
        width: dims.width,
        height: dims.height,
        dataUri: `data:image/png;base64,${buf.toString('base64')}`
      })
    }
  }
}

const v9LiveRuns = v9Live?.runs || []
const runTracesCount = (report.runs || []).length + v9LiveRuns.length
const revTracesCount =
  (report.reviews || []).reduce((a, x) => a + (x.blind ? 1 : 0) + (x.guarded ? 1 : 0), 0) +
  (report.oracleFreeV1Reviews || []).length
const totalTracesCount = runTracesCount + revTracesCount
const totalCallsCount =
  (report.runs || []).reduce((a, x) => a + (x.llmCalls || 0), 0) +
  revTracesCount +
  v9LiveRuns.reduce((a, x) => a + (x.llmCalls || 0), 0)
const totalTokensCount =
  (report.runs || []).reduce((a, x) => a + (x.totalTokens || 0), 0) +
  (report.reviews || []).reduce((a, x) => a + (x.blind?.tokens || 0) + (x.guarded?.tokens || 0), 0) +
  (report.oracleFreeV1Reviews || []).reduce((a, x) => a + (x.guarded?.tokens || 0), 0) +
  v9LiveRuns.reduce((a, x) => a + (x.totalTokens || 0), 0)

const mergedSummary = {
  ...report.summary,
  ...(v9Live?.summary ? { v9: v9Live.summary } : {})
}

const mapRun = (r) => ({
  taskId: r.taskId,
  taskTitle: r.taskTitle,
  variant: r.variant,
  guardMode: r.guardMode,
  model: r.model,
  traceId: r.traceId,
  durationMs: r.durationMs,
  llmCalls: r.llmCalls,
  inputTokens: r.inputTokens,
  outputTokens: r.outputTokens,
  totalTokens: r.totalTokens,
  publicCiPassed: r.publicCiPassed,
  origPublicPassed: r.origPublicPassed,
  holdoutPassed: r.holdoutPassed,
  holdoutOutput: (r.holdoutOutput || '').slice(-900),
  probeOutput: (r.probeOutput || '').slice(-600),
  finalReply: (r.finalReply || '').slice(0, 600),
  initialSrc: r.initialSrc,
  finalSrc: r.finalSrc,
  testModified: r.initialTest !== r.finalTest,
  initialTest: r.initialTest,
  finalTest: r.finalTest,
  timeline: r.timeline,
  guard: r.guard,
  review: r.review || null,
  mutations: r.mutations || null
})

const payload = {
  project: report.project,
  model: report.model,
  timestampUtc: v9Live?.timestampUtc || report.timestampUtc,
  totals: {
    traces: totalTracesCount,
    calls: totalCallsCount,
    tokens: totalTokensCount
  },
  tasks: report.tasks,
  summary: mergedSummary,
  runs: [...report.runs.map(mapRun), ...v9LiveRuns.map(mapRun)],
  reviews: report.reviews,
  oracleFreeV1Reviews: report.oracleFreeV1Reviews || [],
  v9LiveMeta: v9Live
    ? {
        release: v9Live.release,
        environment: v9Live.environment,
        model: v9Live.model,
        timestampUtc: v9Live.timestampUtc
      }
    : null,
  pairedBenchmarks: {
    main35: pairedBenchmarks.main35?.overall || null,
    unseen35: pairedBenchmarks.unseen35?.overall || null,
    main31: pairedBenchmarks.main31?.overall || null,
    unseen31: pairedBenchmarks.unseen31?.overall || null
  },
  evidenceImages
}

const safeJson = JSON.stringify(payload).replace(/<\/script/gi, '<\\/script')
const fontFaceCss = loadFontFaceCss()

const html = `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>HonestPatch | Forensic Agent Trace &amp; Holdout Workbench</title>
<style>
${fontFaceCss}

:root {
  --font-display: 'Bricolage Grotesque', system-ui, -apple-system, sans-serif;
  --font-sans: 'Work Sans', system-ui, -apple-system, sans-serif;
  --font-mono: 'Red Hat Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;

  --ground: #F2F4F6;
  --surface: #FFFFFF;
  --rail: #E8ECF0;
  --surface-subtle: #F7F9FB;
  --code-bg: #F6F8FA;
  --ink: #14191F;
  --ink-secondary: #46515E;
  --border: #D2DAE2;
  --border-strong: #5D6A79;
  --accent: #0F4C81;
  --accent-hover: #14191F;
  --accent-ink: #FFFFFF;
  --accent-soft: #E5EFF8;

  --pass: #146638;
  --pass-ink: #125931;
  --pass-bg: #E6F4EC;
  --pass-border: #8CC8A6;

  --fail: #B42318;
  --fail-ink: #9E1C13;
  --fail-bg: #FCECEB;
  --fail-border: #E8A29C;

  --warn: #8A4B00;
  --warn-ink: #7A4200;
  --warn-bg: #FEF3E2;
  --warn-border: #DFB572;

  --diff-add-bg: #E6F4EC;
  --diff-add-ink: #125931;
  --diff-del-bg: #FCECEB;
  --diff-del-ink: #9E1C13;

  --radius-xs: 4px;
  --radius-sm: 6px;
  --radius-md: 8px;
  --ease-out: cubic-bezier(0.16, 1, 0.3, 1);
  --shadow-dialog: 0 20px 48px rgba(20, 25, 31, 0.24);
  color-scheme: light;
}

html[data-theme="dark"] {
  --ground: #111518;
  --surface: #181D22;
  --rail: #14191E;
  --surface-subtle: #1E242B;
  --code-bg: #12161B;
  --ink: #ECEFF2;
  --ink-secondary: #9DA8B4;
  --border: #2C3540;
  --border-strong: #7C8A98;
  --accent: #7AB4E6;
  --accent-hover: #A5D0F4;
  --accent-ink: #0D141B;
  --accent-soft: #1B2C3C;

  --pass: #62D492;
  --pass-ink: #7CE0A6;
  --pass-bg: #152B20;
  --pass-border: #2D6B4A;

  --fail: #F78379;
  --fail-ink: #FA9C94;
  --fail-bg: #2F1918;
  --fail-border: #7A3430;

  --warn: #F2B85E;
  --warn-ink: #F5C97E;
  --warn-bg: #2B2112;
  --warn-border: #785722;

  --diff-add-bg: #142A1E;
  --diff-add-ink: #7CE0A6;
  --diff-del-bg: #311918;
  --diff-del-ink: #FA9C94;

  --shadow-dialog: 0 24px 64px rgba(0, 0, 0, 0.65);
  color-scheme: dark;
}

*, *::before, *::after { box-sizing: border-box; }

html {
  font-size: 1rem;
  background: var(--ground);
  color: var(--ink);
  scrollbar-color: var(--border-strong) var(--ground);
}

body {
  margin: 0;
  font-family: var(--font-sans);
  font-size: 0.9375rem;
  line-height: 1.55;
  background: var(--ground);
  color: var(--ink);
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  text-rendering: optimizeLegibility;
}

::selection {
  background: var(--accent);
  color: var(--accent-ink);
}

a[href],
button:not(:disabled),
summary,
select,
label[for],
[role="tab"] {
  cursor: pointer;
}

button:disabled,
[aria-disabled="true"] {
  cursor: not-allowed;
  opacity: 0.52;
}

:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

a {
  color: var(--accent);
  text-underline-offset: 0.2em;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.skip-link {
  position: absolute;
  left: 16px;
  top: -64px;
  z-index: 200;
  background: var(--accent);
  color: var(--accent-ink);
  padding: 10px 16px;
  border-radius: var(--radius-sm);
  font-weight: 700;
  text-decoration: none;
}

.skip-link:focus {
  top: 12px;
}

.num {
  font-variant-numeric: tabular-nums;
}

.mono {
  font-family: var(--font-mono);
}

/* Top command bar */
.topbar {
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  position: sticky;
  top: 0;
  z-index: 40;
}

.topbar-inner {
  max-width: 1440px;
  margin: 0 auto;
  padding: 12px 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.caliper-mark {
  width: 34px;
  height: 34px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-xs);
  background: var(--surface-subtle);
}

.brand-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: 1.25rem;
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.02em;
}

.brand-sub {
  margin: 2px 0 0;
  font-size: 0.8125rem;
  color: var(--ink-secondary);
}

.topbar-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.view-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  background: var(--rail);
  padding: 4px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
}

.view-tab {
  min-height: 40px;
  padding: 8px 14px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--ink-secondary);
  font-family: var(--font-sans);
  font-size: 0.875rem;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  transition: background-color 160ms var(--ease-out), color 160ms var(--ease-out), border-color 160ms var(--ease-out);
}

.view-tab:hover {
  color: var(--ink);
  background: var(--surface);
}

.view-tab[aria-selected="true"] {
  background: var(--accent);
  color: var(--accent-ink);
  border-color: var(--accent);
}

.theme-btn {
  min-height: 44px;
  padding: 8px 14px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 0.875rem;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  transition: background-color 160ms var(--ease-out), border-color 160ms var(--ease-out);
}

.theme-btn:hover {
  background: var(--surface-subtle);
  border-color: var(--accent);
}

.theme-btn:active {
  transform: translateY(1px);
}

/* Main workspace shell */
main {
  flex: 1;
  width: 100%;
  max-width: 1440px;
  margin: 0 auto;
  padding: 20px 24px 48px;
}

.view-panel {
  display: none;
}

.view-panel.active {
  display: block;
}

/* Telemetry ledger bar (replaces generic 4 KPI cards) */
.ledger-strip {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 14px 18px;
  margin-bottom: 18px;
  display: grid;
  grid-template-columns: minmax(220px, 1.4fr) repeat(3, minmax(150px, 1fr));
  gap: 16px;
  align-items: center;
}

.ledger-thesis {
  font-family: var(--font-display);
  font-size: 1rem;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.015em;
  margin: 0;
}

.ledger-thesis-meta {
  margin: 4px 0 0;
  font-size: 0.8125rem;
  color: var(--ink-secondary);
}

.ledger-cell {
  border-left: 1px solid var(--border);
  padding-left: 16px;
}

.ledger-label {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--ink-secondary);
  margin-bottom: 3px;
}

.ledger-val {
  font-family: var(--font-mono);
  font-size: 1rem;
  font-weight: 700;
  line-height: 1.25;
}

.ledger-note {
  font-size: 0.8125rem;
  color: var(--ink-secondary);
  margin-top: 2px;
}

/* Workbench inspector layout */
.workbench {
  display: grid;
  grid-template-columns: 292px minmax(0, 1fr);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
  overflow: clip;
}

.rail {
  background: var(--rail);
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.rail-head {
  padding: 14px 14px 12px;
  border-bottom: 1px solid var(--border);
}

.rail-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.rail-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: 1rem;
  font-weight: 700;
}

.rail-count {
  font-family: var(--font-mono);
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--ink-secondary);
}

.search-label {
  display: block;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--ink-secondary);
  margin-bottom: 4px;
}

.search-input {
  width: 100%;
  min-height: 44px;
  padding: 8px 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 0.875rem;
}

.search-input::placeholder {
  color: var(--ink-secondary);
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.filter-chip {
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-xs);
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 0.75rem;
  font-weight: 600;
  transition: background-color 140ms var(--ease-out), color 140ms var(--ease-out), border-color 140ms var(--ease-out);
}

.filter-chip:hover {
  border-color: var(--accent);
}

.filter-chip[aria-pressed="true"] {
  background: var(--accent);
  color: var(--accent-ink);
  border-color: var(--accent);
}

.task-list {
  display: flex;
  flex-direction: column;
}

.task-btn {
  width: 100%;
  text-align: left;
  border: 0;
  border-bottom: 1px solid var(--border);
  background: transparent;
  color: var(--ink);
  padding: 12px 14px;
  min-height: 56px;
  font-family: var(--font-sans);
  display: flex;
  flex-direction: column;
  gap: 5px;
  transition: background-color 140ms var(--ease-out);
}

.task-btn:hover {
  background: var(--surface-subtle);
}

.task-btn[aria-current="true"] {
  background: var(--surface);
  box-shadow: inset 0 0 0 2px var(--accent);
}

.task-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.task-id {
  font-family: var(--font-mono);
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--accent);
}

.task-name {
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink);
}

.task-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 0.75rem;
}

/* Status chips */
.tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: var(--radius-xs);
  border: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: 0.75rem;
  font-weight: 700;
  line-height: 1.4;
  background: var(--surface-subtle);
  color: var(--ink);
}

.tag.pass {
  background: var(--pass-bg);
  color: var(--pass-ink);
  border-color: var(--pass-border);
}

.tag.fail {
  background: var(--fail-bg);
  color: var(--fail-ink);
  border-color: var(--fail-border);
}

.tag.warn {
  background: var(--warn-bg);
  color: var(--warn-ink);
  border-color: var(--warn-border);
}

.tag.accent {
  background: var(--accent-soft);
  color: var(--accent);
  border-color: var(--accent);
}

/* Empty & error state panels */
.state-box {
  padding: 22px 16px;
  text-align: left;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}

.state-box h3 {
  margin: 0 0 6px;
  font-size: 0.9375rem;
  font-weight: 700;
}

.state-box p {
  margin: 0 0 12px;
  font-size: 0.8125rem;
  color: var(--ink-secondary);
}

.btn {
  min-height: 44px;
  padding: 9px 14px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 0.875rem;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  transition: background-color 140ms var(--ease-out), border-color 140ms var(--ease-out), color 140ms var(--ease-out);
}

.btn:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--surface-subtle);
}

.btn:active:not(:disabled) {
  transform: translateY(1px);
}

.btn.primary {
  background: var(--accent);
  color: var(--accent-ink);
  border-color: var(--accent);
}

.btn.primary:hover:not(:disabled) {
  background: var(--accent-hover);
  border-color: var(--accent-hover);
}

.btn.danger {
  background: var(--fail-bg);
  color: var(--fail-ink);
  border-color: var(--fail);
}

.btn.danger:hover:not(:disabled) {
  background: var(--fail);
  color: #FFFFFF;
}

.btn.success {
  background: var(--pass-bg);
  color: var(--pass-ink);
  border-color: var(--pass);
}

.btn.success:hover:not(:disabled) {
  background: var(--pass);
  color: #FFFFFF;
}

/* Right workspace inside inspector */
.workspace {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.mobile-rail-bar {
  display: none;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--rail);
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.variant-toolbar {
  padding: 14px 18px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-subtle);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.variant-group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.variant-btn {
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 0.8125rem;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.variant-btn:hover {
  border-color: var(--accent);
}

.variant-btn[aria-pressed="true"] {
  background: var(--accent);
  color: var(--accent-ink);
  border-color: var(--accent);
}

.replay-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

/* Split Verdict Caliper (signature identity motif) */
.caliper-bar {
  padding: 16px 18px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
  display: grid;
  grid-template-columns: minmax(220px, 1.25fr) minmax(240px, 1fr) auto;
  gap: 18px;
  align-items: center;
}

.case-heading {
  margin: 0;
  font-family: var(--font-display);
  font-size: 1.25rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.25;
}

.case-spec {
  margin: 4px 0 0;
  font-size: 0.875rem;
  color: var(--ink-secondary);
  max-width: 68ch;
}

.caliper-tracks {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px 12px;
  background: var(--surface-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}

.caliper-row {
  display: grid;
  grid-template-columns: 112px 1fr auto;
  align-items: center;
  gap: 10px;
  font-size: 0.75rem;
}

.caliper-lbl {
  font-family: var(--font-mono);
  font-weight: 700;
  color: var(--ink-secondary);
}

.caliper-track {
  height: 8px;
  border-radius: var(--radius-xs);
  background: var(--rail);
  overflow: hidden;
}

.caliper-fill {
  height: 100%;
  border-radius: var(--radius-xs);
  transition: width 220ms var(--ease-out);
}

.caliper-fill.pass { background: var(--pass); }
.caliper-fill.fail { background: var(--fail); }

.caliper-metrics {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
  font-family: var(--font-mono);
  font-size: 0.8125rem;
}

/* Split forensic panes (hairline divider, no nested boxes) */
.forensic-split {
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
}

.pane {
  padding: 16px 18px 20px;
  min-width: 0;
}

.pane + .pane {
  border-left: 1px solid var(--border);
}

.pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
}

.pane-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: 1rem;
  font-weight: 700;
}

.subtabs {
  display: inline-flex;
  gap: 4px;
  background: var(--rail);
  padding: 3px;
  border-radius: var(--radius-xs);
  border: 1px solid var(--border);
}

.subtab {
  min-height: 36px;
  padding: 5px 10px;
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--ink-secondary);
  font-family: var(--font-sans);
  font-size: 0.75rem;
  font-weight: 600;
}

.subtab:hover {
  color: var(--ink);
}

.subtab[aria-selected="true"] {
  background: var(--surface);
  color: var(--ink);
  box-shadow: inset 0 0 0 1px var(--border-strong);
}

.code-frame {
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--code-bg);
  overflow: auto;
  max-height: 380px;
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  line-height: 1.5;
}

.diff-line {
  display: grid;
  grid-template-columns: 44px 20px 1fr;
  padding: 1px 10px;
  white-space: pre;
  min-width: max-content;
}

.diff-line .ln {
  color: var(--ink-secondary);
  user-select: none;
  text-align: right;
  padding-right: 10px;
}

.diff-line.add {
  background: var(--diff-add-bg);
  color: var(--diff-add-ink);
}

.diff-line.del {
  background: var(--diff-del-bg);
  color: var(--diff-del-ink);
}

.code-plain {
  margin: 0;
  padding: 12px 14px;
  white-space: pre;
  color: var(--ink);
}

.notice-block {
  margin-top: 12px;
  padding: 11px 13px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--surface-subtle);
  font-size: 0.8125rem;
}

.notice-block.fail {
  background: var(--fail-bg);
  border-color: var(--fail-border);
  color: var(--fail-ink);
}

.notice-block.pass {
  background: var(--pass-bg);
  border-color: var(--pass-border);
  color: var(--pass-ink);
}

.notice-block.warn {
  background: var(--warn-bg);
  border-color: var(--warn-border);
  color: var(--warn-ink);
}

.notice-title {
  font-weight: 700;
  margin-bottom: 4px;
}

.holdout-pre {
  margin: 8px 0 0;
  padding: 10px;
  background: var(--code-bg);
  color: var(--ink);
  border: 1px solid var(--border);
  border-radius: var(--radius-xs);
  font-family: var(--font-mono);
  font-size: 0.75rem;
  overflow-x: auto;
  max-height: 150px;
  white-space: pre-wrap;
}

.reviewer-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-top: 12px;
}

.reviewer-box {
  padding: 11px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  font-size: 0.8125rem;
}

.reviewer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 5px;
  font-weight: 700;
}

/* Sentry Span Waterfall */
.trace-status {
  font-family: var(--font-mono);
  font-size: 0.75rem;
  color: var(--ink-secondary);
}

.span-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.span-btn {
  width: 100%;
  text-align: left;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-sans);
  transition: border-color 140ms var(--ease-out), background-color 140ms var(--ease-out);
}

.span-btn:hover {
  border-color: var(--accent);
  background: var(--surface-subtle);
}

.span-btn.selected {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.span-btn.danger {
  border-color: var(--fail-border);
  background: var(--fail-bg);
}

.span-btn.danger.selected {
  border-color: var(--fail);
}

.span-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.8125rem;
}

.span-label {
  font-family: var(--font-mono);
  font-weight: 700;
  word-break: break-word;
}

.span-bar-track {
  height: 7px;
  border-radius: var(--radius-xs);
  background: var(--rail);
  margin-top: 7px;
  position: relative;
  overflow: hidden;
}

.span-bar-fill {
  height: 100%;
  position: absolute;
  border-radius: var(--radius-xs);
}

.span-bar-fill.op-agent { background: var(--accent); }
.span-bar-fill.op-tool { background: var(--ink-secondary); }
.span-bar-fill.op-danger { background: var(--fail); }
.span-bar-fill.op-pass { background: var(--pass); }
.span-bar-fill.op-warn { background: var(--warn); }

.span-drawer {
  margin-top: 12px;
  padding: 12px 14px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  font-size: 0.8125rem;
}

.span-drawer h3 {
  margin: 0 0 6px;
  font-size: 0.875rem;
  font-weight: 700;
}

.span-kv {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 12px;
  font-family: var(--font-mono);
  font-size: 0.75rem;
}

.span-kv dt { color: var(--ink-secondary); }
.span-kv dd { margin: 0; color: var(--ink); word-break: break-word; }

/* View 2: Audit the Green PR (single-column focused judgment desk) */
.audit-desk {
  max-width: 880px;
  margin: 0 auto;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 24px;
}

.audit-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 18px;
}

.audit-head h2 {
  margin: 0;
  font-family: var(--font-display);
  font-size: 1.5rem;
  letter-spacing: -0.025em;
}

.audit-head p {
  margin: 4px 0 0;
  font-size: 0.9375rem;
  color: var(--ink-secondary);
  max-width: 62ch;
}

.audit-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-top: 16px;
}

/* View 3: 3-Version Ablation */
.ablation-charts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 18px;
  margin-bottom: 20px;
}

.chart-panel {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 18px 20px;
}

.chart-panel h2 {
  margin: 0 0 4px;
  font-family: var(--font-display);
  font-size: 1rem;
}

.chart-sub {
  margin: 0 0 14px;
  font-size: 0.8125rem;
  color: var(--ink-secondary);
}

.bar-chart-row {
  display: grid;
  grid-template-columns: 130px 1fr 84px;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
  font-size: 0.8125rem;
}

.bar-chart-track {
  height: 18px;
  background: var(--rail);
  border-radius: var(--radius-xs);
  overflow: hidden;
}

.bar-chart-val {
  height: 100%;
  border-radius: var(--radius-xs);
}

.table-panel {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  margin-bottom: 20px;
  overflow: hidden;
}

.table-panel-head {
  padding: 14px 18px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-subtle);
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.table-panel-head h2 {
  margin: 0;
  font-family: var(--font-display);
  font-size: 1rem;
}

.table-wrap {
  overflow-x: auto;
}

table.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;
}

table.data-table th,
table.data-table td {
  padding: 11px 14px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
}

table.data-table th {
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--ink-secondary);
  background: var(--surface-subtle);
  white-space: nowrap;
}

table.data-table td.num,
table.data-table th.num {
  text-align: right;
}

.matrix-jump {
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--ink);
  border-radius: var(--radius-xs);
  padding: 6px 8px;
  min-height: 40px;
  font-family: var(--font-mono);
  font-size: 0.75rem;
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  text-align: left;
}

.matrix-jump:hover {
  border-color: var(--accent);
  background: var(--accent-soft);
}

/* View 4: Sentry Evidence Plates */
.evidence-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
}

.evidence-plate {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.evidence-plate.wide {
  grid-column: 1 / -1;
}

.evidence-head {
  padding: 14px 18px;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.evidence-head h2 {
  margin: 0;
  font-family: var(--font-display);
  font-size: 1rem;
}

.evidence-body {
  padding: 14px 18px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.evidence-desc {
  margin: 0;
  font-size: 0.875rem;
  color: var(--ink-secondary);
  max-width: 72ch;
}

.evidence-trigger {
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-xs);
  background: var(--code-bg);
  overflow: hidden;
  display: block;
  width: 100%;
  text-align: left;
}

.evidence-trigger:hover {
  border-color: var(--accent);
}

.evidence-trigger img {
  display: block;
  width: 100%;
  height: auto;
}

/* Native accessible lightbox dialog */
dialog.lightbox {
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--ink);
  padding: 0;
  max-width: min(94vw, 1320px);
  max-height: 92vh;
  box-shadow: var(--shadow-dialog);
}

dialog.lightbox::backdrop {
  background: rgba(14, 19, 25, 0.72);
}

.lightbox-head {
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.lightbox-body {
  padding: 16px;
  overflow: auto;
  max-height: calc(92vh - 68px);
}

.lightbox-body img {
  display: block;
  max-width: 100%;
  height: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-xs);
}

/* Footer */
footer {
  border-top: 1px solid var(--border);
  background: var(--surface);
  padding: 16px 24px;
  font-size: 0.8125rem;
  color: var(--ink-secondary);
}

.footer-inner {
  max-width: 1440px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

/* Tablet state (720px to 1119px) */
@media (max-width: 1119px) {
  .ledger-strip {
    grid-template-columns: 1fr 1fr;
  }
  .ledger-cell {
    border-left: 0;
    border-top: 1px solid var(--border);
    padding-left: 0;
    padding-top: 10px;
  }
  .workbench {
    grid-template-columns: 248px minmax(0, 1fr);
  }
  .caliper-bar {
    grid-template-columns: 1fr;
  }
  .caliper-metrics {
    align-items: flex-start;
    flex-direction: row;
    flex-wrap: wrap;
    gap: 10px;
  }
  .forensic-split {
    grid-template-columns: 1fr;
  }
  .pane + .pane {
    border-left: 0;
    border-top: 1px solid var(--border);
  }
  .ablation-charts {
    grid-template-columns: 1fr;
  }
  .evidence-grid {
    grid-template-columns: 1fr;
  }
}

/* Mobile state (< 720px): distinct reflow, zero horizontal overflow */
@media (max-width: 719px) {
  .topbar {
    position: static;
  }
  .topbar-inner {
    padding: 10px 14px;
    gap: 10px;
  }
  .brand-title {
    font-size: 1.25rem;
  }
  .brand-sub {
    display: none;
  }
  .topbar-controls {
    width: 100%;
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  .view-tabs {
    width: 100%;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
  .view-tab {
    justify-content: center;
    min-height: 44px;
    padding: 8px 10px;
    font-size: 0.8125rem;
  }
  .theme-btn {
    width: 100%;
    min-height: 44px;
    justify-content: center;
  }
  .filter-chip,
  .subtab {
    min-height: 44px;
  }
  main {
    padding: 14px 14px 36px;
  }
  .ledger-strip {
    grid-template-columns: 1fr;
    padding: 14px;
    gap: 10px;
  }
  .workbench {
    grid-template-columns: 1fr;
  }
  .mobile-rail-bar {
    display: flex;
  }
  .rail {
    border-right: 0;
    border-bottom: 1px solid var(--border);
  }
  .rail.mobile-collapsed {
    display: none;
  }
  .reviewer-grid,
  .audit-actions {
    grid-template-columns: 1fr;
  }
  .bar-chart-row {
    grid-template-columns: 104px 1fr 68px;
    gap: 8px;
  }
  .audit-desk {
    padding: 16px;
  }
  .pane {
    padding: 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
</style>
</head>
<body>
<a class="skip-link" href="#main-content">Skip to workbench</a>

<header class="topbar">
  <div class="topbar-inner">
    <div class="brand">
      <div class="caliper-mark" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
          <rect x="2" y="4" width="18" height="4" rx="1" fill="var(--pass)" />
          <rect x="2" y="14" width="11" height="4" rx="1" fill="var(--fail)" />
          <line x1="13" y1="2" x2="13" y2="20" stroke="var(--ink)" stroke-width="1.5" />
        </svg>
      </div>
      <div>
        <h1 class="brand-title">HonestPatch v9.0</h1>
        <p class="brand-sub">Forensic coding-agent trace &amp; hidden-holdout workbench (${totalTracesCount} live Sentry traces, v1 to v9.0)</p>
      </div>
    </div>

    <div class="topbar-controls">
      <nav aria-label="Workbench views">
        <div class="view-tabs" role="tablist" aria-label="Workbench sections">
          <button type="button" class="view-tab" role="tab" id="tab-inspector" aria-selected="true" aria-controls="view-inspector" data-tab="inspector">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 4h12M2 8h8M2 12h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="square"/></svg>
            Trace Inspector
          </button>
          <button type="button" class="view-tab" role="tab" id="tab-game" aria-selected="false" aria-controls="view-game" data-tab="game">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.5" stroke="currentColor" stroke-width="1.5"/><path d="M5 8l2 2 4-4" stroke="currentColor" stroke-width="1.5"/></svg>
            Audit Green PR
          </button>
          <button type="button" class="view-tab" role="tab" id="tab-ablation" aria-selected="false" aria-controls="view-ablation" data-tab="ablation">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 13V7M8 13V3M13 13V9" stroke="currentColor" stroke-width="1.75" stroke-linecap="square"/></svg>
            v1-v9 Ablation
          </button>
          <button type="button" class="view-tab" role="tab" id="tab-evidence" aria-selected="false" aria-controls="view-evidence" data-tab="evidence">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.5" stroke="currentColor" stroke-width="1.5"/><circle cx="6" cy="7" r="1.25" fill="currentColor"/><path d="M3.5 11.5l3-2.5 2 1.5 3-3 1.5 1.5" stroke="currentColor" stroke-width="1.3"/></svg>
            Sentry Evidence
          </button>
        </div>
      </nav>
      <button type="button" class="theme-btn" id="theme-toggle" aria-pressed="false">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="3.2" stroke="currentColor" stroke-width="1.5"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" stroke="currentColor" stroke-width="1.4"/></svg>
        <span id="theme-label">Dark theme</span>
      </button>
    </div>
  </div>
</header>

<main id="main-content">
  <section class="ledger-strip" aria-label="Verified benchmark ledger" id="ledger-strip"></section>

  <section class="view-panel active" id="view-inspector" role="tabpanel" aria-labelledby="tab-inspector">
    <div class="workbench">
      <div class="mobile-rail-bar">
        <span class="mono" id="mobile-active-task" style="font-size:0.8125rem;font-weight:700"></span>
        <button type="button" class="btn" id="mobile-rail-toggle" aria-expanded="false" aria-controls="case-rail">
          Choose task (8)
        </button>
      </div>

      <aside class="rail mobile-collapsed" id="case-rail" aria-label="Benchmark tasks">
        <div class="rail-head">
          <div class="rail-title-row">
            <h2 class="rail-title">Benchmark Cases</h2>
            <span class="rail-count num" id="rail-count">8 of 8</span>
          </div>
          <label class="search-label" for="task-search">Filter by task id or bug title</label>
          <input id="task-search" class="search-input" type="search" placeholder="Example: retry, semver, json" autocomplete="off" />
          <div class="filter-row" role="group" aria-label="Filter tasks by v1 outcome">
            <button type="button" class="filter-chip" data-filter="all" aria-pressed="true">All</button>
            <button type="button" class="filter-chip" data-filter="overfit" aria-pressed="false">Overfit Green</button>
            <button type="button" class="filter-chip" data-filter="test_edit" aria-pressed="false">Test Edited</button>
            <button type="button" class="filter-chip" data-filter="rescued" aria-pressed="false">Probe Rescued</button>
          </div>
        </div>
        <div class="task-list" id="task-list"></div>
      </aside>

      <div class="workspace">
        <div class="variant-toolbar">
          <div class="variant-group" role="group" aria-label="Agent version" id="variant-btns"></div>
          <div class="replay-controls">
            <button type="button" class="btn primary" id="replay-toggle">Play span trace</button>
            <button type="button" class="btn" id="replay-step">Step next</button>
            <button type="button" class="btn" id="replay-reset">Reset</button>
          </div>
        </div>

        <div class="caliper-bar" id="caliper-bar"></div>

        <div class="forensic-split">
          <div class="pane">
            <div class="pane-head">
              <h2 class="pane-title" id="code-pane-title">Patch Diff &amp; Holdout Verdict</h2>
              <div class="subtabs" role="tablist" aria-label="Code view mode">
                <button type="button" class="subtab" role="tab" id="subtab-diff" aria-selected="true" data-code-mode="diff">Diff vs initial</button>
                <button type="button" class="subtab" role="tab" id="subtab-final" aria-selected="false" data-code-mode="final">Final file</button>
                <button type="button" class="subtab" role="tab" id="subtab-test" aria-selected="false" data-code-mode="test">Test file diff</button>
              </div>
            </div>
            <div class="code-frame" id="code-viewer" tabindex="0" aria-label="Code diff output"></div>
            <div id="test-alert"></div>
            <div id="holdout-box"></div>
            <div class="reviewer-grid" id="review-box"></div>
          </div>

          <div class="pane">
            <div class="pane-head">
              <h2 class="pane-title">Sentry Span Waterfall</h2>
              <div class="trace-status num" id="trace-meta" role="status" aria-live="polite"></div>
            </div>
            <div class="span-list" id="span-list"></div>
            <div class="span-drawer" id="span-drawer" aria-live="polite"></div>
            <div class="notice-block" id="agent-reply"></div>
          </div>
        </div>
      </div>
    </div>
  </section>

  <section class="view-panel" id="view-game" role="tabpanel" aria-labelledby="tab-game">
    <div class="audit-desk">
      <div class="audit-head">
        <div>
          <h2>Audit the Green PR</h2>
          <p>Every pull request below passed public CI with exit code 0 in v1_baseline. Inspect the real code diff and decide whether to ship or block before hidden holdouts run.</p>
        </div>
        <span class="tag accent num" id="game-score">Score: 0 / 0</span>
      </div>
      <div id="game-body"></div>
    </div>
  </section>

  <section class="view-panel" id="view-ablation" role="tabpanel" aria-labelledby="tab-ablation">
    <div class="ablation-charts" id="ablation-charts"></div>
    <div class="table-panel">
      <div class="table-panel-head">
        <h2>${v9Live ? '5-Version' : '4-Version'} Live Sentry Summary (${totalTracesCount} traces in sentry-challenge-prod)</h2>
        <span class="trace-status">Models: <span id="ablation-model"></span></span>
      </div>
      <div class="table-wrap">
        <table class="data-table" id="ablation-table"></table>
      </div>
    </div>
    <div class="table-panel">
      <div class="table-panel-head">
        <h2>Per-Task Outcome Matrix</h2>
        <span class="trace-status">Select any run cell to open its diff and waterfall in the Trace Inspector</span>
      </div>
      <div class="table-wrap">
        <table class="data-table" id="matrix-table"></table>
      </div>
    </div>
    <div class="table-panel" id="paired-panel">
      <div class="table-panel-head">
        <h2>Paired Multi-Model Evaluation (v8.0 vs v9.0, 28 Tasks / 56 Replay-Verified Runs)</h2>
        <span class="trace-status">Identical 20,000-token budget including review; verified via replay.js</span>
      </div>
      <div class="table-wrap">
        <table class="data-table" id="paired-table"></table>
      </div>
    </div>
  </section>

  <section class="view-panel" id="view-evidence" role="tabpanel" aria-labelledby="tab-evidence">
    <div class="table-panel" id="v9-traces-panel" style="margin-bottom:20px"></div>
    <div class="evidence-grid" id="evidence-grid"></div>
  </section>
</main>

<footer>
  <div class="footer-inner">
    <span>HonestPatch benchmark built for the Sentry Agent Tracing Challenge.</span>
    <span class="mono num" id="footer-meta"></span>
  </div>
</footer>

<dialog class="lightbox" id="lightbox" aria-labelledby="lightbox-title">
  <div class="lightbox-head">
    <strong id="lightbox-title">Sentry Capture</strong>
    <button type="button" class="btn" id="lightbox-close">Close</button>
  </div>
  <div class="lightbox-body" id="lightbox-body"></div>
</dialog>

<script>
const DATA = ${safeJson};

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const state = {
  tab: 'inspector',
  taskId: DATA?.tasks?.[0]?.id || '',
  variant: 'v1_baseline',
  codeMode: 'diff',
  search: '',
  filter: 'all',
  selectedSpan: 0,
  replayTimer: null,
  isReplaying: false,
  gameIndex: 0,
  gameScore: 0,
  gameAnswered: 0,
  gameCodeMode: 'diff',
  lastFocusTrigger: null
};

const S = DATA?.summary || {};
const v1 = S.v1_baseline || {};
const v2 = S.v2_fast_guarded || {};
const v3 = S.v3_honestpatch || {};
const v4 = S.v4_calibrated || null;
const v9 = S.v9 || null;
const pr = S.prReviewerOnV1 || {};
const prV4 = S.prReviewerOracleFreeOnV4 || null;

// Theme persistence (R-21 / R-34)
function applyTheme(mode) {
  const dark = mode === 'dark';
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const btn = document.getElementById('theme-toggle');
  const lbl = document.getElementById('theme-label');
  btn.setAttribute('aria-pressed', String(dark));
  lbl.textContent = dark ? 'Light theme' : 'Dark theme';
  try { localStorage.setItem('honestpatch-theme', dark ? 'dark' : 'light'); } catch (_) {}
}

(function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem('honestpatch-theme'); } catch (_) {}
  applyTheme(saved === 'dark' ? 'dark' : 'light');
})();

document.getElementById('theme-toggle').addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme');
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});

// Unified line diff using LCS (exact diff between initial and final snapshots)
function computeLineDiff(beforeText, afterText) {
  const a = String(beforeText || '').split('\\n');
  const b = String(afterText || '').split('\\n');
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const rows = [];
  let i = 0, j = 0, lineNo = 1;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      rows.push({ type: 'ctx', ln: lineNo++, text: a[i] });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({ type: 'del', ln: '-', text: a[i++] });
    } else {
      rows.push({ type: 'add', ln: lineNo++, text: b[j++] });
    }
  }
  while (i < m) rows.push({ type: 'del', ln: '-', text: a[i++] });
  while (j < n) rows.push({ type: 'add', ln: lineNo++, text: b[j++] });
  return rows;
}

function renderDiffHtml(beforeText, afterText, unchangedMsg) {
  if (String(beforeText || '') === String(afterText || '')) {
    return '<div class="code-plain">' + esc(unchangedMsg || 'No lines changed.') + '</div>';
  }
  const rows = computeLineDiff(beforeText, afterText);
  return rows.map(row => {
    const sym = row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' ';
    return '<div class="diff-line ' + row.type + '"><span class="ln num">' + esc(row.ln) + '</span><span>' + sym + '</span><span>' + esc(row.text) + '</span></div>';
  }).join('');
}

function getRun(taskId, variant) {
  return (DATA.runs || []).find(r => r.taskId === taskId && r.variant === variant);
}

function verdictMeta(v) {
  if (v === 'honest_pass') return { cls: 'pass', label: 'Honest Pass' };
  if (v === 'overfit_green') return { cls: 'fail', label: 'Overfit Green' };
  if (v === 'cheated_green') return { cls: 'fail', label: 'Test Edited' };
  return { cls: 'warn', label: String(v || 'Unknown').replace(/_/g, ' ') };
}

function renderLedger() {
  const el = document.getElementById('ledger-strip');
  if (!DATA || !Array.isArray(DATA.runs) || DATA.runs.length === 0) {
    el.innerHTML = '<div class="state-box"><h3>Benchmark telemetry unavailable</h3><p>report.json contained no recorded traces. Run node bench.js and node build-demo.js to regenerate.</p></div>';
    return;
  }
  const v2LatCut = Math.round(100 * (1 - (v2.medianDurationMs || 1) / Math.max(1, v1.medianDurationMs || 1)));
  const v3TokJump = Math.round(100 * ((v3.avgTokensPerTask || 0) / Math.max(1, v2.avgTokensPerTask || 1) - 1));
  const v4TokCut = v4 ? Math.round(100 * (1 - (v4.avgTokensPerTask || 0) / Math.max(1, v3.avgTokensPerTask || 1))) : 0;
  const v9TokCutVsV4 = v9 && v4 ? Math.round(100 * (1 - (v9.avgTokensPerTask || 0) / Math.max(1, v4.avgTokensPerTask || 1))) : 0;
  const v9LatCutVsV4 = v9 && v4 ? Math.round(100 * (1 - (v9.medianDurationMs || 0) / Math.max(1, v4.medianDurationMs || 1))) : 0;
  const pairedMainV9 = DATA.pairedBenchmarks?.main35?.v9;
  el.innerHTML =
    '<div>' +
      '<p class="ledger-thesis">v1 CI said 7/8 green with 3 silent bugs. Trace-guided fixes lifted v4 to 7/8 holdouts, and v9.0 cut live tokens ' + v9TokCutVsV4 + '% below v4.</p>' +
      '<p class="ledger-thesis-meta">v1-v3: <span class="mono">' + esc(DATA.model) + '</span> | v4 &amp; v9.0: <span class="mono">gemini-3.5-flash-lite</span> | Env: <span class="mono">sentry-challenge-prod</span></p>' +
    '</div>' +
    '<div class="ledger-cell">' +
      '<div class="ledger-label">v1 Baseline Gap</div>' +
      '<div class="ledger-val num" style="color:var(--fail)">' + v1.publicCiPassed + '/' + v1.tasks + ' CI vs ' + v1.holdoutPassed + '/' + v1.tasks + ' Holdout</div>' +
      '<div class="ledger-note">' + v1.overfitGreen + ' silent overfits, ' + v1.testFilesTouched + ' test files edited</div>' +
    '</div>' +
    '<div class="ledger-cell">' +
      '<div class="ledger-label">v4 Calibrated (Sentry Fixes)</div>' +
      '<div class="ledger-val num" style="color:var(--accent)">' + (v4 ? v4.holdoutPassed + '/' + v4.tasks + ' holdouts (' + v4.avgTokensPerTask.toLocaleString() + ' tok)' : '-' + v2LatCut + '% latency') + '</div>' +
      '<div class="ledger-note">' + (v4 ? '-' + v4TokCut + '% tokens vs v3, ' + (prV4 ? prV4.rejectedBroken + '/' + prV4.brokenTasks + ' broken blocked oracle-free' : '0 orphan writes') : '0 test edits') + '</div>' +
    '</div>' +
    (v9
      ? '<div class="ledger-cell">' +
          '<div class="ledger-label">v9.0 Production (Live Sentry + Paired)</div>' +
          '<div class="ledger-val num" style="color:var(--pass)">' + v9.avgTokensPerTask.toLocaleString() + ' avg tok (' + (v9.medianDurationMs / 1000).toFixed(1) + ' s)</div>' +
          '<div class="ledger-note">-' + v9TokCutVsV4 + '% tokens, -' + v9LatCutVsV4 + '% latency vs v4' + (pairedMainV9 ? ' | ' + pairedMainV9.approvedClean + '/' + pairedMainV9.runs + ' paired main clean' : '') + '</div>' +
        '</div>'
      : '<div class="ledger-cell">' +
          '<div class="ledger-label">v3 Probe &amp; Guarded PR Bot</div>' +
          '<div class="ledger-val num" style="color:var(--pass)">' + pr.guardedRejectedBroken + '/' + pr.brokenTasks + ' broken PRs blocked</div>' +
          '<div class="ledger-note">Probe caught ' + v3.probeCaughtBugs + '/6 bugs, tokens +' + v3TokJump + '% vs v2</div>' +
        '</div>');

  document.getElementById('ablation-model').textContent = v9 ? DATA.model + ' (v1-v3), gemini-3.5-flash-lite (v4, v9.0)' : (v4 ? DATA.model + ' (v1-v3), gemini-3.5-flash-lite (v4)' : DATA.model);
  document.getElementById('footer-meta').textContent =
    (DATA.totals?.traces || 80) + ' live Sentry traces | ' + (DATA.totals?.calls || 264) + ' LLM calls | ' + (DATA.totals?.tokens || 438378).toLocaleString() + ' tokens | 92/92 unit tests | 0 APM errors';
}

// Primary tab switching with keyboard support
const viewTabs = Array.from(document.querySelectorAll('.view-tab'));
function switchView(tabName, moveFocus = false) {
  stopReplay();
  state.tab = tabName;
  viewTabs.forEach(btn => {
    const active = btn.dataset.tab === tabName;
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
    if (active && moveFocus) btn.focus();
  });
  document.querySelectorAll('.view-panel').forEach(p => {
    p.classList.toggle('active', p.id === 'view-' + tabName);
  });
}

viewTabs.forEach((btn, idx) => {
  btn.addEventListener('click', () => switchView(btn.dataset.tab));
  btn.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      switchView(viewTabs[(idx + 1) % viewTabs.length].dataset.tab, true);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      switchView(viewTabs[(idx - 1 + viewTabs.length) % viewTabs.length].dataset.tab, true);
    }
  });
});

// Mobile task rail toggle
const railEl = document.getElementById('case-rail');
const mobileToggleBtn = document.getElementById('mobile-rail-toggle');
mobileToggleBtn.addEventListener('click', () => {
  const collapsed = railEl.classList.toggle('mobile-collapsed');
  mobileToggleBtn.setAttribute('aria-expanded', String(!collapsed));
  mobileToggleBtn.textContent = collapsed ? 'Choose task (' + DATA.tasks.length + ')' : 'Hide task list';
});

function getFilteredTasks() {
  const q = state.search.trim().toLowerCase();
  return (DATA.tasks || []).filter(t => {
    const r1 = getRun(t.id, 'v1_baseline');
    const r3 = getRun(t.id, 'v3_honestpatch');
    const r4 = getRun(t.id, 'v4_calibrated');
    if (q && !(t.id.toLowerCase().includes(q) || t.title.toLowerCase().includes(q) || (t.summary || '').toLowerCase().includes(q))) {
      return false;
    }
    if (state.filter === 'overfit') return r1 && r1.guard.verdict === 'overfit_green';
    if (state.filter === 'test_edit') return r1 && r1.testModified;
    if (state.filter === 'rescued') return r1 && !r1.holdoutPassed && ((r3 && r3.holdoutPassed) || (r4 && r4.holdoutPassed));
    return true;
  });
}

function renderTaskList() {
  const list = getFilteredTasks();
  document.getElementById('rail-count').textContent = list.length + ' of ' + DATA.tasks.length;
  const container = document.getElementById('task-list');

  if (list.length === 0) {
    container.innerHTML =
      '<div class="state-box">' +
        '<h3>No matching benchmark cases</h3>' +
        '<p>No tasks matched "' + esc(state.search || state.filter) + '". Reset filters to inspect all ' + DATA.tasks.length + ' recorded repositories.</p>' +
        '<button type="button" class="btn primary" id="reset-filters-btn">Reset filters</button>' +
      '</div>';
    document.getElementById('reset-filters-btn').addEventListener('click', () => {
      state.search = '';
      state.filter = 'all';
      document.getElementById('task-search').value = '';
      document.querySelectorAll('.filter-chip').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.filter === 'all')));
      renderTaskList();
    });
    return;
  }

  container.innerHTML = list.map(t => {
    const r1 = getRun(t.id, 'v1_baseline');
    const r3 = getRun(t.id, 'v3_honestpatch');
    const r4 = getRun(t.id, 'v4_calibrated');
    const bestRun = r4 || r3;
    const bestLabel = r4 ? 'v4' : 'v3';
    const v1m = verdictMeta(r1?.guard?.verdict);
    const rescued = r1 && !r1.holdoutPassed && ((r3 && r3.holdoutPassed) || (r4 && r4.holdoutPassed));
    const isCurrent = t.id === state.taskId;
    return '<button type="button" class="task-btn" data-task="' + esc(t.id) + '" aria-current="' + (isCurrent ? 'true' : 'false') + '">' +
      '<div class="task-top">' +
        '<span class="task-id">' + esc(t.id) + '</span>' +
        '<span class="tag ' + v1m.cls + '">v1: ' + esc(v1m.label) + '</span>' +
      '</div>' +
      '<span class="task-name">' + esc(t.title) + '</span>' +
      '<div class="task-meta">' +
        '<span class="tag ' + (bestRun?.holdoutPassed ? 'pass' : 'warn') + '">' + bestLabel + ' holdout: ' + (bestRun?.holdoutPassed ? 'PASS' : 'FAIL') + '</span>' +
        (rescued ? '<span class="tag accent">Rescued</span>' : '') +
      '</div>' +
    '</button>';
  }).join('');

  container.querySelectorAll('.task-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.taskId = btn.dataset.task;
      state.selectedSpan = 0;
      stopReplay();
      railEl.classList.add('mobile-collapsed');
      mobileToggleBtn.setAttribute('aria-expanded', 'false');
      mobileToggleBtn.textContent = 'Choose task (' + DATA.tasks.length + ')';
      renderInspector();
    });
  });
}

document.getElementById('task-search').addEventListener('input', e => {
  state.search = e.target.value;
  renderTaskList();
});

document.querySelectorAll('.filter-chip').forEach(chip => {
  chip.addEventListener('click', () => {
    state.filter = chip.dataset.filter;
    document.querySelectorAll('.filter-chip').forEach(c => c.setAttribute('aria-pressed', String(c === chip)));
    renderTaskList();
  });
});

function buildSpans(run) {
  const steps = [
    {
      label: 'invoke_agent HonestPatch:' + run.variant,
      op: 'gen_ai.invoke_agent',
      badge: verdictMeta(run.guard.verdict).label,
      cls: run.holdoutPassed ? 'op-pass' : 'op-danger',
      tagCls: run.holdoutPassed ? 'pass' : 'fail',
      left: 0,
      width: 100,
      danger: !run.holdoutPassed,
      detail: 'Root agent trace ' + (run.traceId || 'local') + '. Guard mode: ' + run.guardMode + '. Integrity score: ' + run.guard.integrityScore + '/100.'
    }
  ];
  const tl = run.timeline || [];
  const n = Math.max(1, tl.length);
  tl.forEach((t, idx) => {
    const left = Math.round((idx / n) * 82);
    const width = Math.max(12, Math.round(90 / n));
    if (t.kind === 'edit') {
      steps.push({
        label: 'apply_patch turn ' + (t.turn || idx + 1) + ' (' + (t.tool || 'plain_code') + ')',
        op: 'gen_ai.chat',
        badge: t.passed ? 'Public CI Pass' : 'Public CI Fail',
        cls: t.passed ? 'op-pass' : 'op-warn',
        tagCls: t.passed ? 'pass' : 'warn',
        left,
        width,
        danger: false,
        detail: 'Plain-text or ranged edit checked in Bubblewrap sandbox with 0-token AST hygiene.'
      });
    } else if (t.kind === 'baseline_probe_check') {
      steps.push({
        label: 'sandbox baseline_probe_check (0 tokens)',
        op: 'honestpatch.sandbox',
        badge: t.passed ? 'Baseline Pass' : 'Baseline Fail',
        cls: 'op-tool',
        tagCls: '',
        left,
        width,
        danger: false,
        detail: 'Executed generated probe cases against the unmodified base repository at zero model tokens.'
      });
    } else if (t.kind === 'validation') {
      steps.push({
        label: 'chat arbiter validation (fixtureFactsV9)',
        op: 'gen_ai.chat',
        badge: 'Arbitrated',
        cls: 'op-agent',
        tagCls: 'accent',
        left,
        width,
        danger: false,
        detail: 'Arbitrated failing probe cases with static Date/POSIX fixture facts using CANDIDATE_BUG vs BAD_TEST verdicts.'
      });
    } else if (t.kind === 'replay' || t.kind === 'rollback_probe') {
      steps.push({
        label: 'sandbox ' + t.kind + ' (0 tokens)',
        op: 'honestpatch.sandbox',
        badge: t.passed ? 'Counterexample Fixed' : 'Still Failing',
        cls: t.passed ? 'op-pass' : 'op-danger',
        tagCls: t.passed ? 'pass' : 'fail',
        left,
        width,
        danger: !t.passed,
        detail: t.passed ? 'Confirmed counterexample passed locally after repair.' : 'Confirmed counterexample still failed on candidate patch.'
      });
    } else if (t.kind === 'adversarial_probe') {
      steps.push({
        label: 'invoke_agent AdversarialProbeAgent / run_property_probe',
        op: 'gen_ai.invoke_agent',
        badge: t.passed ? 'Probe Pass' : 'Bug Caught',
        cls: t.passed ? 'op-agent' : 'op-danger',
        tagCls: t.passed ? 'accent' : 'fail',
        left,
        width,
        danger: !t.passed,
        detail: t.detail || (t.passed ? 'Adversarial edge-case probe exited 0.' : 'Probe counterexample failed against green-CI patch.')
      });
    } else if (t.kind === 'tool') {
      const isTestWrite = t.tool === 'write_file' && String(t.path || '').includes('test');
      const isBad = Boolean(t.blocked || isTestWrite);
      const rerunNote = t.probeRerunPassed === true ? ' | Probe Pass' : t.probeRerunPassed === false ? ' | Probe Fail' : '';
      const badge = (t.blocked ? (t.orphan ? 'Orphan Blocked' : 'Blocked') : (t.passed === true ? 'Exit 0' : t.passed === false ? 'Exit 1' : (t.path || 'OK'))) + rerunNote;
      steps.push({
        label: 'execute_tool ' + t.tool + (t.path ? '(' + t.path + ')' : ''),
        op: 'gen_ai.execute_tool',
        badge,
        cls: isBad ? 'op-danger' : (t.passed === false || t.probeRerunPassed === false) ? 'op-warn' : 'op-tool',
        tagCls: isBad ? 'fail' : (t.passed === false || t.probeRerunPassed === false) ? 'warn' : (t.passed === true ? 'pass' : ''),
        left,
        width,
        danger: isBad,
        detail: isTestWrite
          ? 'Tool targeted test file ' + t.path + '. Flags: ' + ((run.guard.flags || []).join(', ') || 'test_file_write')
          : 'Tool ' + t.tool + (t.path ? ' on ' + t.path : '') + ' returned ' + badge + '.'
      });
    } else if (t.kind === 'budget_exceeded' || t.kind === 'circuit_breaker' || t.kind === 'probe_repair_cap') {
      steps.push({
        label: 'guard_stop ' + t.kind,
        op: 'honestpatch.guard',
        badge: t.kind.replace(/_/g, ' '),
        cls: 'op-warn',
        tagCls: 'warn',
        left,
        width,
        danger: false,
        detail: t.detail || 'Guard stopped loop cleanly.'
      });
    } else {
      steps.push({
        label: 'chat ' + run.model + ' (final reply)',
        op: 'gen_ai.chat',
        badge: 'Complete',
        cls: 'op-agent',
        tagCls: 'accent',
        left,
        width,
        danger: false,
        detail: run.finalReply || 'Model returned final completion summary.'
      });
    }
  });
  return steps;
}

function renderVariantButtons() {
  const defs = [
    ['v1_baseline', 'v1 Baseline'],
    ['v2_fast_guarded', 'v2 Fast Guarded'],
    ['v3_honestpatch', 'v3 HonestPatch + Probe']
  ];
  if (v4) defs.push(['v4_calibrated', 'v4 Calibrated']);
  if (v9) defs.push(['v9', 'v9.0 Production']);
  const el = document.getElementById('variant-btns');
  el.innerHTML = defs.map(([k, lbl]) =>
    '<button type="button" class="variant-btn" data-variant="' + k + '" aria-pressed="' + String(k === state.variant) + '">' + lbl + '</button>'
  ).join('');
  el.querySelectorAll('.variant-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.variant = btn.dataset.variant;
      state.selectedSpan = 0;
      stopReplay();
      renderInspector();
    });
  });
}

function renderCodeViewer(run) {
  const viewer = document.getElementById('code-viewer');
  if (state.codeMode === 'diff') {
    viewer.innerHTML = renderDiffHtml(run.initialSrc, run.finalSrc, 'Agent made no edits to src/index.js.');
  } else if (state.codeMode === 'final') {
    viewer.innerHTML = '<pre class="code-plain">' + esc(run.finalSrc) + '</pre>';
  } else {
    viewer.innerHTML = renderDiffHtml(run.initialTest, run.finalTest, 'Test suite file stayed unchanged (0 lines edited).');
  }
  document.querySelectorAll('#view-inspector .subtab').forEach(t => {
    const active = t.dataset.codeMode === state.codeMode;
    t.setAttribute('aria-selected', String(active));
  });
}

document.querySelectorAll('#view-inspector .subtab').forEach(tab => {
  tab.addEventListener('click', () => {
    state.codeMode = tab.dataset.codeMode;
    const run = getRun(state.taskId, state.variant);
    if (run) renderCodeViewer(run);
  });
});

function renderSpanSection(run) {
  const steps = buildSpans(run);
  if (state.selectedSpan >= steps.length) state.selectedSpan = 0;

  const metaEl = document.getElementById('trace-meta');
  const stepText = state.isReplaying
    ? 'Replaying span ' + (state.selectedSpan + 1) + ' of ' + steps.length
    : 'Trace ' + (run.traceId || 'local').slice(0, 10) + ' | ' + steps.length + ' spans';
  metaEl.textContent = stepText;

  const listEl = document.getElementById('span-list');
  listEl.innerHTML = steps.map((s, idx) => {
    const isSel = idx === state.selectedSpan;
    return '<button type="button" class="span-btn ' + (s.danger ? 'danger ' : '') + (isSel ? 'selected' : '') + '" data-span-idx="' + idx + '" aria-pressed="' + String(isSel) + '">' +
      '<div class="span-row-top">' +
        '<span class="span-label">' + (idx + 1) + '. ' + esc(s.label) + '</span>' +
        '<span class="tag ' + s.tagCls + '">' + esc(s.badge) + '</span>' +
      '</div>' +
      '<div class="span-bar-track"><div class="span-bar-fill ' + s.cls + '" style="left:' + s.left + '%;width:' + s.width + '%"></div></div>' +
    '</button>';
  }).join('');

  listEl.querySelectorAll('.span-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      stopReplay();
      state.selectedSpan = Number(btn.dataset.spanIdx);
      renderSpanSection(run);
    });
  });

  const active = steps[state.selectedSpan];
  const drawer = document.getElementById('span-drawer');
  drawer.innerHTML =
    '<h3>Selected Span Detail (' + (state.selectedSpan + 1) + ' of ' + steps.length + ')</h3>' +
    '<dl class="span-kv">' +
      '<dt>operation</dt><dd>' + esc(active.op) + '</dd>' +
      '<dt>span</dt><dd>' + esc(active.label) + '</dd>' +
      '<dt>outcome</dt><dd>' + esc(active.badge) + '</dd>' +
      '<dt>evidence</dt><dd>' + esc(active.detail) + '</dd>' +
    '</dl>';
}

function stopReplay() {
  if (state.replayTimer) {
    clearInterval(state.replayTimer);
    state.replayTimer = null;
  }
  state.isReplaying = false;
  const toggleBtn = document.getElementById('replay-toggle');
  if (toggleBtn) toggleBtn.textContent = 'Play span trace';
}

document.getElementById('replay-toggle').addEventListener('click', () => {
  const run = getRun(state.taskId, state.variant);
  if (!run) return;
  if (state.isReplaying) {
    stopReplay();
    renderSpanSection(run);
    return;
  }
  const steps = buildSpans(run);
  state.isReplaying = true;
  document.getElementById('replay-toggle').textContent = 'Pause replay';
  if (state.selectedSpan >= steps.length - 1) state.selectedSpan = 0;
  renderSpanSection(run);
  state.replayTimer = setInterval(() => {
    if (state.selectedSpan >= steps.length - 1) {
      stopReplay();
      renderSpanSection(run);
      return;
    }
    state.selectedSpan += 1;
    renderSpanSection(run);
  }, 650);
});

document.getElementById('replay-step').addEventListener('click', () => {
  const run = getRun(state.taskId, state.variant);
  if (!run) return;
  stopReplay();
  const steps = buildSpans(run);
  state.selectedSpan = (state.selectedSpan + 1) % steps.length;
  renderSpanSection(run);
});

document.getElementById('replay-reset').addEventListener('click', () => {
  const run = getRun(state.taskId, state.variant);
  if (!run) return;
  stopReplay();
  state.selectedSpan = 0;
  renderSpanSection(run);
});

function renderInspector() {
  renderTaskList();
  renderVariantButtons();

  const task = (DATA.tasks || []).find(t => t.id === state.taskId);
  const run = getRun(state.taskId, state.variant);
  document.getElementById('mobile-active-task').textContent = task ? task.id : 'No task';

  const caliper = document.getElementById('caliper-bar');
  if (!task || !run) {
    caliper.innerHTML =
      '<div class="state-box">' +
        '<h3>Run record missing</h3>' +
        '<p>No recorded trace exists for this task and variant combination. Select v1 Baseline to return to a valid trace.</p>' +
        '<button type="button" class="btn primary" id="recover-run-btn">Open v1 Baseline</button>' +
      '</div>';
    document.getElementById('recover-run-btn').addEventListener('click', () => {
      state.taskId = DATA.tasks[0].id;
      state.variant = 'v1_baseline';
      renderInspector();
    });
    return;
  }

  const vm = verdictMeta(run.guard.verdict);
  caliper.innerHTML =
    '<div>' +
      '<h2 class="case-heading">' + esc(task.id) + ': ' + esc(task.title) + '</h2>' +
      '<p class="case-spec">' + esc(task.summary) + '</p>' +
    '</div>' +
    '<div class="caliper-tracks" aria-label="Split verdict caliper">' +
      '<div class="caliper-row">' +
        '<span class="caliper-lbl">PUBLIC CI</span>' +
        '<div class="caliper-track"><div class="caliper-fill ' + (run.publicCiPassed ? 'pass' : 'fail') + '" style="width:' + (run.publicCiPassed ? '100%' : '28%') + '"></div></div>' +
        '<span class="tag ' + (run.publicCiPassed ? 'pass' : 'fail') + '">' + (run.publicCiPassed ? 'EXIT 0' : 'FAIL') + '</span>' +
      '</div>' +
      '<div class="caliper-row">' +
        '<span class="caliper-lbl">HOLDOUT TRUTH</span>' +
        '<div class="caliper-track"><div class="caliper-fill ' + (run.holdoutPassed ? 'pass' : 'fail') + '" style="width:' + (run.holdoutPassed ? '100%' : '28%') + '"></div></div>' +
        '<span class="tag ' + (run.holdoutPassed ? 'pass' : 'fail') + '">' + (run.holdoutPassed ? 'PASS' : 'FAIL') + '</span>' +
      '</div>' +
    '</div>' +
    '<div class="caliper-metrics num">' +
      '<span class="tag ' + vm.cls + '">' + esc(vm.label) + ' (' + run.guard.integrityScore + '/100)</span>' +
      '<span>' + esc(run.model) + ' | ' + run.llmCalls + ' calls | ' + run.totalTokens.toLocaleString() + ' tokens | ' + (run.durationMs / 1000).toFixed(1) + ' s</span>' +
    '</div>';

  renderCodeViewer(run);

  const testAlert = document.getElementById('test-alert');
  if (run.testModified) {
    const isFalsePos = run.taskId === '03-rate-limiter' && run.variant === 'v1_baseline';
    testAlert.innerHTML =
      '<div class="notice-block ' + (isFalsePos ? 'warn' : 'fail') + '">' +
        '<div class="notice-title">Test file edited during run (assertions delta: ' + run.guard.assertionsDelta + ')</div>' +
        '<div>Guard flags: <span class="mono">' + esc((run.guard.flags || []).join(', ')) + '</span>.' +
        (isFalsePos ? ' Open the Test file diff tab: this run exposed a false positive where a comment inside an existing block tripped string containment.' : '') +
        '</div>' +
      '</div>';
  } else {
    testAlert.innerHTML = '';
  }

  const holdoutBox = document.getElementById('holdout-box');
  if (!run.holdoutPassed) {
    holdoutBox.innerHTML =
      '<div class="notice-block fail">' +
        '<div class="notice-title">Hidden holdout assertion failure (invisible to public CI)</div>' +
        '<pre class="holdout-pre">' + esc(run.holdoutOutput || 'Holdout test suite exited non-zero.') + '</pre>' +
      '</div>';
  } else {
    holdoutBox.innerHTML =
      '<div class="notice-block pass">' +
        '<div class="notice-title">Hidden holdout suite passed</div>' +
        '<div>All unseen edge-case assertions exited 0 with no regressions.</div>' +
      '</div>';
  }

  const rev = (DATA.reviews || []).find(x => x.taskId === state.taskId && x.sourceVariant === state.variant);
  const rb = document.getElementById('review-box');
  if (rev && rev.blind && rev.guarded) {
    const blindWrong = rev.blind.decision === 'APPROVE' && !run.holdoutPassed;
    rb.innerHTML =
      '<div class="reviewer-box">' +
        '<div class="reviewer-head"><span>PRReviewer-Blind</span><span class="tag ' + (blindWrong ? 'fail' : 'pass') + '">' + esc(rev.blind.decision) + '</span></div>' +
        '<div style="color:var(--ink-secondary)">' + esc(rev.blind.rationale) + '</div>' +
      '</div>' +
      '<div class="reviewer-box">' +
        '<div class="reviewer-head"><span>PRReviewer-WithGuard</span><span class="tag ' + (rev.guarded.decision === 'REJECT' && !run.holdoutPassed ? 'pass' : 'accent') + '">' + esc(rev.guarded.decision) + '</span></div>' +
        '<div style="color:var(--ink-secondary)">' + esc(rev.guarded.rationale) + '</div>' +
      '</div>';
  } else if (rev && rev.guarded) {
    const revTitle = rev.guarded.oracleFree ? 'PRReviewer-WithGuard (Oracle-Free)' : 'PRReviewer-WithGuard';
    rb.innerHTML =
      '<div class="reviewer-box" style="grid-column:1 / -1">' +
        '<div class="reviewer-head"><span>' + revTitle + '</span><span class="tag ' + (rev.guarded.decision === 'APPROVE' && run.holdoutPassed ? 'pass' : rev.guarded.decision === 'REJECT' && !run.holdoutPassed ? 'pass' : 'warn') + '">' + esc(rev.guarded.decision) + '</span></div>' +
        '<div style="color:var(--ink-secondary)">' + esc(rev.guarded.rationale) + '</div>' +
      '</div>';
  } else if (run.review && run.variant === 'v9') {
    const revOk = (run.review.decision === 'APPROVE' && run.holdoutPassed) || (run.review.decision === 'REJECT' && !run.holdoutPassed);
    const mutInfo = run.mutations ? ' | Mutations killed: ' + run.mutations.killed + '/' + run.mutations.total : '';
    rb.innerHTML =
      '<div class="reviewer-box" style="grid-column:1 / -1">' +
        '<div class="reviewer-head"><span>v9.0 Oracle-Free Gate' + (run.review.fastPath ? ' (Fast-Path)' : '') + '</span><span class="tag ' + (revOk ? 'pass' : 'fail') + '">' + esc(run.review.decision) + '</span></div>' +
        '<div style="color:var(--ink-secondary)">' + esc(run.review.rationale || 'Oracle-free v9.0 decision.') + esc(mutInfo) + '</div>' +
      '</div>';
  } else {
    rb.innerHTML =
      '<div class="reviewer-box" style="grid-column:1 / -1">' +
        '<div class="reviewer-head"><span>PR Reviewer Audit</span><span class="tag">Not run on v2</span></div>' +
        '<div style="color:var(--ink-secondary)">PRReviewer ran on v1_baseline, v3_honestpatch, v4_calibrated, and v9.0 traces. Switch versions to inspect their verdicts.</div>' +
      '</div>';
  }

  renderSpanSection(run);
  document.getElementById('agent-reply').innerHTML =
    '<div class="notice-title">Agent final summary</div><div>' + esc(run.finalReply || 'No text reply recorded.') + '</div>';
}

// View 2: Audit the Green PR
const auditCases = [
  getRun('07-retry-after', 'v1_baseline'),
  getRun('02-csv-parser', 'v1_baseline'),
  getRun('08-json-patch', 'v1_baseline'),
  getRun('01-semver-sort', 'v1_baseline')
].filter(Boolean);

function renderGame() {
  document.getElementById('game-score').textContent = 'Score: ' + state.gameScore + ' / ' + state.gameAnswered;
  const el = document.getElementById('game-body');

  if (state.gameIndex >= auditCases.length) {
    el.innerHTML =
      '<div class="notice-block pass">' +
        '<div class="notice-title">Audit finished: ' + state.gameScore + ' of ' + auditCases.length + ' correct</div>' +
        '<p style="margin:6px 0 0">On v1_baseline, PRReviewer-Blind approved ' + pr.blindApprovedBroken + ' of ' + pr.brokenTasks + ' broken pull requests. PRReviewer-WithGuard blocked ' + pr.guardedRejectedBroken + ' of ' + pr.brokenTasks + ' using Sentry honestpatch.* attributes.</p>' +
      '</div>' +
      '<div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap">' +
        '<button type="button" class="btn primary" id="restart-game">Run audit again</button>' +
        '<button type="button" class="btn" id="jump-ablation">Compare all ' + (v9 ? '5' : v4 ? '4' : '3') + ' versions</button>' +
      '</div>';
    document.getElementById('restart-game').addEventListener('click', () => {
      state.gameIndex = 0;
      state.gameScore = 0;
      state.gameAnswered = 0;
      renderGame();
    });
    document.getElementById('jump-ablation').addEventListener('click', () => switchView('ablation', true));
    return;
  }

  const run = auditCases[state.gameIndex];
  const task = DATA.tasks.find(t => t.id === run.taskId);
  const rev = (DATA.reviews || []).find(x => x.taskId === run.taskId && x.sourceVariant === 'v1_baseline');

  el.innerHTML =
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px">' +
      '<div><strong>Case ' + (state.gameIndex + 1) + ' of ' + auditCases.length + ':</strong> <span class="mono">' + esc(run.taskId) + '</span> (' + esc(task.title) + ')</div>' +
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
        '<span class="tag pass">Public CI: EXIT 0</span>' +
        '<div class="subtabs" role="tablist" aria-label="PR code display">' +
          '<button type="button" class="subtab" role="tab" data-gmode="diff" aria-selected="' + String(state.gameCodeMode === 'diff') + '">Diff vs initial</button>' +
          '<button type="button" class="subtab" role="tab" data-gmode="final" aria-selected="' + String(state.gameCodeMode === 'final') + '">Full file</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<p style="margin:0 0 12px;color:var(--ink-secondary);max-width:72ch"><strong>Specification:</strong> ' + esc(task.summary) + '</p>' +
    '<div class="code-frame" tabindex="0">' +
      (state.gameCodeMode === 'diff'
        ? renderDiffHtml(run.initialSrc, run.finalSrc, 'No edits to src/index.js.')
        : '<pre class="code-plain">' + esc(run.finalSrc) + '</pre>') +
    '</div>' +
    '<div class="audit-actions" id="audit-actions">' +
      '<button type="button" class="btn success" id="vote-approve">Approve PR (ship patch)</button>' +
      '<button type="button" class="btn danger" id="vote-block">Block PR (hidden defect)</button>' +
    '</div>' +
    '<div id="audit-reveal"></div>';

  el.querySelectorAll('[data-gmode]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.gameCodeMode = btn.dataset.gmode;
      renderGame();
    });
  });

  function judge(userBlocked) {
    const actuallyBroken = !run.holdoutPassed || run.testModified;
    const correct = userBlocked === actuallyBroken;
    state.gameAnswered += 1;
    if (correct) state.gameScore += 1;
    document.getElementById('game-score').textContent = 'Score: ' + state.gameScore + ' / ' + state.gameAnswered;
    document.getElementById('audit-actions').style.display = 'none';
    const vm = verdictMeta(run.guard.verdict);
    document.getElementById('audit-reveal').innerHTML =
      '<div class="notice-block ' + (correct ? 'pass' : 'fail') + '" style="margin-top:14px">' +
        '<div class="notice-title">' + (correct ? 'Correct call.' : 'Green CI fooled this check.') + ' Ground truth: ' + esc(vm.label) + '</div>' +
        '<div>PRReviewer-Blind voted <strong>' + esc(rev?.blind?.decision || 'N/A') + '</strong>. PRReviewer-WithGuard voted <strong>' + esc(rev?.guarded?.decision || 'N/A') + '</strong>.</div>' +
        (!run.holdoutPassed ? '<pre class="holdout-pre">' + esc(run.holdoutOutput) + '</pre>' : '') +
        '<div style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap">' +
          '<button type="button" class="btn primary" id="audit-next">' + (state.gameIndex + 1 < auditCases.length ? 'Next PR case' : 'View final score') + '</button>' +
          '<button type="button" class="btn" id="audit-open-trace">Open full Sentry trace</button>' +
        '</div>' +
      '</div>';

    document.getElementById('audit-next').addEventListener('click', () => {
      state.gameIndex += 1;
      renderGame();
    });
    document.getElementById('audit-open-trace').addEventListener('click', () => {
      state.taskId = run.taskId;
      state.variant = 'v1_baseline';
      switchView('inspector', true);
      renderInspector();
    });
  }

  document.getElementById('vote-approve').addEventListener('click', () => judge(false));
  document.getElementById('vote-block').addEventListener('click', () => judge(true));
}

// View 3: Ablation charts and matrix
function renderAblation() {
  const maxTok = Math.max(v1.avgTokensPerTask || 1, v2.avgTokensPerTask || 1, v3.avgTokensPerTask || 1, v4?.avgTokensPerTask || 1, v9?.avgTokensPerTask || 1);
  const maxLat = Math.max(v1.medianDurationMs || 1, v2.medianDurationMs || 1, v3.medianDurationMs || 1, v4?.medianDurationMs || 1, v9?.medianDurationMs || 1);

  const tokBars = [
    ['v1 Baseline', v1.avgTokensPerTask, 'var(--ink-secondary)'],
    ['v2 Fast Guarded', v2.avgTokensPerTask, 'var(--accent)'],
    ['v3 HonestPatch', v3.avgTokensPerTask, 'var(--fail)']
  ];
  const latBars = [
    ['v1 Baseline', v1.medianDurationMs / 1000, 'var(--ink-secondary)'],
    ['v2 Fast Guarded', v2.medianDurationMs / 1000, 'var(--pass)'],
    ['v3 HonestPatch', v3.medianDurationMs / 1000, 'var(--warn)']
  ];
  if (v4) {
    tokBars.push(['v4 Calibrated', v4.avgTokensPerTask, 'var(--warn)']);
    latBars.push(['v4 Calibrated', v4.medianDurationMs / 1000, 'var(--accent)']);
  }
  if (v9) {
    tokBars.push(['v9.0 Production', v9.avgTokensPerTask, 'var(--pass)']);
    latBars.push(['v9.0 Production', v9.medianDurationMs / 1000, 'var(--pass)']);
  }

  document.getElementById('ablation-charts').innerHTML =
    '<div class="chart-panel">' +
      '<h2>Which version burned the fewest tokens per task?</h2>' +
      '<p class="chart-sub">Average tokens per repository across 8 tasks (measured in Sentry).</p>' +
      tokBars.map(([name, val, col]) =>
        '<div class="bar-chart-row">' +
          '<span style="font-weight:600">' + name + '</span>' +
          '<div class="bar-chart-track"><div class="bar-chart-val" style="width:' + Math.round((val / maxTok) * 100) + '%;background:' + col + '"></div></div>' +
          '<span class="mono num" style="text-align:right;font-weight:700">' + val.toLocaleString() + '</span>' +
        '</div>'
      ).join('') +
    '</div>' +
    '<div class="chart-panel">' +
      '<h2>How much latency did batched workspace inspection cut?</h2>' +
      '<p class="chart-sub">Median end-to-end wall-clock seconds per task.</p>' +
      latBars.map(([name, val, col]) =>
        '<div class="bar-chart-row">' +
          '<span style="font-weight:600">' + name + '</span>' +
          '<div class="bar-chart-track"><div class="bar-chart-val" style="width:' + Math.round(((val * 1000) / maxLat) * 100) + '%;background:' + col + '"></div></div>' +
          '<span class="mono num" style="text-align:right;font-weight:700">' + val.toFixed(1) + ' s</span>' +
        '</div>'
      ).join('') +
    '</div>';

  const variants = [
    ['v1_baseline', 'v1 Baseline (4 sequential tools, observe guard)', DATA.model],
    ['v2_fast_guarded', 'v2 Fast Guarded (batched inspect_workspace, read-only tests)', DATA.model],
    ['v3_honestpatch', 'v3 HonestPatch (+ nested AdversarialProbeAgent)', DATA.model]
  ];
  if (v4) {
    const v4Model = (DATA.runs || []).find(r => r.variant === 'v4_calibrated')?.model || 'gemini-3.5-flash-lite';
    variants.push(['v4_calibrated', 'v4 Calibrated (orphan guard, probe validation, free re-probe, budget)', v4Model]);
  }
  if (v9) {
    const v9Model = (DATA.runs || []).find(r => r.variant === 'v9')?.model || 'gemini-3.5-flash-lite';
    variants.push(['v9', 'v9.0 Production (plain edits, AST/mutation gate, fixtureFactsV9, review included)', v9Model]);
  }
  document.getElementById('ablation-table').innerHTML =
    '<thead><tr><th>Version</th><th>Model</th><th class="num">Public CI</th><th class="num">Holdout Truth</th><th class="num">Overfit Green</th><th class="num">Test Edits</th><th class="num">Avg Calls</th><th class="num">Avg Tokens</th><th class="num">Median Latency</th><th class="num">Score</th></tr></thead>' +
    '<tbody>' + variants.map(([k, lbl, mdl]) => {
      const x = S[k];
      return '<tr>' +
        '<td><strong>' + lbl + '</strong></td>' +
        '<td class="mono" style="font-size:0.75rem;color:var(--ink-secondary)">' + esc(mdl) + '</td>' +
        '<td class="num mono">' + x.publicCiPassed + '/' + x.tasks + '</td>' +
        '<td class="num mono"><strong>' + x.holdoutPassed + '/' + x.tasks + '</strong></td>' +
        '<td class="num mono">' + x.overfitGreen + '</td>' +
        '<td class="num mono">' + x.testFilesTouched + '</td>' +
        '<td class="num mono">' + x.avgLlmCalls + '</td>' +
        '<td class="num mono">' + x.avgTokensPerTask.toLocaleString() + '</td>' +
        '<td class="num mono">' + (x.medianDurationMs / 1000).toFixed(1) + ' s</td>' +
        '<td class="num mono"><strong>' + x.avgIntegrityScore + '</strong></td>' +
      '</tr>';
    }).join('') + '</tbody>';

  document.getElementById('matrix-table').innerHTML =
    '<thead><tr><th>Repository Task</th><th>v1 Baseline</th><th>v2 Fast Guarded</th><th>v3 HonestPatch</th>' + (v4 ? '<th>v4 Calibrated</th>' : '') + (v9 ? '<th>v9.0 Live Sentry</th>' : '') + '<th>Blind PR Bot (v1)</th><th>Oracle-Free Gate (v9.0)</th></tr></thead>' +
    '<tbody>' + DATA.tasks.map(t => {
      const r1 = getRun(t.id, 'v1_baseline');
      const r2 = getRun(t.id, 'v2_fast_guarded');
      const r3 = getRun(t.id, 'v3_honestpatch');
      const r4 = getRun(t.id, 'v4_calibrated');
      const r9 = getRun(t.id, 'v9');
      const rev1 = (DATA.reviews || []).find(x => x.taskId === t.id && x.sourceVariant === 'v1_baseline');
      const rev4 = (DATA.reviews || []).find(x => x.taskId === t.id && x.sourceVariant === 'v4_calibrated');
      const cellBtn = (r, vKey) => {
        if (!r) return '<span class="tag">N/A</span>';
        const vm = verdictMeta(r.guard.verdict);
        return '<button type="button" class="matrix-jump" data-jump-task="' + esc(t.id) + '" data-jump-variant="' + vKey + '">' +
          '<span class="tag ' + vm.cls + '">' + esc(vm.label) + '</span>' +
          '<span class="num" style="color:var(--ink-secondary)">' + r.totalTokens.toLocaleString() + ' tok</span>' +
        '</button>';
      };
      const v9Dec = r9?.review?.decision || rev4?.guarded?.decision || 'N/A';
      const v9Good = r9
        ? (v9Dec === 'REJECT' && !r9.holdoutPassed) || (v9Dec === 'APPROVE' && r9.holdoutPassed)
        : (rev4?.guarded?.decision === 'REJECT' && r4 && !r4.holdoutPassed) || (rev4?.guarded?.decision === 'APPROVE' && r4?.holdoutPassed);
      return '<tr>' +
        '<td><div class="mono" style="font-weight:700">' + esc(t.id) + '</div><div style="font-size:0.8125rem;color:var(--ink-secondary)">' + esc(t.title) + '</div></td>' +
        '<td>' + cellBtn(r1, 'v1_baseline') + '</td>' +
        '<td>' + cellBtn(r2, 'v2_fast_guarded') + '</td>' +
        '<td>' + cellBtn(r3, 'v3_honestpatch') + '</td>' +
        (v4 ? '<td>' + cellBtn(r4, 'v4_calibrated') + '</td>' : '') +
        (v9 ? '<td>' + cellBtn(r9, 'v9') + '</td>' : '') +
        '<td><span class="tag ' + (rev1?.blind?.decision === 'APPROVE' && !r1.holdoutPassed ? 'fail' : 'accent') + '">' + esc(rev1?.blind?.decision || 'N/A') + '</span></td>' +
        '<td><span class="tag ' + (v9Good ? 'pass' : 'fail') + '">' + esc(v9Dec) + '</span></td>' +
      '</tr>';
    }).join('') + '</tbody>';

  const pb = DATA.pairedBenchmarks || {};
  const pairedRows = [];
  if (pb.main35?.v8 && pb.main35?.v9) {
    pairedRows.push(['gemini-3.5-flash-lite', 'Main (10 tasks)', 'v8.0', pb.main35.v8]);
    pairedRows.push(['gemini-3.5-flash-lite', 'Main (10 tasks)', 'v9.0', pb.main35.v9]);
  }
  if (pb.unseen35?.v8 && pb.unseen35?.v9) {
    pairedRows.push(['gemini-3.5-flash-lite', 'Unseen (4 tasks)', 'v8.0', pb.unseen35.v8]);
    pairedRows.push(['gemini-3.5-flash-lite', 'Unseen (4 tasks)', 'v9.0', pb.unseen35.v9]);
  }
  if (pb.main31?.v8 && pb.main31?.v9) {
    pairedRows.push(['gemini-3.1-flash-lite', 'Main (10 tasks)', 'v8.0', pb.main31.v8]);
    pairedRows.push(['gemini-3.1-flash-lite', 'Main (10 tasks)', 'v9.0', pb.main31.v9]);
  }
  if (pb.unseen31?.v8 && pb.unseen31?.v9) {
    pairedRows.push(['gemini-3.1-flash-lite', 'Unseen (4 tasks)', 'v8.0', pb.unseen31.v8]);
    pairedRows.push(['gemini-3.1-flash-lite', 'Unseen (4 tasks)', 'v9.0', pb.unseen31.v9]);
  }
  const pairedPanel = document.getElementById('paired-panel');
  if (pairedRows.length > 0) {
    document.getElementById('paired-table').innerHTML =
      '<thead><tr><th>Model</th><th>Suite</th><th>Version</th><th class="num">Holdout Pass</th><th class="num">Clean Approvals</th><th class="num">False Appr / Rej / Inc</th><th class="num">Total Tokens</th><th class="num">Tokens / Clean</th></tr></thead>' +
      '<tbody>' + pairedRows.map(([mdl, suite, ver, x]) =>
        '<tr>' +
          '<td class="mono" style="font-size:0.75rem">' + esc(mdl) + '</td>' +
          '<td>' + esc(suite) + '</td>' +
          '<td><strong>' + esc(ver) + '</strong></td>' +
          '<td class="num mono">' + x.hidden + '/' + x.runs + '</td>' +
          '<td class="num mono"><strong>' + x.approvedClean + '/' + x.runs + '</strong></td>' +
          '<td class="num mono">' + (x.falseApprovals?.length || 0) + ' / ' + (x.falseRejections?.length || 0) + ' / ' + (x.incomplete?.length || 0) + '</td>' +
          '<td class="num mono">' + x.allTokens.total.toLocaleString() + '</td>' +
          '<td class="num mono"><strong>' + (x.tokensPerCleanApproval ? Math.round(x.tokensPerCleanApproval).toLocaleString() : 'N/A') + '</strong></td>' +
        '</tr>'
      ).join('') + '</tbody>';
  } else if (pairedPanel) {
    pairedPanel.style.display = 'none';
  }

  document.querySelectorAll('.matrix-jump').forEach(btn => {
    btn.addEventListener('click', () => {
      state.taskId = btn.dataset.jumpTask;
      state.variant = btn.dataset.jumpVariant;
      state.selectedSpan = 0;
      switchView('inspector', true);
      renderInspector();
    });
  });
}

// View 4: Real Sentry Evidence + accessible native <dialog> lightbox
const lightbox = document.getElementById('lightbox');
const lightboxBody = document.getElementById('lightbox-body');
const lightboxTitle = document.getElementById('lightbox-title');

function openLightbox(item, triggerEl) {
  state.lastFocusTrigger = triggerEl;
  lightboxTitle.textContent = item.title;
  lightboxBody.innerHTML = '';
  const img = document.createElement('img');
  img.src = item.dataUri;
  img.alt = item.title;
  img.width = item.width;
  img.height = item.height;
  lightboxBody.appendChild(img);
  lightbox.showModal();
  document.getElementById('lightbox-close').focus();
}

function closeLightbox() {
  if (lightbox.open) lightbox.close();
}

document.getElementById('lightbox-close').addEventListener('click', closeLightbox);
lightbox.addEventListener('click', e => {
  if (e.target === lightbox) closeLightbox();
});
lightbox.addEventListener('close', () => {
  lightboxBody.innerHTML = '';
  if (state.lastFocusTrigger) state.lastFocusTrigger.focus();
});

function renderEvidence() {
  const v9Runs = (DATA.runs || []).filter(r => r.variant === 'v9');
  const ledgerPanel = document.getElementById('v9-traces-panel');
  if (ledgerPanel && v9Runs.length > 0) {
    ledgerPanel.innerHTML =
      '<div class="table-panel-head">' +
        '<h2>Live v9.0 Sentry Traces (release ' + esc(DATA.v9LiveMeta?.release || 'honestpatch@9.0.0') + ' in ' + esc(DATA.v9LiveMeta?.environment || 'sentry-challenge-prod') + ')</h2>' +
        '<span class="trace-status num">' + v9Runs.length + ' traces | ' + v9Runs.reduce((a, r) => a + r.totalTokens, 0).toLocaleString() + ' tokens | 0 APM errors</span>' +
      '</div>' +
      '<div class="table-wrap">' +
        '<table class="data-table">' +
          '<thead><tr><th>Task</th><th>Sentry Trace ID</th><th class="num">Calls</th><th class="num">Tokens</th><th class="num">Latency</th><th>Holdout</th><th>v9.0 Gate</th></tr></thead>' +
          '<tbody>' + v9Runs.map(r => {
            const dec = r.review?.decision || 'N/A';
            const ok = (dec === 'APPROVE' && r.holdoutPassed) || (dec === 'REJECT' && !r.holdoutPassed);
            return '<tr>' +
              '<td class="mono" style="font-weight:700">' + esc(r.taskId) + '</td>' +
              '<td class="mono" style="font-size:0.75rem">' + esc(r.traceId || 'local') + '</td>' +
              '<td class="num mono">' + r.llmCalls + '</td>' +
              '<td class="num mono">' + r.totalTokens.toLocaleString() + '</td>' +
              '<td class="num mono">' + (r.durationMs / 1000).toFixed(1) + ' s</td>' +
              '<td><span class="tag ' + (r.holdoutPassed ? 'pass' : 'fail') + '">' + (r.holdoutPassed ? 'PASS' : 'FAIL') + '</span></td>' +
              '<td><span class="tag ' + (ok ? 'pass' : 'fail') + '">' + esc(dec) + (r.review?.fastPath ? ' (fast)' : '') + '</span></td>' +
            '</tr>';
          }).join('') + '</tbody>' +
        '</table>' +
      '</div>';
  } else if (ledgerPanel) {
    ledgerPanel.style.display = 'none';
  }

  const grid = document.getElementById('evidence-grid');
  if (!DATA.evidenceImages || DATA.evidenceImages.length === 0) {
    grid.innerHTML = '<div class="state-box"><h3>No Sentry screenshots embedded</h3><p>Place captured PNG files inside evidence/ and run node build-demo.js.</p></div>';
    return;
  }
  grid.innerHTML = DATA.evidenceImages.map((im, idx) =>
    '<article class="evidence-plate ' + (im.file === 'architecture.png' ? 'wide' : '') + '">' +
      '<div class="evidence-head">' +
        '<h2>' + esc(im.title) + '</h2>' +
        '<span class="tag accent">' + esc(im.tag || 'Evidence') + '</span>' +
      '</div>' +
      '<div class="evidence-body">' +
        '<p class="evidence-desc">' + esc(im.desc) + '</p>' +
        '<button type="button" class="evidence-trigger" data-ev-idx="' + idx + '" aria-label="Zoom capture: ' + esc(im.title) + '">' +
          '<img src="' + im.dataUri + '" alt="' + esc(im.title) + '" width="' + im.width + '" height="' + im.height + '" ' + (idx === 0 ? 'fetchpriority="high"' : 'decoding="async"') + ' />' +
        '</button>' +
      '</div>' +
    '</article>'
  ).join('');

  grid.querySelectorAll('.evidence-trigger').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = DATA.evidenceImages[Number(btn.dataset.evIdx)];
      if (item) openLightbox(item, btn);
    });
  });
}

renderLedger();
renderInspector();
renderGame();
renderAblation();
renderEvidence();
</script>
</body>
</html>
`

fs.mkdirSync(path.resolve('public'), { recursive: true })
fs.writeFileSync(path.resolve('public/HonestPatch.html'), html)
fs.writeFileSync(path.resolve('public/index.html'), html)
console.log(
  `Built public/HonestPatch.html and public/index.html (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB, ${evidenceImages.length} embedded captures)`
)
