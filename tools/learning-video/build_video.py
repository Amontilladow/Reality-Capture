#!/usr/bin/env python3
"""Build the Reality Capture walkthrough video from the RUNNING application.

What it does
  1. Synthesises each narration sentence (Piper, offline, open source).
  2. Records the real web app (Playwright) at 1920x1080 while each sentence is
     spoken, with a visible cursor, click ripples and spotlight highlights.
  3. Assembles the audio, English subtitles (SRT + WebVTT) and chapter list.
  4. Encodes MP4 (H.264 + AAC, faststart) with a soft subtitle track.

Requirements (all free): playwright (+ chromium), piper-tts, numpy, ffmpeg.
The app must be running with the synthetic demo data (see README.md). Nothing
here touches production: it only talks to BASE_URL.

Environment
  RC_BASE_URL      web app URL            (default http://127.0.0.1:5173)
  RC_DEMO_EMAIL / RC_DEMO_PASSWORD   a dedicated TEST account
  RC_PROJECT_ID    the synthetic demo project id
  RC_VOICE_MODEL   path to a Piper .onnx voice (+ .onnx.json beside it)
  RC_WORK_DIR      scratch/output directory
  RC_UNPKG_SHIM    node_modules dir; serves unpkg.com files locally (only for
                   sandboxes that block unpkg.com; the BIM viewer loads its
                   worker from there)
"""
import asyncio, json, os, re, subprocess, sys, time, wave
from pathlib import Path

import importlib
from dataclasses import dataclass

import numpy as np
from playwright.async_api import async_playwright

W, H = 1920, 1080


@dataclass(frozen=True)
class Config:
    captions: dict
    chapters: list
    subtitle: str
    title: str
    closing: tuple
    task_pdf: str
    base: str
    email: str
    password: str
    pid: str
    voice: str
    work: Path
    shim: str | None
    assets: Path
    web_public: Path


def load_config() -> Config:
    """Read the environment, pick the narration module and create the work folders; called from main()."""
    missing = [k for k in ('RC_DEMO_EMAIL', 'RC_DEMO_PASSWORD', 'RC_PROJECT_ID', 'RC_VOICE_MODEL') if not os.environ.get(k)]
    if missing:
        sys.exit(f"missing environment: {', '.join(missing)} (see the module docstring)")
    sys.path.insert(0, str(Path(__file__).parent))
    narration = importlib.import_module(os.environ.get('RC_NARRATION', 'narration'))
    work = Path(os.environ.get('RC_WORK_DIR', '/tmp/rc-video'))
    (work / 'audio').mkdir(parents=True, exist_ok=True)
    return Config(
        captions=narration.CAPTIONS, chapters=narration.CHAPTERS, subtitle=narration.SUBTITLE, title=narration.TITLE,
        closing=getattr(narration, 'CLOSING', ('Open Help & training', 'Start the Learning Center in Reality Capture')),
        task_pdf=os.environ.get('RC_TASK_PDF', ''),
        base=os.environ.get('RC_BASE_URL', 'http://127.0.0.1:5173'),
        email=os.environ['RC_DEMO_EMAIL'], password=os.environ['RC_DEMO_PASSWORD'],
        pid=os.environ['RC_PROJECT_ID'], voice=os.environ['RC_VOICE_MODEL'], work=work,
        shim=os.environ.get('RC_UNPKG_SHIM'),
        assets=Path(os.environ.get('RC_ASSETS_DIR', work / 'assets')),          # sample files (revision PDF)
        web_public=Path(os.environ.get('RC_WEB_PUBLIC', '')),                   # apps/web/public (optional, for outputs)
    )


CFG: Config  # set by main(); the scene helpers below read it

# ───────────────────────── narration audio ─────────────────────────
def synth_all():
    from piper import PiperVoice
    voice = PiperVoice.load(CFG.voice)
    out = {}
    for ci, (cid, _, steps) in enumerate(CFG.chapters):
        for si, (text, _) in enumerate(steps):
            p = CFG.work / 'audio' / f'{ci:02d}_{si:02d}.wav'
            if not p.exists():
                with wave.open(str(p), 'wb') as w:
                    voice.synthesize_wav(text, w)
            with wave.open(str(p)) as w:
                out[(ci, si)] = (p, w.getnframes() / w.getframerate(), w.getframerate())
    return out

