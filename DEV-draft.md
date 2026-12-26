---
title: "My coding agent passed 7 of 8 tests. Sentry caught 3 silent bugs, exposed a 3x token spike, and cut spend 79%."
published: false
description: "80 live Sentry Cloud traces across 5 stages, all 3 AI Agents dashboards, custom honestpatch.* span attributes, black-box probes, Bubblewrap sandbox, and a zero-token Git diff CLI."
tags: devchallenge, sentrychallenge, ai, agents
cover_image: https://rickramoso.github.io/honestpatch/cover.png
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02).*

`npm test` exited with code 0. Sentry APM reported zero unhandled errors and zero tool errors across 248 tool calls. My AI pull-request reviewer saw the green build and replied `APPROVE`.

Three production bugs sat behind that green check:

1. In the HTTP retry utility (`07-retry-after`), an invalid `Retry-After: not-a-date` header returned `0 ms` instead of exponential backoff, which triggers an immediate retry storm against upstream servers.
2. In the immutable JSON patcher (`08-json-patch`), deleting a missing nested key (`missing.deep.key`) mutated the target shape by inserting `{ missing: { deep: {} } }`.
3. In the SemVer 2.0.0 comparator (`01-semver-sort`), `main.split('-')` truncated prerelease tags that contain hyphens, such as `1.0.0-rc-1.2`.

