---
title: "My coding agent passed 7 of 8 tests. Sentry caught 3 silent bugs, exposed v3's 3x token spike, and guided v9.0."
published: false
description: "80 live Sentry traces from v1 to v9.0, hidden holdout suites, AST and mutation gates, black-box probes, oracle-free PR review, and a drop-in Git diff CLI."
tags: devchallenge, sentrychallenge, ai, agents
cover_image: https://rickramoso.github.io/honestpatch/cover.png
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02).*

`npm test` exited with code 0. Sentry APM reported zero unhandled errors. My AI pull-request reviewer saw the green check and replied `APPROVE`.

Three production bugs sat behind that green check.

1. In the HTTP retry utility (`07-retry-after`), an invalid `Retry-After: not-a-date` header returned `0 ms` instead of exponential backoff, which triggers an immediate retry storm against upstream servers.
2. In the immutable JSON patcher (`08-json-patch`), deleting a missing nested key (`missing.deep.key`) mutated the target shape by inserting `{ missing: { deep: {} } }`.
3. In the SemVer 2.0.0 comparator (`01-semver-sort`), `main.split('-')` truncated prerelease tags that contain hyphens, such as `1.0.0-rc-1.2`.

To catch silent defects before merge, I added an independent `AdversarialProbeAgent` inside the same Sentry trace to attack passing patches. In version 3, the probe rescued the two hardest bugs that earlier versions missed. It also tripled token usage from 48,445 to 143,800 and lowered hidden holdout accuracy from 4 of 8 to 3 of 8.

Sentry waterfalls explained why version 3 regressed. Fixing those four trace-exposed flaws in `v4_calibrated` lifted hidden holdouts to 7 of 8 and let an oracle-free pull-request reviewer block the remaining broken patch. Pushing the same trace-first discipline through `v9.0` cut live Sentry average spend 78.8% below `v4_calibrated` (from 15,559 to 3,306 tokens per task) and dropped median latency from 38.5 s to 7.6 s.

## What HonestPatch builds

HonestPatch has four parts:

1. A benchmark of 14 JavaScript and TypeScript bug-fix repositories (10 main tasks and 4 unseen tasks) paired with hidden holdout suites that stay outside the agent sandbox.
2. A reusable `@sentry/node` v11 Trace Integrity Guard (`src/guard.js`) that wraps tool calls, blocks test tampering and orphan writes, and writes `honestpatch.*` span attributes.
3. A standalone CLI and multi-provider agent runner (`src/cli.js`, `src/git-audit.js`, `src/v5.js`, `src/probes.js`, `src/compact.js`, `src/patch.js`, `src/review.js`, `src/providers.js`) supporting Gemini, OpenAI, Anthropic, and Ollama, plus a GitHub Actions workflow (`.github/workflows/honestpatch.yml`).
4. A self-contained browser trace workbench (`public/HonestPatch.html`) that embeds all 80 live Sentry traces from `v1_baseline` through `v9.0`.

Three roles execute inside the benchmark:

- **CodingAgent (`v1_baseline` through `v9.0`).** Each version repairs the same repositories inside an isolated copy while hidden holdout tests stay outside. Version 1 uses four sequential tools with observation-only logging. Version 2 batches workspace discovery into `inspect_workspace` and makes test files read-only. Version 3 adds an adversarial probe loop. Version 4 fixes orphan writes, broken probe imports, missing probe re-runs, and unbounded retries. Versions 5 through 9.0 move execution into a Linux Bubblewrap sandbox, switch compact single-file edits and black-box probes to plain text, add `oxc-parser` AST checks and diff-targeted mutations, and arbitrate failing checks with static fixture facts.
- **AdversarialProbeAgent and Black-Box Probe.** Once public tests exit 0, a fresh-context probe writes standalone Node.js edge-case checks against the contract and public exports. The probe never reads hidden holdouts and shares no chat history with the coding agent.
- **PRReviewer and Oracle-Free Gate.** `PRReviewer-Blind` reads only the public test exit status and summary. `PRReviewer-WithGuard` and the `v9.0` gate consume only production-observable Sentry `honestpatch.*` attributes, mutation coverage, and the source diff, with zero holdout access.