# ───────────────────────── in-page helpers ─────────────────────────
INIT_JS = r"""
(() => {
  const setup = () => {
    if (document.getElementById('__cur')) return;
    const c = document.createElement('div'); c.id = '__cur';
    c.innerHTML = '<svg width="30" height="30" viewBox="0 0 24 24"><path d="M4 3l16 7-7 2-2 7z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, {position:'fixed', left:'0', top:'0', zIndex:2147483647, pointerEvents:'none', transform:'translate(960px,540px)'});
    document.documentElement.appendChild(c);
    addEventListener('mousemove', e => { c.style.transform = `translate(${e.clientX}px,${e.clientY}px)`; }, true);
    addEventListener('mousedown', e => {
      const r = document.createElement('div');
      Object.assign(r.style, {position:'fixed', left:(e.clientX-18)+'px', top:(e.clientY-18)+'px', width:'36px', height:'36px', borderRadius:'50%',
        border:'3px solid #ffb020', zIndex:2147483646, pointerEvents:'none', transition:'transform .5s, opacity .5s'});
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => { r.style.transform = 'scale(1.8)'; r.style.opacity = '0'; });
      setTimeout(() => r.remove(), 600);
    }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup); else setup();
  window.__hl = (x, y, w, h, label) => {
    document.querySelectorAll('.__hl').forEach(n => n.remove());
    const d = document.createElement('div'); d.className = '__hl';
    Object.assign(d.style, {position:'fixed', left:x+'px', top:y+'px', width:w+'px', height:h+'px', border:'3px solid #ffb020', borderRadius:'12px',
      boxShadow:'0 0 0 9999px rgba(0,0,0,.45)', zIndex:2147483000, pointerEvents:'none', opacity:'0', transition:'opacity .35s'});
    document.documentElement.appendChild(d);
    if (label) {
      const t = document.createElement('div'); t.textContent = label;
      Object.assign(t.style, {position:'absolute', left:'0', top:(y > 70 ? '-40px' : (h + 10) + 'px'), background:'#ffb020', color:'#111', font:'600 18px Inter,system-ui,sans-serif', padding:'6px 12px', borderRadius:'8px', whiteSpace:'nowrap'});
      d.appendChild(t);
    }
    requestAnimationFrame(() => { d.style.opacity = '1'; });
  };
  window.__cap = (text, step) => {
    let c = document.getElementById('__cap');
    if (!c) {
      c = document.createElement('div'); c.id = '__cap';
      Object.assign(c.style, {position:'fixed', left:'50%', top:'24px', transform:'translateX(-50%)', zIndex:2147483100, pointerEvents:'none',
        background:'rgba(17,17,20,.92)', color:'#fff', font:'600 26px Inter,system-ui,sans-serif', padding:'12px 26px', borderRadius:'14px',
        borderLeft:'8px solid #ffb020', boxShadow:'0 8px 30px rgba(0,0,0,.35)', transition:'opacity .35s', opacity:'0', whiteSpace:'nowrap'});
      document.documentElement.appendChild(c);
    }
    if (!text) { c.style.opacity = '0'; return; }
    c.textContent = (step ? step + '  ' : '') + text; c.style.opacity = '1';
  };
  window.__clear = () => document.querySelectorAll('.__hl').forEach(n => n.remove());
  window.__card = (html, show) => {
    let c = document.getElementById('__card');
    if (!c) {
      c = document.createElement('div'); c.id = '__card';
      Object.assign(c.style, {position:'fixed', inset:'0', zIndex:2147483640, background:'radial-gradient(ellipse at 30% 20%, #3a0b12 0%, #0b0b0d 60%)', color:'#fff',
        display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:'18px', fontFamily:'Inter,system-ui,sans-serif', opacity:'0', transition:'opacity .6s', textAlign:'center', pointerEvents:'none'});
      document.documentElement.appendChild(c);
    }
    if (html !== null) c.innerHTML = html;
    requestAnimationFrame(() => { c.style.opacity = show ? '1' : '0'; });
  };
})();
"""

def card_html(title, subtitle, foot):
    return (f'<img src="/logo-mark.png" style="width:96px;height:96px;object-fit:contain" alt="">'
            f'<div style="font-size:64px;font-weight:700;letter-spacing:-0.5px">{title}</div>'
            f'<div style="font-size:28px;color:#e5c3c8">{subtitle}</div>'
            f'<div style="margin-top:28px;font-size:20px;color:#9a9a9f">{foot}</div>')

async def box(loc):
    await loc.first.scroll_into_view_if_needed(timeout=5000)
    return await loc.first.bounding_box()

async def hl(pg, loc, label=None, pad=8):
    b = await box(loc)
    if b: await pg.evaluate('([x,y,w,h,l]) => window.__hl(x,y,w,h,l)', [b['x']-pad, b['y']-pad, b['width']+2*pad, b['height']+2*pad, label])

async def hl_union(pg, locs, label=None, pad=14):
    bs = [b for b in [await box(l) for l in locs] if b]
    if not bs: return
    x0 = min(b['x'] for b in bs); y0 = min(b['y'] for b in bs)
    x1 = max(b['x']+b['width'] for b in bs); y1 = max(b['y']+b['height'] for b in bs)
    await pg.evaluate('([x,y,w,h,l]) => window.__hl(x,y,w,h,l)', [x0-pad, y0-pad, x1-x0+2*pad, y1-y0+2*pad, label])

