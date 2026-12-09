#!/usr/bin/env python3
import json, html, math, os
from pathlib import Path

PIPELINE_DIR = Path(__file__).resolve().parent
OUT_HTML = str(PIPELINE_DIR.parent / "report.html")

with open(PIPELINE_DIR / "blue_pool_route_verified.json", encoding="utf-8") as f:
    route = json.load(f)
with open(PIPELINE_DIR / "spots_17.json", encoding="utf-8") as f:
    spots = json.load(f)

samples = route["samples"]
total_m = route["total_m"]

# Build crisp dual-curve SVG Elevation + Slope Profile (1160x340)
def build_elevation_svg():
    W, H = 1160, 340
    padL, padR, padT, padB = 58, 28, 30, 88
    plotW = W - padL - padR
    plotH = 178  # elevation chart height
    slopeTop = padT + plotH + 22
    slopeH = 44

    minZ, maxZ = 0.0, 66.0
    def xOf(d): return padL + (d / total_m) * plotW
    def yOf(z): return padT + plotH - ((z - minZ) / (maxZ - minZ)) * plotH

    # Grid lines
    grid = []
    for z in (0, 10, 20, 30, 40, 50, 60):
        y = yOf(z)
        grid.append(f'<line x1="{padL}" y1="{y:.1f}" x2="{W-padR}" y2="{y:.1f}" stroke="rgba(148,163,184,0.14)" stroke-dasharray="3,4"/>')
        grid.append(f'<text x="{padL-8}" y="{y+4:.1f}" text-anchor="end" fill="#94a3b8" font-size="11" font-family="ui-monospace,monospace">{z}m</text>')
    for d in range(0, int(total_m)+1, 200):
        x = xOf(d)
        grid.append(f'<line x1="{x:.1f}" y1="{padT}" x2="{x:.1f}" y2="{padT+plotH}" stroke="rgba(148,163,184,0.10)"/>')
        grid.append(f'<text x="{x:.1f}" y="{slopeTop+slopeH+16}" text-anchor="middle" fill="#94a3b8" font-size="11" font-family="ui-monospace,monospace">{d}m</text>')

    # Leg background shading & labels
    leg_colors = [
        (1, "Hawthorn N", "rgba(244,63,94,0.08)"),
        (2, "Sing Woo", "rgba(245,184,0,0.08)"),
        (3, "Blue Pool Rd Descent", "rgba(56,189,248,0.08)"),
        (4, "Sing Woo Rd Full Climb", "rgba(16,185,129,0.08)"),
        (5, "Holly", "rgba(167,139,250,0.10)"),
        (6, "Hawthorn S", "rgba(244,63,94,0.10)"),
    ]
    leg_spans = []
    for li, lbl, col in leg_colors:
        arr = [s for s in samples if s["leg"] == li]
        if not arr: continue
        x0, x1 = xOf(arr[0]["d"]), xOf(arr[-1]["d"])
        leg_spans.append(f'<rect x="{x0:.1f}" y="{padT}" width="{max(2,x1-x0):.1f}" height="{plotH}" fill="{col}"/>')
        if x1 - x0 > 42:
            leg_spans.append(f'<text x="{(x0+x1)/2:.1f}" y="{padT+14}" text-anchor="middle" fill="#cbd5e1" font-size="10.5" font-weight="700">{html.escape(lbl)}</text>')

    # Raw 5m DTM path (dashed red showing canopy & footbridge spikes!)
    pts_5m = " ".join(f"{xOf(s['d']):.1f},{yOf(min(maxZ, max(minZ, s['z_5m']))):.1f}" for s in samples)
    # Clean bare-earth road elevation path + fill
    pts_road = " ".join(f"{xOf(s['d']):.1f},{yOf(s['z_road']):.1f}" for s in samples)
    fill_road = f"{xOf(samples[0]['d']):.1f},{yOf(0):.1f} " + pts_road + f" {xOf(samples[-1]['d']):.1f},{yOf(0):.1f}"

    # Slope bar strip (centerline = 0%, range -18%..+18%)
    slope_mid = slopeTop + slopeH / 2.0
    slope_bars = [
        f'<rect x="{padL}" y="{slopeTop}" width="{plotW}" height="{slopeH}" rx="4" fill="rgba(15,23,42,0.7)" stroke="rgba(148,163,184,0.16)"/>',
        f'<line x1="{padL}" y1="{slope_mid:.1f}" x2="{W-padR}" y2="{slope_mid:.1f}" stroke="rgba(148,163,184,0.35)" stroke-dasharray="2,3"/>',
        f'<text x="{padL-8}" y="{slopeTop+10}" text-anchor="end" fill="#fbbf24" font-size="10" font-family="ui-monospace,monospace">+15%</text>',
        f'<text x="{padL-8}" y="{slope_mid+3:.1f}" text-anchor="end" fill="#64748b" font-size="10" font-family="ui-monospace,monospace">0%</text>',
        f'<text x="{padL-8}" y="{slopeTop+slopeH-2}" text-anchor="end" fill="#38bdf8" font-size="10" font-family="ui-monospace,monospace">-15%</text>',
    ]
    barW = max(1.8, plotW / len(samples))
    for s in samples:
        g = max(-18.0, min(18.0, s["grade_pct"]))
        bh = abs(g) / 18.0 * (slopeH / 2.0 - 2)
        by = slope_mid - bh if g >= 0 else slope_mid
        if abs(g) >= 12.0: col = "#f43f5e"
        elif abs(g) >= 8.0: col = "#f5b800"
        elif g >= 0: col = "#10b981"
        else: col = "#38bdf8"
        slope_bars.append(f'<rect x="{xOf(s["d"]):.1f}" y="{by:.1f}" width="{barW:.1f}" height="{max(1.0,bh):.1f}" fill="{col}" opacity="0.88"/>')

    # Callouts for the two 5m DTM artifacts!
    callouts = []
    # Tree canopy spike ~d=365m (z_5m=64.1m vs z_road=50.5m)
    cx1, cy1 = xOf(365), yOf(64.1)
    callouts.append(f'<circle cx="{cx1:.1f}" cy="{cy1:.1f}" r="4.5" fill="#f43f5e" stroke="#fff" stroke-width="1.5"/>')
    callouts.append(f'<line x1="{cx1:.1f}" y1="{cy1:.1f}" x2="{cx1+32:.1f}" y2="{cy1+12:.1f}" stroke="#fb7185" stroke-width="1.2"/>')
    callouts.append(f'<rect x="{cx1+34:.1f}" y="{cy1-2:.1f}" width="218" height="24" rx="5" fill="rgba(15,23,42,0.92)" stroke="#f43f5e"/>')
    callouts.append(f'<text x="{cx1+42:.1f}" y="{cy1+14:.1f}" fill="#fda4af" font-size="11" font-weight="700">Raw 5m DTM Canopy Spike (+13.5m!)</text>')

    # Footbridge spike ~d=960m (z_5m=18.5m vs z_road=8.9m)
    cx2, cy2 = xOf(960), yOf(18.5)
    callouts.append(f'<circle cx="{cx2:.1f}" cy="{cy2:.1f}" r="4.5" fill="#f43f5e" stroke="#fff" stroke-width="1.5"/>')
    callouts.append(f'<line x1="{cx2:.1f}" y1="{cy2:.1f}" x2="{cx2-18:.1f}" y2="{cy2-26:.1f}" stroke="#fb7185" stroke-width="1.2"/>')
    callouts.append(f'<rect x="{cx2-185:.1f}" y="{cy2-48:.1f}" width="205" height="24" rx="5" fill="rgba(15,23,42,0.92)" stroke="#f43f5e"/>')
    callouts.append(f'<text x="{cx2-177:.1f}" y="{cy2-32:.1f}" fill="#fda4af" font-size="11" font-weight="700">Raw 5m DTM Bridge Spike (+9.5m)</text>')

    # Clickable 17 Key Spot pins along road elevation curve
    pin_els = []
    for sp in spots:
        px, py = xOf(sp["d_m"]), yOf(sp["z_road"])
        fill = "#10b981" if sp["id"] == "01" else ("#f43f5e" if sp["id"] == "17" else "#f5b800")
        pin_els.append(
            f'<a href="#spot-{sp["id"]}" style="cursor:pointer">'
            f'<circle cx="{px:.1f}" cy="{py:.1f}" r="7.5" fill="{fill}" stroke="#090d16" stroke-width="1.8"/>'
            f'<text x="{px:.1f}" y="{py+3.2:.1f}" text-anchor="middle" fill="#090d16" font-size="8.5" font-weight="900">{int(sp["id"])}</text>'
            f'</a>'
        )

    return f'''<svg viewBox="0 0 {W} {H}" width="100%" style="display:block;max-height:360px;">
      <defs>
        <linearGradient id="elevGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.35"/>
          <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      {"".join(leg_spans)}
      {"".join(grid)}
      <polygon points="{fill_road}" fill="url(#elevGrad)"/>
      <polyline points="{pts_5m}" fill="none" stroke="#f43f5e" stroke-width="1.6" stroke-dasharray="5,4" opacity="0.82"/>
      <polyline points="{pts_road}" fill="none" stroke="#38bdf8" stroke-width="2.8" stroke-linejoin="round"/>
      {"".join(callouts)}
      {"".join(pin_els)}
      {"".join(slope_bars)}
    </svg>'''

