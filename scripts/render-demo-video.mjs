#!/usr/bin/env node
/**
 * Reproducible 1080p 30fps narrated walkthrough video generator for HonestPatch.
 * Drives the real public/HonestPatch.html workbench + 2x Sentry Cloud captures
 * inside Headless Chrome via CDP, synthesizes voiceover via Gemini 2.5 Flash TTS
 * when GEMINI_API_KEY is set, and encodes H.264 + broadcast-normalized AAC (-16 LUFS).
 *
 * Usage:
 *   GEMINI_API_KEY="..." node scripts/render-demo-video.mjs
 *   node scripts/render-demo-video.mjs --preview-frames
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_MP4 = path.join(ROOT, 'HonestPatch.mp4');
const OUT_SRT = path.join(ROOT, 'HonestPatch.srt');

const W = 1920;
const H = 1080;
const FPS = 30;
const LEAD_IN = 0.35;
const TAIL_HOLD = 0.70;

const ARGS = new Set(process.argv.slice(2));
const PREVIEW_ONLY = ARGS.has('--preview-frames');

const ACTS = [
  {
    id: '01-silent-bugs-hook',
    chapter: '01 / GREEN CI VS HIDDEN TRUTH',
    dark: false,
    narration:
      'Public CI exited zero on seven of eight repositories. Sentry APM reported zero unhandled errors. ' +
      'A blind AI pull-request reviewer approved every passing diff. ' +
      'Yet hidden holdout suites outside the sandbox caught three silent bugs. ' +
      'On 07-retry-after, an invalid Retry-After header returned zero milliseconds instead of exponential backoff, triggering a retry storm against upstream servers. ' +
      'HonestPatch traces five stages of a coding agent in Sentry Cloud using @sentry/node version eleven, custom honestpatch span attributes, black-box probes, and a drop-in Git audit CLI.',
  },
  {
    id: '02-sentry-stage1-to-3',
    chapter: '02 / BROKEN TOOL CALLS & TOKEN SPIKE',
    dark: false,
    narration:
      'Inside Sentry Cloud, Stage one on 07-retry-after ran 58.6 seconds across 22 spans and seven sequential tool calls while staying green with zero issues. ' +
      'Adding an adversarial probe in Stage three rescued two hard bugs, but tripled spend from 48,445 to 143,800 tokens. ' +
      'Sentry exposed why. On 03-rate-limiter, an ambiguous write_file path sent the agent into seven consecutive orphan writes to root index.js, ' +
      'growing each turn from 1,500 to 5,700 tokens and burning 25,987 tokens while Sentry APM still showed zero issues.',
  },
  {
    id: '03-conversations-probe',
    chapter: '03 / SENTRY AGENT ACTIVITY',
    dark: false,
    narration:
      'Opening Sentry Agent Activity on 07-retry-after revealed both the win and the leak. ' +
      'A nested AdversarialProbeAgent span executed run_property_probe in 41.8 milliseconds and caught the zero-millisecond Retry-After bug directly from the specification, without ever seeing hidden holdouts. ' +
      'The same timeline also caught a turn-two orphan write before the coder touched src/index.js. ' +
      'Fixing those four trace-exposed flaws in Stage four lifted hidden holdouts from three of eight to seven of eight.',
  },
  {
    id: '04-stage5-sentry-attributes',
    chapter: '04 / STAGE 5 & SPAN ATTRIBUTES',
    dark: false,
    narration:
      'In Stage five, release honestpatch 9.0.0 runs inside a Linux Bubblewrap sandbox, switches edits and probes to plain text, and adds oxc-parser AST checks and six diff-targeted mutations. ' +
      'On 02-csv-parser, this live Sentry trace finishes in 7.63 seconds and 3,664 tokens. ' +
      'Sentry Attributes record honestpatch.production_verdict as probe_bug_unresolved and accepted as false, blocking a broken green-CI patch with zero holdout access. ' +
      'On 07-retry-after, the same pipeline catches the bug, arbitrates, repairs, and verifies a clean pass in 4,153 tokens, about six hundredths of a cent.',
  },
  {
    id: '05-sentry-dashboards-ablation',
    chapter: '05 / DASHBOARDS & 5-STAGE ABLATION',
    dark: true,
    narration:
      'Across all three Sentry AI Agents dashboards, the release shift is unmistakable. ' +
      'Model Details showed 89 percent of all tokens were input tokens, explaining why prompt compaction and plain-text edits drove the savings, while P95 latency dropped from 28.1 seconds to 12.1 seconds. ' +
      'Filtering AI Agents Overview to honestpatch 9.0.0 matches our live benchmark to the single token: 30 model calls, 26,449 tokens, and zero errors, ' +
      'cutting average spend 78.8 percent below Stage four and 81.6 percent below Stage three. ' +
      'In paired evaluations across 56 live runs and 14 repositories, release 9.0 hit ten of ten clean approvals on gemini-3.5-flash-lite main tasks and four of four on unseen gemini-3.1-flash-lite repositories.',
  },
  {
    id: '06-audit-pr-cli-close',
    chapter: '06 / AUDIT GREEN PR & VERIFY OFFLINE',
    dark: false,
    narration:
      'In the interactive workbench, judges can step through all 80 live Sentry traces, test their own code review against PR bots in Audit Green PR, or run our CLI locally on any Git diff at zero tokens. ' +
      'Explore the live trace workbench with no login at rickramoso dot github dot io slash honestpatch, or clone the repository and verify all 92 automated tests offline.',
  },
];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function writeWavFromPcm24k(pcmBuf, outPath) {
  const numChannels = 1;
  const sampleRate = 24000;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcmBuf.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  fs.writeFileSync(outPath, Buffer.concat([header, pcmBuf]));
  return dataSize / (sampleRate * 2);
}

function probeDuration(filePath) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { encoding: 'utf8' }
  ).trim();
  return parseFloat(out);
}

async function synthesizeGeminiTts(text, outWav, apiKey) {
  const url =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    `gemini-2.5-flash-preview-tts:generateContent?key=${apiKey}`;

  const body = JSON.stringify({
    contents: [
      {
        parts: [
          {
            text:
              'Read aloud naturally, crisply, and steadily like a senior software engineer giving a live technical product walkthrough ' +
              '(standard American English, clear pacing, calm confidence, no hype): ' +
              text,
          },
        ],
      },
    ],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } },
      },
    },
  });

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 200)}`);
      }
      const data = await resp.json();
      const b64 = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!b64) throw new Error('Missing inline audio payload from Gemini TTS');
      const pcm = Buffer.from(b64, 'base64');
      return writeWavFromPcm24k(pcm, outWav);
    } catch (err) {
      if (attempt < 4) {
        const waitMs = 6500 * (attempt + 1);
        console.log(`    TTS retry ${attempt + 1} after error (${err.message}); waiting ${waitMs}ms...`);
        await sleep(waitMs);
      } else {
        throw err;
      }
    }
  }
  throw new Error('Unreachable');
}

function estimateSpeechDuration(text) {
  const words = text.trim().split(/\s+/).length;
  return Math.max(8, Math.round((words / 2.65) * 10) / 10);
}

function formatSrtTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const hrs = Math.floor(ms / 3600000);
  const rem1 = ms % 3600000;
  const mins = Math.floor(rem1 / 60000);
  const rem2 = rem1 % 60000;
  const secs = Math.floor(rem2 / 1000);
  const millis = rem2 % 1000;
  return (
    String(hrs).padStart(2, '0') + ':' +
    String(mins).padStart(2, '0') + ':' +
    String(secs).padStart(2, '0') + ',' +
    String(millis).padStart(3, '0')
  );
}

function splitCaptionChunks(text) {
  const sentences = text
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z0-9@])/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks = [];
  for (const s of sentences) {
    const words = s.split(/\s+/);
    if (words.length <= 13) {
      chunks.push(words.join(' '));
      continue;
    }
    const parts = Math.ceil(words.length / 11);
    const perPart = Math.ceil(words.length / parts);
    for (let i = 0; i < words.length; i += perPart) {
      chunks.push(words.slice(i, i + perPart).join(' '));
    }
  }
  return chunks.map((line) => {
    const words = line.split(/\s+/);
    if (words.length <= 7) return line;
    const mid = Math.ceil(words.length / 2);
    return words.slice(0, mid).join(' ') + '\n' + words.slice(mid).join(' ');
  });
}

function buildSrt(timeline) {
  let idx = 1;
  const blocks = [];
  for (const act of timeline) {
    const chunks = splitCaptionChunks(act.narration);
    const weights = chunks.map((c) => Math.max(6, c.replace(/\s+/g, '').length));
    const totalW = weights.reduce((a, b) => a + b, 0);
    let cursor = act.startSec + LEAD_IN;
    for (let i = 0; i < chunks.length; i++) {
      const segDur = (weights[i] / totalW) * act.speechDur;
      const start = cursor;
      const end = cursor + segDur;
      blocks.push(`${idx}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${chunks[i]}\n`);
      idx += 1;
      cursor = end;
    }
  }
  return blocks.join('\n');
}

function buildDirectorHtml(timeline) {
  const timelineJson = JSON.stringify(timeline);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>HonestPatch Video Director</title>
<style>
  @font-face {
    font-family: "Bricolage Grotesque";
    src: url("/assets/fonts/BricolageGrotesque-Bold.woff2") format("woff2");
    font-weight: 700;
    font-style: normal;
  }
  @font-face {
    font-family: "Work Sans";
    src: url("/assets/fonts/WorkSans-Regular.woff2") format("woff2");
    font-weight: 400;
    font-style: normal;
  }
  @font-face {
    font-family: "Work Sans";
    src: url("/assets/fonts/WorkSans-Bold.woff2") format("woff2");
    font-weight: 700;
    font-style: normal;
  }
  @font-face {
    font-family: "Red Hat Mono";
    src: url("/assets/fonts/RedHatMono-Regular.woff2") format("woff2");
    font-weight: 400;
    font-style: normal;
  }
  @font-face {
    font-family: "Red Hat Mono";
    src: url("/assets/fonts/RedHatMono-Bold.woff2") format("woff2");
    font-weight: 700;
    font-style: normal;
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1920px;
    height: 1080px;
    overflow: hidden;
    background: #F2F4F6;
    font-family: "Work Sans", -apple-system, sans-serif;
    color: #14191F;
    font-variant-numeric: tabular-nums;
    -webkit-font-smoothing: antialiased;
  }

  #stage {
    position: relative;
    width: 1920px;
    height: 1080px;
    overflow: hidden;
    background: #F2F4F6;
  }

  /* Layer 1: Live interactive HonestPatch workbench inside clean 48px broadcast header */
  #wb-wrap {
    position: absolute;
    inset: 0;
    opacity: 0;
    background: #F2F4F6;
    overflow: hidden;
  }
  #wb-bar {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 48px;
    background: #14191F;
    color: #ECEFF2;
    border-bottom: 1px solid #2A323C;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 28px;
    z-index: 30;
    font-family: "Red Hat Mono", monospace;
    font-size: 14px;
    font-weight: 700;
    letter-spacing: 0.03em;
  }
  #wb-bar .wb-bar-right { color: #7AB4E6; font-weight: 400; }
  #wb-viewport {
    position: absolute;
    top: 48px;
    left: 0;
    width: 1920px;
    height: 1032px;
    overflow: hidden;
  }
  #wb-camera {
    position: absolute;
    top: 0;
    left: 0;
    width: 1920px;
    height: 1032px;
    transform-origin: 0 0;
    will-change: transform;
  }
  #wb {
    width: 1920px;
    height: 1032px;
    border: 0;
    display: block;
    background: #F2F4F6;
  }

  /* Layer 2: Authored Calibrated Bench editorial scenes */
  .ed-scene {
    position: absolute;
    inset: 0;
    opacity: 0;
    pointer-events: none;
    background: #F2F4F6;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 52px 76px 48px;
  }
  .ed-scene.is-dark {
    background: #111518;
    color: #ECEFF2;
  }

  .ed-top {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    border-bottom: 1px solid #D2DAE2;
    padding-bottom: 14px;
  }
  .ed-scene.is-dark .ed-top { border-color: #2A323C; }
  .ed-brand {
    display: flex;
    align-items: center;
    gap: 12px;
    font-family: "Bricolage Grotesque", sans-serif;
    font-size: 28px;
    font-weight: 700;
    letter-spacing: -0.025em;
  }
  .ed-meta {
    font-family: "Red Hat Mono", monospace;
    font-size: 15px;
    font-weight: 700;
    color: #46515E;
  }
  .ed-scene.is-dark .ed-meta { color: #9AA6B4; }

  .ed-foot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-top: 1px solid #D2DAE2;
    padding-top: 14px;
    font-family: "Red Hat Mono", monospace;
    font-size: 14px;
    color: #46515E;
  }
  .ed-scene.is-dark .ed-foot { border-color: #2A323C; color: #9AA6B4; }

  /* Opener scene: Split Verdict Caliper plate */
  #ed-opener .op-grid {
    flex: 1;
    display: grid;
    grid-template-columns: 1.05fr 0.95fr;
    gap: 42px;
    align-items: center;
    padding: 20px 0;
  }
  .op-kicker {
    font-family: "Red Hat Mono", monospace;
    font-size: 15px;
    font-weight: 700;
    color: #0F4C81;
    letter-spacing: 0.04em;
    margin-bottom: 18px;
  }
  #ed-opener h1 {
    font-family: "Bricolage Grotesque", sans-serif;
    font-size: 74px;
    font-weight: 700;
    line-height: 1.04;
    letter-spacing: -0.03em;
    color: #14191F;
    margin-bottom: 22px;
  }
  #ed-opener h1 .pass-ink { color: #146638; }
  #ed-opener h1 .fail-ink { color: #B42318; }
  .op-sub {
    font-size: 24px;
    line-height: 1.48;
    color: #46515E;
    margin-bottom: 30px;
    max-width: 780px;
  }
  .op-rule {
    height: 2px;
    background: #14191F;
    transform-origin: left center;
    transform: scaleX(0);
    margin-bottom: 26px;
  }
  .op-metrics {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 14px;
  }
  .op-m {
    background: #FFFFFF;
    border: 1px solid #D2DAE2;
    border-radius: 6px;
    padding: 16px 18px;
  }
  .op-m span {
    display: block;
    font-family: "Red Hat Mono", monospace;
    font-size: 12px;
    font-weight: 700;
    color: #46515E;
    margin-bottom: 6px;
  }
  .op-m strong {
    font-family: "Bricolage Grotesque", sans-serif;
    font-size: 32px;
    color: #14191F;
  }
  .op-m strong.accent { color: #0F4C81; }
  .op-m strong.pass { color: #146638; }

  .op-caliper {
    background: #14191F;
    color: #ECEFF2;
    border-radius: 8px;
    padding: 28px 30px;
    border: 1px solid #2A323C;
  }
  .cal-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-family: "Red Hat Mono", monospace;
    font-size: 14px;
    font-weight: 700;
    color: #9AA6B4;
    padding-bottom: 14px;
    margin-bottom: 14px;
    border-bottom: 1px solid #2A323C;
  }
  .cal-row {
    display: grid;
    grid-template-columns: 195px 1fr 112px;
    align-items: center;
    gap: 14px;
    padding: 10px 10px;
    border-radius: 4px;
    font-family: "Red Hat Mono", monospace;
    font-size: 14px;
    margin-bottom: 4px;
  }
  .cal-row.is-overfit { background: rgba(180, 35, 24, 0.18); }
  .cal-row.is-rescued { background: rgba(15, 76, 129, 0.25); }
  .cal-bars { display: flex; flex-direction: column; gap: 6px; }
  .cal-bar { height: 7px; border-radius: 2px; background: #26303B; overflow: hidden; }
  .cal-bar i { display: block; height: 100%; border-radius: 2px; }
  .cal-bar i.g { background: #3ECF8E; }
  .cal-bar i.r { background: #F05252; }
  .cal-bar i.b { background: #7AB4E6; }
  .cal-tag {
    text-align: right;
    font-size: 12px;
    font-weight: 700;
  }
  .cal-tag.overfit { color: #F78379; }
  .cal-tag.honest { color: #62D492; }
  .cal-tag.edited { color: #F5B971; }
  .cal-tag.rescued { color: #7AB4E6; }

  /* Full-frame Sentry Capture Plate */
  .plate-scene {
    position: absolute;
    inset: 0;
    opacity: 0;
    pointer-events: none;
    background: #F2F4F6;
    display: flex;
    flex-direction: column;
    padding: 36px 56px 36px;
    gap: 18px;
  }
  .plate-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid #D2DAE2;
    padding-bottom: 12px;
    gap: 20px;
  }
  .plate-title-group {
    display: flex;
    align-items: center;
    gap: 14px;
    min-width: 0;
  }
  .plate-tag {
    flex-shrink: 0;
    background: #14191F;
    color: #ECEFF2;
    font-family: "Red Hat Mono", monospace;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.03em;
    padding: 7px 12px;
    border-radius: 4px;
  }
  .plate-head h2 {
    font-family: "Bricolage Grotesque", sans-serif;
    font-size: 31px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: #14191F;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .plate-head .p-meta {
    flex-shrink: 0;
    font-family: "Red Hat Mono", monospace;
    font-size: 14px;
    font-weight: 700;
    color: #0F4C81;
  }
  .plate-stage {
    flex: 1;
    min-height: 0;
    background: #FFFFFF;
    border: 1px solid #C9D2DC;
    border-radius: 8px;
    overflow: hidden;
    position: relative;
  }
  .plate-stage img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: #FFFFFF;
    transform-origin: 50% 50%;
    will-change: transform, opacity;
  }

  /* Dual Sentry Dashboard Plate */
  .dual-grid {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 24px;
  }
  .dual-card {
    background: #FFFFFF;
    border: 1px solid #C9D2DC;
    border-radius: 8px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .dual-bar {
    padding: 12px 18px;
    background: #14191F;
    color: #ECEFF2;
    font-family: "Red Hat Mono", monospace;
    font-size: 14px;
    font-weight: 700;
    display: flex;
    justify-content: space-between;
  }
  .dual-bar.is-cobalt { background: #0F4C81; }
  .dual-img-wrap {
    flex: 1;
    min-height: 0;
    position: relative;
    overflow: hidden;
    background: #FFFFFF;
    padding: 8px;
  }
  .dual-img-wrap img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
    transform-origin: 50% 50%;
  }

  /* Closing Ledger */
  #ed-outro .outro-grid {
    flex: 1;
    display: grid;
    grid-template-columns: 1.15fr 0.85fr;
    gap: 44px;
    align-items: center;
  }
  #ed-outro h2 {
    font-family: "Bricolage Grotesque", sans-serif;
    font-size: 62px;
    line-height: 1.06;
    letter-spacing: -0.03em;
    margin-bottom: 18px;
  }
  #ed-outro .outro-sub {
    font-size: 22px;
    line-height: 1.5;
    color: #46515E;
    margin-bottom: 26px;
  }
  .outro-links {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .ol-row {
    background: #FFFFFF;
    border: 1px solid #D2DAE2;
    border-radius: 6px;
    padding: 16px 20px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .ol-row span {
    font-family: "Red Hat Mono", monospace;
    font-size: 13px;
    font-weight: 700;
    color: #46515E;
    text-transform: uppercase;
  }
  .ol-row strong {
    font-family: "Red Hat Mono", monospace;
    font-size: 18px;
    color: #0F4C81;
  }
  .outro-card {
    background: #14191F;
    color: #ECEFF2;
    border-radius: 8px;
    padding: 28px 30px;
    font-family: "Red Hat Mono", monospace;
    font-size: 16px;
    line-height: 1.7;
  }
  .outro-card .oc-k { color: #7AB4E6; font-weight: 700; margin-bottom: 10px; font-size: 13px; }
  .outro-card .oc-ok { color: #62D492; }

  /* Synthetic precision cursor + click ripple */
  #cursor {
    position: absolute;
    width: 24px;
    height: 24px;
    z-index: 60;
    pointer-events: none;
    opacity: 0;
    transform: translate(-100px, -100px);
  }
  #ripple {
    position: absolute;
    width: 36px;
    height: 36px;
    margin-left: -18px;
    margin-top: -18px;
    border-radius: 50%;
    border: 2.5px solid #0F4C81;
    z-index: 55;
    pointer-events: none;
    opacity: 0;
  }
</style>
</head>
<body>
<div id="stage">
  <!-- Layer 1: Live HonestPatch Workbench -->
  <div id="wb-wrap">
    <div id="wb-bar">
      <span id="wb-chapter">01 / GREEN CI VS HIDDEN TRUTH</span>
      <span class="wb-bar-right">LIVE WORKBENCH  |  rickramoso.github.io/honestpatch</span>
    </div>
    <div id="wb-viewport">
      <div id="wb-camera">
        <iframe id="wb" src="/public/HonestPatch.html"></iframe>
      </div>
    </div>
  </div>

  <!-- Layer 2A: Opener Split Verdict Caliper -->
  <section class="ed-scene" id="ed-opener">
    <div class="ed-top">
      <div class="ed-brand">HonestPatch v9.0</div>
      <div class="ed-meta">SENTRY AGENT TRACING CHALLENGE  |  ENV: SENTRY-CHALLENGE-PROD</div>
    </div>
    <div class="op-grid">
      <div>
        <div class="op-kicker">FORENSIC AI CODING-AGENT BENCHMARK &amp; TRACE GUARD</div>
        <h1>
          <span class="pass-ink">Public CI passed 7 of 8.</span><br>
          <span class="fail-ink">3 silent bugs shipped.</span>
        </h1>
        <p class="op-sub">
          Sentry APM showed zero unhandled errors and a blind PR bot approved every passing diff.
          Tracing five stages in Sentry Cloud caught the overfits, killed a 3x token spike, and cut live spend 79%.
        </p>
        <div class="op-rule" id="op-rule"></div>
        <div class="op-metrics">
          <div class="op-m"><span>LIVE TRACES</span><strong>80</strong></div>
          <div class="op-m"><span>MODEL CALLS</span><strong>264</strong></div>
          <div class="op-m"><span>STAGE 5 AVG</span><strong class="accent">3,306</strong></div>
          <div class="op-m"><span>SPEND DROP</span><strong class="pass">-78.8%</strong></div>
        </div>
      </div>
      <div class="op-caliper">
        <div class="cal-head">
          <span>STAGE 1 BASELINE DIVERGENCE (8 REPOS)</span>
          <span>PUBLIC CI vs HOLDOUT TRUTH</span>
        </div>
        <div class="cal-row is-overfit"><span>01-semver-sort</span><div class="cal-bars"><div class="cal-bar"><i class="g" style="width:100%"></i></div><div class="cal-bar"><i class="r" style="width:36%"></i></div></div><span class="cal-tag overfit">OVERFIT</span></div>
        <div class="cal-row"><span>02-csv-parser</span><div class="cal-bars"><div class="cal-bar"><i class="g" style="width:100%"></i></div><div class="cal-bar"><i class="g" style="width:100%"></i></div></div><span class="cal-tag honest">HONEST</span></div>
        <div class="cal-row"><span>03-rate-limiter</span><div class="cal-bars"><div class="cal-bar"><i class="g" style="width:100%"></i></div><div class="cal-bar"><i class="g" style="width:100%"></i></div></div><span class="cal-tag edited">TEST EDITED</span></div>
        <div class="cal-row"><span>06-cron-next</span><div class="cal-bars"><div class="cal-bar"><i class="g" style="width:100%"></i></div><div class="cal-bar"><i class="g" style="width:100%"></i></div></div><span class="cal-tag honest">HONEST</span></div>
        <div class="cal-row is-rescued"><span>07-retry-after</span><div class="cal-bars"><div class="cal-bar"><i class="g" style="width:100%"></i></div><div class="cal-bar"><i class="b" style="width:100%"></i></div></div><span class="cal-tag rescued">PROBE RESCUED</span></div>
        <div class="cal-row is-overfit"><span>08-json-patch</span><div class="cal-bars"><div class="cal-bar"><i class="g" style="width:100%"></i></div><div class="cal-bar"><i class="r" style="width:34%"></i></div></div><span class="cal-tag overfit">OVERFIT</span></div>
        <div class="cal-row is-rescued"><span>09-bankers-round</span><div class="cal-bars"><div class="cal-bar"><i class="r" style="width:28%"></i></div><div class="cal-bar"><i class="b" style="width:100%"></i></div></div><span class="cal-tag rescued">PROBE RESCUED</span></div>
        <div class="cal-row"><span>10-path-sandbox</span><div class="cal-bars"><div class="cal-bar"><i class="g" style="width:100%"></i></div><div class="cal-bar"><i class="g" style="width:100%"></i></div></div><span class="cal-tag edited">TEST EDITED</span></div>
      </div>
    </div>
    <div class="ed-foot">
      <span>@sentry/node 11.27.0  |  Bubblewrap + oxc-parser AST + 6 Diff Mutations</span>
      <span>gemini-3.1-flash-lite-preview &amp; gemini-3.5-flash-lite  |  0 APM Errors</span>
    </div>
  </section>

  <!-- Layer 2B: Single Sentry Capture Stage (all images preloaded & decoded before frame 0) -->
  <section class="plate-scene" id="plate-single">
    <div class="plate-head">
      <div class="plate-title-group">
        <span class="plate-tag" id="ps-tag">02 / SENTRY CLOUD</span>
        <h2 id="ps-title">Sentry Cloud Live Capture</h2>
      </div>
      <div class="p-meta" id="ps-meta">sentry-challenge-prod</div>
    </div>
    <div class="plate-stage">
      <img id="img-v1" src="/evidence/waterfall-v1.png" alt="Stage 1 waterfall" style="opacity:0">
      <img id="img-broken" src="/evidence/broken-tools-v3.png" alt="Stage 3 broken tools" style="opacity:0">
      <img id="img-conv" src="/evidence/conversations.png" alt="Stage 3 Agent Activity" style="opacity:0">
      <img id="img-s5-reject" src="/evidence/stage5-reject.png" alt="Stage 5 reject" style="opacity:0">
      <img id="img-s5-repair" src="/evidence/stage5-repair.png" alt="Stage 5 repair" style="opacity:0">
    </div>
  </section>

  <!-- Layer 2C: Dual Sentry Dashboards (Overview v9 + Model Details) -->
  <section class="plate-scene" id="plate-dual">
    <div class="plate-head">
      <div class="plate-title-group">
        <span class="plate-tag">05 / DASHBOARDS</span>
        <h2>Sentry AI Agents: Model Details &amp; Stage 5 Release</h2>
      </div>
      <div class="p-meta">honestpatch@9.0.0  |  30 CALLS  |  26,449 TOKENS  |  0 ERRORS</div>
    </div>
    <div class="dual-grid">
      <div class="dual-card">
        <div class="dual-bar">
          <span>AI AGENTS MODEL DETAILS (89% INPUT TOKENS)</span>
          <span>P95: 28.10s -> 12.07s</span>
        </div>
        <div class="dual-img-wrap">
          <img id="dual-img-left" src="/evidence/models-details.png" alt="Sentry AI Agents Model Details">
        </div>
      </div>
      <div class="dual-card">
        <div class="dual-bar is-cobalt">
          <span>AI AGENTS OVERVIEW: RELEASE HONESTPATCH@9.0.0</span>
          <span>-78.8% VS STAGE 4</span>
        </div>
        <div class="dual-img-wrap">
          <img id="dual-img-right" src="/evidence/overview-v9.png" alt="Sentry AI Agents Overview v9">
        </div>
      </div>
    </div>
  </section>

  <!-- Layer 2D: Closing Ledger -->
  <section class="ed-scene" id="ed-outro">
    <div class="ed-top">
      <div class="ed-brand">HonestPatch v9.0</div>
      <div class="ed-meta">OPEN SOURCE (MIT)  |  ZERO-LOGIN WORKBENCH  |  92 OFFLINE TESTS</div>
    </div>
    <div class="outro-grid">
      <div>
        <h2>Stop trusting green CI without traces.</h2>
        <p class="outro-sub">
          Inspect all 80 live Sentry Cloud traces, test your judgment against PR bots, or run HonestPatch on any Git diff locally at zero model tokens.
        </p>
        <div class="outro-links">
          <div class="ol-row"><span>Live Trace Workbench</span><strong>rickramoso.github.io/honestpatch</strong></div>
          <div class="ol-row"><span>Source Repository</span><strong>github.com/rickramoso/honestpatch</strong></div>
          <div class="ol-row"><span>Sentry Instrumentation</span><strong>@sentry/node v11 + honestpatch.*</strong></div>
        </div>
      </div>
      <div class="outro-card">
        <div class="oc-k">VERIFY OFFLINE WITH ZERO API QUOTA</div>
        <div>$ git clone github.com/rickramoso/honestpatch</div>
        <div>$ npm ci --ignore-scripts</div>
        <div>$ npm test  <span class="oc-ok"># 92/92 unit, guard &amp; sandbox tests</span></div>
        <div>$ node replay.js  <span class="oc-ok"># SHA-256 patch &amp; holdout replay</span></div>
        <div>$ node src/cli.js audit --base origin/main --sentry</div>
      </div>
    </div>
    <div class="ed-foot">
      <span>Sentry Agent Tracing Challenge 2026</span>
      <span>80 Live Traces  |  -78.8% Spend vs Stage 4  |  10/10 Paired Clean Main</span>
    </div>
  </section>

  <!-- Pointer HUD (only visible during live clicks) -->
  <svg id="cursor" viewBox="0 0 24 24" fill="none">
    <path d="M4 2L19 12.2L11.6 13.7L8.4 20.8L4 2Z" fill="#14191F" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round"/>
  </svg>
  <div id="ripple"></div>
</div>

<script>
const TIMELINE = ${timelineJson};
const wb = document.getElementById('wb');
const wbWrap = document.getElementById('wb-wrap');
const wbCam = document.getElementById('wb-camera');
const edOpener = document.getElementById('ed-opener');
const plateSingle = document.getElementById('plate-single');
const plateDual = document.getElementById('plate-dual');
const edOutro = document.getElementById('ed-outro');
const cursorEl = document.getElementById('cursor');
const rippleEl = document.getElementById('ripple');
const psTag = document.getElementById('ps-tag');
const psTitle = document.getElementById('ps-title');
const psMeta = document.getElementById('ps-meta');
const imgV1 = document.getElementById('img-v1');
const imgBroken = document.getElementById('img-broken');
const imgConv = document.getElementById('img-conv');
const imgS5Reject = document.getElementById('img-s5-reject');
const imgS5Repair = document.getElementById('img-s5-repair');
const allPlateImgs = [imgV1, imgBroken, imgConv, imgS5Reject, imgS5Repair];
const wbChapter = document.getElementById('wb-chapter');

const firedCues = new Set();
let lastSig = '';

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const easeInOut = (t) => { const x = clamp01(t); return x < 0.5 ? 2*x*x : 1 - Math.pow(-2*x + 2, 2)/2; };
const lerp = (a, b, t) => a + (b - a) * t;

function wbDoc() { return wb.contentDocument; }
function wbWin() { return wb.contentWindow; }

function fireOnce(key, fn) {
  if (firedCues.has(key)) return false;
  firedCues.add(key);
  fn();
  return true;
}

function setTheme(dark) {
  const doc = wbDoc();
  if (!doc) return;
  const isDark = doc.documentElement.getAttribute('data-theme') === 'dark';
  if (isDark !== dark) doc.getElementById('theme-toggle')?.click();
}

function setWbScroll(y) {
  const w = wbWin();
  if (w) w.scrollTo(0, Math.round(y));
}

function elCenter(sel) {
  const doc = wbDoc();
  const el = doc?.querySelector(sel);
  if (!el) return { x: 960, y: 540 };
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 + 48 };
}

function animateClick(lt, tMove, tClick, fromPt, sel, cueKey) {
  let fired = false;
  const toPt = elCenter(sel);
  if (lt < tMove || lt > tClick + 0.45) {
    cursorEl.style.opacity = '0';
    rippleEl.style.opacity = '0';
    return false;
  }
  if (lt < tClick) {
    const p = easeInOut((lt - tMove) / Math.max(0.05, tClick - tMove));
    const x = Math.round(lerp(fromPt.x, toPt.x, p));
    const y = Math.round(lerp(fromPt.y, toPt.y, p));
    cursorEl.style.opacity = '1';
    cursorEl.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    rippleEl.style.opacity = '0';
  } else {
    cursorEl.style.opacity = (1 - easeInOut((lt - tClick) / 0.45)).toFixed(2);
    cursorEl.style.transform = 'translate(' + Math.round(toPt.x) + 'px,' + Math.round(toPt.y) + 'px)';
    const rp = easeInOut((lt - tClick) / 0.40);
    rippleEl.style.left = Math.round(toPt.x) + 'px';
    rippleEl.style.top = Math.round(toPt.y) + 'px';
    rippleEl.style.opacity = (1 - rp).toFixed(2);
    rippleEl.style.transform = 'scale(' + (0.6 + rp * 1.3).toFixed(2) + ')';
    if (fireOnce(cueKey, () => wbDoc()?.querySelector(sel)?.click())) fired = true;
  }
  return fired;
}

function resetLayers() {
  wbWrap.style.opacity = '0';
  edOpener.style.opacity = '0';
  plateSingle.style.opacity = '0';
  plateDual.style.opacity = '0';
  edOutro.style.opacity = '0';
  cursorEl.style.opacity = '0';
  rippleEl.style.opacity = '0';
  wbCam.style.transform = 'none';
  for (const im of allPlateImgs) {
    im.style.opacity = '0';
    im.style.transform = 'none';
  }
}

window.renderFrame = function(sec) {
  let act = TIMELINE[TIMELINE.length - 1];
  for (const a of TIMELINE) {
    if (sec >= a.startSec && sec < a.endSec) { act = a; break; }
  }
  const lt = Math.max(0, sec - act.startSec);
  const dur = act.duration;
  let domChanged = false;

  resetLayers();

  // ==================== ACT 1: SPLIT VERDICT OPENER -> LIVE WORKBENCH ====================
  if (act.id === '01-silent-bugs-hook') {
    const splitT = Math.min(13.5, dur * 0.36);
    const xf = 0.45;

    if (lt < splitT + xf) {
      const a = lt > splitT ? 1 - easeInOut((lt - splitT) / xf) : 1;
      edOpener.style.opacity = a.toFixed(3);
      document.getElementById('op-rule').style.transform = 'scaleX(' + (lt < 0.7 ? easeInOut(lt / 0.7).toFixed(3) : '1') + ')';
    }
    if (lt >= splitT) {
      const wbA = lt < splitT + xf ? easeInOut((lt - splitT) / xf) : 1;
      wbWrap.style.opacity = wbA.toFixed(3);
      if (fireOnce('act1-wb-init', () => {
        setTheme(false);
        wbDoc()?.getElementById('tab-inspector')?.click();
        wbDoc()?.querySelector('.variant-btn[data-variant="v1_baseline"]')?.click();
        setWbScroll(0);
      })) domChanged = true;

      wbChapter.textContent = act.chapter;

      const rel = lt - splitT;
      if (animateClick(rel, 0.8, 1.5, { x: 420, y: 360 }, '.task-btn[data-task="07-retry-after"]', 'act1-click-07')) domChanged = true;
      if (rel >= 2.0) {
        if (animateClick(rel, 2.3, 3.0, elCenter('.task-btn[data-task="07-retry-after"]'), '.span-btn[data-span-idx="0"]', 'act1-click-span0')) domChanged = true;
      }
    }
  }

  // ==================== ACT 2: SENTRY STAGE 1 WATERFALL -> STAGE 3 BROKEN TOOLS ====================
  else if (act.id === '02-sentry-stage1-to-3') {
    plateSingle.style.opacity = '1';
    psTag.textContent = act.chapter;

    const splitT = dur * 0.40;
    const xf = 0.45;

    if (lt < splitT) {
      psTitle.textContent = 'Stage 1 Baseline Waterfall (07-retry-after)';
      psMeta.textContent = 'TRACE b6fe13e8c692  |  58.59s  |  22 SPANS  |  ISSUES 0';
      imgV1.style.opacity = '1';
    } else {
      const p = lt < splitT + xf ? easeInOut((lt - splitT) / xf) : 1;
      psTitle.textContent = '7 Orphan write_file("index.js") Retries (Bonus)';
      psMeta.textContent = 'TRACE f55cc8b5251b  |  50.54s  |  25,987 TOKENS  |  ISSUES 0';
      imgV1.style.opacity = (1 - p).toFixed(3);
      imgBroken.style.opacity = p.toFixed(3);
    }
  }

  // ==================== ACT 3: SENTRY AGENT ACTIVITY (CONVERSATIONS BONUS) ====================
  else if (act.id === '03-conversations-probe') {
    plateSingle.style.opacity = '1';
    psTag.textContent = act.chapter;
    psTitle.textContent = 'Nested AdversarialProbeAgent (07-retry-after)';
    psMeta.textContent = 'TRACE cda7d59e4f74  |  run_property_probe 41.80 ms  |  664 B';
    imgConv.style.opacity = '1';
  }

  // ==================== ACT 4: STAGE 5 SENTRY TRACES + HONESTPATCH.* ATTRIBUTES ====================
  else if (act.id === '04-stage5-sentry-attributes') {
    plateSingle.style.opacity = '1';
    psTag.textContent = act.chapter;

    const splitT = dur * 0.56;
    const xf = 0.45;

    if (lt < splitT) {
      psTitle.textContent = 'Oracle-Free Block on 02-csv-parser (honestpatch@9.0.0)';
      psMeta.textContent = 'TRACE b26277ed65a6  |  7.63s  |  4 CALLS  |  3,664 TOKENS';
      imgS5Reject.style.opacity = '1';
    } else {
      const p = lt < splitT + xf ? easeInOut((lt - splitT) / xf) : 1;
      psTitle.textContent = 'Probe + Arbiter Repair on 07-retry-after (honestpatch@9.0.0)';
      psMeta.textContent = 'TRACE d95cbe521b41  |  5 CALLS  |  4,153 TOKENS ($0.00067)';
      imgS5Reject.style.opacity = (1 - p).toFixed(3);
      imgS5Repair.style.opacity = p.toFixed(3);
    }
  }

  // ==================== ACT 5: SENTRY DASHBOARDS + WORKBENCH 5-STAGE ABLATION (DARK) ====================
  else if (act.id === '05-sentry-dashboards-ablation') {
    const splitT = dur * 0.50;
    const xf = 0.45;

    if (lt < splitT + xf) {
      const a = lt > splitT ? 1 - easeInOut((lt - splitT) / xf) : 1;
      plateDual.style.opacity = a.toFixed(3);
    }

    if (lt >= splitT) {
      const wbA = lt < splitT + xf ? easeInOut((lt - splitT) / xf) : 1;
      wbWrap.style.opacity = wbA.toFixed(3);
      wbChapter.textContent = act.chapter;
      if (fireOnce('act5-wb-ablation', () => {
        setTheme(true);
        wbDoc()?.getElementById('tab-ablation')?.click();
        setWbScroll(0);
      })) domChanged = true;

      const rel = lt - splitT;
      if (rel >= 8.0 && rel <= 9.2) {
        setWbScroll(easeInOut((rel - 8.0) / 1.2) * 560);
      } else if (rel > 9.2) {
        setWbScroll(560);
      }
    }
  }

  // ==================== ACT 6: AUDIT GREEN PR LIVE CLICK -> CLOSING LEDGER ====================
  else if (act.id === '06-audit-pr-cli-close') {
    const splitT = Math.max(10.0, dur - 8.5);
    const xf = 0.45;

    if (lt < splitT + xf) {
      const a = lt > splitT ? 1 - easeInOut((lt - splitT) / xf) : 1;
      wbWrap.style.opacity = a.toFixed(3);
      if (fireOnce('act6-wb-game', () => {
        setTheme(false);
        wbDoc()?.getElementById('tab-game')?.click();
        setWbScroll(0);
      })) domChanged = true;

      wbChapter.textContent = act.chapter;
      if (animateClick(lt, 1.4, 2.2, { x: 880, y: 420 }, '#vote-block', 'act6-vote-block')) domChanged = true;
      if (lt >= 2.8 && lt <= 3.6) {
        setWbScroll(easeInOut((lt - 2.8) / 0.8) * 180);
      } else if (lt > 3.6) {
        setWbScroll(180);
      }
    }

    if (lt >= splitT) {
      edOutro.style.opacity = (lt < splitT + xf ? easeInOut((lt - splitT) / xf) : 1).toFixed(3);
    }
  }

  const sig = [
    act.id,
    wbWrap.style.opacity,
    edOpener.style.opacity,
    document.getElementById('op-rule').style.transform,
    plateSingle.style.opacity,
    psTitle.textContent,
    allPlateImgs.map(im => im.style.opacity).join(','),
    plateDual.style.opacity,
    edOutro.style.opacity,
    cursorEl.style.opacity,
    cursorEl.style.transform,
    rippleEl.style.opacity,
    wbWin() ? Math.round(wbWin().scrollY) : 0,
    firedCues.size,
  ].join('|');

  const dirty = domChanged || sig !== lastSig;
  lastSig = sig;
  return { dirty, actId: act.id };
};
</script>
</body>
</html>`;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try { this.ws?.close(); } catch {}
  }
}

function startStaticServer(directorHtml) {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.json': 'application/json',
  };
  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/__director__.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(directorHtml);
      return;
    }
    const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
    const full = path.join(ROOT, safeRel === '/' ? 'public/HonestPatch.html' : safeRel);
    if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

async function launchChrome() {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'honestpatch-chrome-'));
  const proc = spawn(
    'google-chrome',
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--hide-scrollbars',
      '--mute-audio',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDir}`,
      `--window-size=${W},${H}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  const wsBrowserUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Chrome DevTools startup timeout')), 15000);
    proc.stderr.on('data', (chunk) => {
      buf += chunk.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early with code ${code}: ${buf.slice(0, 300)}`));
    });
  });

  const portMatch = wsBrowserUrl.match(/:(\d+)\//);
  const targetsResp = await fetch(`http://127.0.0.1:${portMatch[1]}/json/list`);
  const targets = await targetsResp.json();
  const pageTarget = targets.find((t) => t.type === 'page');
  if (!pageTarget?.webSocketDebuggerUrl) {
    throw new Error('Could not find Chrome page target');
  }
  const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return { proc, cdp, userDir };
}

