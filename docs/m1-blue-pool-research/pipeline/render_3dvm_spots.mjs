#!/usr/bin/env node
/**
 * Cross-platform 1080p Three.js renderer for official 2026 HK Lands Dept Individualised 3DVM.
 * Optimized for Windows 11 ARM64 (Snapdragon X + Adreno X1-85 hardware GPU via Edge/Chrome)
 * as well as Linux/WSL2.
 *
 * Usage:
 *   node docs/m1-blue-pool-research/pipeline/render_3dvm_spots.mjs --pack-dir temp/hk3d_2026
 *   node docs/m1-blue-pool-research/pipeline/render_3dvm_spots.mjs --pack-dir temp/hk3d_2026 01 07 overview
 *   node docs/m1-blue-pool-research/pipeline/render_3dvm_spots.mjs --software  # fallback if headless has no GPU
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const PIPELINE_DIR = path.dirname(__filename);
const REPORT_DIR = path.resolve(PIPELINE_DIR, '..');
const REPO_ROOT = path.resolve(PIPELINE_DIR, '..', '..', '..');
const ASSETS = path.join(REPORT_DIR, 'assets', 'gov3d');
const THREE_DIR = path.join(REPO_ROOT, 'apps', 'web', 'node_modules', 'three');

// Parse args
const rawArgs = process.argv.slice(2);
let packDir = path.join(REPO_ROOT, 'temp', 'hk3d_2026');
let scenesDir = path.join(PIPELINE_DIR, 'spot_scenes');
let useSoftware = false;
let channel = process.platform === 'win32' ? 'msedge' : undefined;
const targets = [];

for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i];
  if (a === '--pack-dir') packDir = path.resolve(rawArgs[++i]);
  else if (a === '--scenes-dir') scenesDir = path.resolve(rawArgs[++i]);
  else if (a === '--software') useSoftware = true;
  else if (a === '--channel') channel = rawArgs[++i];
  else targets.push(a);
}

const ROOT_3DVM = path.join(packDir, '3dvm');
if (!fs.existsSync(ROOT_3DVM)) {
  console.error(`ERROR: 3dvm dir not found at ${ROOT_3DVM}. Run index_3dvm.py first.`);
  process.exit(1);
}
if (!fs.existsSync(THREE_DIR)) {
  console.error(`ERROR: three package not found at ${THREE_DIR}. Run 'pnpm install' in repo root first.`);
  process.exit(1);
}

// Resolve playwright from repo root or apps/web or global NODE_PATH
let chromium;
for (const pkgBase of [
  path.join(REPO_ROOT, 'package.json'),
  path.join(REPO_ROOT, 'apps', 'web', 'package.json'),
]) {
  try {
    const req = createRequire(pkgBase);
    ({ chromium } = req('playwright'));
    break;
  } catch {}
}
if (!chromium) {
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    console.error("ERROR: 'playwright' not found. Install once with: pnpm add -D -w playwright");
    process.exit(1);
  }
}

const routeData = JSON.parse(fs.readFileSync(path.join(PIPELINE_DIR, 'blue_pool_route_05m.json'), 'utf8'));
const spotsAll = JSON.parse(fs.readFileSync(path.join(PIPELINE_DIR, 'spots_17.json'), 'utf8'));
const routePts = routeData.samples
  .filter((_, i) => i % 10 === 0 || i === routeData.samples.length - 1)
  .map(s => [+(s.hkE - 837200).toFixed(2), +(s.z_lidar + 3.0).toFixed(2), +(-(s.hkN - 814300)).toFixed(2)]);

const wantOverview = targets.length === 0 || targets.includes('overview');
const wantIds = targets.length === 0
  ? spotsAll.map(s => s.id)
  : targets.filter(a => a !== 'overview');

const MIME = {
  '.js': 'application/javascript',
  '.gltf': 'model/gltf+json',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  if (url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0;overflow:hidden;background:#8ec5ee;}</style>
    <script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
    </head><body>
    <script type="module">
      import * as THREE from 'three';
      import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

      const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
      renderer.setSize(1920, 1080);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      document.body.appendChild(renderer.domElement);

      const gl = renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      window.__GPU_INFO = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x93ccf2);
      scene.fog = new THREE.FogExp2(0xbadcf5, 0.00085);

      // Realistic HK daylight lighting (compensating FME metallicFactor=0.5)
      scene.add(new THREE.HemisphereLight(0xeef6ff, 0x8b929a, 1.45));
      const sun = new THREE.DirectionalLight(0xfff5e4, 1.35);
      sun.position.set(180, 320, 140);
      scene.add(sun);
      const fill = new THREE.DirectionalLight(0xd4e8ff, 0.55);
      fill.position.set(-200, 180, -160);
      scene.add(fill);

      const camera = new THREE.PerspectiveCamera(60, 1920 / 1080, 0.25, 2200);
      const loader = new GLTFLoader();

      function clampTexture(tex, maxDim) {
        if (!tex || !tex.image) return;
        const img = tex.image;
        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        if (w > maxDim || h > maxDim) {
          const scale = maxDim / Math.max(w, h);
          const nw = Math.max(16, Math.round(w * scale));
          const nh = Math.max(16, Math.round(h * scale));
          const c = document.createElement('canvas');
          c.width = nw; c.height = nh;
          const ctx = c.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, nw, nh);
          tex.image = c;
        }
        tex.anisotropy = maxAniso;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        tex.needsUpdate = true;
      }

      function maxDimFor(item, isOverview) {
        if (isOverview) return item.cat === 'TERRAIN(TB)' ? 4096 : 512;
        const d = item.dist ?? 80;
        if (item.cat === 'TERRAIN(TB)') return d < 10 ? 8192 : 4096;
        if (item.cat === 'BUILDING') return d <= 180 ? 2048 : 1024;
        return 2048;
      }

      async function loadBatch(items, isOverview) {
        const worldGroup = new THREE.Group();
        worldGroup.position.set(-837200, 0, 814300);
        const CHUNK = 12;
        let loaded = 0, failed = 0;
        for (let i = 0; i < items.length; i += CHUNK) {
          await Promise.all(items.slice(i, i + CHUNK).map(async (item) => {
            try {
              const gltf = await loader.loadAsync('/3dvm/' + item.url);
              const md = maxDimFor(item, isOverview);
              gltf.scene.traverse((obj) => {
                if (!obj.isMesh) return;
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                for (const m of mats) {
                  if (!m) continue;
                  if (typeof m.metalness === 'number') m.metalness = 0.02;
                  if (typeof m.roughness === 'number') m.roughness = 0.92;
                  m.side = THREE.DoubleSide;
                  if (m.transparent) { m.alphaTest = 0.35; m.depthWrite = true; }
                  if (m.map) clampTexture(m.map, md);
                }
              });
              worldGroup.add(gltf.scene);
              loaded++;
            } catch { failed++; }
          }));
        }
        return { worldGroup, loaded, failed };
      }

      window.renderSpotScene = async (sceneJson) => {
        const { spot, items } = sceneJson;
        scene.fog = new THREE.FogExp2(0xbadcf5, 0.00085);
        const { worldGroup, loaded, failed } = await loadBatch(items, false);
        scene.add(worldGroup);

        camera.fov = 60;
        camera.aspect = 1920 / 1080;
        camera.updateProjectionMatrix();
        camera.position.set(spot.x, spot.y, spot.z);
        const hRad = spot.heading_deg * Math.PI / 180;
        const pRad = (spot.pitch_deg || -2) * Math.PI / 180;
        const dx = Math.sin(hRad) * Math.cos(pRad);
        const dy = Math.sin(pRad);
        const dz = -Math.cos(hRad) * Math.cos(pRad);
        camera.lookAt(spot.x + dx * 60, spot.y + dy * 60, spot.z + dz * 60);
        renderer.render(scene, camera);
        return { loaded, failed, gpu: window.__GPU_INFO };
      };

      window.renderOverviewScene = async (ovJson, pts, spotsArr) => {
        scene.fog = new THREE.FogExp2(0xb8dcf5, 0.00040);
        const { worldGroup, loaded, failed } = await loadBatch(ovJson.items, true);
        scene.add(worldGroup);

        const overlay = new THREE.Group();
        const vecs = pts.map(p => new THREE.Vector3(p[0], p[1] + 5.5, p[2]));
        const curve = new THREE.CatmullRomCurve3(vecs);
        overlay.add(new THREE.Mesh(
          new THREE.TubeGeometry(curve, 340, 3.0, 8, false),
          new THREE.MeshBasicMaterial({ color: 0xf5b800 })
        ));
        const cylGeo = new THREE.CylinderGeometry(1.4, 1.4, 28, 10);
        const sphGeo = new THREE.SphereGeometry(5.2, 14, 10);
        for (const sp of spotsArr) {
          const col = sp.id === '01' ? 0x10b981 : (sp.id === '17' ? 0xf43f5e : 0x38bdf8);
          const m = new THREE.MeshBasicMaterial({ color: col });
          const cyl = new THREE.Mesh(cylGeo, m);
          cyl.position.set(sp.x, sp.z_road + 16, sp.z);
          overlay.add(cyl);
          const sph = new THREE.Mesh(sphGeo, m);
          sph.position.set(sp.x, sp.z_road + 32, sp.z);
          overlay.add(sph);
        }
        scene.add(overlay);

        camera.fov = 44;
        camera.aspect = 1920 / 1080;
        camera.updateProjectionMatrix();
        camera.position.set(-290, 345, -455);
        camera.lookAt(75, 32, 35);
        renderer.render(scene, camera);
        return { loaded, failed, gpu: window.__GPU_INFO };
      };

      window.__READY = true;
    </script></body></html>`);
    return;
  }

  let fp;
  if (url.startsWith('/three/')) fp = path.join(THREE_DIR, url.slice('/three/'.length));
  else if (url.startsWith('/3dvm/')) fp = path.join(ROOT_3DVM, url.slice('/3dvm/'.length));
  else { res.writeHead(404); res.end(); return; }
  if (!fs.existsSync(fp)) { res.writeHead(404); res.end(); return; }
  const ext = path.extname(fp).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fp).pipe(res);
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

async function launchBrowser() {
  const args = useSoftware
    ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-dev-shm-usage']
    : ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-dev-shm-usage'];
  const opts = { headless: true, args };
  if (channel) opts.channel = channel;
  return chromium.launch(opts);
}

fs.mkdirSync(ASSETS, { recursive: true });

for (const sid of wantIds) {
  const sceneJson = JSON.parse(fs.readFileSync(path.join(scenesDir, `spot_${sid}.json`), 'utf8'));
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.__READY === true);
  const res = await page.evaluate(s => window.renderSpotScene(s), sceneJson);
  await page.screenshot({ path: path.join(ASSETS, `spot_${sid}.jpg`), type: 'jpeg', quality: 92 });
  console.log(`Rendered 1080p gov3d/spot_${sid}.jpg | loaded=${res.loaded} failed=${res.failed} | GPU=${res.gpu}`);
  await browser.close();
}

if (wantOverview) {
  const ovJson = JSON.parse(fs.readFileSync(path.join(scenesDir, 'overview.json'), 'utf8'));
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.__READY === true);
  const res = await page.evaluate(([ov, pts, sps]) => window.renderOverviewScene(ov, pts, sps), [ovJson, routePts, spotsAll]);
  await page.screenshot({ path: path.join(ASSETS, 'overview_3d.jpg'), type: 'jpeg', quality: 92 });
  console.log(`Rendered 1080p gov3d/overview_3d.jpg | loaded=${res.loaded} failed=${res.failed} | GPU=${res.gpu}`);
  await browser.close();
}

server.close();
console.log('ALL REQUESTED 2026 3DVM RENDERS COMPLETE!');
