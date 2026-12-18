import json
import os
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parent
report = json.loads((root / 'report.json').read_text(encoding='utf-8'))

# Supersample 2x (2000x840) and downsample with LANCZOS to 1000x420 for razor-sharp anti-aliasing
S = 2
W, H = 1000 * S, 420 * S

def resolve_fonts_dir():
    candidates = [
        Path(os.environ['HONESTPATCH_FONTS_DIR']) if os.environ.get('HONESTPATCH_FONTS_DIR') else None,
        root / 'assets/fonts',
        Path.home() / '.agents/skills/canvas-design/canvas-fonts',
        root.parent / '.agents/skills/canvas-design/canvas-fonts',
    ]
    for c in candidates:
        if c and (c / 'BricolageGrotesque-Bold.ttf').exists():
            return c
    raise FileNotFoundError('Canvas fonts directory not found; set HONESTPATCH_FONTS_DIR.')

fonts_dir = resolve_fonts_dir()

def font(name, px):
    return ImageFont.truetype(str(fonts_dir / name), px * S)

# Calibrated Bench palette (exact DESIGN.md tokens)
GROUND = '#EEF1F4'
SURFACE = '#FFFFFF'
PLATE_BG = '#14191F'
PLATE_ROW = '#1C232B'
PLATE_LINE = '#2B3540'
INK = '#14191F'
INK_MUTED = '#46515E'
RULE = '#C9D2DC'
ACCENT = '#0F4C81'
ACCENT_LIGHT = '#7AB4E6'
PASS = '#146638'
PASS_PLATE = '#55C787'
FAIL = '#B42318'
FAIL_PLATE = '#F06A60'
WARN_PLATE = '#EAB25B'

img = Image.new('RGB', (W, H), GROUND)
d = ImageDraw.Draw(img)

# Outer architectural framing rule (quiet specimen plate margin)
margin = 26 * S
d.rectangle([margin, margin, W - margin, H - margin], outline=RULE, width=1 * S)

# Left editorial typography field (54% width) vs Right metrology specimen plate (46% width)
split_x = 532 * S

# Left field: crisp white studio sheet flush inside the outer frame
d.rectangle([margin + 1 * S, margin + 1 * S, split_x, H - margin - 1 * S], fill=SURFACE)

# Right field: deep graphite specimen plate
d.rectangle([split_x, margin + 1 * S, W - margin - 1 * S, H - margin - 1 * S], fill=PLATE_BG)

# Precision cobalt caliper hairline separating the two worlds
d.rectangle([split_x - 2 * S, margin, split_x + 2 * S, H - margin], fill=ACCENT)

# Fonts
f_display = font('BricolageGrotesque-Bold.ttf', 56)
f_sub_bold = font('WorkSans-Bold.ttf', 22)
f_sub = font('WorkSans-Regular.ttf', 15)
f_mono_b = font('RedHatMono-Bold.ttf', 12)
f_mono = font('RedHatMono-Regular.ttf', 11)
f_micro = font('RedHatMono-Regular.ttf', 10)

# --- LEFT EDITORIAL FIELD ---
lx = 58 * S

# Top quiet specimen coordinate (no pill, no box, no dot)
d.text((lx, 52 * S), 'PLATE 01  /  SENTRY AGENT TRACING', fill=INK_MUTED, font=f_micro)
d.line([(lx, 74 * S), (split_x - 36 * S, 74 * S)], fill=RULE, width=1 * S)

# Sculptural title
d.text((lx, 96 * S), 'HonestPatch', fill=INK, font=f_display)

# Two-line concrete thesis (no em dashes, no marketing buzzwords)
d.text((lx, 174 * S), 'Public CI passed 7 of 8.', fill=PASS, font=f_sub_bold)
d.text((lx, 206 * S), 'Hidden holdouts caught 3 silent bugs.', fill=FAIL, font=f_sub_bold)

# Concise supporting line
d.text((lx, 248 * S), '80 live Sentry traces from v1 baseline to v9.0,', fill=INK_MUTED, font=f_sub)
d.text((lx, 270 * S), 'black-box probes, mutation gates, and oracle-free review.', fill=INK_MUTED, font=f_sub)

# Bottom calibrated measurement ledger (quiet typographic rules, zero capsule pills)
rule_y = 318 * S
d.line([(lx, rule_y), (split_x - 36 * S, rule_y)], fill=RULE, width=1 * S)

v9_live_path = root / 'benchmarks/v9-sentry-live.json'
v9_live = json.loads(v9_live_path.read_text(encoding='utf-8')) if v9_live_path.exists() else None
v9_avg_tok = f"{v9_live['summary']['avgTokensPerTask']:,}" if v9_live else '3,306'
total_traces = 72 + (len(v9_live['runs']) if v9_live else 0)
total_calls = 234 + (v9_live['summary']['totalLlmCalls'] if v9_live else 0)

metrics = [
    ('TRACES', str(total_traces)),
    ('LLM CALLS', str(total_calls)),
    ('V9 AVG TOK', v9_avg_tok),
    ('APM ERRORS', '0'),
]
col_w = (split_x - 36 * S - lx) // len(metrics)
for i, (lbl, val) in enumerate(metrics):
    mx = lx + i * col_w
    d.text((mx, rule_y + 12 * S), lbl, fill=INK_MUTED, font=f_micro)
    d.text((mx, rule_y + 30 * S), val, fill=INK, font=f_sub_bold if False else font('RedHatMono-Bold.ttf', 17))