# Build 17 Side-by-Side Comparison Cards
cards_html = []
for sp in spots:
    g = sp["grade_pct"]
    if abs(g) >= 12.0:
        g_cls = "pill-p0"
    elif abs(g) >= 7.0:
        g_cls = "pill-p1"
    else:
        g_cls = "pill-p2"
    g_arrow = "↗" if g > 1.0 else ("↘" if g < -1.0 else "→")
    z_diff = sp["z_5m"] - sp["z_road"]
    z_warn = f' <span class="pill pill-p0" title="Raw 5m DTM includes overhanging trees/structures">5m DTM err {z_diff:+.1f}m</span>' if abs(z_diff) >= 2.5 else ""

    cards_html.append(f'''
    <article class="spot-card" id="spot-{sp['id']}">
      <div class="spot-header">
        <div class="spot-title-wrap">
          <span class="spot-num">SPOT {sp['id']}</span>
          <div>
            <h3>{html.escape(sp['title_en'])}</h3>
            <div class="spot-zh">{html.escape(sp['title_zh'])} · <span class="mono">{html.escape(sp['street_en'])} ({html.escape(sp['street_zh'])})</span></div>
          </div>
        </div>
        <div class="spot-badges">
          <span class="pill pill-cat">d = {sp['d_m']:.0f} m</span>
          <span class="pill {g_cls}">{g_arrow} {g:+.1f}% grade</span>
          <span class="pill pill-good">{sp['z_road']:.1f} mPD</span>
          <span class="pill pill-p2">HDG {sp['heading_deg']:.0f}°</span>
          {z_warn}
        </div>
      </div>

      <div class="compare-grid">
        <figure class="compare-pane">
          <div class="pane-label pane-video">
            <span>🎥 REAL DRIVING-TEST DASHCAM</span>
            <span class="mono">0n_-g1r-Oyo @ {html.escape(sp['timestamp'])}</span>
          </div>
          <img src="{sp['video_file']}" alt="Real dashcam frame Spot {sp['id']}: {html.escape(sp['title_en'])}" loading="lazy" class="zoomable" />
          <figcaption>Source: <code>@gopassdrivingcentre</code> (1080p HD forward windshield POV, UI-free frame <code>{sp['source_frame']}</code>)</figcaption>
        </figure>

        <figure class="compare-pane">
          <div class="pane-label pane-gov3d">
            <span>🏛️ HK GOV 3D MATCH (PLAND 6cm MESH)</span>
            <span class="mono">{sp['lat']:.5f}°N, {sp['lng']:.5f}°E</span>
          </div>
          <img src="{sp['gov3d_file']}" alt="HK Gov 3D render Spot {sp['id']}: {html.escape(sp['title_en'])}" loading="lazy" class="zoomable" />
          <figcaption>HK1980 Grid: <code>E {sp['hkE']:.1f}, N {sp['hkN']:.1f}</code> · Camera: <code>{sp['z_road']:.1f}m + {sp['eye_h']:.1f}m eye</code> · Heading <code>{sp['heading_deg']:.1f}°</code> · Pitch <code>{sp['pitch_deg']:+d}°</code></figcaption>
        </figure>
      </div>

      <div class="audit-grid">
        <div class="audit-box">
          <div class="audit-k">Exam Maneuver</div>
          <div class="audit-v">{html.escape(sp['maneuver'])}</div>
        </div>
        <div class="audit-box">
          <div class="audit-k">Visible HK Road Markings</div>
          <div class="audit-v">{html.escape(sp['markings'])}</div>
        </div>
        <div class="audit-box">
          <div class="audit-k">Visible Signs &amp; Street Furniture</div>
          <div class="audit-v">{html.escape(sp['signs'])}</div>
        </div>
        <div class="audit-box audit-trap">
          <div class="audit-k">⚠️ Exam Traps &amp; HK Chaos Hazards</div>
          <div class="audit-v">{html.escape(sp['hazards'])}</div>
        </div>
        <div class="audit-box audit-delta" style="grid-column: 1 / -1;">
          <div class="audit-k">🛠️ Custom Authoring Required Over Raw HK Gov 3D Mesh</div>
          <div class="audit-v">{html.escape(sp['authoring_delta'])}</div>
        </div>
      </div>
    </article>
    ''')

# Embed compact route polyline + spot metadata for interactive Leaflet map
map_payload = {
    "legs": [
        {"leg": l["leg"], "title": l["title"], "street": l["street"], "length_m": l["length_m"],
         "coords": [[p[1], p[0]] for p in l["coords"]]} # Leaflet uses [lat, lng]
        for l in route["legs"]
    ],
    "spots": [
        {"id": sp["id"], "lat": sp["lat"], "lng": sp["lng"], "title_en": sp["title_en"],
         "title_zh": sp["title_zh"], "d_m": sp["d_m"], "z_road": sp["z_road"],
         "grade_pct": sp["grade_pct"], "timestamp": sp["timestamp"], "heading_deg": sp["heading_deg"]}
        for sp in spots
    ]
}