async def clear(pg):
    await pg.evaluate('window.__clear()')

async def move_click(pg, loc, dwell=0.35):
    b = await box(loc)
    if not b: raise RuntimeError('no box')
    cx, cy = b['x'] + b['width']/2, b['y'] + b['height']/2
    await pg.mouse.move(cx, cy, steps=32)
    await asyncio.sleep(dwell)
    await pg.mouse.click(cx, cy)

async def hover(pg, loc):
    b = await box(loc)
    if b: await pg.mouse.move(b['x'] + b['width']/2, b['y'] + b['height']/2, steps=30)

async def settle(pg, ms=1200):
    try: await pg.wait_for_load_state('networkidle', timeout=8000)
    except Exception: pass
    await pg.wait_for_timeout(ms)

def link(pg, name):
    return pg.get_by_role('link', name=name, exact=True)

async def ensure_group(pg, heading, item):
    """Expand a sidebar group if its item is not visible."""
    if not await link(pg, item).first.is_visible():
        await move_click(pg, pg.locator('aside button', has_text=heading).first)
        await pg.wait_for_timeout(500)

# ───────────────────────── scene actions ─────────────────────────
async def a_none(pg): await asyncio.sleep(0.2)
async def a_projects_page(pg): await hover(pg, pg.locator(f'a[href="/projects/{CFG.pid}"]').first)
async def a_highlight_project_card(pg):
    await hl(pg, pg.locator(f'a[href="/projects/{CFG.pid}"]').first, pad=60)
async def a_open_project(pg):
    await clear(pg)
    await move_click(pg, pg.locator(f'a[href="/projects/{CFG.pid}"]').first)
    await pg.wait_for_url(f'**/projects/{CFG.pid}**', timeout=15000); await settle(pg, 1500)

async def a_hl_sidebar(pg): await pg.evaluate('([x,y,w,h]) => window.__hl(x,y,w,h)', [12, 12, 312, 1056])
async def a_hl_project_group(pg):
    await ensure_group(pg, 'Project', 'Site drawings')
    await hl_union(pg, [link(pg, 'Site drawings'), link(pg, 'Snagging')], pad=18)
async def a_expand_reporting(pg):
    await clear(pg)
    await ensure_group(pg, 'Reporting & insights', 'Progress report')
    await hl_union(pg, [link(pg, 'Progress report'), link(pg, 'Calendar')], pad=18)
async def a_expand_capture_tools(pg):
    await clear(pg)
    await ensure_group(pg, 'Reality capture', 'BIM models')
    await ensure_group(pg, 'Engineering tools', 'GIS preparation')
    await hl_union(pg, [link(pg, 'BIM models'), link(pg, 'GIS preparation')], pad=18)
async def a_hl_profile(pg): await pg.evaluate('([x,y,w,h]) => window.__hl(x,y,w,h)', [28, 96, 284, 100])
async def a_hl_overview(pg):
    await clear(pg)
    await hl_union(pg, [pg.get_by_text('Upload drawing', exact=True).first, pg.get_by_text('Reminder', exact=True).first], pad=14)
    await asyncio.sleep(3.2)
    await hl_union(pg, [pg.get_by_text('Total drawings', exact=True).first, pg.get_by_text('Document compliance', exact=True).first], pad=30)

async def a_open_site_drawings(pg):
    await clear(pg); await ensure_group(pg, 'Project', 'Site drawings')
    await move_click(pg, link(pg, 'Site drawings').first)
    await pg.get_by_text('Register overview').wait_for(timeout=15000); await settle(pg)
async def a_hl_tiles(pg):
    await hl_union(pg, [pg.get_by_text('Total drawings', exact=True).first, pg.get_by_text('Revision activity (7d)', exact=True).first], pad=36)
async def a_search_slab(pg):
    await clear(pg)
    s = pg.get_by_placeholder('Search drawing number, title…')
    await move_click(pg, s); await pg.keyboard.type('slab', delay=140); await pg.wait_for_timeout(2200)
    await s.fill(''); await pg.wait_for_timeout(800)
async def a_hl_warning_row(pg):
    await hl(pg, pg.get_by_role('row', name=re.compile('MHT-S-103')).first, pad=6)
async def a_open_drawing(pg):
    await clear(pg)
    await move_click(pg, pg.get_by_text('MHT-S-101', exact=True).first); await pg.wait_for_timeout(1200)
async def a_hl_drawing_status(pg):
    await hl_union(pg, [pg.get_by_text('Set status:').first, pg.get_by_role('button', name='Status unknown').first], pad=12)
    await asyncio.sleep(2.0)
    await hl_union(pg, [pg.get_by_role('button', name='Open PDF').first], pad=12)