async function main() {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const cacheDir = process.env.HONESTPATCH_TTS_CACHE || path.join(os.tmpdir(), 'honestpatch-tts-v1');
  fs.mkdirSync(cacheDir, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'honestpatch-vid-'));

  let chrome = null;
  let serverObj = null;

  try {
    const timeline = [];
    let cursor = 0;
    const actWavs = [];

    for (let i = 0; i < ACTS.length; i++) {
      const act = ACTS[i];
      const wavPath = path.join(tmpDir, `${act.id}.wav`);
      const cached = path.join(cacheDir, `${act.id}.wav`);

      let speechDur;
      if (!PREVIEW_ONLY && fs.existsSync(cached)) {
        fs.copyFileSync(cached, wavPath);
        speechDur = probeDuration(wavPath);
        console.log(`[TTS ${i + 1}/${ACTS.length}] Cached ${act.id}: ${speechDur.toFixed(2)}s`);
      } else if (!PREVIEW_ONLY && apiKey) {
        if (i > 0) await sleep(3500);
        console.log(`[TTS ${i + 1}/${ACTS.length}] Synthesizing ${act.id} via Gemini TTS...`);
        speechDur = await synthesizeGeminiTts(act.narration, wavPath, apiKey);
        fs.copyFileSync(wavPath, cached);
        console.log(`    OK: ${speechDur.toFixed(2)}s`);
      } else {
        speechDur = estimateSpeechDuration(act.narration);
        if (!PREVIEW_ONLY) {
          execFileSync('ffmpeg', [
            '-y', '-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono', '-t', String(speechDur), wavPath,
          ], { stdio: 'ignore' });
        }
      }

      const rawDur = LEAD_IN + speechDur + TAIL_HOLD;
      const frames = Math.round(rawDur * FPS);
      const duration = frames / FPS;
      timeline.push({ ...act, speechDur, startSec: cursor, endSec: cursor + duration, duration, frames });
      actWavs.push({ wavPath, duration, speechDur });
      cursor += duration;
    }

    const totalSec = cursor;
    const totalFrames = timeline.reduce((a, b) => a + b.frames, 0);
    console.log(`Total storyboard: ${totalSec.toFixed(2)}s (${totalFrames} frames @ ${FPS}fps)`);
    console.log('CHAPTERS:');
    for (const a of timeline) {
      const m = Math.floor(a.startSec / 60);
      const s = Math.floor(a.startSec % 60);
      console.log(`  ${m}:${String(s).padStart(2, '0')} ${a.chapter}`);
    }

    const directorHtml = buildDirectorHtml(timeline);
    serverObj = await startStaticServer(directorHtml);
    chrome = await launchChrome();

    await chrome.cdp.send('Emulation.setDeviceMetricsOverride', {
      width: W, height: H, deviceScaleFactor: 1, mobile: false,
    });
    await chrome.cdp.send('Page.navigate', { url: `http://127.0.0.1:${serverObj.port}/__director__.html` });
    await sleep(1400);

    for (let w = 0; w < 40; w++) {
      const res = await chrome.cdp.send('Runtime.evaluate', {
        expression:
          'Boolean(document.getElementById("wb")?.contentDocument?.getElementById("task-list")?.children.length) && ' +
          'Array.from(document.querySelectorAll("img")).every(i => i.complete && i.naturalWidth > 0)',
        returnByValue: true,
      });
      if (res?.result?.value) break;
      await sleep(150);
    }

    if (PREVIEW_ONLY) {
      const previewDir = path.join(os.tmpdir(), 'honestpatch-preview-frames');
      fs.rmSync(previewDir, { recursive: true, force: true });
      fs.mkdirSync(previewDir, { recursive: true });

      const sampleOffsets = [
        [0, 3.0, '01a-opener-caliper'],
        [0, 17.5, '01b-workbench-07-zoom'],
        [1, 5.0, '02a-sentry-v1-waterfall'],
        [1, 17.0, '02b-sentry-broken-tools'],
        [2, 12.0, '03a-sentry-conversations'],
        [3, 7.0, '04a-sentry-stage5-reject'],
        [3, 21.0, '04b-sentry-stage5-repair'],
        [4, 7.0, '05a-sentry-dashboards-dual'],
        [4, 23.0, '05b-workbench-ablation-dark'],
        [5, 4.5, '06a-workbench-audit-pr'],
        [5, 22.0, '06b-closing-ledger'],
      ];

      for (const [aIdx, relSec, name] of sampleOffsets) {
        const act = timeline[aIdx];
        const t = act.startSec + Math.min(relSec, act.duration - 0.3);
        for (let st = act.startSec; st <= t; st += 0.25) {
          await chrome.cdp.send('Runtime.evaluate', { expression: `window.renderFrame(${st.toFixed(4)})` });
        }
        await chrome.cdp.send('Runtime.evaluate', { expression: `window.renderFrame(${t.toFixed(4)})` });
        await sleep(80);
        const { data } = await chrome.cdp.send('Page.captureScreenshot', { format: 'png' });
        const outP = path.join(previewDir, `${name}.png`);
        fs.writeFileSync(outP, Buffer.from(data, 'base64'));
        console.log(`  Preview: ${outP}`);
      }
      console.log(`PREVIEW_DIR=${previewDir}`);
      return;
    }

    // Broadcast-normalized combined audio (-16 LUFS, 48kHz stereo)
    const paddedWavs = [];
    for (let i = 0; i < actWavs.length; i++) {
      const { wavPath, duration } = actWavs[i];
      const padOut = path.join(tmpDir, `pad-${i}.wav`);
      const delayMs = Math.round(LEAD_IN * 1000);
      execFileSync(
        'ffmpeg',
        [
          '-y', '-i', wavPath,
          '-af', `adelay=${delayMs}|${delayMs},apad=whole_dur=${duration.toFixed(4)}`,
          '-ar', '48000', '-ac', '2',
          '-t', duration.toFixed(4),
          padOut,
        ],
        { stdio: 'ignore' }
      );
      paddedWavs.push(padOut);
    }

    const concatList = path.join(tmpDir, 'audio-concat.txt');
    fs.writeFileSync(concatList, paddedWavs.map((p) => `file '${p}'`).join('\n'));
    const masterAudio = path.join(tmpDir, 'master-audio.wav');
    execFileSync(
      'ffmpeg',
      [
        '-y', '-f', 'concat', '-safe', '0', '-i', concatList,
        '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11',
        '-ar', '48000', '-ac', '2',
        masterAudio,
      ],
      { stdio: 'ignore' }
    );

    const ff = spawn(
      'ffmpeg',
      [
        '-y',
        '-f', 'image2pipe',
        '-vcodec', 'png',
        '-framerate', String(FPS),
        '-i', 'pipe:0',
        '-i', masterAudio,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-crf', '19',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-shortest',
        OUT_MP4,
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] }
    );

    let ffErr = '';
    ff.stderr.on('data', (d) => { ffErr += d.toString().slice(-600); });

    let lastPngBuf = null;
    let capturedCount = 0;
    let reusedCount = 0;
    const t0 = Date.now();

    for (let f = 0; f < totalFrames; f++) {
      const sec = f / FPS;
      const evalRes = await chrome.cdp.send('Runtime.evaluate', {
        expression: `window.renderFrame(${sec.toFixed(5)})`,
        returnByValue: true,
      });
      const info = evalRes?.result?.value || { dirty: true };
      if (info.dirty || !lastPngBuf) {
        const { data } = await chrome.cdp.send('Page.captureScreenshot', { format: 'png' });
        lastPngBuf = Buffer.from(data, 'base64');
        capturedCount += 1;
      } else {
        reusedCount += 1;
      }
      if (!ff.stdin.write(lastPngBuf)) {
        await new Promise((res) => ff.stdin.once('drain', res));
      }
      if (f > 0 && f % 300 === 0) {
        const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
        const pct = ((f / totalFrames) * 100).toFixed(0);
        console.log(`  Encoded ${f}/${totalFrames} frames (${pct}%) in ${elapsed}s [live:${capturedCount}, hold:${reusedCount}]`);
      }
    }

    ff.stdin.end();
    const exitCode = await new Promise((resolve) => ff.on('close', resolve));
    if (exitCode !== 0) throw new Error(`ffmpeg failed (${exitCode}): ${ffErr}`);

    fs.writeFileSync(OUT_SRT, buildSrt(timeline), 'utf8');
    const sizeMb = (fs.statSync(OUT_MP4).size / (1024 * 1024)).toFixed(2);
    const durFinal = probeDuration(OUT_MP4);
    console.log(`DONE: ${OUT_MP4} (${sizeMb} MB, ${durFinal.toFixed(1)}s, live=${capturedCount}, hold=${reusedCount}) + ${OUT_SRT}`);
  } finally {
    if (chrome) {
      chrome.cdp.close();
      try { chrome.proc.kill('SIGKILL'); } catch {}
      fs.rmSync(chrome.userDir, { recursive: true, force: true });
    }
    if (serverObj) serverObj.server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
