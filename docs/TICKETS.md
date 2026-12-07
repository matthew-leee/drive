# Engineering Ticket Backlog, Worker Policy & M0 Session Plan

**Version:** 2.0 (Post-Audit Revision — 36 Complete Tickets `DRV-001` → `DRV-036`)  
**Status Legend:** `[ ] Todo` · `[~] In Progress` · `[x] Done`

---

## 1. Division of Labour, Worker Policy & Cross-Vendor Review Matrix

> **Strict Project Worker Policy:**
> 1. **NO DeepSeek workers** anywhere on this project.
> 2. **Claude Haiku 5.5 (`max`)** (`opencode-worker/openrouter/anthropic/claude-haiku-5.5`) owns **ONLY Cantonese / HK-domain copy, prompts, fault wording, Jyutping & persona evaluation** — never backend/video/native plumbing!
> 3. **Muse Ember (`max`)** (`opencode-worker/openrouter/meta/muse-ember`) owns **bounded general code implementation**: React HUDs, test suites, Capacitor native shell/haptics, CSDI conversion CLI, Supabase/RevenueCat/WebRTC/AI/video plumbing.
> 4. **Lead Architect (`Gemini 4 Neon XHigh`)** owns **core tightly-coupled 3D & simulation systems**: monorepo contracts, procedural 3D stylized modeling/cockpit/mirrors, Rapier3D physics & clutch curve, authentic HK road geometry, deterministic Yellow Sheet engine, Hazard Director fairness solver, and final integration.
> 5. **True Cross-Vendor Review Rule (No Same-Vendor Self-Review):**
>    - Work by **Lead (Gemini 4 Neon)** or **Muse Ember (Meta)** → audited read-only by **`Reviewer — Claude Sonnet 5.5 (high)`** (`opencode/openrouter/anthropic/claude-sonnet-5.5`).
>    - Work by **Claude Haiku 5.5 (Anthropic)** → audited cross-vendor by **Lead (`Gemini 4 Neon XHigh`)** + native HK Cantonese eval checklist!

---

## 2. Milestone 0 Execution Plan — How Many AI Sessions?

**Total AI Coding Effort for M0:** **5 focused AI sessions** (~10–16 hours of active AI execution; fits comfortably inside **24 hours** subject to token quota & check-ins) + **1 short human device-test gate (~1 hour)** on your physical iPhone/Android.

| Session | Tickets Executed (Parallelized Where Independent) | Owners | Session Exit Deliverable |
|---|---|---|---|
| **Session 1** *(~1.5–2 hrs)* — `[x] Done` | `DRV-001` (Monorepo, Three.js, Rapier3D, `packages/contracts`) + `DRV-002` (TD 553 Fault Catalog JSON & Golden Fixtures) | **Lead** (`DRV-001`) + **Claude Haiku 5.5** (`DRV-002` HK wording) → Lead cross-review | Working Vite + Three.js + Rapier3D shell & verified TD 553 fault catalog JSON |
| **Session 2** *(~2.5–3 hrs)* — `[x] Done` | `DRV-003` (3D Part B Yard: S/L bays, 1m LGV box, 3-pt lane, 15% slope) + `DRV-004` (1A & 1/2 Rapier3D Physics + Clutch Bite-Point/Stall/0.5m Rollback) + `DRV-005` (RHD Cockpit, Budgeted 3-Mirror RenderTargets, Blind-Spot Glance, Top-Down Toggle) | **Lead** (tightly coupled 3D/physics/mirror core) | Drivable 3D Part B yard in browser with live mirrors, 1A car & 1/2 manual van |
| **Session 3** *(~2 hrs — Parallel!)* — `[x] Done` | `DRV-006` (Unified Input Hub + Procedural Web Audio Engine/Clutch Lugging) + `DRV-007` (Mobile/Web Car HUD + Guided Overlays + 1-Tap Customizer) + `DRV-008` (Capacitor iOS/Android Shell + Core Haptics / Android VibrationEffect Clutch Spike) | **Lead** (`DRV-006` audio/input) + **Muse Ember** (`DRV-007`, `DRV-008` in parallel worktrees) | Touch/keyboard/gamepad driving + audio + installable Capacitor iOS/Android haptic build |
| **Session 4** *(~2 hrs — Parallel!)* — `[x] Done` | `DRV-009` (Deterministic HK Yellow Sheet Part B Engine: Analytic OBB bay/kerb checks, 1-attempt reverse rule, 3× same-item escalation, Part-Pass state machine) + `DRV-010` (Bilingual HK i18n Base + Digital Yellow Sheet UI + <0.5s Micro-Drill Retry) + `DRV-011` (Automated Vitest Golden Test Suite) | **Lead** (`DRV-009`) + **Claude Haiku 5.5** (`DRV-010` HK copy/UI) + **Muse Ember** (`DRV-011` tests) | End-to-end playable Part B Mock Exam & Micro-Drills with full automated test pass |
| **Session 5** *(~1 hr)* — `[x] Done` | `DRV-012` (Independent Cross-Vendor Review of entire M0 codebase by **Claude Sonnet 5.5** + fix any P0/P1 findings + desktop perf verification) | **Claude Sonnet 5.5** (Review) + **Lead / Muse** (Fixes) | Clean, audited, playable M0 build ready for your physical phone test! |
| **Human Gate** *(~30–60 min)* | You run the Capacitor build on your real iPhone/Android (10-min thermal soak, feel haptic clutch bite-point & touch steering) | **You** | Go / No-Go sign-off to launch Milestone 1 (Happy Valley & Pui Ching Rd)! |