async def a_add_revision(pg):
    await clear(pg)
    await move_click(pg, pg.get_by_role('button', name='Add revision').first); await pg.wait_for_timeout(800)
    await pg.locator('[role=dialog] input[type=file]').last.set_input_files(str(CFG.assets / 'MHT-S-101_G.pdf'))
    await pg.wait_for_timeout(700)
    await move_click(pg, pg.locator('#rev-number')); await pg.keyboard.type('G', delay=200)
    await pg.wait_for_timeout(500)
    await move_click(pg, pg.get_by_role('button', name='Add revision').last)
    await pg.wait_for_timeout(2500)
async def a_show_history(pg):
    await move_click(pg, pg.get_by_role('button', name='Revision history').first); await pg.wait_for_timeout(900)
    await hl_union(pg, [pg.get_by_text(re.compile(r'Rev\.\s*G')).first, pg.get_by_text(re.compile(r'Rev\.\s*F')).first], pad=30)
async def a_show_import(pg):
    await clear(pg); await pg.keyboard.press('Escape'); await pg.wait_for_timeout(700)
    await move_click(pg, pg.get_by_role('button', name='Import package')); await pg.wait_for_timeout(900)
    await hl(pg, pg.get_by_text('Source system').first, pad=10)
    await asyncio.sleep(3.0); await clear(pg)
    await move_click(pg, pg.get_by_role('button', name='Cancel').last); await pg.wait_for_timeout(600)
async def a_hl_export(pg): await hl(pg, pg.get_by_role('button', name=re.compile('Export to Excel')).first, pad=10)

async def a_open_issues(pg):
    await clear(pg); await ensure_group(pg, 'Project', 'Issues'); await move_click(pg, link(pg, 'Issues').first); await settle(pg, 1800)
async def a_open_rfis(pg):
    await ensure_group(pg, 'Project', 'RFIs'); await move_click(pg, link(pg, 'RFIs').first); await settle(pg, 1800)
async def a_open_qaqc(pg):
    await ensure_group(pg, 'Project', 'QA/QC'); await move_click(pg, link(pg, 'QA/QC').first); await settle(pg, 1800)
async def a_hl_qaqc_cards(pg):
    await hl_union(pg, [pg.get_by_text('Non-Conformance Report', exact=True).first, pg.get_by_text('Material Inspection Request', exact=True).first], pad=40)

async def a_open_bim(pg):
    await clear(pg); await ensure_group(pg, 'Reality capture', 'BIM models')
    await move_click(pg, link(pg, 'BIM models').first); await pg.get_by_text('Ready').first.wait_for(timeout=15000); await settle(pg)
    await hl_union(pg, [pg.get_by_text('OpenHouse', exact=True).first, pg.get_by_text('40 elements').first], pad=24)
async def a_open_viewer(pg):
    await clear(pg)
    await move_click(pg, pg.get_by_text('Open viewer').first); await pg.wait_for_url('**/bim/**', timeout=15000); await pg.wait_for_timeout(7000)
    await hl(pg, pg.get_by_text('Spatial tree', exact=True).first, pad=14); await asyncio.sleep(2.2); await clear(pg)
    s = pg.get_by_placeholder('Search elements…')
    await move_click(pg, s); await pg.keyboard.type('wall', delay=160); await pg.wait_for_timeout(1500)
async def a_open_buildlens(pg):
    await clear(pg)
    await move_click(pg, pg.get_by_text('Back to models').first); await pg.wait_for_timeout(1500)
    await ensure_group(pg, 'Reality capture', 'BuildLens captures')
    await move_click(pg, link(pg, 'BuildLens captures').first); await settle(pg, 1800)
    await move_click(pg, link(pg, 'BuildLens timeline').first); await settle(pg, 1800)
async def a_open_gis(pg):
    await ensure_group(pg, 'Engineering tools', 'GIS preparation')
    await move_click(pg, link(pg, 'GIS preparation').first); await pg.get_by_text('PROVISIONAL').first.wait_for(timeout=15000); await settle(pg, 1200)
async def a_hl_gis_banner(pg): await hl(pg, pg.get_by_text(re.compile('PROVISIONAL: NOT ADM-VALIDATED')).first, pad=14)
async def a_open_gis_job(pg):
    await clear(pg)
    await move_click(pg, pg.locator('main table tbody tr').first); await pg.wait_for_timeout(2500)
    await hl(pg, pg.get_by_text('Download full package').first, pad=12)
async def a_open_reports(pg):
    await clear(pg); await ensure_group(pg, 'Reporting & insights', 'Reports')
    await move_click(pg, link(pg, 'Reports').first); await settle(pg, 1800)
    await hl_union(pg, [pg.get_by_role('button', name='Export as Excel').first, pg.get_by_role('button', name='Export as PDF').first], pad=12)

async def a_open_help(pg):
    await clear(pg)
    card = pg.get_by_text('Help & training', exact=True).first
    await hl(pg, card, pad=40); await asyncio.sleep(1.2); await clear(pg)
    await move_click(pg, card); await pg.get_by_text('Welcome to Reality Capture').first.wait_for(timeout=15000); await settle(pg, 1500)
