# Technical Architecture Specification
## Hong Kong 3D Driving License Exam Simulator

**Version:** 2.0 (Post-Audit Revision)  
**Core Stack:** TypeScript · React · Vite · Three.js · Rapier3D (WASM) · Capacitor (iOS & Android) · Supabase · RevenueCat · Claude + MiniMax Speech

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Clients["Client Apps (Single TypeScript Codebase)"]
        Web["Desktop / Laptop Web App"]
        Mobile["iOS & Android App (Capacitor Native Shell + Native Haptics)"]
        Companion["Phone Companion Controller (inside Native App)"]
    end

    subgraph CoreEngine["Shared Client Engine (packages/)"]
        Render["3D Renderer (Three.js + Budgeted Mirror RenderTargets)"]
        Physics["Vehicle Physics Worker (Rapier3D WASM: 1A / 1 / 2-2A)"]
        Rules["Modular Rule-Pack Engine (HK TD 553 Catalog + Analytic OBB Checks)"]
        Hazard["Seeded HK Hazard Director & TTC Fairness Solver"]
        Input["Unified Input Hub (Touch / Gyro / Haptics / Keyboard / Gamepad / WebRTC)"]
        Audio["Procedural Web Audio Engine (RPM / Lugging / Turn Clicks / Pre-Cached Cues)"]
    end

    subgraph Backend["Cloud Backend (Supabase + Edge Functions + TURN)"]
        Auth["Supabase Auth + PDPO Consent"]
        DB["Postgres (Profiles, Yellow Sheets, Pose Replays, Drills, Quotas)"]
        AIProxy["AI Orchestrator & Server-Side Entitlement/Quota Guard"]
        Billing["RevenueCat Webhooks (Apple IAP / Google Play / Stripe HK)"]
        Relay["WebRTC Signaling + TURN Server (Cloudflare Calls / Metered)"]
    end

    subgraph AIProviders["AI & Native Cantonese Voice"]
        Claude["Anthropic Claude API (Colloquial HK Cantonese & English)"]
        MiniMax["MiniMax Speech API (2.8-hd Debriefs / Turbo Live + Jyutping Dict)"]
        Azure["Azure zh-HK (Pre-Cached Examiner Turn Cues — License Verified)"]
    end

    Clients --> CoreEngine
    Companion -- "WebRTC DataChannel + TURN Fallback" --> Web
    Clients --> Backend
    AIProxy --> AIProviders