doc = f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Milestone 1 Route-Fidelity Proof Gate — Happy Valley Blue Pool Road (跑馬地藍塘道線)</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="" />
<style>
  :root {{
    --bg: #090d16;
    --bg-elev: #111827;
    --bg-card: #151e2e;
    --bg-soft: #1b263b;
    --border: rgba(148, 163, 184, 0.16);
    --border-strong: rgba(148, 163, 184, 0.28);
    --text: #f1f5f9;
    --text-muted: #94a3b8;
    --text-dim: #64748b;
    --amber: #f5b800;
    --amber-soft: rgba(245, 184, 0, 0.14);
    --red: #f43f5e;
    --red-soft: rgba(244, 63, 94, 0.14);
    --green: #10b981;
    --green-soft: rgba(16, 185, 129, 0.14);
    --blue: #38bdf8;
    --blue-soft: rgba(56, 189, 248, 0.14);
    --purple: #a78bfa;
    --purple-soft: rgba(167, 139, 250, 0.14);
    --radius: 14px;
    --shadow: 0 18px 40px rgba(0, 0, 0, 0.42);
    --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", "PingFang HK", "Noto Sans TC", sans-serif;
    --font-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  }}
  * {{ box-sizing: border-box; }}
  html {{ scroll-behavior: smooth; }}
  body {{
    margin: 0;
    background: radial-gradient(1200px 600px at 15% -10%, rgba(56, 189, 248, 0.09), transparent 60%),
                radial-gradient(900px 500px at 85% 0%, rgba(245, 184, 0, 0.08), transparent 55%),
                var(--bg);
    color: var(--text);
    font-family: var(--font-sans);
    line-height: 1.6;
    font-size: 15px;
    -webkit-font-smoothing: antialiased;
  }}
  a {{ color: var(--blue); text-decoration: none; }}
  a:hover {{ text-decoration: underline; }}
  code, .mono {{ font-family: var(--font-mono); font-size: 0.86em; }}
  code {{
    background: rgba(148, 163, 184, 0.12);
    border: 1px solid rgba(148, 163, 184, 0.18);
    padding: 0.12em 0.42em;
    border-radius: 5px;
    color: #e2e8f0;
    overflow-wrap: anywhere;
  }}
  html, body {{ overflow-x: clip; }}
  .panel, .spot-card, .callout, .pipe-step, .gate-item {{ min-width: 0; }}
  .panel svg {{ max-width: 100%; height: auto; }}
  @media (max-width: 720px) {{
    .topbar {{ position: static; }}
    .topbar-inner {{ padding: 10px 14px; gap: 10px; }}
    .container {{ padding: 18px 14px 64px; }}
    .hero {{ padding: 22px 18px; }}
    .callout-grid {{ grid-template-columns: 1fr; }}
    .spot-card {{ padding: 14px; }}
  }}

  /* Sticky Topbar */
  .topbar {{
    position: sticky; top: 0; z-index: 1000;
    backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
    background: rgba(9, 13, 22, 0.88);
    border-bottom: 1px solid var(--border);
  }}
  .topbar-inner {{
    max-width: 1380px; margin: 0 auto; padding: 12px 24px;
    display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
  }}
  .brand {{ display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; color: var(--text); }}
  .brand-badge {{
    display: inline-flex; align-items: center; justify-content: center;
    width: 28px; height: 28px; border-radius: 7px;
    background: #fff; color: #dc2626; border: 2.5px solid #dc2626;
    font-weight: 900; font-size: 15px; line-height: 1;
    box-shadow: 0 2px 10px rgba(220, 38, 38, 0.35);
  }}
  .nav-links {{ display: flex; gap: 6px; flex-wrap: wrap; }}
  .nav-links a {{
    color: var(--text-muted); font-size: 13px; font-weight: 600;
    padding: 6px 11px; border-radius: 999px; transition: all 0.15s ease;
  }}
  .nav-links a:hover {{ color: var(--text); background: rgba(255,255,255,0.08); text-decoration: none; }}
  .nav-cta {{ background: var(--amber) !important; color: #0b101b !important; }}

  .container {{ max-width: 1380px; margin: 0 auto; padding: 28px 24px 96px; }}

  /* Hero */
  .hero {{
    background: linear-gradient(145deg, rgba(21, 30, 46, 0.96), rgba(13, 19, 32, 0.98));
    border: 1px solid var(--border-strong);
    border-radius: 20px; padding: 36px 38px 32px; box-shadow: var(--shadow);
    position: relative; overflow: hidden;
  }}
  .hero::after {{
    content: ""; position: absolute; inset: 0; pointer-events: none;
    background: radial-gradient(600px 260px at 95% 5%, rgba(245, 184, 0, 0.12), transparent 70%);
  }}
  .eyebrow {{
    display: inline-flex; align-items: center; gap: 8px;
    font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em;
    color: var(--amber); background: var(--amber-soft); border: 1px solid rgba(245, 184, 0, 0.28);
    padding: 5px 12px; border-radius: 999px; margin-bottom: 14px;
  }}
  h1 {{ margin: 0 0 12px; font-size: clamp(26px, 3.4vw, 42px); line-height: 1.15; letter-spacing: -0.025em; font-weight: 800; }}
  .hero-sub {{ max-width: 960px; font-size: 16px; color: #cbd5e1; margin: 0 0 22px; }}
  .callout-grid {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; margin-bottom: 24px; }}
  .callout {{
    border-radius: 12px; padding: 15px 18px; font-size: 14px;
  }}
  .callout-amber {{ background: rgba(245,184,0,0.09); border: 1px solid rgba(245,184,0,0.3); border-left: 4px solid var(--amber); }}
  .callout-red {{ background: rgba(244,63,94,0.09); border: 1px solid rgba(244,63,94,0.3); border-left: 4px solid var(--red); }}
  .callout-green {{ background: rgba(16,185,129,0.09); border: 1px solid rgba(16,185,129,0.3); border-left: 4px solid var(--green); }}
  .callout > strong:first-child {{ display: block; margin-bottom: 6px; font-size: 14.5px; color: var(--text); }}
  .callout strong {{ color: #f8fafc; }}

  .hero-stats {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(165px, 1fr)); gap: 12px; }}
  .stat-card {{ background: rgba(9,13,22,0.62); border: 1px solid var(--border); border-radius: 12px; padding: 13px 15px; }}
  .stat-val {{ font-size: 24px; font-weight: 800; font-variant-numeric: tabular-nums; line-height: 1.15; }}
  .stat-label {{ font-size: 12px; color: var(--text-muted); margin-top: 4px; }}

  section {{ margin-top: 56px; scroll-margin-top: 76px; }}
  .section-head {{
    display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap;
    margin-bottom: 22px; padding-bottom: 12px; border-bottom: 1px solid var(--border);
  }}
  .section-num {{
    font-family: var(--font-mono); font-size: 12px; color: var(--amber);
    letter-spacing: 0.1em; text-transform: uppercase; font-weight: 700; margin-bottom: 5px;
  }}
  h2 {{ margin: 0; font-size: clamp(21px, 2.4vw, 29px); letter-spacing: -0.02em; line-height: 1.2; }}
  .section-desc {{ color: var(--text-muted); max-width: 780px; margin: 6px 0 0; font-size: 14.5px; }}

  /* Cards & Panels */
  .panel {{
    background: var(--bg-card); border: 1px solid var(--border);
    border-radius: var(--radius); padding: 20px; box-shadow: var(--shadow);
  }}
  .map-split {{ display: grid; grid-template-columns: 1.15fr 1fr; gap: 18px; align-items: stretch; }}
  @media (max-width: 980px) {{ .map-split {{ grid-template-columns: 1fr; }} }}
  #route-map {{ width: 100%; height: 470px; border-radius: 10px; border: 1px solid var(--border-strong); background: #0f172a; }}
  .overview-img-wrap {{ display: flex; flex-direction: column; height: 100%; }}
  .overview-img-wrap img {{ width: 100%; flex: 1; object-fit: cover; border-radius: 10px; border: 1px solid var(--border-strong); cursor: zoom-in; }}
  .legend-row {{ display: flex; gap: 14px; flex-wrap: wrap; font-size: 12.5px; color: var(--text-muted); margin-top: 10px; align-items: center; }}
  .dot {{ display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 5px; vertical-align: middle; }}

  /* Tables */
  .table-wrap {{ overflow-x: auto; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow); }}
  table {{ width: 100%; border-collapse: collapse; font-size: 13.8px; }}
  th, td {{ padding: 12px 14px; text-align: left; border-bottom: 1px solid var(--border); vertical-align: top; }}
  th {{ background: rgba(15, 23, 42, 0.85); color: #cbd5e1; font-weight: 700; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; white-space: nowrap; }}
  tr:last-child td {{ border-bottom: none; }}
  tr:hover td {{ background: rgba(255,255,255,0.02); }}

  /* Pills */
  .pill {{
    display: inline-flex; align-items: center; gap: 4px;
    font-size: 11.5px; font-weight: 700; padding: 3px 9px; border-radius: 999px; white-space: nowrap;
  }}
  .pill-p0 {{ background: var(--red-soft); color: #fda4af; border: 1px solid rgba(244,63,94,0.35); }}
  .pill-p1 {{ background: var(--amber-soft); color: #fde68a; border: 1px solid rgba(245,184,0,0.35); }}
  .pill-p2 {{ background: var(--blue-soft); color: #bae6fd; border: 1px solid rgba(56,189,248,0.35); }}
  .pill-good {{ background: var(--green-soft); color: #6ee7b7; border: 1px solid rgba(16,185,129,0.35); }}
  .pill-cat {{ background: var(--purple-soft); color: #ddd6fe; border: 1px solid rgba(167,139,250,0.32); }}

  /* Quick Spot Jump Bar */
  .jump-bar {{ display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 20px; }}
  .jump-btn {{
    display: inline-flex; align-items: center; gap: 5px;
    background: var(--bg-soft); border: 1px solid var(--border); color: var(--text);
    padding: 5px 10px; border-radius: 8px; font-size: 12px; font-weight: 600;
  }}
  .jump-btn:hover {{ border-color: var(--amber); color: var(--amber); text-decoration: none; }}

  /* 17 Side-by-Side Comparison Cards */
  .spot-list {{ display: flex; flex-direction: column; gap: 24px; }}
  .spot-card {{
    background: var(--bg-card); border: 1px solid var(--border-strong);
    border-radius: 16px; padding: 20px; box-shadow: var(--shadow); scroll-margin-top: 76px;
  }}
  .spot-header {{
    display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; flex-wrap: wrap;
    margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid var(--border);
  }}
  .spot-title-wrap {{ display: flex; align-items: flex-start; gap: 12px; }}
  .spot-num {{
    background: var(--amber); color: #090d16; font-family: var(--font-mono);
    font-weight: 900; font-size: 12px; padding: 5px 9px; border-radius: 8px; white-space: nowrap; margin-top: 2px;
  }}
  .spot-card h3 {{ margin: 0; font-size: 18px; line-height: 1.25; }}
  .spot-zh {{ font-size: 13px; color: var(--text-muted); margin-top: 3px; }}
  .spot-badges {{ display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }}

  .compare-grid {{ display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px; }}
  @media (max-width: 820px) {{ .compare-grid {{ grid-template-columns: 1fr; }} }}
  .compare-pane {{
    margin: 0; background: #0b111d; border: 1px solid var(--border);
    border-radius: 12px; overflow: hidden; display: flex; flex-direction: column;
  }}
  .pane-label {{
    display: flex; justify-content: space-between; align-items: center; gap: 8px;
    padding: 7px 12px; font-size: 11.5px; font-weight: 800; letter-spacing: 0.04em;
  }}
  .pane-video {{ background: rgba(16,185,129,0.16); color: #6ee7b7; border-bottom: 1px solid rgba(16,185,129,0.28); }}
  .pane-gov3d {{ background: rgba(56,189,248,0.16); color: #7dd3fc; border-bottom: 1px solid rgba(56,189,248,0.28); }}
  .compare-pane img {{
    width: 100%; aspect-ratio: 16 / 9; object-fit: cover; display: block; cursor: zoom-in; background: #0f172a;
  }}
  .compare-pane figcaption {{
    padding: 8px 12px; font-size: 12px; color: var(--text-muted); border-top: 1px solid var(--border);
  }}

  .audit-grid {{ display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }}
  @media (max-width: 760px) {{ .audit-grid {{ grid-template-columns: 1fr; }} }}
  .audit-box {{
    background: rgba(9,13,22,0.55); border: 1px solid var(--border); border-radius: 10px; padding: 10px 13px;
  }}
  .audit-trap {{ border-color: rgba(244,63,94,0.32); background: rgba(244,63,94,0.06); }}
  .audit-delta {{ border-color: rgba(245,184,0,0.32); background: rgba(245,184,0,0.06); }}
  .audit-k {{ font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); font-weight: 700; margin-bottom: 3px; }}
  .audit-v {{ font-size: 13.5px; color: #e2e8f0; }}

  /* Pipeline Flow */
  .pipeline-flow {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; margin-top: 16px; }}
  .pipe-step {{
    background: rgba(9,13,22,0.68); border: 1px solid var(--border-strong); border-radius: 12px; padding: 14px 16px;
  }}
  .pipe-num {{ font-family: var(--font-mono); color: var(--amber); font-size: 11.5px; font-weight: 800; margin-bottom: 6px; }}
  .pipe-step h4 {{ margin: 0 0 6px; font-size: 15px; }}
  .pipe-step p {{ margin: 0; font-size: 13px; color: var(--text-muted); }}

  /* Budget & Gate Grid */
  .two-col {{ display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }}
  @media (max-width: 900px) {{ .two-col {{ grid-template-columns: 1fr; }} }}
  .gate-list {{ list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 10px; }}
  .gate-list li {{
    background: rgba(9,13,22,0.58); border: 1px solid var(--border); border-radius: 10px;
    padding: 11px 14px; font-size: 13.8px; display: flex; gap: 10px; align-items: flex-start;
  }}
  .gate-check {{ color: var(--amber); font-weight: 900; font-family: var(--font-mono); }}

  /* Lightbox */
  #lightbox {{
    position: fixed; inset: 0; z-index: 2000; display: none; align-items: center; justify-content: center;
    background: rgba(5, 8, 15, 0.92); backdrop-filter: blur(6px); padding: 24px; cursor: zoom-out;
  }}
  #lightbox.open {{ display: flex; }}
  #lightbox img {{ max-width: 95vw; max-height: 90vh; border-radius: 12px; border: 1px solid var(--border-strong); box-shadow: 0 24px 60px rgba(0,0,0,0.7); }}

  /* Leaflet dark tweaks */
  .leaflet-popup-content-wrapper {{ background: #151e2e; color: #f1f5f9; border: 1px solid rgba(148,163,184,0.3); }}
  .leaflet-popup-tip {{ background: #151e2e; }}
  .pin-div {{
    background: #f5b800; color: #090d16; border: 2px solid #090d16; border-radius: 50%;
    font-weight: 900; font-size: 11px; font-family: var(--font-mono);
    display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px rgba(0,0,0,0.55);
  }}
  .pin-start {{ background: #10b981; color: #052e16; }}
  .pin-end {{ background: #f43f5e; color: #fff; }}
  footer {{ margin-top: 64px; padding-top: 22px; border-top: 1px solid var(--border); color: var(--text-dim); font-size: 12.5px; }}
</style>
</head>
<body>

<header class="topbar">
  <div class="topbar-inner">
    <div class="brand">
      <span class="brand-badge">學</span>
      <span>HK 3D Driving Exam Simulator · M1 Route-Fidelity Proof Gate</span>
    </div>
    <nav class="nav-links">
      <a href="#route-map-sec">Map &amp; 3D Overview</a>
      <a href="#elevation-sec">DTM Slopes</a>
      <a href="#turn-table">Turn-by-Turn</a>
      <a href="#comparisons">17 Dashcam vs Gov 3D</a>
      <a href="#recreation-plan">Recreation Plan</a>
      <a href="#go-nogo" class="nav-cta">Go/No-Go Gate</a>
    </nav>
  </div>
</header>

<main class="container">

  <section class="hero" style="margin-top:0;">
    <div class="eyebrow">Milestone 1 Proof-Gate Research &amp; Blueprint · Research Only (Zero Simulator Code Modified)</div>
    <h1>Happy Valley — Blue Pool Road Route <span style="color:var(--amber);">(跑馬地藍塘道線)</span></h1>
    <p class="hero-sub">
      End-to-end geospatial verification, real 1080p driving-test dashcam frame extraction (<code>0n_-g1r-Oyo</code>, cross-checked across 4 HK instructor walkthroughs), and 1:1 local Three.js rendering of official <strong>HK Government 6cm 3D Photo-realistic Models (PLAND)</strong> + <strong>CEDD 0.5m LiDAR DTM</strong> + <strong>HK Transport Department Road Network v2</strong> — proving we can faithfully recreate one authentic HK Part C exam route before unlocking full Milestone 1 (<code>DRV-013</code> → <code>DRV-023</code>).
    </p>

    <div class="callout-grid">
      <div class="callout callout-green">
        <strong>✅ Video Verification Beat Text-Only Blogs</strong>
        Inspecting actual dashcam footage (<code>0n_-g1r-Oyo</code>, <code>a1KnGXgZwe0</code>, <code>FJHud-IzJj0</code>, <code>VuGEVaQQA_w</code>) proved classic Route 1 turns <strong>directly left from Wong Nai Chung Rd into Sing Woo Rd</strong> (no Shan Kwong / Yik Yam detour!) and revealed real exam signs missed by map APIs: the <code>學</code> Learners Prohibited sign at Blue Pool Rd south, twin <code>30 km/h</code> Test Centre return signs, and the Holly Rd minibus bay trap.
      </div>
      <div class="callout callout-red">
        <strong>🚨 Critical P0 Terrain Bug Caught Before Coding</strong>
        Comparing official <strong>LandsD 5m DTM</strong> against <strong>CEDD 2020 0.5m Bare-Earth LiDAR</strong> &amp; 6cm PLAND meshes uncovered <strong>+6.6m to +13.5m tree-canopy spikes</strong> on Blue Pool Rd and a <strong>+9.5m footbridge spike</strong> at Wong Nai Chung Rd! Raw 5m DTM cannot drive road elevation directly — our M1 pipeline MUST use bare-earth 0.5m LiDAR + road-spline fitting.
      </div>
      <div class="callout callout-amber">
        <strong>🛠️ Raw Photogrammetry vs. Authored 60 FPS Driving World</strong>
        Rendering actual HK Gov PLAND 6cm meshes at driver eye-level proves they provide an <strong>accurate metric skeleton &amp; skyline</strong> (building silhouettes, exact 13–15% slopes, street widths), but have melted parked-car blobs &amp; wavy painted lines up close. The winning M1 architecture pairs <strong>HK Gov metric terrain + skyline</strong> with an <strong>authored crisp procedural road ribbon, HK markings, signs, signals &amp; stylized podiums</strong>.
      </div>
    </div>

    <div class="hero-stats">
      <div class="stat-card"><div class="stat-val" style="color:var(--amber);">1.86 km</div><div class="stat-label">Exact HK TD Loop (1,859 m)</div></div>
      <div class="stat-card"><div class="stat-val" style="color:var(--blue);">4L · 2R</div><div class="stat-label">6 Continuous Legs · 5 Streets</div></div>
      <div class="stat-card"><div class="stat-val" style="color:var(--red);">41.4 m</div><div class="stat-label">Relief (8.7 → 50.9 mPD)</div></div>
      <div class="stat-card"><div class="stat-val" style="color:#fda4af;">-15.3% / +13.4%</div><div class="stat-label">25m Sustained Peak Grades</div></div>
      <div class="stat-card"><div class="stat-val" style="color:var(--green);">17 / 17</div><div class="stat-label">Verified Dashcam ↔ Gov 3D Pairs</div></div>
      <div class="stat-card"><div class="stat-val" style="color:var(--purple);">9 Tiles</div><div class="stat-label">Official HK Gov PLAND 3D Meshes</div></div>
    </div>
  </section>

  <!-- SECTION 1: INTERACTIVE ROUTE MAP & 3D AERIAL OVERVIEW -->
  <section id="route-map-sec">
    <div class="section-head">
      <div>
        <div class="section-num">Section 01 · Geospatial Route Verification</div>
        <h2>Verified Route Map (HK Lands Dept Basemap) &amp; 9-Tile HK Gov 3D Aerial Overview</h2>
        <p class="section-desc">Left: Official HK Transport Department <code>RdNet_IRNP</code> v2 centerline overlaid on official HK Lands Department GeoInfo Map tiles with all 17 clickable Key Spot pins. Right: Local Three.js render of all 9 downloaded HK Planning Department 6cm 3D Photo-realistic tiles (<code>tile_30_21</code>..<code>tile_33_20</code>) with the 3D route ribbon &amp; beacons.</p>
      </div>
    </div>

    <div class="map-split">
      <div class="panel">
        <div id="route-map"></div>
        <div class="legend-row">
          <span><span class="dot" style="background:#10b981;"></span>Spot 01 Start (15 Hawthorn Rd)</span>
          <span><span class="dot" style="background:#f5b800;"></span>Key Spots 02–16 (Click pin to jump)</span>
          <span><span class="dot" style="background:#f43f5e;"></span>Spot 17 Return Finish</span>
          <span style="margin-left:auto;font-size:11.5px;">Basemap: © Map from Lands Department (HK)</span>
        </div>
      </div>

      <div class="panel overview-img-wrap">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <strong style="font-size:14.5px;">🏛️ Local Three.js Render · All 9 Official HK Gov 3D Tiles</strong>
          <span class="pill pill-p2">837k watertight tris · 55.5 MB GLB</span>
        </div>
        <img src="assets/gov3d/overview_3d.jpg" alt="Panoramic 3D aerial view of Happy Valley Blue Pool Road route rendered from 9 official HK Gov PLAND 3D tiles" class="zoomable" />
        <div class="legend-row">
          <span>NW → SE oblique aerial view looking from Happy Valley Racecourse up Blue Pool Rd &amp; Sing Woo Rd toward 15 Hawthorn Rd (50 mPD). Click to zoom.</span>
        </div>
      </div>
    </div>
  </section>

  <!-- SECTION 2: ELEVATION & SLOPE GRADIENT PROFILE -->
  <section id="elevation-sec">
    <div class="section-head">
      <div>
        <div class="section-num">Section 02 · Elevation &amp; Slope Gradient Audit</div>
        <h2>Bare-Earth Road Elevation Profile vs. Raw LandsD 5m DTM Artifacts</h2>
        <p class="section-desc">Sampled every 5 m (372 points) along the verified 1,859 m loop. Solid cyan = bare-asphalt elevation extracted from 6cm PLAND 3D meshes &amp; cross-validated against CEDD 2020 0.5m LiDAR (<code>11SE16A</code>). Dashed crimson = raw LandsD 5m DTM (<code>Whole_HK_DTM_5m.asc</code>), proving why raw 5m DTM causes catastrophic false roller-coaster spikes under overhanging banyan canopies &amp; footbridges.</p>
      </div>
    </div>

    <div class="panel">
      {build_elevation_svg()}
      <div class="legend-row" style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px;">
        <span><span class="dot" style="background:#38bdf8;"></span><strong>Bare-Earth Road Surface (mPD)</strong> — 6cm Mesh + 0.5m LiDAR validated</span>
        <span><span class="dot" style="background:#f43f5e;"></span><strong>Raw LandsD 5m DTM (dashed)</strong> — includes canopy/bridge spikes</span>
        <span><span class="dot" style="background:#f5b800;"></span>Steep Zone (8–12% grade)</span>
        <span><span class="dot" style="background:#f43f5e;"></span>Exam Hill-Start Danger (&gt;12% grade, localized 17–20% on ramps/kerbs)</span>
      </div>
    </div>
  </section>

  <!-- SECTION 3: VERIFIED TURN-BY-TURN ROUTE TABLE -->
  <section id="turn-table">
    <div class="section-head">
      <div>
        <div class="section-num">Section 03 · Verified Turn-by-Turn Route Definition</div>
        <h2>Authentic Blue Pool Road Loop (跑馬地考試路線一 · 藍塘道線)</h2>
        <p class="section-desc">Cross-verified against 4 real HK driving-test videos (<code>0n_-g1r-Oyo</code> primary, <code>a1KnGXgZwe0</code> real exam, <code>FJHud-IzJj0</code> C Fu Chan, <code>VuGEVaQQA_w</code> Fai Sir) and official HK Transport Department <code>RdNet_IRNP</code> one-way flow (<code>TRAVEL_DIRECTION=3</code> = one-way against digitization).</p>
      </div>
    </div>

    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Leg</th>
            <th>Street (EN / 繁體)</th>
            <th>Entry Maneuver</th>
            <th>HK TD Flow</th>
            <th>Distance</th>
            <th>Elevation (mPD)</th>
            <th>Peak Grade (25m)</th>
            <th>Speed Limit</th>
            <th>Key Exam Traps Observed on Video</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="mono"><strong>01</strong></td>
            <td><strong>Hawthorn Road</strong><br/><span style="color:var(--text-muted)">荷塘道（北行落斜）</span></td>
            <td><span class="pill pill-good">START</span> Exit 15 Hawthorn Rd</td>
            <td>2-way → 1-way N</td>
            <td class="mono">157 m</td>
            <td class="mono">49.8 → 35.5 m<br/><span style="color:#38bdf8">(-14.3 m)</span></td>
            <td><span class="pill pill-p0">-15.3%</span></td>
            <td class="mono">30 / 50</td>
            <td>Blind exit bend, School sign, speed creep downhill, parked <code>死車</code> gauntlet, Give Way facing Riverain Valley</td>
          </tr>
          <tr>
            <td class="mono"><strong>02</strong></td>
            <td><strong>Sing Woo Road</strong><br/><span style="color:var(--text-muted)">成和道（上斜往藍塘道）</span></td>
            <td><span class="pill pill-p1">RIGHT #1</span></td>
            <td>Two-way</td>
            <td class="mono">122 m</td>
            <td class="mono">35.6 → 48.9 m<br/><span style="color:#fda4af">(+13.3 m)</span></td>
            <td><span class="pill pill-p0">+13.3%</span></td>
            <td class="mono">50 km/h</td>
            <td>Uphill launch after Give Way, Sing Woo Crescent merge left, <code>REDUCE SPEED NOW</code>, Traffic Signal #1 &amp; Yellow Box outside SJ Ballet</td>
          </tr>
          <tr>
            <td class="mono"><strong>03</strong></td>
            <td><strong>Blue Pool Road</strong><br/><span style="color:var(--text-muted)">藍塘道（全程落斜）</span></td>
            <td><span class="pill pill-p2">LEFT #1</span></td>
            <td>Two-way → 1-way split</td>
            <td class="mono">683 m</td>
            <td class="mono">49.1 → 8.9 m<br/><span style="color:#38bdf8">(-40.2 m)</span></td>
            <td><span class="pill pill-p1">-11.4%</span></td>
            <td class="mono">50 km/h</td>
            <td>Long narrow hillside descent, parked vans/lorries, <strong>Double White Lines (雙白線)</strong>, central refuge bollard, <strong>Zebra Crossing + Belisha beacons</strong>, Give Way + Mandatory Left</td>
          </tr>
          <tr>
            <td class="mono"><strong>04</strong></td>
            <td><strong>Wong Nai Chung Rd → Sing Woo Rd</strong><br/><span style="color:var(--text-muted)">黃泥涌道左轉成和道（全程上斜）</span></td>
            <td><span class="pill pill-p2">LEFT #2 &amp; #3</span></td>
            <td>1-way S → Two-way</td>
            <td class="mono">694 m</td>
            <td class="mono">8.7 → 49.0 m<br/><span style="color:#fda4af">(+40.3 m)</span></td>
            <td><span class="pill pill-p0">+13.4%</span></td>
            <td class="mono">50 km/h</td>
            <td>Immediate left swing past 29 WNC Rd into Sing Woo Rd; Hospital Traffic Light #2 &amp; <code>8–10/5–7</code> clearway; <code>巴士站</code>; Hang Seng <strong>Yellow Box</strong> &amp; refuge jaywalkers; Happy Valley Police Station side-street nose-outs; steep climb behind green PLB minibus to Signal #3</td>
          </tr>
          <tr>
            <td class="mono"><strong>05</strong></td>
            <td><strong>Holly Road</strong><br/><span style="color:var(--text-muted)">冬青道（西行單程）</span></td>
            <td><span class="pill pill-p1">RIGHT #2</span></td>
            <td>One-way W</td>
            <td class="mono">122 m</td>
            <td class="mono">49.2 → 44.7 m<br/><span style="color:#38bdf8">(-4.5 m)</span></td>
            <td><span class="pill pill-p0">-12.7%</span></td>
            <td class="mono">50 km/h</td>
            <td>Avoid <code>學</code> Learners Prohibited straight/left up Blue Pool Rd south &amp; right-side green minibus bay; tight squeeze between cones &amp; parked Tesla on blind crest; Give Way triangle facing Waiga Mansion</td>
          </tr>
          <tr>
            <td class="mono"><strong>06</strong></td>
            <td><strong>Hawthorn Road</strong><br/><span style="color:var(--text-muted)">荷塘道（南行上斜返試場）</span></td>
            <td><span class="pill pill-p2">LEFT #4</span></td>
            <td>Two-way</td>
            <td class="mono">82 m</td>
            <td class="mono">44.7 → 49.3 m<br/><span style="color:#fda4af">(+4.6 m)</span></td>
            <td><span class="pill pill-p1">+10.0%</span></td>
            <td class="mono">30 km/h</td>
            <td>Tight left turn uphill from Give Way, uphill pedestrians left, twin <code>30 km/h</code> blind hairpin return into 15 Hawthorn Rd Test Centre bay</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <!-- SECTION 4: 17 SIDE-BY-SIDE DASHCAM VS HK GOV 3D COMPARISON CARDS -->
  <section id="comparisons">
    <div class="section-head">
      <div>
        <div class="section-num">Section 04 · Side-by-Side Visual Route-Fidelity Audit</div>
        <h2>All 17 Key Spots: Real Dashcam Video vs. Locally Rendered HK Gov 3D</h2>
        <p class="section-desc">Every spot pairs a visually verified, UI-free 1080p dashcam screenshot from <code>0n_-g1r-Oyo</code> (left) against our local Three.js WebGL render of the official downloaded HK Government PLAND 6cm 3D Photo-realistic mesh at the exact GPS, bare-earth elevation &amp; driver heading (right). Click any image to inspect full-screen.</p>
      </div>
    </div>

    <div class="jump-bar">
      {"".join(f'<a class="jump-btn" href="#spot-{sp["id"]}"><span class="mono" style="color:var(--amber)">#{sp["id"]}</span> {html.escape(sp["street_zh"].split(" ")[0])} ({sp["timestamp"]})</a>' for sp in spots)}
    </div>

    <div class="spot-list">
      {"".join(cards_html)}
    </div>
  </section>

  <!-- SECTION 5: CONCRETE RECREATION PLAN FOR BLUE POOL ROAD VERTICAL SLICE -->
  <section id="recreation-plan">
    <div class="section-head">
      <div>
        <div class="section-num">Section 05 · Concrete Technical Recreation Plan</div>
        <h2>Blue Pool Road Vertical-Slice Architecture (Gate Before Full M1)</h2>
        <p class="section-desc">Proven offline pipeline, official HK Gov data &amp; licensing manifest, 60 FPS mobile+desktop budgets alongside our existing 2021 Audi Q3 RHD cockpit + 3 live mirrors, and scoped ticket plan.</p>
      </div>
    </div>

    <div class="panel" style="margin-bottom:20px;">
      <h3 style="margin:0 0 12px;font-size:17px;">5.1 Official HK Government Data Sources &amp; Compliance Manifest</h3>
      <div class="table-wrap" style="box-shadow:none;">
        <table>
          <thead>
            <tr>
              <th>Dataset &amp; Agency</th>
              <th>Exact Happy Valley Tiles / Endpoints Verified</th>
              <th>Resolution &amp; Role in M1</th>
              <th>License &amp; Attribution</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>3D Photo-realistic Models</strong><br/><span style="color:var(--text-muted)">HK Planning Dept (PLAND)</span></td>
              <td><code>tile_30_21</code>, <code>30_22</code>, <code>31_20</code>, <code>31_21</code>, <code>31_22</code>, <code>32_20</code>, <code>32_21</code>, <code>32_22</code>, <code>33_20</code><br/><span class="mono" style="font-size:11.5px;color:var(--text-muted)">pdmap.pland.gov.hk/PLANDWEB/public/3d_photo_realistic_models/OBJ/</span></td>
              <td><strong>6.15 cm GSD</strong> textured OBJ (~65–87 MB/tile, HK1980 Grid). Proven offline conversion via C++ <code>obj2glb</code>. Used for metric validation &amp; decimated skyline backdrop.</td>
              <td>Free commercial &amp; non-commercial re-use via DATA.GOV.HK. Mandatory attribution to HK Planning Department.</td>
            </tr>
            <tr>
              <td><strong>3D Visualisation Map (2026)</strong><br/><span style="color:var(--text-muted)">HK Lands Dept (CSDI / Open3Dhk)</span></td>
              <td>1:1000 Sheets <code>11-SE-11C</code>, <code>11-SE-16A</code>, <code>11-SW-15D</code>, <code>11-SW-20B</code> (Individualised <code>glTF</code> &amp; Tile-based <code>OBJ/Cesium</code> via CSDI FeatureServer <code>landsd_rcd_1671676915450_88604</code>)</td>
              <td>Individualised clean 3D building solids (updated Jul 2026!) — ideal for clean non-melted architectural massing in production M1 build.</td>
              <td>Free commercial use via CSDI Portal. Mandatory HK Lands Dept / CSDI attribution; review CSDI indemnity clause pre-launch.</td>
            </tr>
            <tr>
              <td><strong>2020 Airborne LiDAR DTM (0.5m)</strong><br/><span style="color:var(--text-muted)">HK CEDD / GEO (CSDI)</span></td>
              <td><code>11SE16A</code>, <code>11SE11C</code>, <code>11SW15D</code>, <code>11SW20B</code><br/><span class="mono" style="font-size:11.5px;color:var(--text-muted)">bulkdata.csdi.gov.hk/cedd/lidar/2020dtm/</span></td>
              <td><strong>0.5 m Float32 Bare-Earth GeoTIFF</strong> (~5.4 MB/tile). Strips all tree canopies &amp; footbridges — eliminates the +6.6m/+9.5m raw 5m DTM spikes!</td>
              <td>Free open data via CSDI Portal. Attribution to CEDD / GEO HKSARG.</td>
            </tr>
            <tr>
              <td><strong>Road Network v2 (<code>RdNet_IRNP</code>)</strong><br/><span style="color:var(--text-muted)">HK Transport Dept (TD)</span></td>
              <td><code>CENTERLINE.kmz</code> &amp; <code>BUS_ONLY_LANE.kmz</code><br/><span class="mono" style="font-size:11.5px;color:var(--text-muted)">static.data.gov.hk/td/road-network-v2/</span></td>
              <td>Authoritative street centerlines, names (EN/TC), &amp; one-way <code>TRAVEL_DIRECTION</code> flags. Zero OSM ODbL share-alike taint!</td>
              <td>Free open data via DATA.GOV.HK. Attribution to HK Transport Department.</td>
            </tr>
            <tr>
              <td><strong>GeoInfo Map XYZ Tiles</strong><br/><span style="color:var(--text-muted)">HK Lands Dept</span></td>
              <td><code>mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/basemap/WGS84/&#123;z&#125;/&#123;x&#125;/&#123;y&#125;.png</code></td>
              <td>2D map verification &amp; optional Mini-Map / Post-Drive Yellow Sheet replay route map.</td>
              <td>Public LandsD API with <code>© Map from Lands Department</code> credit.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel" style="margin-bottom:20px;">
      <h3 style="margin:0 0 6px;font-size:17px;">5.2 Offline-to-Runtime Conversion &amp; Authoring Pipeline</h3>
      <p style="margin:0;color:var(--text-muted);font-size:13.8px;">Why hybrid authoring wins: raw aerial photogrammetry gives true Hong Kong proportions, slopes &amp; skyline, while procedural/authored road-corridor meshes guarantee razor-sharp 60 FPS road markings, mirrors &amp; Rapier3D physics.</p>
      <div class="pipeline-flow">
        <div class="pipe-step">
          <div class="pipe-num">STAGE 01 · GEODETIC LOCK</div>
          <h4>HK TD + 0.5m LiDAR Spline</h4>
          <p>Transform verified 1,859 m <code>RdNet_IRNP</code> centerline to local Y-up meters (<code>E0=837200, N0=814300</code>, 5 mm accuracy), sample 0.5 m Bare-Earth LiDAR DTM, and fit C² smooth vertical road spline matching real -15.3% / +13.4% slopes.</p>
        </div>
        <div class="pipe-step">
          <div class="pipe-num">STAGE 02 · CORRIDOR RIBBON</div>
          <h4>Authored Asphalt &amp; Kerbs</h4>
          <p>Extrude clean 6.8–9.5 m asphalt ribbon with exact cambered kerbs, double-dashed Give Way lines, <code>雙白線</code>, Yellow Boxes, Zebra stripes + zig-zags, <code>SLOW 慢駛</code> stencils, and Rapier3D trimesh collider.</p>
        </div>
        <div class="pipe-step">
          <div class="pipe-num">STAGE 03 · HK STREET KIT</div>
          <h4>Signs, Signals &amp; Railings</h4>
          <p>Place instanced pale-grey HK pedestrian railings, glowing amber Belisha beacons, 3-aspect HK traffic signals, bilingual gantries, <code>學</code> prohibited sign, <code>30 km/h</code> roundels, red fire hydrants &amp; convex wall mirrors.</p>
        </div>
        <div class="pipe-step">
          <div class="pipe-num">STAGE 04 · SKYLINE &amp; PODIUMS</div>
          <h4>Clean Facades + Draco GLB</h4>
          <p>Use stylized clean podium facades along the 25 m roadside corridor (Test Centre, Riverain Valley, SJ Ballet, Police Station, Hang Seng, Waiga Mansion) + heavily decimated Draco <code>.glb</code> HK Gov skyline backdrop (&lt;35k tris).</p>
        </div>
      </div>
    </div>

    <div class="two-col" style="margin-bottom:20px;">
      <div class="panel">
        <h3 style="margin:0 0 12px;font-size:17px;">5.3 60 FPS Performance &amp; Memory Budget (With Q3 Cockpit + 3 Mirrors)</h3>
        <div class="table-wrap" style="box-shadow:none;">
          <table>
            <thead><tr><th>Subsystem</th><th>Hard Cap</th><th>Implementation Strategy</th></tr></thead>
            <tbody>
              <tr><td><strong>Visible World Tris</strong></td><td class="mono"><strong>≤ 70k</strong></td><td>Authored road ribbon (~12k) + instanced railings/signs/cars (~18k) + stylized corridor podiums (~18k) + decimated Draco skyline (~22k).</td></tr>
              <tr><td><strong>Draw Calls</strong></td><td class="mono"><strong>≤ 75</strong></td><td><code>THREE.InstancedMesh</code> for railings, lampposts, trees, cones, parked cars &amp; traffic; single 2048px HK Road Sign &amp; Marking Texture Atlas.</td></tr>
              <tr><td><strong>Main Scene GPU</strong></td><td class="mono"><strong>≤ 7.5 ms</strong></td><td>Baked ambient + 1 daylight directional light + ACES Filmic + <code>FogExp2</code> (matching M0.5 Slow Roads look); frustum culling per 150 m route sector.</td></tr>
              <tr><td><strong>3 Live OEM Mirrors</strong></td><td class="mono"><strong>≤ 3.5 ms</strong></td><td>Reuse M0.5 strict mirror culling layer (render road, markings, vehicles, pedestrians &amp; kerbs only — cull distant skyline &amp; trees!).</td></tr>
              <tr><td><strong>Rapier3D + Rules</strong></td><td class="mono"><strong>≤ 2.5 ms</strong></td><td>Dedicated 60 Hz Web Worker; analytic OBB checks for Yellow Boxes, Double White Lines, Zebra occupancy, 0.5m hill rollback &amp; 1.0m dead-car door zone.</td></tr>
              <tr><td><strong>Blue Pool Asset Pack</strong></td><td class="mono"><strong>&lt; 28 MB</strong></td><td>Draco-compressed <code>.glb</code> skyline (~8 MB) + KTX2/WebP atlases (~6 MB) + route JSON &amp; static examiner cues (~2 MB) — well under 150 MB total app budget.</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <h3 style="margin:0 0 12px;font-size:17px;">5.4 Scoped Vertical-Slice Ticket Plan (Gate Before Full M1)</h3>
        <div class="table-wrap" style="box-shadow:none;">
          <table>
            <thead><tr><th>Ticket</th><th>Scope (Blue Pool Road Gate Only)</th><th>Est. Effort</th></tr></thead>
            <tbody>
              <tr><td class="mono"><strong>BP-01</strong></td><td><strong>CSDI/PLAND + 0.5m LiDAR CLI:</strong> Productionize our proven C++ <code>obj2glb</code> + bare-earth spline generator for Happy Valley into <code>packages/world-hk</code> with LandsD/PLAND/CEDD/TD attribution manifest.</td><td class="mono">1 session</td></tr>
              <tr><td class="mono"><strong>BP-02</strong></td><td><strong>Blue Pool 3D Road &amp; Markings World:</strong> Author the full 1,859 m 6-leg road ribbon, true -15.3%/+13.4% slopes, kerbs, Give Way, <code>雙白線</code>, Yellow Boxes, Zebra + Belisha beacons, <code>學</code> sign, <code>30 km/h</code> bend &amp; landmark podiums.</td><td class="mono">1.5 sessions</td></tr>
              <tr><td class="mono"><strong>BP-03</strong></td><td><strong>3 Synchronized HK Traffic Signals &amp; Examiner Cues:</strong> Signal state machine for SJ Ballet (#1), Hospital (#2), and return junction (#3) + silent Cantonese/EN examiner turn instructions at exact pre-junction distances.</td><td class="mono">1 session</td></tr>
              <tr><td class="mono"><strong>BP-04</strong></td><td><strong>Blue Pool Traffic, Zebra Pedestrians &amp; <code>死車</code> Spawner:</strong> LHT traffic (red taxis, Citybuses, green PLB minibuses, vans), Hawthorn/Holly dead-car gauntlet, zebra crossing pedestrian AI &amp; TTC fairness solver.</td><td class="mono">1.5 sessions</td></tr>
              <tr><td class="mono"><strong>BP-05</strong></td><td><strong>Part C Yellow Sheet Evaluators (Blue Pool):</strong> Analytic OBB evaluators for Zebra full-stop, Double White Line, Yellow Box trap, red/amber signal, Give Way, blind-spot <code>死車</code> overtake &amp; 0.5 m slope rollback.</td><td class="mono">1 session</td></tr>
              <tr><td class="mono"><strong>BP-06</strong></td><td><strong>Visual UAT &amp; Side-by-Side Proof Gate:</strong> Playwright capture of all 17 spots inside our Audi Q3 cockpit vs. the 17 dashcam frames + 60 FPS mobile/desktop profiling → User Go/No-Go sign-off!</td><td class="mono">0.5 session</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- SECTION 6: GO / NO-GO FIDELITY GATE CHECKLIST -->
    <div class="panel" id="go-nogo">
      <div class="section-num" style="margin-bottom:4px;">Section 06 · Release Gate Criteria</div>
      <h3 style="margin:0 0 14px;font-size:20px;">Go / No-Go Fidelity Gate Checklist (To Green-Light Full M1 <code>DRV-013</code> → <code>DRV-023</code>)</h3>
      <ul class="gate-list">
        <li><span class="gate-check">[01]</span><div><strong>1:1 Visual Recognizability Across All 17 Key Spots:</strong> A Hong Kong driving instructor or learner immediately recognizes 15 Hawthorn Rd exit, Riverain Valley Give Way, SJ Ballet Signal #1, Blue Pool Rd townhouses &amp; Double White Lines, Blue Pool Zebra + Blue Gantry, Wong Nai Chung → Sing Woo swing, Hospital Signal #2, Hang Seng Yellow Box, Happy Valley Police Station climb, Holly Rd <code>學</code> sign + narrow crest, and Waiga Mansion Give Way.</div></li>
        <li><span class="gate-check">[02]</span><div><strong>True Hill-Start &amp; Downhill Physics:</strong> Real bare-earth gradients (-15.3% Hawthorn descent, +13.3% Sing Woo uphill launch, +13.4% Police Station climb, -12.7% Holly Rd crest) trigger authentic manual clutch bite/rollback (&ge; 0.5 m = Serious fail) and downhill speed-creep enforcement with zero raw-5m-DTM bumps.</div></li>
        <li><span class="gate-check">[03]</span><div><strong>Zero False Positives on Part C Yellow Sheet Rules:</strong> Golden deterministic Vitest runs verify clean pass on textbook driving AND instant/accurate Serious faults on zebra rolling, Double White Line clip, Yellow Box stop, missing <code>望鏡→打燈→擰頭</code> around Hawthorn <code>死車</code>, or entering the Holly Rd minibus bay / <code>學</code> prohibited Blue Pool Rd south.</div></li>
        <li><span class="gate-check">[04]</span><div><strong>Sustained 60 FPS Mobile &amp; Desktop With 3 Live Mirrors:</strong> &le; 70k visible triangles, &le; 75 draw calls, p95 frame time &lt; 16.6 ms with the 2021 Audi Q3 RHD cockpit + drag-to-look real 3D wing mirrors active.</div></li>
        <li><span class="gate-check">[05]</span><div><strong>Repeatable Pipeline Proven for Pui Ching Rd:</strong> The exact <code>BP-01</code> CLI + road-authoring schema drops straight onto Pui Ching Rd (<code>DRV-015</code>) and additional Happy Valley loops (<code>King Kwong / Shan Kwong / Yuk Sau</code>) with zero engine rewrite.</div></li>
      </ul>
    </div>
  </section>

  <footer>
    <p><strong>Data &amp; Media Attribution:</strong> Road centerlines &amp; one-way topology from Hong Kong Transport Department (<code>RdNet_IRNP</code> v2 via DATA.GOV.HK). 3D photo-realistic meshes from Hong Kong Planning Department (<code>PLAND</code> 3D Photo-realistic Models, tiles <code>tile_30_21</code>–<code>tile_33_20</code>). Elevation validation from Hong Kong CEDD/GEO 2020 0.5m Airborne LiDAR DTM &amp; Hong Kong Lands Department 5m DTM. Basemap tiles © Map from Lands Department (HKSARG). Driving-test dashcam reference frames extracted from public YouTube walkthrough <code>0n_-g1r-Oyo</code> (<code>@gopassdrivingcentre</code>) and cross-checked against <code>a1KnGXgZwe0</code>, <code>FJHud-IzJj0</code> (C Fu Chan), and <code>VuGEVaQQA_w</code> (Fai Sir). Independent training research report — not officially affiliated with the Hong Kong Transport Department.</p>
  </footer>
</main>

<div id="lightbox" onclick="this.classList.remove('open')">
  <img id="lightbox-img" src="" alt="Full-size preview" />
</div>

<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>
<script>
  // Lightbox zoom for all dashcam, Gov 3D, and aerial overview images
  document.querySelectorAll('.zoomable').forEach(img => {{
    img.addEventListener('click', () => {{
      document.getElementById('lightbox-img').src = img.src;
      document.getElementById('lightbox').classList.add('open');
    }});
  }});
  document.addEventListener('keydown', e => {{
    if (e.key === 'Escape') document.getElementById('lightbox').classList.remove('open');
  }});

  // Interactive Leaflet Map with Official HK Lands Department GeoInfo Basemap
  const DATA = {json.dumps(map_payload, ensure_ascii=False)};
  if (typeof L !== 'undefined') {{
    const map = L.map('route-map', {{ zoomControl: true, scrollWheelZoom: false }}).setView([22.2678, 114.1869], 16);
    const hkBasemap = L.tileLayer('https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/basemap/WGS84/{{z}}/{{x}}/{{y}}.png', {{
      maxZoom: 19, attribution: '© Map from Lands Department (HK)'
    }}).addTo(map);
    const hkLabels = L.tileLayer('https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/label/hk/en/WGS84/{{z}}/{{x}}/{{y}}.png', {{
      maxZoom: 19, opacity: 0.92
    }}).addTo(map);
    const hkImagery = L.tileLayer('https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/imagery/WGS84/{{z}}/{{x}}/{{y}}.png', {{
      maxZoom: 19, attribution: '© Imagery from Lands Department (HK)'
    }});
    L.control.layers({{ 'HK LandsD Basemap': hkBasemap, 'HK LandsD Aerial Imagery': hkImagery }}, {{ 'Street Labels': hkLabels }}, {{ position: 'topright' }}).addTo(map);

    const legPalette = {{ 1: '#f43f5e', 2: '#f5b800', 3: '#38bdf8', 4: '#10b981', 5: '#a78bfa', 6: '#fb7185' }};
    const bounds = [];
    DATA.legs.forEach(leg => {{
      L.polyline(leg.coords, {{ color: '#090d16', weight: 7.5, opacity: 0.65 }}).addTo(map);
      const pl = L.polyline(leg.coords, {{ color: legPalette[leg.leg] || '#f5b800', weight: 4.5, opacity: 0.95 }}).addTo(map);
      pl.bindTooltip(`Leg ${{leg.leg}}: ${{leg.title}} (${{leg.length_m}} m)`);
      leg.coords.forEach(c => bounds.push(c));
    }});

    DATA.spots.forEach(sp => {{
      const cls = sp.id === '01' ? 'pin-div pin-start' : (sp.id === '17' ? 'pin-div pin-end' : 'pin-div');
      const icon = L.divIcon({{ className: cls, html: String(parseInt(sp.id, 10)), iconSize: [24, 24], iconAnchor: [12, 12] }});
      const m = L.marker([sp.lat, sp.lng], {{ icon }}).addTo(map);
      m.bindPopup(`
        <div style="min-width:210px">
          <div style="font-weight:800;color:#f5b800;margin-bottom:3px;">Spot #${{sp.id}} · ${{sp.timestamp}}</div>
          <div style="font-weight:700;margin-bottom:3px;">${{sp.title_en}}</div>
          <div style="font-size:12px;color:#94a3b8;margin-bottom:6px;">${{sp.title_zh}}<br/>d=${{sp.d_m}}m · ${{sp.z_road}} mPD · ${{sp.grade_pct > 0 ? '+' : ''}}${{sp.grade_pct}}%</div>
          <a href="#spot-${{sp.id}}" style="color:#38bdf8;font-weight:700;font-size:12px;">Jump to Side-by-Side Audit ↓</a>
        </div>
      `);
    }});
    if (bounds.length) map.fitBounds(bounds, {{ padding: [24, 24] }});
  }}
</script>
</body>
</html>
'''

with open(OUT_HTML, "w", encoding="utf-8") as f:
    f.write(doc)
print(f"Wrote {OUT_HTML} ({len(doc)//1024} KB, {len(spots)} side-by-side spot cards!)")