async def a_hl_learning_center(pg):
    await hl(pg, pg.locator('video').first, pad=10); await asyncio.sleep(3.0)
    await hl(pg, pg.get_by_text('Your learning path').first, pad=30)
    await pg.get_by_text('Your learning path').first.scroll_into_view_if_needed()
async def a_search_tutorials(pg):
    await clear(pg)
    await pg.evaluate('window.scrollTo(0,0)'); await pg.wait_for_timeout(400)
    s = pg.get_by_label('Search the Learning Center')
    await move_click(pg, s); await pg.keyboard.type('register drawing', delay=110); await pg.wait_for_timeout(1500)
    await hl(pg, pg.get_by_role('button', name=re.compile('Registering a single drawing')).first, pad=8)
async def a_open_tutorial(pg):
    await clear(pg)
    await move_click(pg, pg.get_by_role('button', name=re.compile('Registering a single drawing')).first)
    await pg.get_by_role('heading', name='Registering a single drawing').wait_for(timeout=10000); await pg.wait_for_timeout(800)
    await pg.mouse.wheel(0, 700); await pg.wait_for_timeout(1500)
async def a_hl_tutorial_footer(pg):
    await pg.keyboard.press('End'); await pg.wait_for_timeout(900)
    await hl_union(pg, [pg.get_by_role('button', name='Mark as complete').first, pg.get_by_label('Tutorial navigation').first], pad=14)
async def a_closing_card(pg):
    await clear(pg)
    await pg.evaluate('([h]) => window.__card(h, true)', [card_html(CFG.closing[0], CFG.closing[1], 'Reality Capture · task video')])
    await asyncio.sleep(5.5)


# ───────── task-video actions (register a drawing, NCR, GIS check) ─────────
async def a_reg_open(pg):
    await clear(pg); await ensure_group(pg, 'Project', 'Site drawings')
    await move_click(pg, link(pg, 'Site drawings').first); await pg.get_by_text('Register overview').wait_for(timeout=15000); await settle(pg)
    await move_click(pg, pg.get_by_role('button', name='Register a drawing').first); await pg.wait_for_timeout(900)
async def a_reg_drop(pg):
    await pg.locator('[role=dialog] input[type=file]').first.set_input_files(CFG.task_pdf)
    await pg.get_by_text(re.compile("Fields auto-filled|Couldn't read this drawing|Auto-fill failed")).first.wait_for(timeout=40000); await pg.wait_for_timeout(600)
async def a_reg_fields(pg):
    # Auto-fill needs the AI provider; where it cannot read the drawing the fields are typed by hand.
    vals = {'#sd-number': os.environ.get('RC_TASK_NO', ''), '#sd-revision': 'A', '#sd-title': 'Level 2 Reflected Ceiling Plan'}
    for sel, v in vals.items():
        f = pg.locator(sel)
        if sel in ('#sd-title', '#sd-revision') or not (await f.input_value()).strip():
            await move_click(pg, f, dwell=0.15); await f.fill(''); await pg.keyboard.type(v, delay=45)
    await hl_union(pg, [pg.locator('#sd-number'), pg.locator('#sd-revision'), pg.locator('#sd-title')], pad=12)
async def a_reg_optional(pg):
    await clear(pg)
    for sel, v in {'#sd-discipline': 'Architectural', '#sd-building': 'Tower A', '#sd-floor': 'Level 2'}.items():
        f = pg.locator(sel); await move_click(pg, f, dwell=0.15); await f.fill(''); await pg.keyboard.type(v, delay=40)
    await hl_union(pg, [pg.locator('#sd-discipline'), pg.locator('#sd-issue-date')], pad=12)
async def a_reg_status(pg):
    await hl(pg, pg.locator('#sd-status'), pad=10)
async def a_reg_submit(pg):
    await clear(pg)
    await move_click(pg, pg.get_by_role('button', name='Register drawing').last); await pg.wait_for_timeout(2500)
    await hl(pg, pg.get_by_role('row', name=re.compile(re.escape(os.environ.get('RC_TASK_NO', 'MHT-A-3')))).first, pad=6)

async def a_ncr_open(pg):
    await clear(pg); await ensure_group(pg, 'Project', 'QA/QC')
    await move_click(pg, link(pg, 'QA/QC').first); await settle(pg, 1500)
    await move_click(pg, pg.get_by_text('Non-Conformance Report', exact=True).first); await settle(pg, 1500)
async def a_ncr_new(pg):
    await move_click(pg, pg.get_by_role('button', name='New NCR').first); await pg.wait_for_timeout(900)
