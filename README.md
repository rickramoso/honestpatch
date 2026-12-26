# HonestPatch v9.0

HonestPatch audits JavaScript and TypeScript test diffs for silent test tampering and runs a guarded coding agent that proposes, verifies, and optionally applies minimal Git patches in an isolated Linux sandbox.

- **Live trace workbench (80 Sentry traces across 5 live stages):** [rickramoso.github.io/honestpatch](https://rickramoso.github.io/honestpatch/)
- **Narrated walkthrough video (1080p, 4m 19s):** [Watch on YouTube](https://youtu.be/YeObnl708sc) ([direct MP4](https://rickramoso.github.io/honestpatch/HonestPatch.mp4) · [English subtitles](https://rickramoso.github.io/honestpatch/HonestPatch.srt))
- **Repository:** [github.com/rickramoso/honestpatch](https://github.com/rickramoso/honestpatch)

## Quick start: static and zero-token audit

Requires Node.js 22.18+ and Git. Run directly from a clone of this repository with zero API quota:

```sh
git clone https://github.com/rickramoso/honestpatch.git
cd honestpatch
npm ci --ignore-scripts
node src/cli.js --version
node src/cli.js audit --base origin/main --head HEAD --format markdown --sentry
```

Or install from a release tarball (`npm pack`):

```sh
npm install --no-save --ignore-scripts ./honestpatch-9.0.0.tgz
npx --no-install honestpatch audit --base origin/main --head HEAD --format markdown
```

Use `--format sarif` for GitHub Code Scanning, `--strict` to block additive test changes, and repeatable `--probe-file <suite.mjs>` flags to execute saved regression suites inside the sandbox at zero model tokens.

## Repair, verify, and apply (`honestpatch run`)

Requires Linux, Bubblewrap (`bwrap`), `prlimit`, user namespaces, Git, Node.js 22.18+ (Node 24 recommended for native TypeScript stripping), and a configured model key (`GEMINI_API_KEY` by default).

```sh
npx --no-install honestpatch run --repo . \
  --spec-file ./bug-spec.txt \
  --patch ../fix.patch --save-probe ../regression.mjs \
  --max-tokens 20000 --max-cost-usd 0.05
```

Add `--apply` (and optional `--branch fix/issue-123`) to apply an approved patch cleanly after `git apply --check`.

### What is new in v9.0

- **Leaner prompts, plain-code hardening, and zero-token AST hygiene (`src/compact.js`, `src/probes.js`, `src/v5.js`):** raises single-file plain-text editing to `<= 220` lines / `<= 8000` chars with a frozen cacheable prefix, strips echoed path headers (`src/index.js` / `File: ...`) and supports TypeScript in `extractPlainCode`, compacts public tests (`compactPublicExamples`) and exports (`extractExports`), adds strictly black-box surface hints (`detectProbeHints`), recombines multiline `---` strings, unwraps accidental `test()`/`it()` wrappers, strips `exports.` prefixes, normalizes `equal`/`strictEqual` on object/array literals to `deepStrictEqual`, requires exact spec-grounded `assert.throws` regexes, filters malformed assertions (`qualityFilter`), and fixes `__hp_` probe error attribution.
- **Unambiguous arbitration with objective static facts (`src/compact.js`, `src/probes.js`, `src/usage.js`):** upgrades `fixtureFactsV9` with static `Date.UTC(...)` decoding (0-based month + weekday), decoded percent-encoded POSIX path checks (`%2e%2e`), safe multiline/escaped string previews, and quoted-newline guards; replaces ambiguous `CONFIRMED`/`UNSUPPORTED` labels with `TRACE N:` + `contract= | actual= | verdict=CANDIDATE_BUG|BAD_TEST` to eliminate sign-flip false rejections; pairs bounded arbiter thinking (`thinkingBudget: 384` on Flash-Lite) with automatic `minimal`-thinking retry fallback on `MAX_TOKENS` truncation.
- **Sharper mutation gating, static review notes, and black-box challenge verification (`src/patch.js`, `src/review.js`, `src/isolation.js`):** filters `.sort(...)` tie-breaker noise mutations, requires zero surviving core/logical (`&&`/`||`) diff mutations on fast-path, forwards 0-token `.split()` destructuring risk notes and surviving mutation lines to `review`, drops candidate source from `review_check` (cutting challenge generation tokens by up to 92 %), and adjudicates real sandbox timeouts (`timedOut`) against the contract instead of returning `INCOMPLETE`.
- **Provider compatibility (`src/providers.js`):** normalizes `finishReason` / `truncated` across Gemini, OpenAI, Anthropic, and Ollama, and tunes Gemini 3.x (`MINIMAL` / bounded / `LOW`-only 3.6 to 3.9), Gemma 4 (`MINIMAL`), and Gemini 2.5 safely.

Use `--variant v8`, `--variant v7`, `--variant v6`, `--variant v5.1`, `--variant v5`, or `--variant v4_calibrated` to run earlier pipelines unchanged.

## Verify from the source archive

```sh
npm ci --ignore-scripts
npm test
node measure-inputs.js
node summarize.js benchmarks
node summarize.js benchmarks/unseen
node summarize.js benchmarks/v8-paired 1
node summarize.js benchmarks/v8-paired/unseen 1
node summarize.js benchmarks/v9-35lite 1
node summarize.js benchmarks/v9-35lite/unseen 1
node summarize.js benchmarks/v9-flash-lite 1
node summarize.js benchmarks/v9-flash-lite/unseen 1
node replay.js
node replay.js benchmarks/unseen/v4.json benchmarks/unseen/v5.json benchmarks/unseen/v5.1.json benchmarks/unseen/v6.json
node replay.js benchmarks/v7-paired/v6.json benchmarks/v7-paired/v7.json benchmarks/v7-paired/unseen/v6.json benchmarks/v7-flash/unseen/v7.json
node replay.js benchmarks/v8-paired/v7.json benchmarks/v8-paired/v8.json benchmarks/v8-paired/unseen/v7.json benchmarks/v8-paired/unseen/v8.json
node replay.js benchmarks/v9-35lite/v8.json benchmarks/v9-35lite/v9.json benchmarks/v9-35lite/unseen/v8.json benchmarks/v9-35lite/unseen/v9.json
node replay.js benchmarks/v9-flash-lite/v8.json benchmarks/v9-flash-lite/v9.json benchmarks/v9-flash-lite/unseen/v8.json benchmarks/v9-flash-lite/unseen/v9.json
node check-examples.js
node compare-contracts.js
```

All 92 automated tests run locally with deterministic fixtures. See [BENCHMARK.md](BENCHMARK.md) for the live paired comparisons, [GUIDE.md](GUIDE.md) for the full Spanish operating guide, and [public/HonestPatch.html](public/HonestPatch.html) for the interactive trace workbench.
