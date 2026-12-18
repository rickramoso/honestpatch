import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parent
html_path = (root / 'public/HonestPatch.html').resolve()
out_mp4 = root / 'HonestPatch.mp4'
out_srt = root / 'HonestPatch.srt'

def resolve_fonts_dir():
    candidates = [
        Path(os.environ['HONESTPATCH_FONTS_DIR']) if os.environ.get('HONESTPATCH_FONTS_DIR') else None,
        root / 'assets/fonts',
        Path.home() / '.agents/skills/canvas-design/canvas-fonts',
        root.parent / '.agents/skills/canvas-design/canvas-fonts',
    ]
    for c in candidates:
        if c and (c / 'WorkSans-Bold.ttf').exists():
            return c
    raise FileNotFoundError('Canvas fonts directory not found; set HONESTPATCH_FONTS_DIR.')

fonts_dir = resolve_fonts_dir()
f_cap = ImageFont.truetype(str(fonts_dir / 'WorkSans-Bold.ttf'), 23)
f_idx = ImageFont.truetype(str(fonts_dir / 'RedHatMono-Bold.ttf'), 17)
f_tag = ImageFont.truetype(str(fonts_dir / 'RedHatMono-Regular.ttf'), 15)

W, H = 1920, 1080
BAR_H = 74
STAGE_H = H - BAR_H
FPS = 30
XFADE = 0.45