async def a_ncr_fill(pg):
    await move_click(pg, pg.locator('#qaqc-subject')); await pg.keyboard.type('Honeycombing on column C4, Level 1', delay=45)
    await move_click(pg, pg.locator('#qaqc-description')); await pg.keyboard.type('Voids exposed after formwork removal on the east face. Repair method statement required.', delay=30)
    await move_click(pg, pg.locator('#qaqc-discipline')); await pg.wait_for_timeout(500)
    await move_click(pg, pg.get_by_role('option', name='Structural').first); await pg.wait_for_timeout(400)
    await move_click(pg, pg.locator('#qaqc-priority')); await pg.wait_for_timeout(500)
    await move_click(pg, pg.get_by_role('option', name='High').first); await pg.wait_for_timeout(500)
async def a_ncr_create(pg):
    await move_click(pg, pg.get_by_role('button', name='Create NCR').last); await pg.wait_for_timeout(2500)
    await hl(pg, pg.get_by_text('Honeycombing on column C4, Level 1').first, pad=10)
async def a_ncr_open_record(pg):
    await clear(pg); await move_click(pg, pg.get_by_text('Honeycombing on column C4, Level 1').first); await pg.wait_for_timeout(2000)
async def a_ncr_respond(pg):
    ta = pg.get_by_placeholder('Write the response…')
    await move_click(pg, ta); await pg.keyboard.type('Defect repaired with approved non-shrink mortar and re-inspected. Photos attached.', delay=32)
    await pg.wait_for_timeout(500)
    await move_click(pg, pg.get_by_role('button', name='Submit response')); await pg.wait_for_timeout(2500)
async def a_ncr_confirm_hl(pg):
    await hl_union(pg, [pg.get_by_role('button', name='Confirm & close NCR').first, pg.get_by_role('button', name='Reject').first], pad=14)
async def a_ncr_confirm(pg):
    await clear(pg); await move_click(pg, pg.get_by_role('button', name='Confirm & close NCR').first); await pg.wait_for_timeout(2500)
    await hl(pg, pg.get_by_text(re.compile('cannot confirm your own response')).first, pad=14)
async def a_ncr_pdf(pg):
    await clear(pg); await hl(pg, pg.get_by_role('button', name='Download PDF').first, pad=12)

async def a_gis_mode(pg):
    await clear(pg); await ensure_group(pg, 'Engineering tools', 'GIS preparation')
    await move_click(pg, link(pg, 'GIS preparation').first); await pg.get_by_text('PROVISIONAL').first.wait_for(timeout=15000); await settle(pg, 1200)
    await move_click(pg, pg.get_by_text('Check an existing GIS drawing').first); await pg.wait_for_timeout(700)
async def a_gis_drop(pg):
    await pg.locator('main input[type=file]').first.set_input_files(CFG.task_pdf)
    await pg.get_by_text('DXF detected').first.wait_for(timeout=30000); await pg.wait_for_timeout(700)
async def a_gis_fields(pg):
    vals = ['MARINA HEIGHTS', 'SE45_01', 'C8', '1', 'G, F1, M1', 'M4 Contracting']
    boxes = pg.locator('main input[type=text], main input:not([type])').filter(visible=True)
    for i, v in enumerate(vals):
        b = boxes.nth(i); await move_click(pg, b, dwell=0.15); await b.fill(''); await pg.keyboard.type(v, delay=35)
    await hl_union(pg, [boxes.nth(0), boxes.nth(5)], pad=14)
async def a_gis_checks(pg):
    await clear(pg)
    await hl_union(pg, [pg.get_by_text('Source coordinate system').first, pg.get_by_text(re.compile('Strict mode')).first], pad=14)
async def a_gis_submit(pg):
    await clear(pg); await move_click(pg, pg.get_by_role('button', name='Prepare for GIS')); await pg.wait_for_timeout(6000)
    await hl(pg, pg.locator('main table tbody tr').first, pad=6)
async def a_gis_job(pg):
    await clear(pg); await move_click(pg, pg.locator('main table tbody tr').first); await pg.wait_for_timeout(3000)
    await hl(pg, pg.get_by_text('Tool status').first, pad=14)
async def a_gis_package(pg):
    await clear(pg); await hl(pg, pg.get_by_text(re.compile('Download full package')).first, pad=12)


async def a_imp_open(pg):
    await clear(pg); await ensure_group(pg, 'Project', 'Site drawings')
    await move_click(pg, link(pg, 'Site drawings').first); await pg.get_by_text('Register overview').wait_for(timeout=15000); await settle(pg)
    await move_click(pg, pg.get_by_role('button', name='Import package').first); await pg.wait_for_timeout(900)
async def a_imp_drop(pg):
    await hl(pg, pg.locator('#import-source'), pad=10); await asyncio.sleep(1.5); await clear(pg)
    await pg.locator('[role=dialog] input[type=file]').first.set_input_files(CFG.task_pdf); await pg.wait_for_timeout(1200)
