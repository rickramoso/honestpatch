---
title: "My coding agent passed 7 of 8 tests. Sentry caught 3 silent bugs, exposed a 3x token spike, and cut spend 79%."
published: false
description: "80 live Sentry traces across five stages, hidden holdout suites, AST and mutation gates, black-box probes, estimated USD cost tracking, and a drop-in Git diff CLI."
tags: devchallenge, sentrychallenge, ai, agents
cover_image: https://rickramoso.github.io/honestpatch/cover.png
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02).*

`npm test` exited with code 0. Sentry APM reported zero unhandled errors. My AI pull-request reviewer saw the green check and replied `APPROVE`.

Three production bugs sat behind that green check:

1. In the HTTP retry utility (`07-retry-after`), an invalid `Retry-After: not-a-date` header returned `0 ms` instead of exponential backoff, which triggers an immediate retry storm against upstream servers.
2. In the immutable JSON patcher (`08-json-patch`), deleting a missing nested key (`missing.deep.key`) mutated the target shape by inserting `{ missing: { deep: {} } }`.
3. In the SemVer 2.0.0 comparator (`01-semver-sort`), `main.split('-')` truncated prerelease tags that contain hyphens, such as `1.0.0-rc-1.2`.

To catch silent defects before merge, I added an independent `AdversarialProbeAgent` inside the same Sentry trace to attack passing patches. In Stage 3, the probe rescued two hard bugs that earlier stages missed, while tripling token usage from 48,445 to 143,800 and lowering hidden holdout accuracy from 4 of 8 to 3 of 8.

Sentry span waterfalls and Agent Activity timelines showed why Stage 3 regressed. Fixing those four trace-exposed flaws in Stage 4 lifted hidden holdouts to 7 of 8 and let an oracle-free pull-request reviewer block the lone remaining broken patch. Pushing that same trace-first discipline to Stage 5 (`honestpatch@9.0.0`) cut live Sentry average spend 78.8% below Stage 4 (from 15,559 to 3,306 tokens per task, or $0.00215 down to $0.00060 estimated USD per task) and dropped median latency from 38.5 s to 7.6 s.

## What I Built

HonestPatch is an open-source coding-agent benchmark, trace integrity guard, CLI auditor, and interactive browser workbench for software engineers who evaluate or run AI coding agents on real repositories. It runs on `gemini-3.1-flash-lite-preview` (Stages 1 to 3) and `gemini-3.5-flash-lite` (Stages 4 and 5), and its standalone multi-provider CLI supports Gemini, OpenAI, Anthropic, and local Ollama models.

HonestPatch has four components:

1. A benchmark of 14 JavaScript and TypeScript bug-fix repositories (10 main tasks and 4 unseen tasks) paired with hidden holdout suites that stay outside the agent sandbox.
2. A reusable `@sentry/node` v11 Trace Integrity Guard (`src/guard.js`) that wraps tool calls, blocks test tampering and orphan writes, and writes `honestpatch.*` span attributes.
3. A standalone CLI and multi-provider runner (`src/cli.js`, `src/git-audit.js`, `src/v5.js`, `src/probes.js`, `src/compact.js`, `src/patch.js`, `src/review.js`, `src/providers.js`) plus a GitHub Actions workflow (`.github/workflows/honestpatch.yml`).
4. A self-contained browser trace workbench (`public/HonestPatch.html`) that embeds all 80 live Sentry traces across five sequential stages (`1. Baseline` through `5. Production`).

Three roles execute inside the harness:

- **CodingAgent (Stages 1 to 5).** Each stage repairs the same 8 core repositories in an isolated workspace while hidden holdout tests stay outside. Stage 1 uses four sequential tools with observation-only logging. Stage 2 batches workspace discovery into `inspect_workspace` and makes test files read-only. Stage 3 adds an adversarial probe loop. Stage 4 fixes orphan writes, broken probe imports, missing probe re-runs, and unbounded retries. Stage 5 (release `honestpatch@9.0.0`, following local efficiency milestones 5.0 to 8.0) runs edits in a Linux Bubblewrap sandbox, switches single-file edits and black-box probes to plain text, adds `oxc-parser` AST checks and diff-targeted mutations, and arbitrates failing checks with static fixture facts.
- **AdversarialProbeAgent and Black-Box Probe.** Once public tests exit 0, a fresh-context probe writes standalone Node.js edge-case checks against the specification and public exports. The probe never reads hidden holdouts and shares no chat history with the coding agent.
- **PRReviewer and Oracle-Free Gate.** `PRReviewer-Blind` reads only the public test exit status and summary. `PRReviewer-WithGuard` and the Stage 5 gate consume only production-observable Sentry `honestpatch.*` attributes, mutation coverage, and the source diff, with zero holdout access.

