# Monetization, Verified Unit Economics & AI-Native Delivery Roadmap
## Hong Kong 3D Driving License Exam Simulator

**Version:** 2.0 (Post-Audit Revision — Corrected MiniMax/Stripe/Play Economics & AI Session Velocity)

---

## 1. Monetization Strategy (HK Market Positioning)

### Value Anchor (vs. Real HK Driving Costs & Direct Competitor `學神上車`)
- **1 real private lesson in HK (45 min):** ~HK$300–400
- **1 failed road test retake:** ~HK$4,000–8,000+ & ~5-month waitlist
- **Direct competitor (`學神上車`):** 90-day Pro pass (~HK$50–150 range) without haptic clutch, Part B yard mastery, dynamic randomized HK chaos, or conversational AI tutor.

### Tier Breakdown

| Feature | Free Tier (Trial) | Standard Pass *(HK$58/mo or HK$128 / 3-Month Exam Sprint)* | Premium Tier *(HK$118/mo or HK$248 / 3-Month Exam Sprint)* |
|---|---|---|---|
| **Part B Maneuver Yard** (S/L park, 1m LGV box, 3-pt turn, 15% slope) | Included (1A starter car) | All Phase 1 vehicles (1A, 1, 2/2A) | All Phase 1 vehicles |
| **Part C Reference Routes** (Happy Valley 跑馬地 + Pui Ching Rd 培正道) | Preview / 1 micro-drill | Unlimited full access | Unlimited full access |
| **Mock Exams & Yellow Sheet (黃紙)** | 2 Mock Exams / week (visual Yellow Sheet only; server-enforced) | Unlimited Mock Exams + 20 Hz 3D pose replay scrubber | Unlimited Mock Exams + 3D replay scrubber |
| **Dynamic HK Road Chaos & 100m Rewind** | Basic traffic | Full randomized HK chaos engine + 100m rewind | Full randomized HK chaos engine + 100m rewind |
| **Native Haptic Clutch + Phone-as-Controller (Desktop Web)** | Included *(core differentiator!)* | Included | Included |
| **AI Cantonese/English Tutor (`溫柔 ↔ 惡師傅`)** | **1 free voiced debrief** on first mock exam (viral hook) | **Unlimited Voiced Post-Drive Debriefs** (fair-use soft cap: 100/mo) + Text Q&A | Everything in Standard + **Event-Triggered Live AI Voice Instructor** (**60–90 active live min/mo** + optional top-up packs) |

---

## 2. Verified Billing Fees & Net Revenue (HK Market)

- **Apple App Store (iOS IAP):** **15%** under Apple Small Business Program (< US$1M/yr; 30% above).
- **Google Play Billing (Android IAP):** **15%** on all auto-renewing subscriptions regardless of revenue tier.
- **Stripe Hong Kong (Web Checkout via RevenueCat Web Billing):** **3.4% + HK$2.35** per HKD card transaction (~**7.4%** effective on HK$58; ~**5.2%** on HK$128 3-month sprint; ~**4.3%** on HK$248 3-month sprint) + **RevenueCat 1%** above US$2.5k MTR.
- **Store Compliance:** Never link out from inside iOS/Android mobile apps to external Stripe checkout unless permitted by active regional store guidelines; offer Stripe cleanly on the web landing page with automatic cross-platform account sync via Supabase + RevenueCat.

---

## 3. Verified AI & Voice Unit Economics (Margin-Safe Guardrails)

| Cost Component | Verified Rate | Usage Assumption | Monthly Cost / Active User |
|---|---|---|---|
| **Core Sim Loop, Yellow Sheet & Examiner Cues** | $0 runtime (client-side + local voice-actor cue bundle) | Unlimited drives | **$0.00** |
| **Claude Sonnet 5.5 (Standard Debrief Text)** | ~$2 / $10 per 1M in/out tokens | ~800 in + 400 out ≈ **$0.0056/debrief** × 35 debriefs | **~$0.20 / mo** |
| **MiniMax `speech-2.8-hd` (Standard Voiced Debrief)** | **$100 / 1M chars** *(verify Chinese char billing ratio in M2 spike)* | ~300 chars ≈ **$0.03/debrief** × 35 debriefs | **~$1.05 / mo** |
| **Total Standard Tier AI COGS** | — | Heavy learner (35 full debriefs/mo) | **~$1.25 / mo** *(vs. ~US$6.30 net rev → **~80% gross margin!**)* |
| **Premium Live AI Voice (Claude Haiku 5.5 + MiniMax `speech-2.8-turbo`)** | MiniMax Turbo **$60 / 1M chars** (~240 chars/active spoken min ≈ **$0.0144/min**) + Haiku (~$0.004/min) | **Hard-capped at 75 active spoken min/mo** *(event-triggered only, NOT open-mic continuous streaming!)* + cached static cues | **~$1.40–$2.20 / mo max** *(vs. ~US$12.50 net rev → **>75% gross margin even on max-cap users!**)* |

> **Critical Licensing Check (Ticket `DRV-035`):** Before shipping CDN-cached TTS cues or public shareable roast clips (`DRV-030`), verify MiniMax's commercial redistribution/caching terms—and record the ~40 static Mock Exam examiner turn commands (*「前面路口轉左」*) with a local HK voice actor (~US$150–300 buyout) for 100% perpetual rights!