async def a_imp_start(pg):
    await move_click(pg, pg.get_by_role('button', name='Start import')); await pg.wait_for_timeout(1500)
async def a_imp_batch(pg):
    await pg.get_by_text('Completed').first.wait_for(timeout=60000); await pg.wait_for_timeout(500)
    await hl(pg, pg.get_by_text(re.compile(r'\d+ PDFs')).first, pad=12)
async def a_imp_queue(pg):
    await clear(pg); await move_click(pg, pg.get_by_role('button', name=re.compile('Review Queue'))); await pg.wait_for_timeout(1500)
    await hl(pg, pg.get_by_text('Needs review').first, pad=12)
async def a_imp_fill(pg):
    await clear(pg)
    nums = pg.locator('[role=dialog] input').filter(visible=True)
    # first card: number, title, revision, notes
    number = (await nums.nth(0).input_value()).strip()
    title = {'A': 'Level 3 General Arrangement', 'S': 'Level 3 Slab Reinforcement', 'M': 'Level 3 HVAC Ductwork Layout'}.get(number.split('-')[1] if '-' in number else '', number)
    await move_click(pg, nums.nth(1), dwell=0.15); await nums.nth(1).fill(''); await pg.keyboard.type(title, delay=35)
    await move_click(pg, nums.nth(2), dwell=0.15); await nums.nth(2).fill(''); await pg.keyboard.type('A', delay=60)
    await move_click(pg, nums.nth(3), dwell=0.15); await pg.keyboard.type('Checked against the title block: correct.', delay=30)
async def a_imp_confirm(pg):
    await move_click(pg, pg.get_by_role('button', name='Confirm').first); await pg.wait_for_timeout(2500)
    await hl(pg, pg.get_by_role('tab', name=re.compile('Review Queue')).or_(pg.get_by_role('button', name=re.compile('Review Queue'))).first, pad=10)

ACTIONS = {k[2:]: v for k, v in globals().items() if k.startswith('a_')}

# ───────────────────────── recording ─────────────────────────
async def record(audio):
    cues = []      # (start, end, text)
    chapters = []  # (id, title, start)
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        # Login happens in a separate, unrecorded context so credentials never appear on video.
        ctx = await browser.new_context(viewport={'width': W, 'height': H}, record_video_dir=str(CFG.work / 'rec'), record_video_size={'width': W, 'height': H})
        if CFG.shim:
            nm = Path(CFG.shim)
            def ci(base, rel):
                cur = base
                for seg in rel.split('?')[0].split('/'):
                    if not cur.is_dir(): return None
                    hit = [e for e in cur.iterdir() if e.name.lower() == seg.lower()]
                    if not hit: return None
                    cur = hit[0]
                return cur
            async def handler(route):
                m = re.match(r'https://unpkg\.com/(@[^/]+/[^@/]+|[^@/]+)@[^/]+/(.*)', route.request.url)
                if m:
                    f = ci(nm / m.group(1), m.group(2))
                    if f and f.is_file():
                        return await route.fulfill(path=str(f), content_type='application/wasm' if f.suffix == '.wasm' else 'text/javascript', headers={'access-control-allow-origin': '*'})
                await route.continue_()
            await ctx.route('https://unpkg.com/**', handler)
        await ctx.add_init_script(INIT_JS)
        pg = await ctx.new_page()
        # Sign in behind the opaque title card, so credentials are never visible on video.
        await pg.goto(CFG.base + '/login', wait_until='networkidle')
        await pg.evaluate('([h]) => window.__card(h, true)', [card_html(CFG.title, CFG.subtitle, 'Reality Capture · EngineeringOS')])
        await pg.wait_for_timeout(900)
        await pg.fill('input[type=email]', CFG.email); await pg.fill('input[type=password]', CFG.password)
        await pg.click('button[type=submit]'); await pg.wait_for_url('**/projects**', timeout=20000)
        await pg.wait_for_timeout(1500)
        skip = pg.get_by_role('button', name='Skip')
        if await skip.count(): await skip.first.click(); await pg.wait_for_timeout(500)
        await pg.evaluate('([h]) => window.__card(h, true)', [card_html(CFG.title, CFG.subtitle, 'Reality Capture · EngineeringOS')])

        # Title card: shown at once (the video is trimmed to start here).
        await pg.wait_for_timeout(700)
        t0 = time.monotonic()
        await asyncio.sleep(3.4)
        await pg.evaluate('window.__card(null, false)'); await asyncio.sleep(0.9)

        for ci_, (cid, ctitle, steps) in enumerate(CFG.chapters):
            for si, (text, action) in enumerate(steps):
                wav, dur, sr = audio[(ci_, si)]
                start = time.monotonic() - t0
                if si == 0: chapters.append((cid, ctitle, start))
                fn = ACTIONS.get(action, a_none)
                await pg.evaluate('([t,n]) => window.__cap(t,n)', [CFG.captions.get(action, ''), ''])
                task = asyncio.create_task(fn(pg))
                await asyncio.sleep(dur + 0.45)
                try:
                    await asyncio.wait_for(task, timeout=40)
                except Exception as e:
                    print(f'  ! action {action} failed: {type(e).__name__}: {str(e)[:120]}')
                cues.append((start, start + dur, text, wav, sr))
                print(f'[{start:6.1f}s] {cid}/{action}')
            await clear(pg)
        await pg.evaluate('window.__cap("")')
        await asyncio.sleep(1.0)
        await pg.evaluate('window.__card(null, false)')
        t_end = time.monotonic() - t0
        await ctx.close()
        vpath = await pg.video.path()
        await browser.close()
    return Path(vpath), cues, chapters, t_end

