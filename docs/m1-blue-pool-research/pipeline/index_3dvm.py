#!/usr/bin/env python3
"""
Cross-platform frustum indexer for official 2026 HK Lands Dept Individualised 3DVM glTF pack.
Usage:
  python docs/m1-blue-pool-research/pipeline/index_3dvm.py --pack-dir temp/hk3d_2026
"""
import argparse, json, math, os
from pathlib import Path

PIPELINE_DIR = Path(__file__).resolve().parent
REPO_ROOT = PIPELINE_DIR.parents[2]

def get_root_offset(gltf):
    nodes = gltf.get('nodes', [])
    if not nodes:
        return 0.0, 0.0, 0.0
    m = nodes[0].get('matrix')
    if m and len(m) == 16:
        return float(m[12]), float(-m[14]), float(m[13])
    t = nodes[0].get('translation')
    if t and len(t) == 3:
        return float(t[0]), float(-t[2]), float(t[1])
    return 0.0, 0.0, 0.0

def prim_bbox_hk(gltf, prim, ox, oy, oz):
    pos_idx = prim.get('attributes', {}).get('POSITION')
    if pos_idx is None:
        return None
    acc = gltf['accessors'][pos_idx]
    mn, mx = acc.get('min'), acc.get('max')
    if not mn or not mx:
        return None
    return [ox + mn[0], ox + mx[0], oy + mn[1], oy + mx[1], oz + mn[2], oz + mx[2]]

def model_bbox_hk(gltf):
    ox, oy, oz = get_root_offset(gltf)
    b = [1e18, -1e18, 1e18, -1e18, 1e18, -1e18]
    for mesh in gltf.get('meshes', []):
        for pr in mesh.get('primitives', []):
            pb = prim_bbox_hk(gltf, pr, ox, oy, oz)
            if pb:
                b[0] = min(b[0], pb[0]); b[1] = max(b[1], pb[1])
                b[2] = min(b[2], pb[2]); b[3] = max(b[3], pb[3])
                b[4] = min(b[4], pb[4]); b[5] = max(b[5], pb[5])
    return None if b[0] > 1e17 else b

def box_in_frustum(bbox, camE, camN, fx, fz, maxDist, minCos):
    fE, fN = fx, -fz
    cE = max(bbox[0], min(camE, bbox[1]))
    cN = max(bbox[2], min(camN, bbox[3]))
    dist = math.hypot(cE - camE, cN - camN)
    if dist > maxDist:
        return False, dist
    if dist < 28.0:
        best_fwd = -1e9
        for e in (bbox[0], bbox[1]):
            for n in (bbox[2], bbox[3]):
                best_fwd = max(best_fwd, (e - camE)*fE + (n - camN)*fN)
        return best_fwd > -12.0, dist
    pts = [
        (bbox[0], bbox[2]), (bbox[0], bbox[3]),
        (bbox[1], bbox[2]), (bbox[1], bbox[3]),
        (0.5*(bbox[0]+bbox[1]), 0.5*(bbox[2]+bbox[3])),
        (cE, cN)
    ]
    for e, n in pts:
        vE, vN = e - camE, n - camN
        L = math.hypot(vE, vN) + 1e-6
        fwd = vE * fE + vN * fN
        if fwd > -5.0 and (fwd / L) >= minCos:
            return True, dist
    return False, dist