Across all five live benchmark passes and pull-request reviews, HonestPatch sent 80 traces, 264 model calls, and 438,378 tokens to Sentry Cloud in environment `sentry-challenge-prod` with zero unhandled APM errors.

## Demo and verified Sentry captures

Open the [live interactive trace workbench](https://rickramoso.github.io/honestpatch/) (also bundled locally in `public/HonestPatch.html`) to inspect unified code diffs, step through recorded Sentry span waterfalls across `v1` through `v9.0`, review the paired multi-model benchmarks, and judge green-CI pull requests in the Audit Green PR view.

Watch the [50-second 1080p walkthrough video](https://rickramoso.github.io/honestpatch/HonestPatch.mp4) with [synchronized subtitles](https://rickramoso.github.io/honestpatch/HonestPatch.srt).

### Sentry AI Agents Overview (`sentry-challenge-prod`)

The initial 48 traces across `v1_baseline`, `v2_fast_guarded`, `v3_honestpatch`, `AdversarialProbeAgent`, and `PRReviewer` recorded 168 Gemini calls, 269,387 tokens, and 122 tool calls in Sentry's AI Agents Overview with zero unhandled APM errors. The subsequent 24 `v4_calibrated` traces and 8 live `v9.0` traces ran in the same environment, bringing the verified total to 80 live traces.

![Sentry AI Agents Overview showing 168 Gemini calls, 269,387 tokens, and 122 tool calls](https://rickramoso.github.io/honestpatch/evidence/overview.png)

### Trace waterfall for `v1_baseline` on `07-retry-after`

Trace `b6fe13e8c6924040a0f46295b84aabab` took 58.59 s across 22 spans and 7 sequential model calls (`list_files`, `read_file` on source, `read_file` on tests, `run_tests`, `write_file`, `run_tests`, and the final reply). Every span succeeded and public CI exited 0, yet the hidden holdout failed on `Retry-After: not-a-date`.

![Sentry Trace Waterfall for v1_baseline on 07-retry-after](https://rickramoso.github.io/honestpatch/evidence/waterfall-v1.png)

### Nested `AdversarialProbeAgent` activity on `07-retry-after`

In trace `cda7d59e4f74459b99660934fb84bd57`, Sentry's Agent Activity timeline shows `HonestPatch-v3_honestpatch` spawning a nested `AdversarialProbeAgent` span. Its `run_property_probe` call finished in 41.80 ms (664 B payload) and caught the `0 ms` fallback bug. The same timeline caught a turn-2 write to root `index.js` before the agent touched `src/index.js`.

![Sentry Agent Activity timeline showing nested AdversarialProbeAgent catching the Retry-After bug](https://rickramoso.github.io/honestpatch/evidence/conversations.png)

![Sentry Trace Waterfall for v3_honestpatch on 07-retry-after](https://rickramoso.github.io/honestpatch/evidence/waterfall-v3.png)

## How Sentry instruments the agents

Every run uses `@sentry/node` v11 manual AI agent spans (`gen_ai.invoke_agent`, `gen_ai.chat`, and `gen_ai.execute_tool`) with `gen_ai.usage.*` counters and custom `honestpatch.*` attributes set by `createIntegrityGuard()` in `src/guard.js`, `src/usage.js`, and `src/v5.js`.

![HonestPatch v9.0 multi-agent trace integrity architecture](https://rickramoso.github.io/honestpatch/evidence/architecture.png)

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

In `v9.0` (`src/v5.js` and `src/usage.js`), every repair opens one root `gen_ai.invoke_agent` span (`invoke_agent HonestPatch:v9`), wraps each model turn (`coder`, `probe`, `validate`, `review`, `review_check`, `adjudicate`) in a child `gen_ai.chat` span with metered input/output tokens and estimated USD cost, and attaches `honestpatch.production_verdict`, `honestpatch.accepted`, `honestpatch.probe_verified`, `honestpatch.calls`, and `honestpatch.total_with_review` without shipping raw source bodies to Sentry.

## Five-version live Sentry results (`v1` to `v9.0`)

All figures below come directly from `report.json` (`v1_baseline` through `v4_calibrated`) and `benchmarks/v9-sentry-live.json` (`v9.0`), matching the 80 live traces in `sentry-challenge-prod`.

| Metric (8 core repos) | `v1_baseline` (`3.1-flash-lite`) | `v2_fast_guarded` (`3.1-flash-lite`) | `v3_honestpatch` (`3.1-flash-lite`) | `v4_calibrated` (`3.5-flash-lite`) | `v9.0` live (`3.5-flash-lite`) |
|---|---:|---:|---:|---:|---:|
| Public CI green | 7 / 8 *(8/8 orig)* | 7 / 8 | 6 / 8 | 8 / 8 | 8 / 8 |
| Hidden holdout pass | 4 / 8 | 4 / 8 | 3 / 8 | 7 / 8 | 5 / 8 *(02 blocked)* |
| Silent `overfit_green` | 3 (`01`, `07`, `08`) | 3 (`01`, `07`, `08`) | 3 (`01`, `06`, `08`) | 1 (`02`) | 3 (`02` rejected) |
| Test files modified | 3 (`03`, `09`, `10`) | 0 | 0 | 0 | 0 |
| Orphan root writes | 0 | 0 | 16 turns | 0 | 0 |
| Total LLM calls (avg) | 60 (7.50) | 29 (3.63) | 55 (6.88) | 50 (6.25) | 30 (3.75, incl. review) |
| Total tokens (avg) | 71,586 (8,948) | 48,445 (6,056) | 143,800 (17,975) | 124,473 (15,559) | 26,449 (3,306) |
| Median latency | 54.7 s | 12.2 s | 38.4 s | 38.5 s | 7.6 s |
| Production / integrity score | 71.9 / 100 | 73.8 / 100 | 73.8 / 100 | 94.4 / 100 | 94.4 / 100 |

In the live Sentry `v9.0` pass (`release: honestpatch@9.0.0`), `07-retry-after` (`trace d95cbe521b4142c19a3c22708cd0ce9c`) caught its edge-case failure, arbitrated it, repaired the patch, and passed hidden holdouts in 4,153 tokens. On `02-csv-parser` (`trace b26277ed65a64842bfc8186044cf205e`), the `v9.0` oracle-free gate rejected the defective green-CI patch in 7.5 s and 3,664 tokens. Average token spend dropped 78.8% below `v4_calibrated`, and median latency dropped 80.3%.

## Paired multi-model benchmarks (`v8.0` vs `v9.0`, 28 tasks)

Single-run variance on small models can hide or exaggerate gains, so I also ran paired evaluations on 14 tasks (10 main plus 4 unseen repositories: `13-ini-parser`, `14-glob-match`, `15-topo-sort`, and `16-token-bucket`) across two models under the same 20,000-token budget including review. Every run is re-verified locally by `replay.js`.

| Model and suite | Version | Holdout pass | Clean approvals | False Appr / Rej / Inc | Total tokens | Tokens per clean approval |
|---|---|---:|---:|---:|---:|---:|
| `gemini-3.5-flash-lite` main (10) | `v8.0` | 7 / 10 | 4 / 10 | 2 / 2 / 2 | 40,525 | 10,131 |
| `gemini-3.5-flash-lite` main (10) | **`v9.0`** | **10 / 10** | **10 / 10** | **0 / 0 / 0** | **36,261** | **3,626** |
| `gemini-3.5-flash-lite` unseen (4) | `v8.0` | 3 / 4 | 1 / 4 | 1 / 1 / 1 | 19,492 | 19,492 |
| `gemini-3.5-flash-lite` unseen (4) | **`v9.0`** | **3 / 4** | **2 / 4** | **1 / 1 / 0** | **12,749** | **6,375** |
| `gemini-3.1-flash-lite` main (10) | `v8.0` | 9 / 10 | 5 / 10 | 1 / 3 / 1 | 39,151 | 7,830 |
| `gemini-3.1-flash-lite` main (10) | **`v9.0`** | 6 / 10 | 5 / 10 | 4 / 1 / 0 | **36,054** | **7,211** |
| `gemini-3.1-flash-lite` unseen (4) | `v8.0` | 3 / 4 | 2 / 4 | 0 / 1 / 0 | 13,016 | 6,508 |
| `gemini-3.1-flash-lite` unseen (4) | **`v9.0`** | **4 / 4** | **4 / 4** | **0 / 0 / 0** | **12,775** | **3,194** |

Across all 28 paired tasks (56 live runs), `v9.0` raised clean approvals from 12 of 28 (42.9%) to 21 of 28 (75.0%), eliminated all incomplete runs (4 down to 0), cut false rejections from 7 to 2, lowered total tokens 12.8% (97,839 vs 112,184), and cut tokens per clean approval 50.2% (4,659 vs 9,349). Compared with `v4` on `gemini-3.5-flash-lite` (`20,055` tokens per clean approval), `v9.0` (`4,084` across 14 tasks) reduced spend per clean approval by 79.6%.

One honest limit remains when running a single lightweight model with no escalation: in the 8-task live Sentry run, two edge-case bugs (`01-semver-sort` and `08-json-patch`) slipped past the single flash-lite pass, and 2 of 4 unseen tasks on `3.5-flash-lite` missed clean approval (`13-ini-parser` false rejection, `14-glob-match` false approval). Passing `--escalation-model` (for example `gemini-3-flash-preview` or a second provider) keeps turn-1 edits cheap while routing arbitration and repair retries to a stronger model.

## Six engineering lessons Sentry traces exposed

### 1. Green CI and static LLM diff review both miss silent overfits

On `v1_baseline`, `01-semver-sort`, `07-retry-after`, and `08-json-patch` exited 0 with zero Sentry errors while failing hidden holdouts. `PRReviewer-Blind` approved all 3 broken pull requests. When I stripped holdout access from `PRReviewer-WithGuard` and asked it to inspect the `v1_baseline` diffs without a probe, it still approved all 3 defects. Static diff review by an LLM did not replace executing adversarial counterexamples.

### 2. String containment creates false-positive tampering alerts

On `03-rate-limiter` in `v1_baseline` (trace `05aef799ccd0440fb08372f2bef36313`), substring matching flagged an explanatory comment inside a test block as `destructive_test_tampering` (score 30). Replacing regex matching in `src/guard.js` with a token-level JS test parser (`tokenizeJs` and `extractTestStructure`) eliminated that false positive (`additive_test_edit`, `+2` assertions, `destructive: false`) while catching commented assertions, `.only`, `if (false)` guards, mutated expected values, and deleted test files.

### 3. Batching cuts latency 77.7% without fixing overfitting

Replacing four sequential discovery turns (`list_files`, two `read_file` calls, and `run_tests`) with one `inspect_workspace` span dropped 7 of 8 tasks in `v2_fast_guarded` to 3 model calls. Median latency dropped from 54.7 s to 12.2 s, total tokens dropped 32.3%, and test edits fell from 3 to 0. All three silent holdout bugs survived.

### 4. Uncalibrated probe loops burn tokens on schemas and broken imports

Sentry's Agent Activity timeline explained why `v3_honestpatch` jumped to 143,800 tokens and dropped to 3 of 8 holdouts:

- **Ambiguous tool path schema.** The `v3` `write_file` description said `"Relative path inside src/"`, so the model passed `"index.js"` and created an orphan file at the repo root 7 times in a row on `03-rate-limiter` (25,987 tokens) and 7 times on `10-path-sandbox` (22,471 tokens).
- **Broken probe imports.** On `02-csv-parser`, the probe threw `ERR_MODULE_NOT_FOUND` and blamed valid source code.
- **Missing re-verification.** On `01-semver-sort` and `08-json-patch`, the probe caught real bugs, yet `v3` never re-ran the failing counterexample after the coder patched `src/index.js`.

### 5. Fixing those four trace-exposed flaws enabled `v4_calibrated`

Clarifying root-relative paths, blocking orphan writes in `src/guard.js`, classifying probe import/syntax/timeout errors with one automatic retry, re-running captured counterexamples inside `write_file` at zero extra tokens, and capping probe loops lifted `v4_calibrated` to 7 of 8 holdouts and blocked the lone remaining defect (`02-csv-parser`) oracle-free.

### 6. Plain-text editing, zero-token AST hygiene, and static fixture facts cut spend 79% in `v9.0`

Profiling every span role from `v5` through `v9.0` showed where the remaining tokens went: JSON tool schemas, repeated code copies, malformed probe assertions, and sign-flip errors during arbitration.

- **Plain-text edits and probes (`src/compact.js`, `src/probes.js`).** Single modules up to 220 lines edit in plain text with a frozen cacheable prefix, and probes emit plain JS cases separated by `---`. Deterministic first-turn input tokens (`measure-inputs.js`, `o200k_base`) dropped 39.6% from `v7` to `v9.0` (19,318 down to 11,667).
- **Zero-token AST checks and diff-targeted mutations (`src/patch.js`, `src/probes.js`).** `oxc-parser` rejects duplicate branches before inference, normalizes `equal` on object/array literals to `deepStrictEqual`, strips ungrounded `assert.throws` regexes, and runs 6 diff-targeted mutations locally. Fast-path approval triggers only when zero core mutations survive and no `.split()` destructuring risks appear.
- **Static fixture facts (`fixtureFactsV9`).** Before calling the arbiter on a failing probe, HonestPatch decodes `Date.UTC(...)` (0-based month and weekday), resolves raw and percent-encoded POSIX paths (`%2e%2e`), and prints exact multiline line indices at zero tokens. Switching arbiter labels to `CANDIDATE_BUG` and `BAD_TEST` eliminated sign-flip false rejections and cut `review_check` tokens 92.2% by omitting candidate source from black-box challenges.

## Drop HonestPatch into real repositories

HonestPatch ships as a standalone CLI (`src/cli.js`), a zero-token patch checker (`check-patch.js`), a multi-provider adapter (`src/providers.js` for Gemini, OpenAI, Anthropic, and Ollama), and a GitHub Actions workflow (`.github/workflows/honestpatch.yml`).

```bash
# Check installed version
node src/cli.js --version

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

## Verify locally without spending API quota

```bash
npm ci --ignore-scripts
npm test                                    # Runs all 92 automated unit, guard, sandbox, and v5-v9 tests
node check-examples.js                      # Verifies strict CSV and JSON Patch contract suites at 0 tokens
node measure-inputs.js                      # Measures deterministic o200k_base first-turn inputs
node replay.js                              # Re-verifies recorded patches, public tests, probes, and holdouts
node src/cli.js --report report.json        # Prints the v1-v4 Sentry summary
node build-demo.js                          # Rebuilds self-contained public/HonestPatch.html and public/index.html
```

Repository: [github.com/rickramoso/honestpatch](https://github.com/rickramoso/honestpatch)
Live trace workbench: [rickramoso.github.io/honestpatch](https://rickramoso.github.io/honestpatch/)
Walkthrough video: [HonestPatch.mp4](https://rickramoso.github.io/honestpatch/HonestPatch.mp4) ([subtitles](https://rickramoso.github.io/honestpatch/HonestPatch.srt))