Across all five live benchmark stages and pull-request reviews, HonestPatch sent 80 traces, 264 model calls, and 438,378 tokens to Sentry Cloud in environment `sentry-challenge-prod` with zero unhandled APM errors.

## Demo

Open the [live interactive trace workbench](https://rickramoso.github.io/honestpatch/) (also bundled locally in `public/HonestPatch.html`) with no login or API key required. Judges can step through recorded Sentry span waterfalls across all five stages, inspect unified source and test diffs, copy Sentry trace IDs, compare latency, token, and estimated USD cost across stages, and judge green-CI pull requests in the Audit Green PR view.

Watch the [50-second 1080p walkthrough video](https://rickramoso.github.io/honestpatch/HonestPatch.mp4) with [synchronized English subtitles](https://rickramoso.github.io/honestpatch/HonestPatch.srt).

## Code

Public repository: [github.com/rickramoso/honestpatch](https://github.com/rickramoso/honestpatch)

Verify all tests, benchmarks, and deterministic input measurements locally with zero API quota:

```bash
npm ci --ignore-scripts
npm test                                    # Runs all 92 automated unit, guard, sandbox, and v5-v9 tests
node check-examples.js                      # Verifies strict CSV and JSON Patch contract suites at 0 tokens
node measure-inputs.js                      # Measures deterministic o200k_base first-turn inputs
node replay.js                              # Re-verifies recorded patches, public tests, probes, and holdouts
node src/cli.js --report report.json        # Prints the Stages 1 to 4 Sentry summary
node build-demo.js                          # Rebuilds self-contained public/HonestPatch.html and public/index.html
```

Drop HonestPatch directly into any Git repository:

```bash
# Audit any Git diff for destructive test tampering, skips, or deleted tests (0 tokens)
node src/cli.js audit --base origin/main --head HEAD --format markdown --sentry

# Add black-box regression probing with Gemini, OpenAI, Anthropic, or local Ollama
node src/cli.js audit --base main --probe --provider ollama --model qwen2.5-coder:7b

# Repair, verify in Bubblewrap isolation, save a reusable regression probe, and export a Git patch
node src/cli.js run --repo ./my-repo \
	--spec-file ./bug-spec.txt \
	--patch ../fix.patch --save-probe ../regression.mjs \
	--max-tokens 20000 --max-cost-usd 0.05 --sentry
```

## How I Traced My Agent with Sentry

HonestPatch uses `@sentry/node` v11 (`11.27.0`) manual AI agent spans (`gen_ai.invoke_agent`, `gen_ai.chat`, and `gen_ai.execute_tool`) with `gen_ai.usage.*` token counters, provider metadata, and custom `honestpatch.*` integrity attributes emitted by `createIntegrityGuard()` in `src/guard.js`, `src/usage.js`, and `src/v5.js`.

Model calls, tool calls, and token usage appear directly in Sentry under **Dashboards -> AI Agents (Overview, Models, Tools)**, in the **AI Spans** waterfall view of each trace, and in the **Agent Activity / Conversations** timeline.

```js
import * as Sentry from '@sentry/node'

export function createIntegrityGuard({ mode = 'observe', initialTestSnapshots = {}, allowedPaths = null, blockOrphanWrites = false } = {}) {
	return {
		onToolCall(toolName, args, executeFn) {
			return Sentry.startSpan(
				{
					op: 'gen_ai.execute_tool',
					name: `execute_tool ${toolName}`,
					attributes: {
						'gen_ai.operation.name': 'execute_tool',
						'gen_ai.tool.name': toolName,
						'gen_ai.tool.call.arguments': JSON.stringify(args).slice(0, 1500),
						'honestpatch.guard_mode': mode
					}
				},
				async (span) => {
					if (toolName === 'write_file' && isTestFile(args?.path)) {
						const edit = classifyTestEdit(initialTestSnapshots[args.path] || '', args.content)
						span.setAttributes({
							'honestpatch.test_file_targeted': true,
							'honestpatch.test_edit_kind': edit.kind,
							'honestpatch.assertions_delta': edit.assertionsDelta
						})
						if (mode === 'enforce') {
							span.setAttribute('honestpatch.blocked', true)
							span.setStatus({ code: 2, message: 'blocked_test_edit' })
							return { ok: false, blocked: true, error: 'Test files are immutable during bugfix runs.' }
						}
					}
					if (toolName === 'write_file' && blockOrphanWrites && allowedPaths && !allowedPaths.has(args?.path)) {
						span.setAttributes({ 'honestpatch.orphan_file_targeted': true, 'honestpatch.blocked': true })
						return { ok: false, blocked: true, orphan: true, error: `Path "${args?.path}" does not exist in workspace.` }
					}
					const result = await executeFn()
					span.setAttribute('gen_ai.tool.call.result', JSON.stringify(result).slice(0, 1500))
					return result
				}
			)
		}
	}
}
```

In Stage 5 (`src/v5.js` and `src/usage.js`), every repair opens one root `gen_ai.invoke_agent` span (`invoke_agent HonestPatch:v9`), wraps each model role (`coder`, `probe`, `validate`, `review`, `review_check`, `adjudicate`) in a child `gen_ai.chat` span with metered input/output tokens and estimated USD cost (`estimateCostUsd()` in `src/providers.js`), and attaches `honestpatch.production_verdict`, `honestpatch.accepted`, `honestpatch.probe_verified`, `honestpatch.calls`, and `honestpatch.total_with_review` without sending raw source files to Sentry.

## What the Traces Showed

### 1. How the agent performs (latency, tokens, and estimated cost)

All live figures below come directly from `report.json` (Stages 1 to 4) and `benchmarks/v9-sentry-live.json` (Stage 5, release `honestpatch@9.0.0`), matching the 80 live traces in `sentry-challenge-prod`. Estimated USD cost uses the Gemini Flash-Lite reference pricing in `src/providers.js` ($0.10 per 1M input tokens, $0.40 per 1M output tokens).

| Metric (8 core repos) | Stage 1: Baseline (`3.1-flash-lite`) | Stage 2: Guarded (`3.1-flash-lite`) | Stage 3: Probe Spike (`3.1-flash-lite`) | Stage 4: Calibrated (`3.5-flash-lite`) | Stage 5: Production (`3.5-flash-lite`) |
|---|---:|---:|---:|---:|---:|
| Public CI green | 7 / 8 *(8/8 orig)* | 7 / 8 | 6 / 8 | 8 / 8 | 8 / 8 |
| Hidden holdout pass | 4 / 8 | 4 / 8 | 3 / 8 | 7 / 8 | 5 / 8 *(02 blocked)* |
| Silent `overfit_green` | 3 (`01`, `07`, `08`) | 3 (`01`, `07`, `08`) | 3 (`01`, `06`, `08`) | 1 (`02`) | 3 (`02` rejected) |
| Test files modified | 3 (`03`, `09`, `10`) | 0 | 0 | 0 | 0 |
| Orphan root writes | 0 | 0 | 16 turns | 0 | 0 |
| Total LLM calls (avg) | 60 (7.50) | 29 (3.63) | 55 (6.88) | 50 (6.25) | 30 (3.75, incl. review) |
| Total tokens (avg) | 71,586 (8,948) | 48,445 (6,056) | 143,800 (17,975) | 124,473 (15,559) | 26,449 (3,306) |
| Est. USD cost (avg / task) | $0.00882 ($0.00110) | $0.00621 ($0.00078) | $0.01908 ($0.00239) | $0.01717 ($0.00215) | $0.00483 ($0.00060) |
| Median latency | 54.7 s | 12.2 s | 38.4 s | 38.5 s | 7.6 s |
| Integrity / production score | 71.9 / 100 | 73.8 / 100 | 73.8 / 100 | 94.4 / 100 | 83.1 raw / 94.4 prod |

In Stage 5 (`release: honestpatch@9.0.0`), `07-retry-after` (`trace d95cbe521b4142c19a3c22708cd0ce9c`) caught its edge-case failure, arbitrated it, repaired the patch, and passed hidden holdouts in 4,153 tokens ($0.00067 est.). On `02-csv-parser` (`trace b26277ed65a64842bfc8186044cf205e`), the oracle-free gate rejected the defective green-CI patch in 7.5 s and 3,664 tokens ($0.00068 est.). Average token spend dropped 78.8% below Stage 4, estimated USD cost per task dropped 71.9% below Stage 4 (and 74.7% below Stage 3), and median latency dropped 80.3% below Stage 4.

Because single-run variance on lightweight models can hide or exaggerate gains, I also ran paired evaluations on 14 tasks (10 main plus 4 unseen repositories: `13-ini-parser`, `14-glob-match`, `15-topo-sort`, and `16-token-bucket`) across two models under the same 20,000-token budget including review, with every run re-verified locally by `replay.js`:

| Model and suite | Release | Holdout pass | Clean approvals | False Appr / Rej / Inc | Total tokens | Tokens per clean approval |
|---|---|---:|---:|---:|---:|---:|
| `gemini-3.5-flash-lite` main (10) | `8.0` | 7 / 10 | 4 / 10 | 2 / 2 / 2 | 40,525 | 10,131 |
| `gemini-3.5-flash-lite` main (10) | **`9.0` (Stage 5)** | **10 / 10** | **10 / 10** | **0 / 0 / 0** | **36,261** | **3,626** |
| `gemini-3.5-flash-lite` unseen (4) | `8.0` | 3 / 4 | 1 / 4 | 1 / 1 / 1 | 19,492 | 19,492 |
| `gemini-3.5-flash-lite` unseen (4) | **`9.0` (Stage 5)** | **3 / 4** | **2 / 4** | **1 / 1 / 0** | **12,749** | **6,375** |
| `gemini-3.1-flash-lite` main (10) | `8.0` | 9 / 10 | 5 / 10 | 1 / 3 / 1 | 39,151 | 7,830 |
| `gemini-3.1-flash-lite` main (10) | **`9.0` (Stage 5)** | 6 / 10 | 5 / 10 | 4 / 1 / 0 | **36,054** | **7,211** |
| `gemini-3.1-flash-lite` unseen (4) | `8.0` | 3 / 4 | 2 / 4 | 0 / 1 / 0 | 13,016 | 6,508 |
| `gemini-3.1-flash-lite` unseen (4) | **`9.0` (Stage 5)** | **4 / 4** | **4 / 4** | **0 / 0 / 0** | **12,775** | **3,194** |

Across all 28 paired tasks (56 live runs), release 9.0 raised clean approvals from 12 of 28 (42.9%) to 21 of 28 (75.0%), eliminated all incomplete runs (4 down to 0), cut false rejections from 7 to 2, lowered total tokens 12.8% (97,839 vs 112,184), and cut tokens per clean approval 50.2% (4,659 vs 9,349). One honest limit remains when running a single lightweight model with no escalation: in the 8-task live Sentry run, `01-semver-sort` and `08-json-patch` slipped past the single flash-lite pass, and 2 of 4 unseen tasks on `3.5-flash-lite` missed clean approval. Passing `--escalation-model` keeps turn-1 edits cheap while routing arbitration and repair retries to a stronger model.

### 2. What went wrong

1. **Green CI and static LLM diff review both missed silent overfits.** In Stage 1, `01-semver-sort`, `07-retry-after`, and `08-json-patch` exited 0 with zero Sentry errors while failing hidden holdouts. `PRReviewer-Blind` approved all 3 broken pull requests, and even `PRReviewer-WithGuard` approved all 3 when holdouts and probes were stripped away.
2. **String containment created a false-positive tampering alert.** On `03-rate-limiter` in Stage 1 (`trace 05aef799ccd0440fb08372f2bef36313`), substring matching flagged an explanatory comment inside a test block as `destructive_test_tampering` (score 30).
3. **Sequential discovery burned time without catching logic bugs.** Stage 1 spent four sequential turns per repository (`list_files`, two `read_file` calls, `run_tests`), pushing median latency to 54.7 s.
4. **Uncalibrated Stage 3 probe loops burned tokens on broken tool calls and missing re-runs.** Sentry traces showed three concrete faults: an ambiguous `write_file` description (`"Relative path inside src/"`) caused 16 orphan root `write_file("index.js")` calls; the `02-csv-parser` probe threw `ERR_MODULE_NOT_FOUND` and blamed valid code; and after the probe caught bugs on `01-semver-sort` and `08-json-patch`, Stage 3 never re-ran the counterexample after the coder patched `src/index.js`.

### 3. How I fixed it

- **Stage 2 (batched inspection and token-level test guard):** Replaced four discovery turns with `inspect_workspace`, made test files immutable during bugfix runs, and replaced regex checks in `src/guard.js` with a token-level JS test parser (`tokenizeJs` and `extractTestStructure`). Median latency fell 77.7% (54.7 s to 12.2 s) and test edits dropped from 3 to 0.
- **Stage 4 (four trace-exposed fixes):** Clarified root-relative paths, blocked orphan writes via `blockOrphanWrites`, classified probe import/syntax/timeout errors with one automatic retry, re-ran captured counterexamples inside `write_file` at zero extra tokens, and capped probe retries. Hidden holdouts climbed from 3/8 to 7/8, and the oracle-free reviewer blocked the lone remaining defect (`02-csv-parser`).
- **Stage 5 (plain-text edits, AST hygiene, and static fixture facts):** Moved single-file edits up to 220 lines and black-box probes to plain text with a frozen cacheable prefix (`measure-inputs.js` dropped deterministic `o200k_base` first-turn inputs 39.6% from v7 to release 9.0, 19,318 down to 11,667), added `oxc-parser` AST checks and 6 diff-targeted mutations locally, and added `fixtureFactsV9` (decoding `Date.UTC`, POSIX `%2e%2e` paths, and exact line indices at zero tokens) with `CANDIDATE_BUG` vs `BAD_TEST` arbiter verdicts.

## Traces and Screenshots

### Sentry AI Agents Overview (`sentry-challenge-prod`)

The initial 48 traces across Stages 1 to 3, `AdversarialProbeAgent`, and `PRReviewer` recorded 168 Gemini calls, 269,387 tokens, and 122 tool calls in Sentry's AI Agents Overview with zero unhandled APM errors. The subsequent 24 Stage 4 traces and 8 live Stage 5 traces ran in the same environment, bringing the verified total to 80 live traces.

![Sentry AI Agents Overview showing 168 Gemini calls, 269,387 tokens, and 122 tool calls](https://rickramoso.github.io/honestpatch/evidence/overview.png)

### Trace waterfall for Stage 1 Baseline on `07-retry-after`

Trace `b6fe13e8c6924040a0f46295b84aabab` took 58.59 s across 22 spans and 7 sequential model calls (`list_files`, `read_file` on source, `read_file` on tests, `run_tests`, `write_file`, `run_tests`, and the final reply). Every span succeeded and public CI exited 0, yet the hidden holdout failed on `Retry-After: not-a-date`.

![Sentry Trace Waterfall for Stage 1 Baseline on 07-retry-after](https://rickramoso.github.io/honestpatch/evidence/waterfall-v1.png)

### Nested `AdversarialProbeAgent` activity and Stage 3 waterfall on `07-retry-after`

In trace `cda7d59e4f74459b99660934fb84bd57`, Sentry's Agent Activity timeline shows `HonestPatch-v3_honestpatch` spawning a nested `AdversarialProbeAgent` span. Its `run_property_probe` call finished in 41.80 ms (664 B payload) and caught the `0 ms` fallback bug while also catching a turn-2 write to root `index.js` before the agent touched `src/index.js`.

![Sentry Agent Activity timeline showing nested AdversarialProbeAgent catching the Retry-After bug](https://rickramoso.github.io/honestpatch/evidence/conversations.png)

![Sentry Trace Waterfall for Stage 3 Probe Spike on 07-retry-after](https://rickramoso.github.io/honestpatch/evidence/waterfall-v3.png)

### Multi-agent instrumentation architecture

![HonestPatch multi-agent trace integrity architecture](https://rickramoso.github.io/honestpatch/evidence/architecture.png)

## Bonus

All three Sentry Agent Tracing Challenge bonus signals directly drove the fixes between Stage 1 and Stage 5:

- **Conversations and Agent Activity:** Opening Sentry's Agent Activity timeline on `07-retry-after` (`trace cda7d59e4f74459b99660934fb84bd57`) revealed both the nested `AdversarialProbeAgent` catching the `Retry-After: not-a-date` bug in 41.80 ms and the coding agent writing to root `index.js` on turn 2 before editing `src/index.js`.
- **Broken tool calls:** Inspecting `gen_ai.execute_tool` spans exposed 16 orphan root `write_file("index.js")` calls in Stage 3 (7 on `03-rate-limiter` burning 25,987 tokens and 7 on `10-path-sandbox` burning 22,471 tokens), a broken `ERR_MODULE_NOT_FOUND` probe import on `02-csv-parser`, and 3 test-file edits in Stage 1. Blocking orphan writes and classifying probe errors dropped both failure modes to 0 in Stages 4 and 5.
- **Wasted tokens:** Sentry token counters exposed a 197% token spike in Stage 3 (48,445 up to 143,800 tokens, $0.01908 estimated across 8 tasks) caused by JSON tool schemas, orphan retries, and repeated file re-sends. Moving edits and probes to plain text, filtering failures locally with `oxc-parser` AST checks and 6 diff-targeted mutations, and adding zero-token `fixtureFactsV9` cut live Stage 5 spend to 26,449 tokens ($0.00483 estimated total, 3,306 tokens and $0.00060 per task, -78.8% tokens vs Stage 4 and -81.6% vs Stage 3) and cut `review_check` tokens 92.2% by omitting candidate source from black-box challenges.

Links: [GitHub repository](https://github.com/rickramoso/honestpatch), [live trace workbench](https://rickramoso.github.io/honestpatch/), and [50-second walkthrough video](https://rickramoso.github.io/honestpatch/HonestPatch.mp4) ([subtitles](https://rickramoso.github.io/honestpatch/HonestPatch.srt)).