def write_filtered_gltf(src_path: Path, keep_pis, out_gltf_path: Path):
    d = json.loads(src_path.read_text(encoding='utf-8'))
    orig_prims = d['meshes'][0]['primitives']
    kept = [orig_prims[i] for i in keep_pis]
    if not kept:
        return 0
    used_mats = sorted({p['material'] for p in kept if 'material' in p})
    mat_map = {old: new for new, old in enumerate(used_mats)}
    new_mats, used_texs = [], set()
    for om in used_mats:
        m = json.loads(json.dumps(d['materials'][om]))
        pbr = m.get('pbrMetallicRoughness', {})
        if 'baseColorTexture' in pbr:
            used_texs.add(pbr['baseColorTexture']['index'])
        new_mats.append(m)
    used_texs = sorted(used_texs)
    tex_map = {old: new for new, old in enumerate(used_texs)}
    new_texs, used_imgs = [], set()
    for ot in used_texs:
        t = dict(d['textures'][ot])
        if 'source' in t:
            used_imgs.add(t['source'])
        new_texs.append(t)
    used_imgs = sorted(used_imgs)
    img_map = {old: new for new, old in enumerate(used_imgs)}
    new_imgs = [d['images'][oi] for oi in used_imgs]
    for t in new_texs:
        if 'source' in t:
            t['source'] = img_map[t['source']]
    for m in new_mats:
        pbr = m.get('pbrMetallicRoughness', {})
        if 'baseColorTexture' in pbr:
            pbr['baseColorTexture']['index'] = tex_map[pbr['baseColorTexture']['index']]
    new_prims = []
    for p in kept:
        np = dict(p)
        if 'material' in np:
            np['material'] = mat_map[np['material']]
        new_prims.append(np)
    out_d = dict(d)
    out_d['meshes'] = [{'primitives': new_prims}]
    out_d['materials'] = new_mats
    out_d['textures'] = new_texs
    out_d['images'] = new_imgs
    out_gltf_path.write_text(json.dumps(out_d), encoding='utf-8')
    return len(new_imgs)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pack-dir', default=str(REPO_ROOT / 'temp' / 'hk3d_2026'),
                    help='Unpacked blue-pool-hk3d-pack directory containing 3dvm/ and lidar_05m/')
    ap.add_argument('--out-dir', default=str(PIPELINE_DIR / 'spot_scenes'))
    args = ap.parse_args()

    root_3dvm = Path(args.pack_dir).resolve() / '3dvm'
    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    if not root_3dvm.exists():
        raise SystemExit(f"ERROR: 3dvm folder not found at {root_3dvm}. Unzip blue-pool-hk3d-pack.zip there first.")

    models, tb_models, terrain_models = [], [], []
    for gltf_path in sorted(root_3dvm.glob('*/*/*/*.gltf')):
        if gltf_path.name.startswith('_spot_'):
            gltf_path.unlink()
            continue
        rel = gltf_path.relative_to(root_3dvm)
        sheet, cat, mid = rel.parts[0], rel.parts[1], rel.parts[2]
        d = json.loads(gltf_path.read_text(encoding='utf-8'))
        bbox = model_bbox_hk(d)
        if not bbox:
            continue
        rec = {
            'sheet': sheet, 'cat': cat, 'id': mid,
            'rel_gltf': rel.as_posix(),
            'path': gltf_path,
            'bbox': [round(v, 2) for v in bbox],
        }
        if cat == 'TERRAIN(TB)':
            terrain_models.append(rec)
        elif cat in ('INFRASTRUCTURE(TB)', 'GENERIC', 'VEGETATION(TB)'):
            ox, oy, oz = get_root_offset(d)
            prims_meta = []
            for mi, mesh in enumerate(d.get('meshes', [])):
                for pi, pr in enumerate(mesh.get('primitives', [])):
                    pb = prim_bbox_hk(d, pr, ox, oy, oz)
                    if pb:
                        prims_meta.append({'mi': mi, 'pi': pi, 'bbox': pb})
            rec['prims'] = prims_meta
            tb_models.append(rec)
        else:
            models.append(rec)

    print(f"Indexed: {len(models)} individual | {len(terrain_models)} terrain | {len(tb_models)} multi-prim TB layers")
    spots = json.loads((PIPELINE_DIR / 'spots_17.json').read_text(encoding='utf-8'))

    for sp in spots:
        sid = sp['id']
        camE, camN = sp['hkE'], sp['hkN']
        hdg = math.radians(sp['heading_deg'])
        fx, fz = math.sin(hdg), -math.cos(hdg)

        scene_items = []
        # Keep only terrain tiles within 360m forward frustum
        for tr in terrain_models:
            ok, dist = box_in_frustum(tr['bbox'], camE, camN, fx, fz, 360.0, 0.35)
            if ok:
                scene_items.append({'cat': 'TERRAIN(TB)', 'url': tr['rel_gltf'], 'dist': round(dist, 1)})

        b_close, b_far = 0, 0
        for m in models:
            max_d = 380.0 if m['cat'] == 'BUILDING' else 220.0
            ok, dist = box_in_frustum(m['bbox'], camE, camN, fx, fz, max_d, 0.50)
            if ok:
                scene_items.append({'cat': m['cat'], 'url': m['rel_gltf'], 'dist': round(dist, 1)})
                if m['cat'] == 'BUILDING':
                    if dist <= 160: b_close += 1
                    else: b_far += 1

        tb_imgs = 0
        for tb in tb_models:
            if tb['cat'] == 'INFRASTRUCTURE(TB)':
                max_d, cap_n = 200.0, 32
            elif tb['cat'] == 'GENERIC':
                max_d, cap_n = 150.0, 28
            else:
                max_d, cap_n = 160.0, 24
            cands = []
            for pm in tb['prims']:
                ok, dist = box_in_frustum(pm['bbox'], camE, camN, fx, fz, max_d, 0.52)
                if ok:
                    cands.append((dist, pm['pi']))
            cands.sort(key=lambda x: x[0])
            keep_pis = [pi for _, pi in cands[:cap_n]]
            if keep_pis:
                proxy_path = tb['path'].parent / f'_spot_{sid}.gltf'
                n_imgs = write_filtered_gltf(tb['path'], keep_pis, proxy_path)
                tb_imgs += n_imgs
                scene_items.append({
                    'cat': tb['cat'],
                    'url': proxy_path.relative_to(root_3dvm).as_posix(),
                    'prims': len(keep_pis), 'imgs': n_imgs
                })

        (out_dir / f'spot_{sid}.json').write_text(
            json.dumps({'spot': sp, 'items': scene_items}, indent=2), encoding='utf-8'
        )
        print(f"Spot {sid}: terrain={sum(1 for x in scene_items if x['cat']=='TERRAIN(TB)')} bldg={b_close}+{b_far} tb_imgs={tb_imgs}")

    ov_items = [{'cat': 'TERRAIN(TB)', 'url': tr['rel_gltf']} for tr in terrain_models]
    ov_items += [{'cat': m['cat'], 'url': m['rel_gltf']} for m in models if m['cat'] in ('BUILDING', 'INFRASTRUCTURE')]
    (out_dir / 'overview.json').write_text(json.dumps({'items': ov_items}), encoding='utf-8')
    print(f"Overview manifest ready: {len(ov_items)} items -> {out_dir}")

if __name__ == '__main__':
    main()