```

---

## 2. Monorepo & Package Boundaries

Using **pnpm workspaces** with strict shared contracts in `packages/contracts` so there are **zero circular dependencies** between physics, inputs, rules, and UI:

```text
/root/pi-projects/drive/
├── docs/                           # PRD, Architecture, Research, Route APIs, Monetization, Tickets
├── apps/
│   ├── web/                        # Vite + React app (Desktop Web + Capacitor WebView bundle)
│   ├── mobile/                     # Capacitor iOS & Android projects + Native Clutch Haptics plugin
│   └── api/                        # Supabase migrations, RLS, Edge Functions (AI, Billing, Signaling)
├── packages/
│   ├── contracts/                  # Shared TS types: ControlFrame, TelemetryFrame, FaultEvent, RouteGraph
│   ├── sim-core/                   # Fixed 60 Hz Rapier3D physics worker, drivetrain/clutch, pose recorder
│   ├── rule-packs/
│   │   └── hk-td/                  # Sourced TD 553 fault catalog JSON, analytic OBB checks, Part B/C engine
│   ├── world-hk/                   # Stylized 3D Part B Yard, Happy Valley & Pui Ching Rd builders, assets
│   ├── hazard-director/            # Traffic AI, pedestrian AI, traffic signals & TTC-fair chaos spawner
│   ├── input-hub/                  # Touch HUD logic, Capacitor haptics bridge, Gamepad, WebRTC companion
│   ├── audio-engine/               # Web Audio RPM/clutch lugging synth + cached examiner turn cues
│   └── ai-tutor/                   # Telemetry summarizer, HK Cantonese prompts, persona & eval harness
```

---

## 3. 3D Engine, Mirror Budget & Mobile Real-Device Performance

### Frame-Time Budget (Target: 16.6ms / 60 FPS on Mid-Range iOS & Android)
Instead of guessing percentages, we enforce hard **millisecond budgets** verified on real devices during **Milestone 0**:
- **Main Scene Render:** ≤ 7.5 ms (`< 70k` visible tris, `< 75` draw calls via `THREE.InstancedMesh` for buildings, railings, streetlamps, cones, parked cars; baked lighting + single lightweight directional shadow cascade disabled on low-tier GPUs).
- **Live Mirrors (Rearview + Left/Right Wing):** ≤ 3.5 ms total per frame.
  - Offscreen `WebGLRenderTarget` sizes capped by GPU tier (`192×96` low / `256×128` mid / `512×256` desktop).
  - **Strict Mirror Culling Layer:** Mirror cameras render only road surface, vehicles, pedestrians, and lane markings (culling distant buildings, shadows, and decorative props).
  - **Adaptive Cadence:** On high-tier devices update all 3 mirrors at 30 Hz; on mid/low-tier devices stagger 1 mirror per frame with thermal-throttle fallback (automatically dropping mirror rate/DPR if rolling p95 frame time exceeds 20 ms).
- **Physics & Rule Evaluation:** ≤ 2.5 ms running inside a **dedicated Web Worker** (fixed 60 Hz timestep using Rapier3D WASM), communicating via compact `Float32Array` buffers to eliminate GC stalls.
- **React HUD + Audio + Input:** ≤ 2.0 ms (imperative `requestAnimationFrame` DOM/Canvas gauge updates—never triggering React re-renders at 60 Hz!).
- **Device DPR Cap:** Hard cap `window.devicePixelRatio` at `1.5` on mid-range mobile (`2.0` max on flagship/desktop).

### M0 Real-Device Kill-Criteria Spike (De-Risking Early)
Before starting Milestone 1, we benchmark the M0 Capacitor build across **at least 3 real devices** (older iPhone e.g. iPhone 12/13, mid-range Samsung Galaxy A-series, and a Mali-GPU Android device) for a **10-minute thermal soak** verifying:
1. Sustained ≥ 50–60 FPS with 3 live mirrors + Rapier physics.
2. Perceptually smooth clutch bite-point haptics without corrupting IMU tilt.
3. Precision touch controllability (completing S-park, 3-point turn, and 15% slope start reliably).

---

## 4. Vehicle Dynamics & Native Haptic Clutch Engine

### 4.1 Vehicle Archetypes & Numeric Specs (Phase 1)
Every vehicle uses explicit numeric specs (no vague "realistic" adjectives):
- **1A Compact Hatchback:** length `4.05 m`, width `1.70 m`, wheelbase `2.53 m`, turning radius `4.9 m`, automatic creep torque on brake release.
- **1A / 1 Sedan:** length `4.63 m`, width `1.78 m`, wheelbase `2.70 m`, turning radius `5.3 m`, available in Auto (1A) and Manual 5-speed (1).
- **1A SUV (Unlockable):** length `4.60 m`, width `1.85 m`, wheelbase `2.69 m`, higher hood blind-spot elevation.
- **2 / 2A Light Goods Van (Cab-Over):** length `4.70 m`, width `1.70 m`, wheelbase `2.57 m`, forward cab-over driver eye offset, longer rear overhang, strict **1.0 m LGV rear yellow stopping box** clearance check.

### 4.2 Haptic Clutch Bite-Point Model (`吊極力子`)
Manual vehicles evaluate continuous clutch engagement $e \in [0, 1]$ at 60 Hz:
- **Free Play ($e < 0.25$):** Engine decoupled; zero bite vibration; on slopes without brake/handbrake, vehicle accelerates backward under $g \sin\theta$.
- **Bite Zone ($0.25 \le e \le 0.65$):** Torque transfers smoothly; RPM dips under load; bite intensity $I(e, \text{RPM}, \theta) \in [0, 1]$ drives audio lugging + native haptics.
- **Stall Condition ($\text{RPM} < \text{RPM}_{\text{stall}}$):** 250 ms shudder burst → engine cut → logged to TD 553 stall item.

**Native Capacitor Haptics Architecture (Avoiding 60 Hz Bridge Flood):**
- **iOS (`CHHapticEngine`):** Start a single **looping continuous haptic pattern** while clutch is engaged and update its `intensity` and `sharpness` dynamic parameters at **15–20 Hz** (smoothly interpolated natively on iOS—never sending 60 raw bridge RPCs/sec!).
- **Android (`Vibrator`):** Query `Vibrator.hasAmplitudeControl()` at boot:
  - *Tier 1 (Amplitude control supported):* Continuous looped `VibrationEffect.createWaveform` updated at ~15 Hz.
  - *Tier 2 (No amplitude control):* Pulse-width / cadence modulation fallback (faster short taps as bite load rises).
  - *Tier 3 (No vibrator / Web desktop / iOS Safari):* Web Audio low-frequency engine lugging synthesizer + subtle cockpit camera micro-rumble + visual bite-point arc (in Learning Mode).
- **IMU Interference Mitigation:** When Gyro Tilt steering is enabled alongside clutch haptics, apply a low-pass complementary filter (`cutoff ~4 Hz`) to accelerometer/gyro readings so motor vibration does not induce steering jitter.

---

## 5. Deterministic HK TD 553 Rule Engine & Analytic Geometry

### 5.1 Authoritative Fault Catalog
All rule evaluators consume a versioned JSON catalog (`packages/rule-packs/hk-td/catalog.json`) sourced directly from HK Transport Department's *Guide to Private Car and LGV Driving Test* (TD 553) and validated by an HK instructor:
- Every item has a unique `itemId` (matching a distinct TD 553 line item), bilingual labels (`zhHK`, `en`), allowed severities (`minor`, `serious`), and part scope (`partB`, `partC`).
- **Exact TD Escalation Rule:** `minorCountByItemId[itemId] >= 3` → promotes that `itemId` to `serious` (**NOT** aggregated by broad category!).
- **Combined Test Result State Machine:** Explicitly outputs `COMBINED_PASS`, `PART_B_PASS_PART_C_FAIL`, `PART_B_FAIL_PART_C_PASS`, or `COMBINED_FAIL` (matching TD's part-pass retention rules).

### 5.2 Analytic OBB Geometry (Not Raw Physics Contacts!)
Physics engines can suffer micro-jitter or tunneling on thin kerbs and painted lines. Therefore:
- **Bay bounds, 1m LGV yellow zone, kerb/line crossings, double white lines, yellow boxes, and zebra crossings** are evaluated via **exact 2D/3D Oriented Bounding Box (OBB) & tire-footprint polygon math** against declarative map zones every tick.
- **One-Attempt Reverse Rule:** Finite-state machine tracks gear transitions (`R` → `D/1` forward movement > `0.25 m` after entering the parking maneuver zone immediately flags a Serious fault).
- **Hill Rollback Rule:** Tracks position along road tangent from full-stop anchor; backward travel `>= 0.50 m` = Serious (`< 0.50 m` noticeable rollback = Minor).

### 5.3 Replay Strategy: Pose Recording (Not Input Replay)
Because WASM/JS floating-point and async traffic seeds can drift across devices, **DRV-022 uses compact 20 Hz Pose & State Recording** (`timestamp, carPose, wheelAngles, steer, gear, signals, activeHazardPoses, faultEventIds`)—guaranteeing 100% identical replay playback on any device and instant timeline scrubbing straight to any Yellow Sheet fault!

---

## 6. Map Pipeline, Licensing & Dynamic HK Hazard Director

### 6.1 Map Data Pipeline & Legal Compliance
- **HK Lands Dept CSDI (`3D-BIT00` + DTM):** Downloaded strictly for the target map tiles around Happy Valley and Pui Ching Rd. Convert native `3ds / FBX / VRML` assets via an offline Blender/CLI pipeline into compressed Draco `.glb` stylized meshes; verify DTM road slopes against known real gradients (~14% Man Fuk Rd, ~17%–20% Blue Pool Rd). Include mandatory **HK Lands Dept / CSDI attribution** in-app and review the CSDI indemnification clause prior to commercial launch.
- **OpenStreetMap (`ODbL`) & Mapillary (`CC BY-SA 4.0`):** Because shipping a `RouteGraph.json` derived directly from OSM triggers ODbL share-alike obligations, we either:
  1. Author our own clean semantic `RouteGraph.json` independently using HK CSDI open data + manual field/YouTube walkthrough verification (zero ODbL taint on proprietary route data), **OR**
  2. Openly publish the OSM-derived road graph under ODbL with full attribution UI. *(Option 1 — CSDI + clean original route authoring — is strongly preferred for commercial IP clarity!)*
- **Lane Markings, Yellow Boxes, Zebra Crossings & Signal Timings:** Explicitly authored per Reference Route from HK street survey / video verification (not assumed to exist in OSM/CSDI).

### 6.2 Dynamic HK Hazard Director & Fairness Solver
- Dedicated **Traffic Signal State Machine** (synchronized intersection phases + amber timing per HK 50 km/h stopping norms), **Vehicle AI**, and **Pedestrian AI** (zebra approach, kerb hesitation, sudden darting).
- **TTC Fairness Solver:** Before firing any surprise event (`DARTING_CHILD`, `TAXI_CUT_IN`, `TAXI_MIDLANE_STOP`, `DEAD_CAR`, `CARGO_OCCLUDER`, `YELLOW_BOX_JAM`, `ACCIDENT_CLOSURE`), calculates safe stopping distance $d_{\text{stop}} = v \cdot t_{\text{react}} + \frac{v^2}{2 a_{\text{safe}}}$ and enforces trigger clearance $\ge 1.35 \cdot d_{\text{stop}}$ at legal speed—punishing speeding naturally while guaranteeing legal driving is always fairly winnable.

---

## 7. Multi-Device Input: Phone Companion & Desktop Controls

- **Target Host (Phase 1 / M2):** **Desktop & Laptop Web Browsers** (Smart TV browsers dropped from M2 due to weak WebGL/WASM performance and lack of tvOS browser).
- **Transport:** Supabase Realtime QR session pairing → **WebRTC DataChannel** (unordered/unreliable for steering/pedals, reliable for discrete gear/signal events) backed by a managed **TURN server** (e.g., Cloudflare Calls / Metered TURN) so strict Wi-Fi/AP-isolation networks still pair cleanly.
- **Security & UX:** Short-lived single-use pairing token (60s TTL), HTTPS-only, explicit iOS `DeviceMotionEvent.requestPermission()` gesture prompt, Screen Wake Lock API, and native-app controller mode so **iPhone users get real Core Haptics clutch feedback** (unavailable in iOS Safari).
- **Post-Launch Deferred:** Desktop Chrome/Edge **WebHID Switch Joy-Con** driver (niche desktop feature deferred cleanly until after core launch).

---

## 8. AI Agent Examiner & Native HK Cantonese Voice Pipeline

### 8.1 Model & Voice Stack (Verified Pricing & Cantonese Features)
- **Brain (Text & Persona):** **Anthropic Claude** (Sonnet 5.5 for rich Standard post-drive debriefs; Haiku 5.5 for fast low-latency live coaching cues) parameterized by `language` (`zh-HK` | `en`) and `politeness` (`0..100`, `溫柔師傅 ↔ 惡師傅`).
- **Voice Synthesis (TTS):** **MiniMax Speech API** configured with:
  - `language_boost: "Chinese,Yue"`
  - Inline Jyutping `(jyutping+tone)` + custom `pronunciation_dict` for HK street & exam terms (`培正道`, `跑馬地`, `藍塘道`, `文福道`, `黃紙`, `死軚`, `吊極力子`).
  - **Standard Post-Drive Debriefs:** `speech-2.8-hd` ($100/1M chars ≈ **$0.03 per ~300-char debrief**).
  - **Premium Live AI Voice:** `speech-2.8-turbo` ($60/1M chars) + CDN-cached frequent short cues (*「望盲點呀！」*, *「未打燈！」*) to cut latency & cost.
- **Pre-Cached Examiner Turn Commands:** Crisp silent-examiner directions (*「前面路口轉左」*, *「靠左邊適當位置停車」*) generated once and bundled (pending final commercial caching/redistribution ToS verification for Azure/MiniMax, or recorded cleanly with a local HK voice actor for ~$200 one-time with 100% perpetual ownership!).
- **Streaming Architecture:** For Premium Live Voice, use a lightweight **persistent WebSocket relay** (avoiding cold-start Edge Function hops) streaming Claude → MiniMax Turbo chunks directly to the client Web Audio queue. *(Note: Two-way voice Q&A ASR is scoped separately as an optional M2+ enhancement; M2 Q&A starts with text/quick-chips + voiced reply to avoid ASR latency & mic privacy complexity.)*

---

## 9. Backend, Security & Compliance (Supabase + RevenueCat)

- **Postgres Schema:** `profiles`, `exam_runs`, `exam_faults`, `pose_replays` (compressed blobs in Supabase Storage), `drill_mastery`, `ai_usage_ledger`, `entitlements`, `consent_records`.
- **Server-Side Enforcement (Anti-Abuse):** All Mock Exam quota checks, AI debrief calls, and Premium live-voice minute metering are verified **strictly server-side** via Supabase JWT + RevenueCat webhook-synced entitlements (never trusting client state), with per-account/device rate limiting to prevent free-tier farming.
- **Compliance & Observability:** Hong Kong **PDPO** privacy notice & explicit third-party AI data consent toggle, Apple App Store AI disclosure compliance, Sentry crash/perf telemetry, and PostHog/custom funnel analytics.
