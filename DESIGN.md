---
version: alpha
name: Calibrated Bench
description: Cool mineral-paper metrology workbench for forensic AI agent trace auditing, contrasting green-CI claims against hidden holdout truth across five live Sentry stages.
colors:
  primary: "#14191F"
  secondary: "#46515E"
  accent: "#0F4C81"
  accent-soft: "#E5EFF8"
  neutral: "#F2F4F6"
  surface: "#FFFFFF"
  surface-subtle: "#F7F9FB"
  code-bg: "#F6F8FA"
  rail: "#E8ECF0"
  border: "#D2DAE2"
  border-strong: "#5D6A79"
  pass: "#146638"
  pass-ink: "#125931"
  pass-tint: "#E6F4EC"
  pass-border: "#8CC8A6"
  fail: "#B42318"
  fail-ink: "#9E1C13"
  fail-tint: "#FCECEB"
  fail-border: "#E8A29C"
  warn: "#8A4B00"
  warn-ink: "#7A4200"
  warn-tint: "#FEF3E2"
  warn-border: "#DFB572"
  dark-ground: "#111518"
  dark-surface: "#181D22"
  dark-ink: "#ECEFF2"
  dark-accent: "#7AB4E6"
  dark-pass: "#62D492"
  dark-pass-solid-ink: "#0A1A11"
  dark-fail: "#F78379"
  dark-fail-solid-ink: "#1E0908"
typography:
  display:
    fontFamily: Bricolage Grotesque
    fontSize: 1.5rem
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  h2:
    fontFamily: Bricolage Grotesque
    fontSize: 1.25rem
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  h3:
    fontFamily: Bricolage Grotesque
    fontSize: 1rem
    fontWeight: 700
    lineHeight: 1.3
  body-md:
    fontFamily: Work Sans
    fontSize: 0.9375rem
    fontWeight: 400
    lineHeight: 1.55
  ui-md:
    fontFamily: Work Sans
    fontSize: 0.875rem
    fontWeight: 600
    lineHeight: 1.4
  label-sm:
    fontFamily: Work Sans
    fontSize: 0.8125rem
    fontWeight: 600
    lineHeight: 1.35
  code-sm:
    fontFamily: Red Hat Mono
    fontSize: 0.8125rem
    fontWeight: 400
    lineHeight: 1.5
  micro-sm:
    fontFamily: Red Hat Mono
    fontSize: 0.75rem
    fontWeight: 700
    lineHeight: 1.4
rounded:
  none: 0px
  xs: 4px
  sm: 6px
  md: 8px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 36px
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.surface}"
    typography: "{typography.ui-md}"
    rounded: "{rounded.sm}"
    padding: 10px
  button-primary-hover:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.sm}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    typography: "{typography.ui-md}"
    rounded: "{rounded.sm}"
    padding: 10px
  accent-chip:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.accent}"
    typography: "{typography.micro-sm}"
    rounded: "{rounded.xs}"
  workbench-shell:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.primary}"
    padding: 16px
  case-rail:
    backgroundColor: "{colors.rail}"
    textColor: "{colors.secondary}"
    rounded: "{rounded.none}"
    padding: 12px
  surface-panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    rounded: "{rounded.md}"
    padding: 16px
  subtle-panel:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.primary}"
    rounded: "{rounded.sm}"
    padding: 12px
  code-panel:
    backgroundColor: "{colors.code-bg}"
    textColor: "{colors.primary}"
    typography: "{typography.code-sm}"
    rounded: "{rounded.sm}"
    padding: 12px
  structural-divider:
    backgroundColor: "{colors.border}"
    textColor: "{colors.primary}"
  control-outline:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.border-strong}"
    rounded: "{rounded.sm}"
  verdict-pass:
    backgroundColor: "{colors.pass-tint}"
    textColor: "{colors.pass-ink}"
    typography: "{typography.micro-sm}"
    rounded: "{rounded.xs}"
  verdict-pass-solid:
    backgroundColor: "{colors.pass}"
    textColor: "{colors.surface}"
    rounded: "{rounded.xs}"
  verdict-pass-frame:
    backgroundColor: "{colors.pass-border}"
    textColor: "{colors.primary}"
    rounded: "{rounded.xs}"
  verdict-fail:
    backgroundColor: "{colors.fail-tint}"
    textColor: "{colors.fail-ink}"
    typography: "{typography.micro-sm}"
    rounded: "{rounded.xs}"
  verdict-fail-solid:
    backgroundColor: "{colors.fail}"
    textColor: "{colors.surface}"
    rounded: "{rounded.xs}"
  verdict-fail-frame:
    backgroundColor: "{colors.fail-border}"
    textColor: "{colors.primary}"
    rounded: "{rounded.xs}"
  verdict-warn:
    backgroundColor: "{colors.warn-tint}"
    textColor: "{colors.warn-ink}"
    typography: "{typography.micro-sm}"
    rounded: "{rounded.xs}"
  verdict-warn-solid:
    backgroundColor: "{colors.warn}"
    textColor: "{colors.surface}"
    rounded: "{rounded.xs}"
  verdict-warn-frame:
    backgroundColor: "{colors.warn-border}"
    textColor: "{colors.primary}"
    rounded: "{rounded.xs}"
  dark-shell:
    backgroundColor: "{colors.dark-ground}"
    textColor: "{colors.dark-ink}"
    padding: 16px
  dark-panel:
    backgroundColor: "{colors.dark-surface}"
    textColor: "{colors.dark-ink}"
    rounded: "{rounded.md}"
  dark-button-primary:
    backgroundColor: "{colors.dark-accent}"
    textColor: "{colors.dark-ground}"
    rounded: "{rounded.sm}"
  dark-button-pass:
    backgroundColor: "{colors.dark-pass}"
    textColor: "{colors.dark-pass-solid-ink}"
    rounded: "{rounded.sm}"
  dark-button-fail:
    backgroundColor: "{colors.dark-fail}"
    textColor: "{colors.dark-fail-solid-ink}"
    rounded: "{rounded.sm}"