---

## 3. Master Ticket Backlog (`DRV-001` → `DRV-036`)

### Milestone 0 — Playable 3D Part B Vertical Slice + Real-Device Haptics Spike (`DRV-001` → `DRV-012`)

| Ticket | Title | Assigned Owner | Cross-Vendor Reviewer | Dependencies | Concrete Acceptance Criteria |
|---|---|---|---|---|---|
| **[x] Done · DRV-001** | Monorepo, Tooling & Shared Contracts (`packages/contracts`: `ControlFrame`, `TelemetryFrame`, `FaultEvent`, `RouteGraph`) | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | — | `pnpm dev`, `pnpm typecheck`, `pnpm test` pass; Three.js + Rapier3D WASM worker boots at 60 FPS; zero circular package imports. |
| **[x] Done · DRV-002** | Authoritative HK TD 553 Fault Catalog (`catalog.json`) & Golden Spec Fixtures | **Claude Haiku 5.5 (`max`)** *(HK wording)* + **Lead** *(schema)* | Lead (Neon XHigh) | DRV-001 | Complete Part B & Part C item IDs mapped from TD guide with bilingual labels (`zhHK`/`en`), per-item `minor`/`serious` rules, 1-attempt reverse, 0.5m rollback, and Part-Pass result enum. |
| **[x] Done · DRV-003** | Procedural Stylized 3D Part B Yard & Vehicle Shells (1A Hatchback/Sedan/SUV & 2/2A Cab-Over Van) | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | DRV-001 | Original trademark-free stylized meshes (<50k tris); exact S-bay, L-bay (with 1.0m LGV yellow zone), narrow 3-pt turn bay with kerbs/railings, 15% slope ramp, cones. |
| **[x] Done · DRV-004** | Fixed 60 Hz Rapier3D Physics Worker: 1A Auto & 1/2 Manual Clutch Bite-Point Model | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | DRV-001, DRV-003 | Exact numeric turning circles (4.9m–5.3m); clutch engagement $e \in [0,1]$, RPM lugging, bite intensity $I \in [0,1]$, stall threshold, and slope rollback physics on 15% grade. |
| **[x] Done · DRV-005** | RHD Cockpit Interiors, Budgeted 3-Mirror RenderTargets & Blind-Spot Camera | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | DRV-003, DRV-004 | RHD cockpit; Rear/Left/Right mirror targets with strict culling layer & adaptive cadence (≤3.5ms GPU budget); 120° Left/Right glance logging; Top-Down/Chase toggle locked off in Mock Exam. |
| **[x] Done · DRV-006** | Unified Input Hub & Procedural Web Audio Engine (RPM / Clutch Lugging / Turn Signals) | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | DRV-001, DRV-004 | Normalizes Touch Wheel/Tilt (4 Hz low-pass filter)/Buttons, Pedals, Clutch Slider, Keyboard, and Gamepad API into `ControlFrame`; Web Audio engine synth reacts smoothly to RPM & bite load. |
| **[x] Done · DRV-007** | Mobile & Web Driving HUD, Guided Learning Overlays & 1-Tap HUD Customizer | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-003, DRV-005, DRV-006 | ≥75% unobstructed viewport; auto-hides clutch/shifter in 1A; drag/resize/opacity persisted; toggleable 3D trajectory arcs, cone guides & bite meter hidden in Mock Exam; zero 60 Hz React re-renders. |
| **[x] Done · DRV-008** | Capacitor iOS/Android Shell + Native Haptic Clutch Plugin & Real-Device Thermal Spike | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-004, DRV-007 | Capacitor iOS/Android builds compile; iOS looped `CHHapticEngine` dynamic intensity (15–20 Hz updates); Android `hasAmplitudeControl()` tiered waveform/pulse fallbacks; perf HUD logs p95 ms/frame. |
| **[x] Done · DRV-009** | Deterministic HK Yellow Sheet Engine (Part B Analytic OBB Evaluators & Part-Pass State Machine) | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | DRV-002, DRV-004, DRV-005 | Analytic OBB bay/1m yellow box/kerb/cone checks; 1-attempt reverse rule; dry-steer detector; ≥0.5m hill rollback = Serious; `minorCountByItemId >= 3` → Serious; Combined Part-Pass state machine. |
| **[x] Done · DRV-010** | Bilingual HK i18n Foundation, Digital Yellow Sheet (黃紙) UI & <0.5s Micro-Drill Retry | **Claude Haiku 5.5 (`max`)** *(HK copy)* + **Muse Ember (`max`)** *(UI)* | Lead (Neon XHigh) | DRV-002, DRV-009 | Authentic HK Yellow Sheet layout (`小剔`/`大剔`, Part B/C result badges, non-official disclaimer), bilingual toggle (`繁體粵語`/`EN`), <0.5s instant retry + 20-attempt streak tracker. |
| **[x] Done · DRV-011** | Automated Deterministic Rule Engine & Physics Golden Test Suite | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-004, DRV-009 | Vitest suite proving exact OBB kerb clips, 1-attempt reverse fail, 3× same-item escalation (vs. 3× different-item non-escalation), 0.49m vs 0.51m rollback, and Part-Pass outcomes. |
| **[x] Done · DRV-012** | Milestone 0 Cross-Vendor Audit & Real-Device Kill-Criteria Sign-Off | **Claude Sonnet 5.5** + **Lead** | Cross-vendor | DRV-001 → DRV-011 | Independent audit passes with zero P0s; real-device thermal soak & haptic feel verified by user before M1 starts. |

