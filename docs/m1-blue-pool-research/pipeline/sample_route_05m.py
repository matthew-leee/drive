#!/usr/bin/env python3
import argparse, glob, json, math, os, struct
from pathlib import Path

PIPELINE_DIR = Path(__file__).resolve().parent
REPO_ROOT = PIPELINE_DIR.parents[2]
ap = argparse.ArgumentParser()
ap.add_argument('--pack-dir', default=str(REPO_ROOT / 'temp' / 'hk3d_2026'))
_args, _ = ap.parse_known_args()
LIDAR_DIR = str(Path(_args.pack_dir).resolve() / 'lidar_05m')
SCRATCH = str(PIPELINE_DIR)

class GeoTiff05m:
    def __init__(self, path):
        self.path = path
        self.name = os.path.basename(path)
        with open(path, 'rb') as f:
            raw = f.read()
        endian = '<' if raw[:2] == b'II' else '>'
        magic, ifd_off = struct.unpack_from(endian + 'HI', raw, 2)
        n = struct.unpack_from(endian + 'H', raw, ifd_off)[0]
        tags = {}
        tsz = {1:1, 2:1, 3:2, 4:4, 5:8, 11:4, 12:8}
        tch = {1:'B', 3:'H', 4:'I', 11:'f', 12:'d'}
        pos = ifd_off + 2
        for _ in range(n):
            tag, typ, cnt, vb = struct.unpack_from(endian + 'HHI4s', raw, pos)
            pos += 12
            sz = tsz.get(typ, 1) * cnt
            ch = tch.get(typ)
            if ch:
                if sz <= 4:
                    vals = struct.unpack_from(endian + ch * cnt, vb, 0)
                else:
                    off = struct.unpack_from(endian + 'I', vb, 0)[0]
                    vals = struct.unpack_from(endian + ch * cnt, raw, off)
                tags[tag] = vals if cnt > 1 else vals[0]
        self.W = tags[256]
        self.H = tags[257]
        self.sx, self.sy = tags[33550][0], tags[33550][1]
        self.x0, self.y0 = tags[33922][3], tags[33922][4]
        self.x1 = self.x0 + self.W * self.sx
        self.y1 = self.y0 - self.H * self.sy
        if 273 in tags:
            strip_offs = tags[273]; strip_cnts = tags[279]
            if isinstance(strip_offs, int): strip_offs = (strip_offs,)
            if isinstance(strip_cnts, int): strip_cnts = (strip_cnts,)
            buf = bytearray()
            for off, cnt in zip(strip_offs, strip_cnts):
                buf.extend(raw[off:off+cnt])
            self.data = memoryview(buf).cast('f')
        else:
            tw, th = tags[322], tags[323]
            toffs, tcnts = tags[324], tags[325]
            if isinstance(toffs, int): toffs = (toffs,)
            if isinstance(tcnts, int): tcnts = (tcnts,)
            tiles_x = (self.W + tw - 1) // tw
            tiles_y = (self.H + th - 1) // th
            out = [0.0] * (self.W * self.H)
            idx = 0
            for ty in range(tiles_y):
                for tx in range(tiles_x):
                    off, cnt = toffs[idx], tcnts[idx]; idx += 1
                    tfloats = struct.unpack_from(endian + f'{tw*th}f', raw, off)
                    y_base = ty * th; x_base = tx * tw
                    y_max = min(th, self.H - y_base)
                    x_max = min(tw, self.W - x_base)
                    for r in range(y_max):
                        dst = (y_base + r) * self.W + x_base
                        src = r * tw
                        out[dst:dst+x_max] = tfloats[src:src+x_max]
            self.data = out

    def contains(self, E, N):
        return self.x0 <= E < self.x1 and self.y1 < N <= self.y0

    def sample(self, E, N):
        # Pixel center convention: col = (E - x0)/sx - 0.5, row = (y0 - N)/sy - 0.5
        fx = (E - self.x0) / self.sx - 0.5
        fy = (self.y0 - N) / self.sy - 0.5
        c0 = max(0, min(self.W - 2, int(math.floor(fx))))
        r0 = max(0, min(self.H - 2, int(math.floor(fy))))
        tx = max(0.0, min(1.0, fx - c0))
        ty = max(0.0, min(1.0, fy - r0))
        W = self.W
        z00 = self.data[r0 * W + c0]
        z10 = self.data[r0 * W + c0 + 1]
        z01 = self.data[(r0 + 1) * W + c0]
        z11 = self.data[(r0 + 1) * W + c0 + 1]
        vals = [z for z in (z00, z10, z01, z11) if -50 < z < 500]
        if len(vals) < 4:
            return sum(vals)/len(vals) if vals else float('nan')
        return (z00*(1-tx)*(1-ty) + z10*tx*(1-ty) + z01*(1-tx)*ty + z11*tx*ty)