---

## Overview

**Calibrated Bench** is a forensic engineering inspection surface modeled on precision metrology instruments and technical audit ledgers rather than generic dark-navy developer SaaS templates.

- **Design Read:** Reading this as a forensic agent-trace inspector and 5-stage ablation workbench for software engineers and Sentry Agent Tracing Challenge judges, in a Calibrated Bench visual language, dial **ENERGY 2 / RHYTHM 2 / MOTION 2**.
- **Surface Commit:** Primary surface is **Command / Inspect** (fast diff and Sentry span inspection across five sequential live Sentry stages: `1. Baseline`, `2. Guarded`, `3. Probe Spike`, `4. Calibrated`, and `5. Production`); secondary surface is **Compare** (5-stage live Sentry latency, token, and estimated USD cost ablation, trace debugging trail, paired multi-model table, green-CI judgment desk, and Sentry Cloud evidence plates).
- **Identity Motif:** The **Split Verdict Caliper**, a paired two-track alignment bar showing `PUBLIC CI` directly above `HOLDOUT TRUTH` with fixed-width outcome chips so green-CI divergence reads cleanly across the workbench, favicon, cover art, architecture diagram, and video.
- **Physical Scene:** Engineers inspect HonestPatch in daylight alongside light-mode Sentry Cloud traces and GitHub diffs, so Cool Mineral Paper (`#F2F4F6` / `#FFFFFF`) is the default ground; a full Dark Graphite Bench (`#111518` / `#181D22`) toggle supports night work with verified WCAG AA/AAA contrast in both modes.

## Colors

The active palette is capped at cool mineral neutrals plus one precision cobalt accent (`#0F4C81`), reserving semantic pass, fail, and warn pigments strictly for verified benchmark outcomes (never decorative chrome).

- **Primary Ink (`#14191F`) & Secondary Steel (`#46515E`):** High-legibility slate inks exceeding 6.8:1 contrast on light surfaces.
- **Neutral Ground (`#F2F4F6`), Bench Surface (`#FFFFFF`), and Case Rail (`#E8ECF0`):** Three calm luminance steps that separate navigation, code diffs, and span timelines without stacked borders or drop shadows.
- **Cobalt Precision Accent (`#0F4C81` light / `#7AB4E6` dark):** Used exclusively for the active view, active primary button, selected task indicator, caret, selection, and keyboard focus ring.
- **Semantic Audit Pigments:** Forest Pass (`#146638` / `#125931` on `#E6F4EC`), Signal Fail (`#B42318` / `#9E1C13` on `#FCECEB`), and Tradeoff Ochre (`#8A4B00` / `#7A4200` on `#FEF3E2`). Dark solid button hovers use dark ink tokens (`#0A1A11` on `#62D492` at 9.71:1, `#1E0908` on `#F78379` at 7.72:1). Every text-surface pair passes WCAG AA.
- **Zero Slop Hues:** No purple, violet, indigo, neon cyan, rainbow gradients, or warm-cream terracotta defaults.

## Typography

Three self-hosted open-source families with distinct roles, chosen outside AI-default rosters:

- **Bricolage Grotesque (`700`):** Display titles and section headings (`1rem`, `1.25rem`, `1.5rem`, `text-wrap: balance`), lending optical precision and unmistakable character without editorial-serif cliché.
- **Work Sans (`400`, `600`, `700`):** Body copy, controls, table headers, and UI labels (`0.75rem`, `0.8125rem`, `0.875rem`, `0.9375rem`); minimum functional size is `12px`, with `tabular-nums` on every metric, token count, USD estimate, and timestamp.
- **Red Hat Mono (`400`, `700`):** Strictly reserved for code diffs, file paths, Sentry trace IDs, span operations, and test outputs, never used as giant decorative headings.