---

## 4. AI-Native Delivery Roadmap (Sessions vs. Human Gates)

Because coding, scaffolding, shader/physics iteration, and test generation are executed by **parallel AI agents** (`Lead Gemini 4 Neon XHigh` + `Muse Ember max` + `Claude Haiku 5.5 max` + cross-vendor `Claude Sonnet 5.5 high` reviews), **coding speed is measured in focused AI Sessions (~1–3 hrs each, bounded by token quota)**, separated clearly from **human/hardware/app-store gates**:

### Milestone 0 — Playable 3D Part B Vertical Slice + Real-Device Haptics Spike
- **AI Build Effort:** **5 focused AI sessions** (~10–16 hrs active AI execution; achievable within **24 hours** depending on token quota & your check-ins).
- **Deliverables:** Monorepo + shared contracts (`DRV-001`), sourced TD 553 Fault Catalog (`DRV-002`), Stylized 3D Part B Yard (`DRV-003`), 1A & 1/2 Physics + Clutch Bite-Point (`DRV-004`), RHD Cockpit + Budgeted 3-Mirror RenderTargets (`DRV-005`), Unified Input + Audio Engine (`DRV-006`), Mobile/Web HUD + Customizer (`DRV-007`), Capacitor Shell + Native Haptics Spike (`DRV-008`), Deterministic Yellow Sheet Engine + Part-Pass State Machine (`DRV-009`), Digital Yellow Sheet UI + <0.5s Micro-Drill Retry (`DRV-010`), Vitest Golden Test Suite (`DRV-011`), Cross-Vendor M0 Audit (`DRV-012`).
- **Human Gate (~1 hr after Session 5):** You install the Capacitor build on your real iPhone/Android (via Xcode/Android Studio) to verify the **10-minute 60 FPS thermal soak**, **haptic clutch bite-point feel**, and **touch steering ergonomics** before green-lighting M1.

### Milestone 1 — Real HK Part C Routes (Happy Valley & Pui Ching Rd) & HK Road Chaos Engine
- **AI Build Effort:** **7–8 focused AI sessions** (~2–3 days active AI execution with parallel workers).
- **Deliverables:** CSDI `3D-BIT00`/DTM conversion pipeline (`DRV-013`), **Happy Valley (跑馬地)** 3D Reference Routes (`DRV-014`), **Pui Ching Rd (培正道)** 3D Reference Routes (`DRV-015`), Examiner Turn-Instruction Engine (`DRV-016`), Traffic Signal State Machine (`DRV-017`), Left-Hand HK Traffic & Pedestrian AI (`DRV-018`), Dynamic HK Road Chaos Director with TTC Fairness Solver (`DRV-019`), Part C Yellow Sheet Evaluators (`DRV-020`), 100m Instant Rewind & Vehicle Showroom (`DRV-021`), Bilingual HK i18n & Sign Atlas (`DRV-022`), Part C & Hazard Fairness Test Suite (`DRV-023`).
- **Human Gate:** Optional HK driving instructor review of TD 553 Yellow Sheet rules & route feel; record/license ~40 static Cantonese/English examiner turn cues.

### Milestone 2 — Cantonese AI Examiner, Desktop Phone Companion, Billing & Launch Prep
- **AI Build Effort:** **7–8 focused AI sessions** (~2–3 days active AI execution).
- **Deliverables:** Supabase Auth, Postgres Schema, PDPO Consent & Server-Side Anti-Abuse Quotas (`DRV-024`), RevenueCat IAP + Web Stripe Landing/Checkout (`DRV-025`), 20 Hz Pose Replay Recorder & Scrubber (`DRV-026`), Native Cantonese Eval Set (`DRV-027`), AI Orchestrator Plumbing & Live WS Relay (`DRV-028`), Cantonese Tutor Prompts, `溫柔↔惡師傅` Slider & Jyutping Dict (`DRV-029`), 15s Clip Exporter Encoder (`DRV-030`) + Cantonese Roast Captions (`DRV-031`), Desktop Phone-as-Controller Companion via WebRTC+TURN (`DRV-032`), Sentry & Analytics (`DRV-033`), Legal/PDPO/Store Compliance & App-Size Budget (`DRV-034`), Cross-Device Closed-Beta QA (`DRV-035` / `DRV-036`).
- **External Wall-Clock Gate (Non-AI):** Apple App Store review (1–7 days) & Google Play review (note: new personal Google Play accounts require 14-day closed testing with 12+ testers; organization accounts bypass this).

### Phase 2 (Post-Launch Expansion)
- **Class 3 / 3A Motorcycle ("26"):** Properly split into Part B designated-school flat Figure-8 + emergency stop AND Part C public-slope Figure-8 (敬德街 / 樂活道).
- **More HK Test Centres:** Tin Kwong Rd (天光道 — LGV 2/2A & Moto 3/3A), Chung Yee St (忠義街 — 1A/1 & 2/2A), Shek Yam (石蔭), Wing Hau St (永孝街), So Kon Po (掃桿埔).
- **Commercial Vehicles** (Bus, Minibus, Heavy Goods, Taxi) + **Desktop WebHID Switch Joy-Con** + **B2B HK Driving School Licensing**.