# ───────────────────────── assembly ─────────────────────────
def fmt(t, sep):
    ms = int(round(t * 1000)); h, ms = divmod(ms, 3600000); m, ms = divmod(ms, 60000); s, ms = divmod(ms, 1000)
    return f'{h:02d}:{m:02d}:{s:02d}{sep}{ms:03d}'

def split_cue(start, end, text, maxlen=84):
    if len(text) <= maxlen: return [(start, end, text)]
    words = text.split(); chunks = []; cur = ''
    for w in words:
        if len(cur) + len(w) + 1 > maxlen and cur: chunks.append(cur); cur = w
        else: cur = (cur + ' ' + w).strip()
    chunks.append(cur)
    total = sum(len(c) for c in chunks); out = []; t = start
    for c in chunks:
        d = (end - start) * len(c) / total; out.append((t, t + d, c)); t += d
    return out

def wrap2(text, width=42):
    if len(text) <= width: return text
    mid = text.rfind(' ', 0, width + 1)
    return text[:mid] + '\n' + text[mid + 1:] if mid > 0 else text

def assemble(vpath, cues, chapters, t_end):
    SR = 22050
    total = t_end + 1.0
    buf = np.zeros(int(total * SR), dtype=np.float32)
    for start, end, text, wav, sr in cues:
        with wave.open(str(wav)) as w:
            data = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
        i = int(start * SR); buf[i:i + len(data)] += data[:len(buf) - i]
    peak = float(np.max(np.abs(buf))) or 1.0
    buf = buf / peak * 0.85
    apath = CFG.work / 'narration.wav'
    with wave.open(str(apath), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((buf * 32767).astype(np.int16).tobytes())

    srt, vtt, n = [], ['WEBVTT', ''], 1
    for start, end, text, *_ in cues:
        for s, e, c in split_cue(start, end, text):
            srt.append(f'{n}\n{fmt(s, ",")} --> {fmt(e, ",")}\n{wrap2(c)}\n'); vtt.append(f'{fmt(s, ".")} --> {fmt(e, ".")}\n{wrap2(c)}\n'); n += 1
    (CFG.work / 'walkthrough.en.srt').write_text('\n'.join(srt), encoding='utf-8')
    (CFG.work / 'walkthrough.en.vtt').write_text('\n'.join(vtt), encoding='utf-8')

    mp4 = CFG.work / 'walkthrough.mp4'
    # The recording starts when the page was created; the title card (t=0 in our timeline)
    # is already on screen a little later. Measure that offset from the file itself.
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', str(vpath), '-i', str(apath), '-i', str(CFG.work / 'walkthrough.en.srt'),
                    '-map', '0:v', '-map', '1:a', '-map', '2:s', '-vf', f'scale={W}:{H}:flags=lanczos,fps=30',
                    '-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
                    '-c:a', 'aac', '-b:a', '128k', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:0', 'title=English',
                    '-movflags', '+faststart', '-shortest', str(mp4)], check=True)
    return mp4

async def main():
    global CFG
    CFG = load_config()
    audio = synth_all()
    vpath, cues, chapters, t_end = await record(audio)
    print('raw video', vpath)
    # Trim: find where the title card begins in the raw recording (lead-in = raw length - timeline length).
    raw_dur = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(vpath)]).decode())
    lead = max(0.0, raw_dur - (t_end + 0.0) - 0.15)
    trimmed = CFG.work / 'trimmed.webm'
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', f'{lead:.3f}', '-i', str(vpath), '-c', 'copy', str(trimmed)], check=True)
    mp4 = assemble(vpath if lead < 0.05 else trimmed, cues, chapters, t_end)
    dur = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(mp4)]).decode())
    json.dump({'durationSeconds': round(dur, 2), 'lead': lead, 'chapters': [{'id': c, 'title': t, 'start': round(s, 2)} for c, t, s in chapters]},
              open(CFG.work / 'video-meta.json', 'w'), indent=1)
    print('DONE', mp4, f'{dur:.1f}s', f'lead-in trimmed {lead:.2f}s')

if __name__ == '__main__':
    asyncio.run(main())