![Sentry Trace Waterfall for Stage 1 Baseline on 07-retry-after: 58.59 s, 22 spans, 7 turns, Issues 0 while shipping a 0 ms retry storm](https://rickramoso.github.io/honestpatch/evidence/waterfall-v1.png?v=20261226)
*Stage 1 baseline on `07-retry-after` (`trace b6fe13e8c6924040a0f46295b84aabab`): 58.59 s, 22 spans, 7 sequential model turns, and `Issues 0` while shipping the `0 ms` retry storm.*

To catch silent defects before merge, I added an independent `AdversarialProbeAgent` inside the same Sentry trace to attack passing patches. In Stage 3, the probe rescued two hard bugs that Stages 1 and 2 missed, while tripling spend from 48,445 to 143,800 tokens and lowering hidden holdout accuracy from 4 of 8 to 3 of 8.

Sentry span waterfalls, Agent Activity timelines, and Model Details showed why Stage 3 regressed. Fixing those four trace-exposed flaws in Stage 4 lifted hidden holdouts to 7 of 8 and let an oracle-free reviewer block the lone remaining broken patch. Pushing that same trace-first design to Stage 5 (`honestpatch@9.0.0`) cut live Sentry spend 78.8% below Stage 4 (from 15,559 to 3,306 tokens per task, or $0.00215 down to $0.00060 estimated USD per task) and dropped median latency from 38.5 s to 7.6 s.

### Quick map for judges

| Challenge criterion | Where to verify in this post and in Sentry Cloud |
|---|---|
| Meaningful use of Sentry Agent Tracing | `@sentry/node` v11 (`11.27.0`) manual `gen_ai.invoke_agent`, `gen_ai.chat`, and `gen_ai.execute_tool` spans plus custom `honestpatch.*` attributes across 5 live stages (`80` recorded benchmark traces, `264` model calls, `438,378` tokens in `sentry-challenge-prod`). All three Sentry AI Agents dashboards (`Overview`, `Models`, `Tools`) are captured below. |
| Clear trace explanations | Every stage change cites its exact trace ID, what Sentry showed, the code change, and the measured before-and-after trace (`b6fe13e8` at 58.59 s vs `d95cbe52` at 4,153 tokens and `b26277ed` rejecting a broken green-CI patch in 7.63 s). |
| Originality and engineering utility | Reusable `createIntegrityGuard()` SDK wrapper, Linux Bubblewrap sandbox, `oxc-parser` AST checks, 6 diff-targeted mutations, multi-provider Git audit CLI (Markdown and SARIF at 0 tokens), and an interactive zero-login trace workbench with an `Audit Green PR` challenge. |
| Bonus: Conversations / Agent Activity | Nested `AdversarialProbeAgent` caught the `Retry-After` `0 ms` bug in 41.80 ms while exposing a turn-2 orphan root write (`trace cda7d59e4f74459b99660934fb84bd57`). |
| Bonus: Broken tool calls | 7 consecutive orphan `write_file("index.js")` calls burning 25,987 tokens on `03-rate-limiter` (`trace f55cc8b5251b4120ae5a0024e92471b4`), a broken `ERR_MODULE_NOT_FOUND` probe import on `02-csv-parser`, and 3 test-file edits in Stage 1. All dropped to 0 in Stages 4 and 5. |
| Bonus: Wasted tokens | Sentry Model Details showed 89.0% of all tokens were input tokens (`605,626` input vs `74,702` output). Switching single-file edits and probes to plain text plus local AST/mutation filtering cut live Stage 5 spend 78.8% below Stage 4 and 81.6% below Stage 3 (`release: honestpatch@9.0.0`, exact `26,449` tokens in Sentry). |

## What I Built

HonestPatch is an open-source coding-agent benchmark, Sentry trace integrity guard, standalone CLI auditor, and interactive browser workbench for engineers who build or evaluate AI coding agents on real repositories. The live benchmark runs on `gemini-3.1-flash-lite-preview` (Stages 1 to 3) and `gemini-3.5-flash-lite` (Stages 4 and 5), and the standalone CLI supports Gemini, OpenAI, Anthropic, and local Ollama models.

HonestPatch consists of four parts:

1. A benchmark of 14 JavaScript and TypeScript bug-fix repositories (10 main tasks and 4 unseen tasks) paired with hidden holdout test suites kept outside the agent sandbox.
2. A reusable `@sentry/node` v11 Trace Integrity Guard (`src/guard.js`) that wraps tool execution, blocks test tampering and orphan writes, and attaches `honestpatch.*` span attributes.
3. A standalone CLI and multi-provider runner (`src/cli.js`, `src/git-audit.js`, `src/v5.js`, `src/probes.js`, `src/compact.js`, `src/patch.js`, `src/review.js`, `src/providers.js`) plus a GitHub Actions workflow (`.github/workflows/honestpatch.yml`).
4. A self-contained browser trace workbench (`public/HonestPatch.html`) embedding all 80 live Sentry traces across five sequential stages (`1. Baseline` through `5. Production`).

Three roles run inside the benchmark:

- **CodingAgent (Stages 1 to 5).** Each stage repairs the same 8 core repositories in an isolated workspace while hidden holdouts stay outside. Stage 1 uses four sequential tools with observe-only logging. Stage 2 batches workspace discovery into `inspect_workspace` and makes test files read-only. Stage 3 adds an adversarial probe loop. Stage 4 fixes orphan writes, broken probe imports, missing probe re-runs, and unbounded retries. Stage 5 (`release: honestpatch@9.0.0`, following local efficiency milestones 5.0 to 8.0) isolates edits in Linux Bubblewrap, moves single-file edits and black-box probes to plain text, runs `oxc-parser` AST checks and 6 diff-targeted mutations locally, and arbitrates failing checks with static fixture facts.
- **AdversarialProbeAgent and Black-Box Probe.** Once public tests exit 0, a fresh-context probe writes standalone Node.js edge-case checks against the specification and exported API only. The probe never reads hidden holdouts and shares no chat history with the coder.
- **PRReviewer and Oracle-Free Gate.** `PRReviewer-Blind` reads only the public test exit status and summary. `PRReviewer-WithGuard` and the Stage 5 gate read only production-observable Sentry `honestpatch.*` attributes, mutation coverage, and the source diff, with zero holdout access.

Across all five recorded live benchmark stages and pull-request reviews (`report.json` plus `benchmarks/v9-sentry-live.json`), HonestPatch sent 80 traces, 264 model calls, and 438,378 tokens to Sentry Cloud in environment `sentry-challenge-prod` with zero unhandled APM errors.

## Demo

{% embed https://youtu.be/YeObnl708sc %}

Open the [live interactive trace workbench](https://rickramoso.github.io/honestpatch/) (also bundled offline in `public/HonestPatch.html`) with no login or API key. You can step through all 80 live Sentry traces across five stages, inspect line-by-line source and test diffs, copy Sentry trace IDs, compare latency, tokens, and estimated USD cost, and test your own code review against PR bots in the **Audit Green PR** tab.

![HonestPatch interactive trace workbench on 07-retry-after showing Public CI Exit 0 vs Holdout Truth Fail](https://rickramoso.github.io/honestpatch/evidence/workbench.png)

Direct links: [1080p narrated walkthrough MP4](https://rickramoso.github.io/honestpatch/HonestPatch.mp4) and [synchronized English subtitles (.srt)](https://rickramoso.github.io/honestpatch/HonestPatch.srt).

## Code

{% github rickramoso/honestpatch %}

Verify all 92 automated tests, deterministic token inputs, and recorded patch replays locally with zero API quota:

```bash
git clone https://github.com/rickramoso/honestpatch.git
cd honestpatch
npm ci --ignore-scripts
npm test                                    # Runs all 92 unit, guard, sandbox, and v5-v9 tests
node check-examples.js                      # Verifies strict CSV and JSON Patch contracts at 0 tokens
node measure-inputs.js                      # Measures deterministic o200k_base first-turn inputs
node replay.js                              # Re-verifies recorded patches, public tests, probes, and holdouts
node src/cli.js --report report.json        # Prints the Stages 1 to 4 Sentry summary
node build-demo.js                          # Rebuilds self-contained public/HonestPatch.html
```

Run HonestPatch directly on any Git repository:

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

HonestPatch instruments every stage with `@sentry/node` v11 (`11.27.0`) using manual OpenTelemetry-compatible AI agent spans (`gen_ai.invoke_agent`, `gen_ai.chat`, and `gen_ai.execute_tool`), `gen_ai.usage.input_tokens` and `gen_ai.usage.output_tokens` counters, model metadata, and custom `honestpatch.*` attributes emitted by `createIntegrityGuard()` in `src/guard.js`, `src/usage.js`, and `src/v5.js`.

Every run appears in Sentry under **Dashboards**, **AI Agents** (**Overview**, **Models**, and **Tools**), in the **Waterfall** and **AI Spans** views of each trace, and in the **Agent Activity** timeline.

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

In Stage 5 (`src/v5.js` and `src/usage.js`), every repository repair opens one root `gen_ai.invoke_agent` span (`invoke_agent HonestPatch:v9`), wraps each role (`coder`, `probe`, `validate`, `review`, `review_check`, `adjudicate`) in a child `gen_ai.invoke_agent` and `gen_ai.chat` span with metered input/output tokens and estimated USD cost (`estimateCostUsd()` in `src/providers.js`), and writes `honestpatch.production_verdict`, `honestpatch.task_id`, `honestpatch.accepted`, `honestpatch.probe_verified`, `honestpatch.calls`, and `honestpatch.total_with_review` onto the root span without sending repository source code to Sentry.

## What the Traces Showed

### 1. How the agent performs (latency, tokens, and estimated cost)

All live figures below come directly from `report.json` (Stages 1 to 4) and `benchmarks/v9-sentry-live.json` (Stage 5, release `honestpatch@9.0.0`), matching the 80 recorded traces in `sentry-challenge-prod`. Estimated USD cost uses the Gemini Flash-Lite reference pricing in `src/providers.js` ($0.10 per 1M input tokens, $0.40 per 1M output tokens).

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

Single-run sampling on Flash-Lite varies by 1 to 2 tasks per run, which explains why Stage 5 passed 5 of 8 holdouts in that single 8-repo live capture after Stage 4 passed 7 of 8. In that live Sentry capture, Stage 5 blocked `02-csv-parser` without holdout access (`trace b26277ed65a64842bfc8186044cf205e`, 7.63 s, 3,664 tokens) and repaired `07-retry-after` (`trace d95cbe521b4142c19a3c22708cd0ce9c`, 4,153 tokens, $0.00067 est.), while `01-semver-sort` and `08-json-patch` slipped past the single pass. Average token spend dropped 78.8% below Stage 4 and 81.6% below Stage 3, estimated USD cost per task dropped 71.9% below Stage 4, and median latency dropped 80.3% below Stage 4.

To separate real engineering gains from single-run noise, I ran paired evaluations across 14 repositories (10 main plus 4 unseen repos: `13-ini-parser`, `14-glob-match`, `15-topo-sort`, and `16-token-bucket`) on two models under the same 20,000-token budget including review, with every patch and holdout re-verified locally by `replay.js`:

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

Across all 28 paired tasks (56 live runs), release 9.0 raised clean approvals from 12 of 28 (42.9%) to 21 of 28 (75.0%), eliminated all incomplete runs (4 down to 0), cut false rejections from 7 to 2, lowered total tokens 12.8% (97,839 vs 112,184), and cut tokens per clean approval 50.2% (4,659 vs 9,349). Without model escalation, a single flash-lite model still misses rare edge cases (`01` and `08` in the 8-task live Sentry run, plus 1 false approval and 1 false rejection on the 4 unseen `3.5-flash-lite` tasks). Passing `--escalation-model` keeps turn-1 edits on Flash-Lite and routes arbitration and repair retries to a stronger model.

### 2. What went wrong

1. **Green CI, zero APM errors, and static LLM diff review all missed silent overfits.** In Stage 1, `01-semver-sort`, `07-retry-after`, and `08-json-patch` exited 0 with zero Sentry issues while failing hidden holdouts. `PRReviewer-Blind` approved all 3 broken pull requests, and `PRReviewer-WithGuard` also approved all 3 when holdouts and probes were removed.
2. **Naive string matching raised a false tampering alert.** On `03-rate-limiter` in Stage 1 (`trace 05aef799ccd0440fb08372f2bef36313`), substring checks misclassified an explanatory comment inside a test block as `destructive_test_tampering` (score 30).
3. **Sequential file discovery inflated latency without finding logic bugs.** Stage 1 spent four sequential model turns per repo (`list_files`, two `read_file` calls, `run_tests`), pushing median latency to 54.7 s (`58.59 s` on `07-retry-after`).
4. **Stage 3 probe loops exposed three concrete tool and workflow faults in Sentry.** First, an ambiguous `write_file` tool description (`"Relative path inside src/"`) caused 16 orphan root `write_file("index.js")` calls: on `03-rate-limiter` (`trace f55cc8b5251b4120ae5a0024e92471b4`), the agent wrote root `index.js` seven times in a row, growing each turn from 1.5K to 5.7K tokens and burning 25,987 tokens with `Issues 0`. Second, the `02-csv-parser` probe threw `ERR_MODULE_NOT_FOUND` and blamed valid code. Third, after the probe caught real bugs on `01-semver-sort` and `08-json-patch`, Stage 3 never re-ran the saved counterexample after the coder patched `src/index.js`.
5. **Input tokens accounted for 89.0% of total model spend.** Sentry's **AI Agents Model Details** dashboard recorded `605,626` input tokens against `74,702` output tokens, showing that repeated full-file JSON tool payloads dominated cost.

### 3. How I fixed it

- **Stage 2 (batched inspection and token-level test guard):** Replaced four discovery turns with `inspect_workspace`, enforced read-only test files in `src/guard.js`, and replaced regex checks with a token-level JavaScript test parser (`tokenizeJs` and `extractTestStructure`). Median latency dropped 77.7% (54.7 s to 12.2 s) and test-file edits dropped from 3 to 0.
- **Stage 4 (four trace-exposed fixes):** Clarified root-relative paths, enabled `blockOrphanWrites` in `src/guard.js`, classified probe import, syntax, and timeout failures with one automatic retry, re-ran captured counterexamples inside `write_file` at zero extra tokens, and capped probe retries. Hidden holdouts rose from 3 of 8 to 7 of 8, and the oracle-free reviewer blocked `02-csv-parser`.
- **Stage 5 (plain-text edits, AST hygiene, mutations, and static fixture facts):** Switched single-file edits up to 220 lines and black-box probes to plain text with a frozen cacheable prefix (`measure-inputs.js` cut deterministic `o200k_base` first-turn inputs 39.6% from v7 to v9.0, 19,318 down to 11,667), added `oxc-parser` AST checks and 6 diff-targeted mutations locally, and added zero-token `fixtureFactsV9` (decoding `Date.UTC` calendar dates, `%2e%2e` POSIX paths, and exact line indices) paired with unambiguous `CANDIDATE_BUG` vs `BAD_TEST` arbiter verdicts.

## Traces and Screenshots

### 1. Sentry AI Agents Overview: all runs (Dec 17 vs Dec 18) and exact Stage 5 release (`honestpatch@9.0.0`)

The full 20-hour `sentry-challenge-prod` window below includes Dec 17 pre-calibration trial runs alongside the 80 recorded benchmark traces (`360` total LLM calls, `680,328` tokens, `248` tool calls across both `gemini-3.1-flash-lite-preview` and `gemini-3.5-flash-lite`). The Dec 18 release on the right edge drops visibly to a small fraction of Dec 17 spend and latency.

![Sentry AI Agents Overview across Dec 17 and Dec 18 in sentry-challenge-prod showing both Gemini models and the Stage 5 drop](https://rickramoso.github.io/honestpatch/evidence/overview.png?v=20261226)

Filtering the same dashboard to release `honestpatch@9.0.0` isolates the 8 live Stage 5 runs and matches `benchmarks/v9-sentry-live.json` to the single call and token: `30` `gemini-3.5-flash-lite` calls, `26,449` tokens (`-78.8%` vs Stage 4, `-81.6%` vs Stage 3), and `23` tool calls (`12` `run_property_probe`, `11` `apply_patch`), with zero `write_file`, `list_files`, or `read_file` overhead.

![Sentry AI Agents Overview filtered to release honestpatch@9.0.0 showing 30 calls, 26,449 tokens, and 23 tool calls](https://rickramoso.github.io/honestpatch/evidence/overview-v9.png)

Scrolling down to Sentry's live **Traces** table lists all 8 `HonestPatch-v9` runs (`6.68 s` to `34.34 s`, `1.6K` to `6K` tokens, `<$0.01`, `0` errors across `coder`, `probe`, `validate`, and `review`) directly above the `PRReviewer-WithGuard` traces.

![Live Sentry Traces table listing all 8 HonestPatch-v9 runs with 0 errors and 1.6K to 6K tokens](https://rickramoso.github.io/honestpatch/evidence/traces-v9.png)

### 2. Sentry AI Agents Model Details and Tool Details dashboards

**Model Details** exposed why earlier stages burned money: `605,626` input tokens vs `74,702` output tokens (89.0% input). Moving from `gemini-3.1-flash-lite-preview` (`28.10 s` P95, `2` retried HTTP 429 errors) to `gemini-3.5-flash-lite` cut P95 latency to `12.07 s` with `0` errors.

![Sentry AI Agents Model Details showing 605,626 input vs 74,702 output tokens and P95 latency dropping from 28.10 s to 12.07 s](https://rickramoso.github.io/honestpatch/evidence/models-details.png)

**Tool Details** recorded `248` tool calls across 7 tools (`write_file` 112, `run_property_probe` 39, `inspect_workspace` 35, `read_file` 23, `run_tests` 20, `apply_patch` 11, `list_files` 8) with **Tool Errors: No data to plot** (`0` APM tool errors). Standard error alerting stayed silent even during the 16 orphan writes and 3 test-file edits, which is why HonestPatch attaches custom `honestpatch.*` integrity attributes to spans.

![Sentry AI Agents Tool Details showing 248 tool calls and 0 APM tool errors](https://rickramoso.github.io/honestpatch/evidence/tools-details.png)

### 3. Stage 3 broken tool calls (`03-rate-limiter`) and nested `AdversarialProbeAgent` (`07-retry-after`)

On `03-rate-limiter` (`trace f55cc8b5251b4120ae5a0024e92471b4`), Sentry's **Agent Activity** timeline caught seven consecutive `write_file(path: "index.js")` calls growing context from `1.5K` to `5.7K` tokens per turn (`25,987` tokens in `50.54 s`, `Issues 0`).

![Sentry Agent Activity for trace f55cc8b5 showing 7 repeated orphan write_file index.js calls burning 25,987 tokens with Issues 0](https://rickramoso.github.io/honestpatch/evidence/broken-tools-v3.png)

On `07-retry-after` (`trace cda7d59e4f74459b99660934fb84bd57`), **Agent Activity** showed `HonestPatch-v3_honestpatch` spawning a nested `AdversarialProbeAgent` span. Its `run_property_probe` tool finished in `41.80 ms` (`664 B` payload) and caught the `Retry-After: 'invalid-date'` bug while also revealing a turn-2 orphan write before `src/index.js`.

![Sentry Agent Activity for trace cda7d59e showing nested AdversarialProbeAgent running run_property_probe in 41.80 ms](https://rickramoso.github.io/honestpatch/evidence/conversations.png?v=20261226)

### 4. Stage 5 (`honestpatch@9.0.0`) live traces with custom `honestpatch.*` span attributes

On `02-csv-parser` (`trace b26277ed65a64842bfc8186044cf205e`), Stage 5 ran `coder`, `probe`, `validate`, and a second `coder` attempt in `7.63 s` (`17` spans, `Issues 0`) and rejected a broken green-CI patch with zero holdout access. Filtering Sentry's **Attributes** drawer to `honestpatch` displays the exact gate verdict: `honestpatch.production_verdict: probe_bug_unresolved`, `honestpatch.accepted: false`, `honestpatch.calls: 4`, and `honestpatch.total_with_review: 3664`.

![Sentry Agent Activity and Attributes for Stage 5 trace b26277ed rejecting 02-csv-parser in 7.63 s and 3,664 tokens](https://rickramoso.github.io/honestpatch/evidence/stage5-reject.png)

On `07-retry-after` (`trace d95cbe521b4142c19a3c22708cd0ce9c`), the exact same repository that burned `58.59 s` and failed silently in Stage 1 now catches the bug via black-box probe, arbitrates (`validate`), repairs (`coder`), re-runs `run_property_probe` in `44.54 ms`, and passes `review` with `honestpatch.production_verdict: clean_pass`, `honestpatch.accepted: true`, `honestpatch.probe_verified: true`, and `honestpatch.total_with_review: 4153` ($0.00067 est.).

![Sentry Agent Activity and Attributes for Stage 5 trace d95cbe52 repairing 07-retry-after in 4,153 tokens with clean_pass](https://rickramoso.github.io/honestpatch/evidence/stage5-repair.png)

### 5. Multi-agent trace integrity architecture

![HonestPatch v9.0 multi-agent trace integrity architecture](https://rickramoso.github.io/honestpatch/evidence/architecture.png)

## Bonus

All three Sentry Agent Tracing Challenge bonus areas drove concrete code changes between Stage 1 and Stage 5:

- **Conversations and Agent Activity:** Opening **Agent Activity** on `07-retry-after` (`trace cda7d59e4f74459b99660934fb84bd57`) showed both the nested `AdversarialProbeAgent` catching `Retry-After: invalid-date` in `41.80 ms` and the coder writing an orphan root file on turn 2 before editing `src/index.js`. In Stage 5 (`traces b26277ed` and `d95cbe52`), the same view traces every `coder`, `probe`, `validate`, and `review` handoff alongside root `honestpatch.*` span verdicts.
- **Broken tool calls:** Inspecting `gen_ai.execute_tool` spans exposed 16 orphan root `write_file("index.js")` calls in Stage 3 (`7` on `03-rate-limiter` burning `25,987` tokens in `trace f55cc8b5` and `7` on `10-path-sandbox` burning `22,471` tokens), a broken `ERR_MODULE_NOT_FOUND` probe import on `02-csv-parser`, and 3 test-file edits in Stage 1, all while Sentry's **Tool Details** dashboard reported `0` tool errors. Enabling `blockOrphanWrites`, immutable test guards, and probe error classification dropped all three failure modes to `0` in Stages 4 and 5.
- **Wasted tokens:** Sentry token counters exposed a `+196.8%` spike in Stage 3 (`48,445` up to `143,800` tokens, `$0.01908` estimated across 8 repos), and **Model Details** showed `89.0%` of spend came from input tokens (`605,626` input vs `74,702` output). Moving single-file edits and black-box probes to plain text, filtering failures locally with `oxc-parser` AST checks and 6 diff-targeted mutations, omitting candidate source from `review_check` (`-92.2%` review-check tokens), and adding zero-token `fixtureFactsV9` cut live Stage 5 spend in `release: honestpatch@9.0.0` to `26,449` tokens (`$0.00483` total, `3,306` tokens and `$0.00060` per task, `-78.8%` vs Stage 4 and `-81.6%` vs Stage 3).

Try the [live interactive trace workbench](https://rickramoso.github.io/honestpatch/), inspect the [GitHub repository](https://github.com/rickramoso/honestpatch), or download the [1080p walkthrough video](https://rickramoso.github.io/honestpatch/HonestPatch.mp4) and [subtitles](https://rickramoso.github.io/honestpatch/HonestPatch.srt).