---

### Milestone 1 — Real HK Part C Reference Routes (Happy Valley & Pui Ching Rd) & Road Chaos (`DRV-013` → `DRV-023`)

| Ticket | Title | Assigned Owner | Cross-Vendor Reviewer | Dependencies | Concrete Acceptance Criteria |
|---|---|---|---|---|---|
| **DRV-013** | HK CSDI (`3D-BIT00` / DTM) Offline Conversion CLI & Attribution/License Pipeline | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-001 | Converts target Happy Valley & Pui Ching CSDI tiles (`3ds/FBX/VRML` + DTM) into Draco `.glb` + elevation lookup; validates 14%/17%/20% real slopes; includes HK Lands Dept attribution manifest. |
| **DRV-014** | Happy Valley (跑馬地) Stylized 3D World & Reference Routes (Private Car 1A/1) | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | DRV-013, DRV-003 | Data-driven Reference Routes (Hawthorn Rd dead-car slope, Sing Woo Rd, Blue Pool Rd 17–20% slopes + zebras, Holly/Yik Yam/Wong Nai Chung) with authored HK markings, double white lines & yellow boxes. |
| **DRV-015** | Pui Ching Road (培正道) Stylized 3D World & Reference Routes (Private Car 1A/1) | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | DRV-013, DRV-003 | Data-driven Reference Routes (Pui Ching Rd/Man Fuk Rd ~14% slopes, Sheung Shing/Shek Ku/Perth, Chung Hau/Chung Man, Argyle/Waterloo Yellow Boxes) with authored HK markings & signs. |
| **DRV-016** | Examiner Turn-Instruction Engine & Static HK Voice-Cue Bundle | **Muse Ember (`max`)** *(engine)* + **Claude Haiku 5.5** *(HK cue script)* | Claude Sonnet 5.5 / Lead | DRV-014, DRV-015, DRV-006 | Triggers authentic silent-examiner turn/pull-over prompts at exact pre-junction distances (`前面路口轉左` / `Turn left ahead`) with pre-recorded/licensed audio bundle. |
| **DRV-017** | Synchronized HK Traffic Signal State Machine (Red/Amber/Green + Ped Signals) | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | DRV-014, DRV-015 | Deterministic junction phase controller with HK 50 km/h amber intervals, stop-line OBB sensors, and synchronized pedestrian green-man crossing states. |
| **DRV-018** | Left-Hand HK Traffic AI & Pedestrian AI (Original Stylized Taxis, Buses, Minibuses, Lorries) | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | DRV-014, DRV-017 | Lane-following LHT traffic with genericized HK red taxis, double-decker buses, minibuses, cargo lorries; pedestrian zebra/kerb/jaywalk agents within mobile draw-call budget. |
| **DRV-019** | Dynamic HK Road Chaos & Unexpected Hazard Director (TTC Fairness Solver) | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | DRV-018 | Seeded chaos spawner injecting darting children from vans, bad taxis cutting in/stopping mid-lane, double-parked `死車`, vision-blocking cargo lorries/buses, yellow-box jams, accidents & rain; guarantees trigger clearance $\ge 1.35 \cdot d_{\text{stop}}$. |
| **DRV-020** | Part C Yellow Sheet Evaluators (Lights, Double White Lines, Yellow Box, Zebra, Door Zone, Speed) | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | DRV-009, DRV-017, DRV-019 | Analytic evaluators for every Part C TD 553 item including sightline-occluded hazards, `望鏡→打燈→擰頭` overtake & return sequences, and examiner dual-brake intervention. |
| **DRV-021** | 100m Instant Rewind (100米回溯重練), Mode Menu & 3D Vehicle Showroom | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-007, DRV-014, DRV-015 | Rolling checkpoint buffer enabling 1-tap 100m rewind in Learning/Drill modes; 3D showroom to swap 1A Hatchback/Sedan/SUV & 1/2/2A Van with numeric spec comparison. |
| **DRV-022** | Complete Bilingual HK Cantonese (`繁體`) / English UI Pack & HK Road Sign Texture Atlas | **Claude Haiku 5.5 (`max`)** | Lead (Neon XHigh) | DRV-010, DRV-014 | Complete localized strings for all Phase 1 routes, drills, menus, disclaimers & authentic bilingual HK traffic sign textures (`停`, `讓`, `雙白線`, `巴士線`, `學校`). |
| **DRV-023** | Part C & Hazard Director Headless Fairness Test Suite | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-019, DRV-020 | Automated Vitest simulations across 100+ seeds verifying zero physically unwinnable hazards at legal speed and accurate Part C fault triggering. |