## Layout

- **Single-Row Desktop Command Bar:** A compact sticky top bar (`header` + `nav`) stays on one row at desktop widths (`>= 1080px`) and leads directly into the forensic inspector without a marketing hero or four equal-weight KPI stat cards.
- **Varied Section Rhythm (RHYTHM 2):** The Inspector splits into a 292px filterable case rail (with a balanced 2x2 filter grid) and a two-column diff + waterfall canvas; 5-Stage Ablation pairs token/cost and latency bar charts with a clickable trace debugging trail and comparison tables; Audit the Green PR centers a single-column judgment desk (70ch max measure); Sentry Evidence pairs SDK instrumentation and bonus highlights with clickable live trace rows and full-width annotated telemetry plates.
- **Responsive Breakpoints:** Three designed states across desktop (`>= 1120px`), tablet (`720px` to `1119px`), and mobile (`< 720px`) where the mobile brand row pairs title and theme toggle on one line, multi-column grids collapse cleanly, tap targets hold `>= 44px`, Escape closes the expanded mobile task drawer, and horizontal overflow stays at `0px`.

## Elevation & Depth

- **Flat Precision by Default:** Panels sit flush on `#F2F4F6` with crisp `1px` hairlines (`#D2DAE2` structural, `#5D6A79` interactive control edges) rather than floating on uniform soft shadows.
- **Single Elevated Layer:** Only the native `<dialog>` evidence lightbox carries a calibrated offset shadow (`0 20px 48px rgba(20, 25, 31, 0.24)`) and backdrop scrim, visually separating zoomed Sentry screenshots from the workbench plane.

## Shapes

- **Controlled Radii:** `0px` on structural rail dividers, `4px` on status chips, tracks, and code blocks, `6px` on interactive buttons and inputs, `8px` on main workbench panels. Zero uniform pill-everything chrome and zero colored left-edge stripes on rounded boxes.

## Components

- **Split Verdict Caliper:** Paired two-row alignment bar contrasting `PUBLIC CI` and `HOLDOUT TRUTH` with fixed-width outcome chips (`74px`) and generous gauge tracks (`>= 110px`), never color-only and never misaligned.
- **5-Stage Selector:** Sequential stage buttons (`1. Baseline`, `2. Guarded`, `3. Probe Spike`, `4. Calibrated`, `5. Production`) mapping cleanly to the five live Sentry runs without version-number gaps.
- **Unified Code Diff Viewer:** Keyboard-navigable ARIA tablist toggling real line-by-line `Diff vs initial`, `Final file`, and `Test file diff` computed from embedded benchmark snapshots.
- **Interactive Span Waterfall:** Clickable native `<button>` span rows with proportional timeline bars, expandable span attribute drawer, real `Copy trace ID` action, and explicit `Play span trace`, `Pause replay`, `Step next`, and `Reset` controls gated on `@media (prefers-reduced-motion: no-preference)` for transitions.
- **PR Audit Desk:** Real code-diff evaluation flow where judges vote `Approve PR` or `Block PR` and compare their accuracy against `PRReviewer-Blind` and `PRReviewer-WithGuard`.
- **Resilient States:** Explicit empty state (filter reset), live status announcements (`role="status"`), and error fallback (missing run recovery).

## Do's and Don'ts

### Written Decision Log (antislop R-31)

- **Why cool mineral light ground with a dark graphite toggle:** Matches the real light-mode Sentry Cloud captures while giving night-time engineers a WCAG-verified dark bench.
- **Why Bricolage Grotesque + Work Sans + Red Hat Mono:** Self-hosted, crisp engineering character outside every overused AI font default.
- **Why Cobalt `#0F4C81` as sole accent:** Distinguishes active state and primary actions at 8.86:1 contrast without purple or cyan tech-slop.
- **Why sequential 5-stage labels instead of jumping from v4 to v9.0:** Shows all five live Sentry Cloud runs in clear chronological order while recording `honestpatch@9.0.0` in release metadata.
- **Why Command/Inspect workbench first instead of hero + 4 KPI cards:** Judges come to inspect real diffs, costs, and Sentry traces; opening on live evidence respects their time.
- **Why 1px structural hairlines instead of nested shadowed cards:** Maximizes code and waterfall readability while keeping visual hierarchy crisp.
- **Why custom geometric 16px SVG glyphs instead of emojis or Lucide:** Keeps a unified 1.5px instrument weight and avoids decorative AI emoji noise.

### Don'ts

- Never use the em dash character (U+2014) in UI copy, article prose, README, or video captions.
- Never place eyebrow pills above `<h1>` or colored vertical bars on the left edge of cards.
- Never ship decorative glow, glassmorphism stacks, fake macOS window dots, or placeholder stats.
- Never hide interactive actions inside `<div>` clicks or drop visible `:focus-visible` outlines.