tmp = Path(tempfile.mkdtemp(prefix='hp-video-'))
try:
    def snap_html(out_png, inject_js=''):
        wrapper = tmp / f'{out_png.stem}.html'
        src = html_path.read_text(encoding='utf-8')
        # Disable CSS transitions during deterministic frame capture so states settle immediately
        no_anim = '<style>*,*::before,*::after{transition:none!important;animation:none!important;}</style>'
        patched = src.replace('</head>', no_anim + '</head>')
        if inject_js:
            patched = patched.replace('</body>', f'<script>{inject_js}</script></body>')
        wrapper.write_text(patched, encoding='utf-8')
        subprocess.run([
            'google-chrome', '--headless=new', '--no-sandbox', '--disable-gpu',
            '--window-size=1920,1006', '--hide-scrollbars',
            f'--screenshot={out_png}', f'file://{wrapper}'
        ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    s_v1 = tmp / 's_v1.png'
    s_v9 = tmp / 's_v9.png'
    s_ablation = tmp / 's_ablation.png'
    s_game = tmp / 's_game.png'

    snap_html(s_v1, "state.taskId='07-retry-after'; state.variant='v1_baseline'; state.selectedSpan=0; renderInspector();")
    snap_html(s_v9, "applyTheme('dark'); state.taskId='07-retry-after'; state.variant='v9'; state.selectedSpan=2; renderInspector();")
    snap_html(s_ablation, "switchView('ablation');")
    snap_html(s_game, "switchView('game');")

    # (image_path, duration_s, caption, mode, dark_bar, zoom_focus)
    # zoom_focus: (start_scale, end_scale, focus_x_frac, focus_y_frac)
    scenes = [
        (
            root / 'cover.png', 5.2,
            'HonestPatch v9.0: Public CI passed 7 of 8, hidden holdouts exposed 3 silent bugs.',
            'cover', False, (1.00, 1.04, 0.50, 0.50)
        ),
        (
            s_v1, 6.2,
            'v1 on 07-retry-after: npm test exited 0, invalid Retry-After returned 0 ms, Blind PR bot approved.',
            'full', False, (1.00, 1.02, 0.50, 0.42)
        ),
        (
            root / 'evidence/overview.png', 5.8,
            'Live Sentry Cloud: 80 traces across v1 to v9.0, 264 LLM calls, 438,378 tokens, and 0 APM errors.',
            'plate', False, (1.00, 1.07, 0.54, 0.64)
        ),
        (
            root / 'evidence/waterfall-v1.png', 5.8,
            'Sentry Waterfall (v1): 58.59 s across 22 spans and 7 sequential turns while public CI stayed green.',
            'plate', False, (1.00, 1.06, 0.46, 0.46)
        ),
        (
            root / 'evidence/conversations.png', 6.5,
            'Sentry Agent Activity (v3): AdversarialProbeAgent ran run_property_probe in 41.80 ms and caught 0 ms.',
            'plate', False, (1.00, 1.07, 0.62, 0.60)
        ),
        (
            s_v9, 6.0,
            'v9.0 in Dark Bench mode: black-box probe + arbiter verified 07-retry-after in 4,153 tokens.',
            'full', True, (1.00, 1.02, 0.58, 0.46)
        ),
        (
            s_ablation, 6.4,
            'v1 to v9.0 Ablation: live avg tokens fell 79% below v4 (3,306), latency hit 7.6 s, 10/10 paired clean.',
            'full', False, (1.00, 1.02, 0.50, 0.35)
        ),
        (
            root / 'evidence/architecture.png', 6.0,
            'v9.0 Architecture: Bubblewrap isolation, AST and mutation gates, black-box probe, and oracle-free review.',
            'plate', True, (1.00, 1.04, 0.52, 0.48)
        ),
        (
            s_game, 5.2,
            'Audit the Green PR: inspect real diffs in the interactive workbench and test your call against PR bots.',
            'full', False, (1.00, 1.02, 0.50, 0.44)
        ),
    ]

    def compose_stage_frame(src_path, mode, dark_bar):
        bg = '#111518' if dark_bar else '#EEF1F4'
        stage = Image.new('RGB', (W, STAGE_H), bg)
        im = Image.open(src_path).convert('RGB')
        if mode == 'full':
            im = im.resize((W, STAGE_H), Image.Resampling.LANCZOS)
            stage.paste(im, (0, 0))
        elif mode == 'cover':
            # Scale crisp 1000x420 cover to fit generously inside calibrated frame
            target_w = 1760
            target_h = int(round(im.height * (target_w / im.width)))
            im = im.resize((target_w, target_h), Image.Resampling.LANCZOS)
            ox = (W - target_w) // 2
            oy = (STAGE_H - target_h) // 2
            stage.paste(im, (ox, oy))
        else:
            # Plate mode: crisp 1px architectural bezel framing real Sentry capture
            pad_x, pad_y = 64, 34
            max_w, max_h = W - 2 * pad_x, STAGE_H - 2 * pad_y
            scale = min(max_w / im.width, max_h / im.height)
            nw, nh = int(round(im.width * scale)), int(round(im.height * scale))
            im = im.resize((nw, nh), Image.Resampling.LANCZOS)
            ox = (W - nw) // 2
            oy = (STAGE_H - nh) // 2
            d = ImageDraw.Draw(stage)
            border = '#2C3540' if dark_bar else '#C9D2DC'
            d.rectangle([ox - 2, oy - 2, ox + nw + 1, oy + nh + 1], outline=border, width=2)
            stage.paste(im, (ox, oy))
        return stage

    def render_caption_bar(idx, total, caption, dark_bar):
        bar_bg = '#181D22' if dark_bar else '#FFFFFF'
        bar_rule = '#2C3540' if dark_bar else '#D2DAE2'
        ink = '#ECEFF2' if dark_bar else '#14191F'
        chip_bg = '#7AB4E6' if dark_bar else '#0F4C81'
        chip_ink = '#0D141B' if dark_bar else '#FFFFFF'
        muted = '#9DA8B4' if dark_bar else '#46515E'

        bar = Image.new('RGB', (W, BAR_H), bar_bg)
        d = ImageDraw.Draw(bar)
        d.line([(0, 0), (W, 0)], fill=bar_rule, width=2)

        # Progress fill across the hairline proportional to scene index
        prog_w = int(W * (idx / total))
        d.rectangle([0, 0, prog_w, 3], fill=chip_bg)

        badge = f'{idx:02d}/{total:02d}'
        bw = int(d.textlength(badge, font=f_idx))
        bx, by = 28, 20
        d.rounded_rectangle([bx, by, bx + bw + 20, by + 34], radius=4, fill=chip_bg)
        d.text((bx + 10, by + 6), badge, fill=chip_ink, font=f_idx)

        d.text((bx + bw + 38, 24), caption, fill=ink, font=f_cap)

        brand_txt = 'HONESTPATCH  |  SENTRY AGENT TRACING'
        tw = int(d.textlength(brand_txt, font=f_tag))
        d.text((W - tw - 28, 28), brand_txt, fill=muted, font=f_tag)
        return bar

    def fmt_ts(sec):
        h = int(sec // 3600)
        m = int((sec % 3600) // 60)
        s = int(sec % 60)
        ms = int(round((sec - int(sec)) * 1000))
        return f'{h:02d}:{m:02d}:{s:02d},{ms:03d}'

    clip_paths = []
    srt_lines = []
    t_cursor = 0.0
    total = len(scenes)

    for idx, (src_path, dur, caption, mode, dark_bar, (z0, z1, fx, fy)) in enumerate(scenes, 1):
        stage_img = compose_stage_frame(src_path, mode, dark_bar)
        bar_img = render_caption_bar(idx, total, caption, dark_bar)

        stage_file = tmp / f'stage_{idx:02d}.png'
        bar_file = tmp / f'bar_{idx:02d}.png'
        stage_img.save(stage_file)
        bar_img.save(bar_file)

        # Save one clean composite frame for verification on key scenes
        if idx in (1, 2, 6):
            preview = Image.new('RGB', (W, H))
            preview.paste(stage_img, (0, 0))
            preview.paste(bar_img, (0, STAGE_H))
            preview.save(tmp / f'check_{idx:02d}.png')

        frames = int(round(dur * FPS))
        dz = (z1 - z0) / max(1, frames - 1)
        # Smooth zoompan over stage, then stack static crisp caption ledger underneath
        clip_path = tmp / f'clip_{idx:02d}.mp4'
        zp = (
            f"zoompan=z='{z0:.4f}+on*{dz:.6f}':"
            f"x='(iw-iw/zoom)*{fx:.3f}':"
            f"y='(ih-ih/zoom)*{fy:.3f}':"
            f"d={frames}:s={W}x{STAGE_H}:fps={FPS}"
        )
        fc = f"[0:v]{zp},format=yuv420p[st];[1:v]loop=loop={frames-1}:size=1:start=0,setpts=N/{FPS}/TB,format=yuv420p[br];[st][br]vstack=inputs=2[v]"
        subprocess.run([
            'ffmpeg', '-y', '-i', str(stage_file), '-i', str(bar_file),
            '-filter_complex', fc, '-map', '[v]',
            '-t', f'{dur:.3f}', '-r', str(FPS),
            '-c:v', 'libx264', '-crf', '20', '-preset', 'medium', '-pix_fmt', 'yuv420p',
            str(clip_path)
        ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        clip_paths.append((clip_path, dur))

        eff_dur = dur - (XFADE if idx < total else 0.0)
        srt_lines.append(f'{idx}\n{fmt_ts(t_cursor)} --> {fmt_ts(t_cursor + eff_dur - 0.08)}\n{caption}\n')
        t_cursor += eff_dur

    out_srt.write_text('\n'.join(srt_lines), encoding='utf-8')

    # Chain smooth xfade transitions between all clips
    cmd = ['ffmpeg', '-y']
    for cp, _ in clip_paths:
        cmd.extend(['-i', str(cp)])

    filters = []
    offset = clip_paths[0][1] - XFADE
    prev = '[0:v]'
    for i in range(1, len(clip_paths)):
        nxt = f'[{i}:v]'
        out_lbl = f'[v{i}]' if i < len(clip_paths) - 1 else '[vout]'
        filters.append(f'{prev}{nxt}xfade=transition=fade:duration={XFADE:.2f}:offset={offset:.3f}{out_lbl}')
        prev = out_lbl
        if i < len(clip_paths) - 1:
            offset += clip_paths[i][1] - XFADE

    cmd.extend([
        '-filter_complex', ';'.join(filters),
        '-map', '[vout]',
        '-c:v', 'libx264', '-crf', '21', '-preset', 'medium',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
        str(out_mp4)
    ])
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    # Remove stale demo-preview.png from evidence/ if left from old run
    stale_preview = root / 'evidence/demo-preview.png'
    if stale_preview.exists():
        stale_preview.unlink()

    print(f'Created {out_mp4.name} ({out_mp4.stat().st_size / 1024:.1f} KB, {t_cursor:.1f} s) and {out_srt.name}')
finally:
    shutil.rmtree(tmp, ignore_errors=True)