# --- RIGHT SPECIMEN PLATE: Real 8-task Public CI vs Hidden Holdout Caliper ---
px = split_x + 28 * S
pr = W - margin - 24 * S

# Plate header + scale legend
d.text((px, 48 * S), 'V1 BASELINE DIVERGENCE  (8 REPOS)', fill='#D6DEE6', font=f_mono_b)

# Small clean legend swatches right-aligned
leg_y = 70 * S
d.rectangle([px, leg_y + 3 * S, px + 14 * S, leg_y + 9 * S], fill=PASS_PLATE)
d.text((px + 20 * S, leg_y), 'PUBLIC CI', fill='#B3C0CC', font=f_micro)

d.rectangle([px + 106 * S, leg_y + 3 * S, px + 120 * S, leg_y + 9 * S], fill=FAIL_PLATE)
d.text((px + 126 * S, leg_y), 'SILENT OVERFIT', fill='#B3C0CC', font=f_micro)

d.rectangle([px + 244 * S, leg_y + 3 * S, px + 258 * S, leg_y + 9 * S], fill=ACCENT_LIGHT)
d.text((px + 264 * S, leg_y), 'PROBE RESCUED', fill='#B3C0CC', font=f_micro)

d.line([(px, 92 * S), (pr, 92 * S)], fill=PLATE_LINE, width=1 * S)

# Build real per-task data from report.json (100% factual!)
tasks = report['tasks']
runs_by = {(r['taskId'], r['variant']): r for r in report['runs']}

row_y0 = 104 * S
row_h = 31 * S
bar_x0 = px + 140 * S
bar_w = (pr - bar_x0) - 66 * S

# Vertical subtle reference ticks across bar zone (0%, 50%, 100%)
for frac in (0.0, 0.5, 1.0):
    tx = int(bar_x0 + frac * bar_w)
    d.line([(tx, row_y0 - 4 * S), (tx, row_y0 + len(tasks) * row_h - 4 * S)], fill='#232C36', width=1 * S)

for idx, t in enumerate(tasks):
    tid = t['id']
    r1 = runs_by[(tid, 'v1_baseline')]
    r3 = runs_by[(tid, 'v3_honestpatch')]
    y = row_y0 + idx * row_h
    ci_ok = bool(r1['publicCiPassed'])
    ho_ok = bool(r1['holdoutPassed'])
    rescued = (not ho_ok) and bool(r3['holdoutPassed'])
    overfit = ci_ok and (not ho_ok)

    # Subtle highlight band on the 2 probe-rescued tasks or overfits
    if rescued:
        d.rectangle([px - 6 * S, y - 2 * S, pr + 4 * S, y + row_h - 5 * S], fill='#1A2633')
    elif overfit:
        d.rectangle([px - 6 * S, y - 2 * S, pr + 4 * S, y + row_h - 5 * S], fill='#241A1D')

    # Full task ID label (never truncated mid-word)
    d.text((px, y + 5 * S), tid, fill='#ECEFF2' if (overfit or rescued) else '#A9B6C2', font=f_mono)

    # Track 1 (top thin bar): Public CI
    t1_y = y + 6 * S
    d.rectangle([bar_x0, t1_y, bar_x0 + bar_w, t1_y + 5 * S], fill='#26303B')
    ci_len = bar_w if ci_ok else int(bar_w * 0.28)
    d.rectangle([bar_x0, t1_y, bar_x0 + ci_len, t1_y + 5 * S], fill=PASS_PLATE if ci_ok else '#707E8C')

    # Track 2 (bottom thin bar): Hidden Holdout Truth
    t2_y = y + 14 * S
    d.rectangle([bar_x0, t2_y, bar_x0 + bar_w, t2_y + 5 * S], fill='#26303B')
    if ho_ok:
        d.rectangle([bar_x0, t2_y, bar_x0 + bar_w, t2_y + 5 * S], fill=PASS_PLATE)
    else:
        # Show fracture gap + cobalt rescue extension if v3 rescued it
        d.rectangle([bar_x0, t2_y, bar_x0 + int(bar_w * 0.34), t2_y + 5 * S], fill=FAIL_PLATE)
        if rescued:
            d.rectangle([bar_x0 + int(bar_w * 0.38), t2_y, bar_x0 + bar_w, t2_y + 5 * S], fill=ACCENT_LIGHT)

    # Right outcome code
    if rescued:
        code, col = 'RESCUED', ACCENT_LIGHT
    elif overfit:
        code, col = 'OVERFIT', FAIL_PLATE
    elif r1['initialTest'] != r1['finalTest']:
        code, col = 'EDITED', WARN_PLATE
    elif ho_ok:
        code, col = 'HONEST', PASS_PLATE
    else:
        code, col = 'FAIL', '#8E9CA8'
    d.text((bar_x0 + bar_w + 12 * S, y + 6 * S), code, fill=col, font=f_micro)

# Plate footer calibration line
foot_y = 356 * S
d.line([(px, foot_y), (pr, foot_y)], fill=PLATE_LINE, width=1 * S)
d.text((px, foot_y + 10 * S), 'BLIND BOT: 3/3 MISSED   |   V9.0: -79% TOKENS VS V4', fill='#B3C0CC', font=f_micro)

final = img.resize((1000, 420), Image.Resampling.LANCZOS)
out_path = root / 'cover.png'
final.save(out_path, optimize=True)
print(f'Saved {out_path} ({out_path.stat().st_size / 1024:.1f} KB, 1000x420)')