tifs = [GeoTiff05m(p) for p in sorted(glob.glob(f'{LIDAR_DIR}/*.tif'))]
print(f"Loaded {len(tifs)} CEDD 0.5m LiDAR GeoTIFFs")
def sample_lidar(E, N):
    for t in tifs:
        if t.contains(E, N):
            return t.sample(E, N)
    return float('nan')

# Load raw 5m DTM ASCII grid for spike comparison
asc_paths = glob.glob(f'{SCRATCH}/hkdata/**/Whole_HK_DTM_5m.asc', recursive=True) + glob.glob(f'{SCRATCH}/hkdata/*.asc')
dtm5_meta = None
dtm5_rows = None
if asc_paths:
    # Fast cropped read around Happy Valley E=[836800, 837800], N=[813800, 814900]
    p5 = asc_paths[0]
    with open(p5, 'r') as f:
        hdr = {}
        for _ in range(6):
            k, v = f.readline().split()
            hdr[k.lower()] = float(v)
        ncols = int(hdr['ncols']); nrows = int(hdr['nrows'])
        xll = hdr['xllcorner']; yll = hdr['yllcorner']; cs = hdr['cellsize']
        c_lo = max(0, int((836800 - xll) / cs) - 2)
        c_hi = min(ncols - 1, int((837800 - xll) / cs) + 2)
        r_lo = max(0, nrows - 1 - int((814900 - yll) / cs) - 2)
        r_hi = min(nrows - 1, nrows - 1 - int((813800 - yll) / cs) + 2)
        grid = {}
        for r in range(nrows):
            line = f.readline()
            if r_lo <= r <= r_hi:
                parts = line.split()
                grid[r] = [float(parts[c]) for c in range(c_lo, c_hi + 1)]
            elif r > r_hi:
                break
    def sample_5m(E, N):
        fx = (E - xll) / cs - 0.5
        fy = (nrows - 1) - ((N - yll) / cs - 0.5)
        c0 = int(math.floor(fx)); r0 = int(math.floor(fy))
        tx = max(0.0, min(1.0, fx - c0)); ty = max(0.0, min(1.0, fy - r0))
        if r0 in grid and (r0+1) in grid and c_lo <= c0 < c_hi:
            z00 = grid[r0][c0 - c_lo]; z10 = grid[r0][c0 + 1 - c_lo]
            z01 = grid[r0+1][c0 - c_lo]; z11 = grid[r0+1][c0 + 1 - c_lo]
            return z00*(1-tx)*(1-ty) + z10*tx*(1-ty) + z01*(1-tx)*ty + z11*tx*ty
        return float('nan')
    print(f"Loaded cropped LandsD 5m DTM from {os.path.basename(p5)}")
else:
    sample_5m = None

# Load verified route polyline vertices from blue_pool_route_verified.json
old = json.load(open(PIPELINE_DIR / 'blue_pool_route_verified.json', encoding='utf-8'))
pts = old['samples']  # 5m vertices along the verified 6-leg HK TD centerline

# Densify to exact 0.5m intervals along the polyline!
dense = []
cum = [0.0]
for i in range(1, len(pts)):
    dx = pts[i]['hkE'] - pts[i-1]['hkE']
    dy = pts[i]['hkN'] - pts[i-1]['hkN']
    cum.append(cum[-1] + math.hypot(dx, dy))
total_len = cum[-1]

step = 0.5
n_steps = int(math.floor(total_len / step)) + 1
seg = 0
for k in range(n_steps):
    d = min(total_len, k * step)
    while seg < len(cum) - 2 and cum[seg + 1] < d:
        seg += 1
    seg_len = max(1e-9, cum[seg + 1] - cum[seg])
    t = (d - cum[seg]) / seg_len
    p0, p1 = pts[seg], pts[seg + 1]
    E = p0['hkE'] + (p1['hkE'] - p0['hkE']) * t
    N = p0['hkN'] + (p1['hkN'] - p0['hkN']) * t
    lat = p0['lat'] + (p1['lat'] - p0['lat']) * t
    lng = p0['lng'] + (p1['lng'] - p0['lng']) * t
    # Heading & unit right normal in HK1980 (E, N)
    dE = p1['hkE'] - p0['hkE']
    dN = p1['hkN'] - p0['hkN']
    L = max(1e-9, math.hypot(dE, dN))
    uE, uN = dE / L, dN / L
    hdg = (math.degrees(math.atan2(uE, uN)) + 360.0) % 360.0
    # Left normal = (-uN, uE), Right normal = (uN, -uE)
    z_c = sample_lidar(E, N)
    z_l = sample_lidar(E - uN * 2.8, N + uE * 2.8)
    z_r = sample_lidar(E + uN * 2.8, N - uE * 2.8)
    camber = (z_r - z_l) / 5.6 * 100.0
    z5 = sample_5m(E, N) if sample_5m else (p0['z_5m'] + (p1['z_5m'] - p0['z_5m']) * t)
    dense.append({
        'd': round(d, 2),
        'lat': round(lat, 6),
        'lng': round(lng, 6),
        'hkE': round(E, 3),
        'hkN': round(N, 3),
        'leg': p0['leg'],
        'street': p0['street'],
        'hdg': round(hdg, 1),
        'z_lidar': round(z_c, 3),
        'z_5m': round(z5, 3),
        'camber_pct': round(camber, 2),
    })

