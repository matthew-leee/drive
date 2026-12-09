# Local Development (Surface Pro ARM64) & Static VPS Deploy Guide

Active development, 3D asset processing (`2026 LandsD 3DVM` + `0.5 m CEDD LiDAR`), and hardware-GPU WebGL rendering run locally on your **Surface Pro (Snapdragon X X1P64100 ARM64 · 16 GB RAM · Adreno X1-85 GPU)**.  
The VPS serves **only** the compiled static site at `https://drive.lickjai.date/` via `drive-web.service` (`< 30 MB` RAM).

> **Tip for Surface Pro ARM64:** Run `pnpm dev` and Playwright 3D renders in **native Windows 11 PowerShell** (not WSL2) so Chromium/Edge uses your **Qualcomm Adreno X1-85 hardware GPU** directly via D3D12!

---

## 1. First-Time Local Setup (Windows 11 ARM64 PowerShell)

1. **Prerequisites:**
   - Node.js `>= 22` (Windows ARM64 installer from nodejs.org)
   - `pnpm` (`corepack enable && corepack prepare pnpm@12.26.0 --activate`)
   - Python `3.10+`
   - Microsoft Edge (preinstalled on Windows 11 ARM64 — used automatically by `render_3dvm_spots.mjs` for Adreno X1-85 GPU!)

2. **Clone & verify baseline (`167/167` tests green):**
   ```powershell
   git clone git@github.com:matthew-leee/drive.git
   cd drive
   pnpm install
   pnpm typecheck
   pnpm test
   ```

3. **Run simulator locally at native 60 FPS:**
   ```powershell
   pnpm dev
   ```

---

## 2. Render All 18 Crisp 1080p 2026 LandsD 3DVM Views Locally (Adreno X1-85 GPU)

1. Unzip your local `blue-pool-hk3d-pack.zip` (`4.7 GB`, already downloaded in HK) into `temp/hk3d_2026/`:
   ```powershell
   Expand-Archive -Path "C:\path\to\blue-pool-hk3d-pack.zip" -DestinationPath ".\temp\hk3d_2026" -Force
   ```
   *(Verify `temp\hk3d_2026\3dvm` and `temp\hk3d_2026\lidar_05m` exist — `temp/` is gitignored.)*

2. Install Playwright once (uses your preinstalled Edge ARM64, no Chromium download needed):
   ```powershell
   pnpm add -D -w playwright
   ```

3. Index frustum scenes, render all 18 1080p views on hardware GPU, and rebuild `report.html`:
   ```powershell
   python docs/m1-blue-pool-research/pipeline/index_3dvm.py --pack-dir temp/hk3d_2026
   node docs/m1-blue-pool-research/pipeline/render_3dvm_spots.mjs --pack-dir temp/hk3d_2026
   python docs/m1-blue-pool-research/pipeline/build_report.py
   ```
   *(You can also test just 2 spots first: `node docs/m1-blue-pool-research/pipeline/render_3dvm_spots.mjs --pack-dir temp/hk3d_2026 01 07`)*

---

## 3. Deploy Static Build / Updated Report Live to `https://drive.lickjai.date/`

From PowerShell (or WSL2):
```powershell
$env:DRIVE_VPS_HOST = "root@<your-vps-ip-or-ssh-alias>"
.\scripts\deploy-static.ps1 -Target report   # push updated Blue Pool report only
.\scripts\deploy-static.ps1 -Target app      # build & push simulator apps/web/dist only
.\scripts\deploy-static.ps1 -Target all      # build & push both
```

From WSL2 (faster incremental `rsync`):
```bash
DRIVE_VPS_HOST="root@<your-vps-ip-or-ssh-alias>" ./scripts/deploy-static.sh all
```
