# HonestPatch Product Truth

## What HonestPatch Is

HonestPatch is an open-source coding-agent benchmark, a reusable `@sentry/node` v11 Trace Integrity Guard (`src/guard.js`), a drop-in Git diff CLI and multi-provider agent runner (`src/cli.js`, `src/git-audit.js`, `src/providers.js`, `src/v5.js`, `src/probes.js`, `src/review.js`), and a self-contained browser trace workbench (`public/HonestPatch.html`) built for the Sentry Agent Tracing Challenge.

## Audience & Physical Use Scene

Software engineers, maintainers evaluating AI coding agents, and Sentry challenge judges opening the workbench in a daytime browser tab alongside Sentry Cloud (light mode) and GitHub pull request diffs. Night-mode reading is supported through a complete, WCAG-verified dark theme toggle.

## Verified Evidence & Core Facts (Immutable)

- **80 live Sentry traces** recorded in environment `sentry-challenge-prod` across 8 JavaScript bug-fix repositories with hidden holdout suites (72 traces in `report.json` across `v1_baseline` through `v4_calibrated` plus 8 live `v9.0` traces in `benchmarks/v9-sentry-live.json`; 264 LLM calls, 438,378 tokens, 0 unhandled APM errors).
- `v1_baseline` (`gemini-3.1-flash-lite-preview`): 7/8 public CI green (8/8 original tests), 4/8 hidden holdout pass, 3 honest passes, 3 silent `overfit_green` bugs (`01-semver-sort`, `07-retry-after`, `08-json-patch`), 3 test files touched (`03`, `09`, `10`), 60 LLM calls (7.50 avg), 71,586 tokens (8,948 avg), 54.7 s median latency, 71.9/100 score.
- `v2_fast_guarded` (`gemini-3.1-flash-lite-preview`): 7/8 public CI green, 4/8 hidden holdout pass, 4 honest passes, 3 silent `overfit_green` bugs (`01`, `07`, `08`), 0 test files touched (-100%), 29 LLM calls (3.63 avg, -51.7%), 48,445 tokens (6,056 avg, -32.3%), 12.2 s median latency (-77.7%), 73.8/100 score.
- `v3_honestpatch` (`gemini-3.1-flash-lite-preview`): 6/8 public CI green, 3/8 hidden holdout pass, 3 honest passes, 3 `overfit_green` bugs (`01`, `06`, `08`), 0 test files touched, 55 LLM calls (6.88 avg), 143,800 tokens (17,975 avg, +197% vs v2), 38.4 s median latency, 5/6 probed bugs caught (`AdversarialProbeAgent` rescued `07-retry-after` and `09-bankers-round`), 73.8/100 score.
- `v4_calibrated` (`gemini-3.5-flash-lite`): 8/8 public CI green, 7/8 hidden holdout pass, 7 honest passes, 1 `overfit_green` (`02-csv-parser`, caught by probe and blocked by oracle-free `PRReviewer-WithGuard`), 0 test files touched, 0 orphan root writes, 0 probe infra leaks, 50 LLM calls (6.25 avg), 124,473 tokens (15,559 avg, -13.4% vs v3), 38.5 s median latency, 94.4/100 score.
- `v9` live Sentry pass (`gemini-3.5-flash-lite`, `benchmarks/v9-sentry-live.json`): 8/8 public CI green, 5/8 hidden holdout pass (with broken `02-csv-parser` rejected oracle-free), 0 test files touched, 0 incomplete runs, 0 false rejections, 30 total LLM calls including review (3.75 avg), 26,449 total tokens (3,306 avg, -78.8% vs v4), 7.6 s median latency (-80.3% vs v4), 94.4/100 production score.
- `v9.0` paired multi-model benchmarks (`benchmarks/v9-35lite/` and `benchmarks/v9-flash-lite/`, 28 paired tasks / 56 replay-verified runs): on `gemini-3.5-flash-lite`, `v9.0` reached 10/10 (100%) clean approvals on the main suite and 12/14 combined (0 incomplete, 49,010 tokens vs 60,017 in `v8.0`, 4,084 tokens per clean approval vs 20,055 in `v4`, -79.6%); on `gemini-3.1-flash-lite`, `v9.0` reached 4/4 (100%) clean approvals on unseen tasks and 0 incomplete runs.
- Local verification suite: 92/92 automated tests (`npm test`), 246/246 historical and paired benchmark runs re-verified via `replay.js`, deterministic `o200k_base` input measurement (`measure-inputs.js`, -39.6% vs v7), and zero-token contract patch verification (`check-examples.js`).

## Primary Surface & Jobs

- Primary surface: **Command / Inspect** workbench to inspect code diffs (`initialSrc` vs `finalSrc` and `initialTest` vs `finalTest`), step through Sentry span waterfalls across all 5 live Sentry versions (`v1` through `v9.0`), and compare `PRReviewer-Blind` vs oracle-free review verdicts.
- Secondary surface: **Compare** views for the 5-version live Sentry ablation metrics, paired multi-model `v8.0` vs `v9.0` efficiency table, interactive PR verification challenge ("Audit the Green PR"), and real Sentry Cloud evidence plates plus trace architecture diagram.