# Compute 5m micro-grade (span +/- 2.5m = +/-5 samples) and 25m sustained grade (+/- 12.5m = +/-25 samples)
Npts = len(dense)
for i in range(Npts):
    i0 = max(0, i - 5); i1 = min(Npts - 1, i + 5)
    dd = max(0.5, dense[i1]['d'] - dense[i0]['d'])
    dense[i]['grade_5m'] = round((dense[i1]['z_lidar'] - dense[i0]['z_lidar']) / dd * 100.0, 2)

    j0 = max(0, i - 25); j1 = min(Npts - 1, i + 25)
    dd2 = max(0.5, dense[j1]['d'] - dense[j0]['d'])
    dense[i]['grade_25m'] = round((dense[j1]['z_lidar'] - dense[j0]['z_lidar']) / dd2 * 100.0, 2)

# Stats check
nans = sum(1 for s in dense if math.isnan(s['z_lidar']))
zs = [s['z_lidar'] for s in dense]
g5 = [s['grade_5m'] for s in dense]
g25 = [s['grade_25m'] for s in dense]
diffs = [(s['z_5m'] - s['z_lidar'], s['d'], s['street']) for s in dense if not math.isnan(s['z_5m'])]
max_spike = max(diffs, key=lambda x: x[0])
cambers = [abs(s['camber_pct']) for s in dense]

summary = {
    'total_m': round(total_len, 2),
    'step_m': step,
    'sample_count': len(dense),
    'nan_count': nans,
    'z_min_mPD': round(min(zs), 2),
    'z_max_mPD': round(max(zs), 2),
    'relief_m': round(max(zs) - min(zs), 2),
    'peak_down_25m_pct': round(min(g25), 1),
    'peak_up_25m_pct': round(max(g25), 1),
    'peak_down_5m_pct': round(min(g5), 1),
    'peak_up_5m_pct': round(max(g5), 1),
    'max_5m_dtm_spike_m': round(max_spike[0], 2),
    'max_5m_dtm_spike_at_m': max_spike[1],
    'max_5m_dtm_spike_street': max_spike[2],
    'p95_abs_camber_pct': round(sorted(cambers)[int(len(cambers)*0.95)], 2),
}
print("0.5m LIDAR SUMMARY:", json.dumps(summary, indent=2))

out = {
    'summary': summary,
    'legs': old.get('legs', []),
    'samples': dense
}
json.dump(out, open(PIPELINE_DIR / 'blue_pool_route_05m.json', 'w', encoding='utf-8'))

# Update spots_17.json with exact 0.5m CEDD LiDAR z_road, z_5m, grade_25m, grade_5m, camber_pct
by_d = {round(s['d']*2): s for s in dense}
spots = json.load(open(PIPELINE_DIR / 'spots_17.json', encoding='utf-8'))
for sp in spots:
    key = round(sp['d_m'] * 2)
    s = by_d.get(key) or dense[min(range(len(dense)), key=lambda i: abs(dense[i]['d'] - sp['d_m']))]
    sp['z_road'] = round(s['z_lidar'], 2)
    sp['z_5m'] = round(s['z_5m'], 2)
    sp['grade_pct'] = round(s['grade_25m'], 1)
    sp['grade_5m_pct'] = round(s['grade_5m'], 1)
    sp['camber_pct'] = round(s['camber_pct'], 1)
    # Realistic HK Q3 / dashcam driver eye height (1.65 m above bare-earth LiDAR road!)
    sp['eye_h'] = 1.65
    sp['y'] = round(s['z_lidar'] + sp['eye_h'], 2)
json.dump(spots, open(PIPELINE_DIR / 'spots_17.json', 'w', encoding='utf-8'), indent=2, ensure_ascii=False)
print("Updated spots_17.json with exact 0.5m CEDD LiDAR z_road & 1.65m driver eye height!")
