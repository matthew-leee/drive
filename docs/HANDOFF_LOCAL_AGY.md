# Handoff for Local Surface Pro AGY (`matthew-leee/drive`)

## Current Project State (Migrated From VPS)
- **Milestones 0 & 0.5 (`DRV-001`..`DRV-012`, `DRV-037`..`DRV-048`):** Complete & live at `https://drive.lickjai.date/` (`167/167` Vitest tests green; 2021 Audi Q3 RHD cockpit + 3 real OEM mirrors + drag-to-look + adaptive desktop/mobile HUD).
- **Milestone 1 Route-Fidelity Proof Gate (`Happy Valley — Blue Pool Road / 跑馬地藍塘道線`):**
  - **Rule:** Research & HTML report ONLY until the user approves the final Blue Pool Road report — do **NOT** edit `apps/web/src/` or `packages/` yet.
  - **Already Verified & Committed in `docs/m1-blue-pool-research/`:**
    - Exact 6-leg, `1,859 m` (`1.86 km`, `4L / 2R`) loop verified against 1080p driving-test dashcam video `0n_-g1r-Oyo` + HK TD `RdNet_IRNP` v2.
    - `17` visually verified, UI-free 1280×720 dashcam frames in `docs/m1-blue-pool-research/assets/video/spot_01.jpg`..`spot_17.jpg`.
    - `3,717` native **`0.5 m` CEDD 2020 Bare-Earth Airborne LiDAR** samples (`0` NaNs, `43.93 m` relief, `-15.1% / +14.2%` 25 m sustained grade, `-16.5% / +17.4%` 5 m micro-grade, `6.61%` p95 camber, `+12.75 m` raw LandsD 5 m DTM tree-canopy spike proof) saved in `docs/m1-blue-pool-research/pipeline/blue_pool_route_05m.json`.
    - All `17` spot poses updated to exact `0.5 m` bare-earth LiDAR elevation + `1.65 m` driver eye height in `docs/m1-blue-pool-research/pipeline/spots_17.json`.
    - Cross-platform 2026 LandsD `3DVM` pipeline ready in `docs/m1-blue-pool-research/pipeline/`: `index_3dvm.py`, `render_3dvm_spots.mjs`, `sample_route_05m.py`, `build_report.py`.
  - **What Remains to Finish the High-Res Upgrade Locally:**
    1. Unpack the user's already-downloaded `blue-pool-hk3d-pack.zip` (`4.7 GB`, 2026 LandsD Individualised `3DVM` `GLTF` + 4× CEDD `0.5 m` LiDAR `.tif`) into `temp/hk3d_2026/`.
    2. Run `index_3dvm.py` + `render_3dvm_spots.mjs` natively on **Windows 11 ARM64 PowerShell** (so Edge uses the **Qualcomm Adreno X1-85 hardware GPU** — verify `GPU=...Adreno...` in stdout!).
    3. Visually inspect **all 18 rendered 1080p views** (`assets/gov3d/spot_01.jpg`..`spot_17.jpg` + `overview_3d.jpg`), adjust any occluded camera pose/heading in `spots_17.json` if needed, and re-render just those spots.
    4. Upgrade `docs/m1-blue-pool-research/pipeline/build_report.py` so the elevation SVG and hero badges use the **3,717 native 0.5 m CEDD LiDAR samples** (`blue_pool_route_05m.json`) and accurately credit **2026 HK Lands Dept Individualised 3DVM (`11-SW-20B`, `11-SW-15D`, `11-SE-11C`, `11-SE-16A`)**.
    5. Rebuild `docs/m1-blue-pool-research/report.html`, visually audit via Playwright (0 broken images, 0 console errors, 0 horizontal overflow on desktop & mobile), and deploy live to `https://drive.lickjai.date/blue-pool-report/report.html` via `scripts/deploy-static.ps1 -Target report`.

---

## Copy-Paste Startup Prompt for Local Surface Pro AGY

````text
You are taking over the Hong Kong 3D Driving License Exam Simulator repo (`matthew-leee/drive`) locally on my Windows 11 ARM64 Surface Pro (Snapdragon X X1P64100, 16 GB RAM, Qualcomm Adreno X1-85 GPU).

First read:
- `docs/HANDOFF_LOCAL_AGY.md`
- `docs/LOCAL_DEV_AND_DEPLOY.md`
- `docs/m1-blue-pool-research/pipeline/render_3dvm_spots.mjs`

Strict rules:
1. Do NOT edit simulator game code (`apps/web/src/`, `packages/`) yet — we are finishing the high-resolution Milestone 1 Blue Pool Road Route-Fidelity report first!
2. Run Node/Playwright renders in native Windows PowerShell (using Edge ARM64 / Adreno X1-85 hardware GPU, NOT WSL2 software rendering).
3. Visually inspect EVERY rendered 1080p Gov 3D view and Playwright screenshot of `report.html` before deploying.

Immediate tasks:
1. Verify `pnpm install && pnpm test` passes 167/167 locally.
2. Locate/unzip my local `blue-pool-hk3d-pack.zip` into `temp/hk3d_2026/`.
3. Run `python docs/m1-blue-pool-research/pipeline/index_3dvm.py --pack-dir temp/hk3d_2026` and test-render Spots `01` and `07` with `node docs/m1-blue-pool-research/pipeline/render_3dvm_spots.mjs --pack-dir temp/hk3d_2026 01 07` — confirm Adreno hardware GPU is active and visually inspect both 1080p renders.
4. Once Spots 01 & 07 look crisp, render all 17 spots + `overview`, visually inspect all 18 renders, tweak any camera pose in `spots_17.json` if needed, update `build_report.py` to plot the 3,717 native 0.5m CEDD LiDAR samples (`blue_pool_route_05m.json`) & 2026 LandsD 3DVM captions, rebuild `docs/m1-blue-pool-research/report.html`, visually audit it, and stop for my review before deploying via `scripts/deploy-static.ps1 -Target report`.
````