---

### Milestone 2 — Cantonese AI Examiner, Desktop Companion, Billing & Launch (`DRV-024` → `DRV-036`)

| Ticket | Title | Assigned Owner | Cross-Vendor Reviewer | Dependencies | Concrete Acceptance Criteria |
|---|---|---|---|---|---|
| **DRV-024** | Supabase Auth, Postgres Schema, RLS, PDPO Consent & Server-Side Anti-Abuse Quotas | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-001 | Tables (`profiles`, `exam_runs`, `exam_faults`, `pose_replays`, `drill_mastery`, `ai_usage_ledger`, `entitlements`, `consent_records`); server-enforced weekly mock caps & rate limits. |
| **DRV-025** | RevenueCat Integration (Apple IAP, Google Play, Stripe HK Web Landing/Checkout) & Paywall UI | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-024 | Unified Free / Standard / Premium entitlements; 1-free-debrief hook; HK$58/128/118/248 offers; instructor referral code support; store-compliant checkout flows. |
| **DRV-026** | 20 Hz 3D Pose Replay Recorder, Storage Compression & Interactive Scrubber UI | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-004, DRV-010, DRV-024 | Deterministic 20 Hz pose playback on any device; clicking any Yellow Sheet fault seeks replay straight to that moment (Cockpit or Free-Orbit view). |
| **DRV-027** | Native HK Cantonese Evaluation Benchmark Set (25 Exam Scenarios) | **Claude Haiku 5.5 (`max`)** | Lead (Neon XHigh) + User/Native Check | DRV-002 | 25 structured Yellow Sheet test fixtures + golden rubric verifying natural HK `口語`, zero Mandarin-style `書面語`, accurate Jyutping & safe `惡師傅` boundaries. |
| **DRV-028** | AI Orchestrator Backend, MiniMax Speech Adapter & Persistent Live-Voice WS Relay | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-024, DRV-025 | Server-verified Claude + MiniMax (`2.8-hd` debrief / `2.8-turbo` live with `language_boost: "Chinese,Yue"` & `pronunciation_dict`), 75-min/mo Premium metering, and low-latency WS streaming relay. |
| **DRV-029** | Cantonese/English Tutor Prompts, `溫柔↔惡師傅` Politeness Slider & HK Jyutping Dictionary | **Claude Haiku 5.5 (`max`)** | Lead (Neon XHigh) | DRV-027, DRV-028 | Passes 100% of `DRV-027` evals across Politeness `0/25/50/75/100`; complete Jyutping dictionary for Happy Valley, Pui Ching & TD terms; safety filter blocks profanity/abuse. |
| **DRV-030** | 15-Second Vertical Highlight Clip Recorder & Video Export Engine | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-026 | Captures 15s vertical canvas + synced audio around worst fault into shareable MP4/WebM with app watermark. |
| **DRV-031** | Viral "惡師傅 Roast Replay" Cantonese Caption & Share Card Templates | **Claude Haiku 5.5 (`max`)** | Lead (Neon XHigh) | DRV-029, DRV-030 | Native HK Cantonese / English animated subtitle styles & Yellow Sheet fail stamp overlay formatted for Reels/Threads/LIHKG. |
| **DRV-032** | Phone-as-Controller Companion Mode (Desktop Web Host + Native Mobile App + WebRTC/TURN) | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-006, DRV-008, DRV-024 | QR single-use pairing (60s TTL) with TURN fallback; gyro steering (4 Hz filtered) + reverse Core Haptics/VibrationEffect clutch feedback on native app; Wake Lock + HTTPS iOS motion prompt. |
| **DRV-033** | Crash Reporting (Sentry), Perf Telemetry & Funnel Analytics | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-008, DRV-024 | Tracks device FPS/thermal drops, fault histograms, paywall conversion, and AI latency with PDPO opt-out support. |
| **DRV-034** | Legal, Licensing, PDPO/App-Store Compliance & App-Size Budget Audit | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | DRV-013, DRV-025, DRV-028 | Verifies CSDI attribution/indemnity, OSM/Mapillary compliance, MiniMax/audio redistribution rights, PDPO privacy policy, Apple 5.1.2 AI disclosure, non-official disclaimers, and <150 MB initial bundle. |
| **DRV-035** | iOS & Android Store Listing Prep, TestFlight / Play Closed-Test Builds | **Muse Ember (`max`)** | Claude Sonnet 5.5 | DRV-008, DRV-034 | Signed release pipelines, bilingual App Store/Play Store screenshots & metadata, TestFlight & Play Internal Track artifacts. |
| **DRV-036** | Final Mobile 60 FPS Profiling, End-to-End Billing/Voice Verification & Beta Sign-Off | **Lead (Neon XHigh)** | Claude Sonnet 5.5 | All M0–M2 | Verified ≥55–60 FPS on mid-range iOS/Android, zero P0/P1 audit findings, live purchase + voiced Cantonese debrief verified end-to-end. |

---

## 4. Phase 2 Backlog (Deferred Cleanly Post-Launch)
- **Class 3 / 3A Motorcycle ("26"):** Part B designated-school flat Figure-8 + emergency stop, Part C public-slope Figure-8 (敬德街 / 樂活道), and Moto HUD.
- **LGV & Additional HK Centres:** Tin Kwong Rd (天光道), Chung Yee St (忠義街), Shek Yam (石蔭), Wing Hau St (永孝街), So Kon Po (掃桿埔).
- **Commercial Vehicles** (Bus, Minibus, Heavy Goods, Taxi) + **Desktop Chrome/Edge WebHID Switch Joy-Con Driver** + **Two-Way Voice ASR Q&A** + **B2B HK Driving School Portal**.
