# Product Requirements Document (PRD)
## Hong Kong 3D Driving License Exam Simulator

**Version:** 2.0 (Post-Audit Revision)  
**Target Market:** Hong Kong (Transport Department / 運輸署 Road Tests — Independent Training Tool, Not Officially Affiliated with TD)  
**Platforms:** Mobile-first (**iOS & Android** via Capacitor) + **Web App** (Desktop / Laptop browser with Phone-as-Controller Companion Mode)  
**Languages:** Bilingual **Hong Kong Cantonese (繁體中文 + 口語粵語語音)** & **English**

---

## 1. Vision & Differentiation

Preparing for a Hong Kong practical driving test is expensive and stressful:
- Private driving lessons cost ~HK$300–400 per 45-minute session; designated schools charge HK$13,000–20,000+.
- Combined test 1-take pass rates sit around ~25–31%, and failing typically incurs a **~5-month waitlist** plus HK$4,000–8,000+ in extra lessons/car rental.
- Existing 3D HK apps (notably **學神上車 / 車牌路試神器** and **apasshk**) already offer mobile 3D route previews for private-car routes, *but users consistently cite lack of tactile control feel, limited Part B closed-course drilling, scripted/static traffic, and no conversational AI coaching*.

**Our Differentiated Value Proposition ("Practice 1,000 Times With Real Feel & Real HK Chaos"):**
1. **Native Haptic Clutch Bite-Point (吊極力子):** Phone vibrates dynamically as you lift the manual clutch into the friction bite zone and shudders before stalling—bridging mobile's #1 realism gap.
2. **Full Part B Maneuver Mastery:** Dedicated high-rep S-park, L-park (including LGV 1m yellow rear box & one-attempt reverse rule), narrow 3-point turn, and steep slope start yard with <0.5s instant retry.
3. **Dynamic Randomized HK Road Chaos Engine:** Fair, stopping-distance-verified urban hazards—darting kids from parked vans, bad red taxis cutting in, double-parked 死車, yellow-box jams, car accidents, and vision-blocking cargo lorries/buses—so learners build real reflexes instead of memorizing static scripts.
4. **Conversational Cantonese AI Tutor (`溫柔師傅 ↔ 惡師傅`):** Adjustable instructor personality delivering voiced post-exam Yellow Sheet debriefs, interactive replay Q&A, targeted weakness drills, and Premium live coaching.
5. **Desktop Big-Screen + Phone-as-Steering-Wheel Companion Mode:** Run full-screen 3D cockpit on your PC/Mac while holding your native phone app as a gyro steering wheel with live clutch haptics.

---

## 2. Phased Vehicle Scope (Using Official TD Class Codes)

### Phase 1 (Launch — Nail Four-Wheel Control First)
| Official TD Code | Hong Kong Vehicle Type | Transmission | Phase 1 Exam Scope |
|---|---|---|---|
| **1A** | Private Car (自動波私家車) — Compact hatchback, sedan, unlockable SUV | Automatic | Part B Yard + Part C Reference Routes (**Happy Valley 跑馬地**, **Pui Ching Rd 培正道**) |
| **1** | Private Car (棍波私家車) | Manual (Clutch + 5-speed) | Part B Yard (incl. clutch bite-point & slope start) + Part C Reference Routes |
| **2 / 2A** | Light Goods Vehicle / Van (輕型貨車 — genericized cab-over van design) | Manual (2) & Auto (2A) | Part B Yard (incl. **LGV 1m rear yellow stopping box**, wider turning arc, cab-over sightlines) + Free Drive / Practice on launch maps *(dedicated LGV Part C centres Tin Kwong Rd & Chung Yee St land first in Phase 2)* |

*(IP/Brand Safeguard: All vehicles, taxis, minibuses, and double-decker buses use original stylized low-poly designs inspired by Hong Kong street silhouettes without third-party trademarks or logos.)*

### Phase 2 (Post-Launch Expansion)
- **Class 3 / 3A — Motorcycle (電單車, local slang "26"):** Properly split to match official TD rules:
  - **Part B (Designated School Competence Test):** Closed-course **flat Figure-8** + emergency stop.
  - **Part C (TD Road Test):** Public-road route including **Slope Figure-8 (斜路打8字)** on real designated slopes (e.g., King Tak St 敬德街 for Tin Kwong Rd; Broadwood Rd 樂活道 for So Kon Po).
- **Additional HK Test Centres:** **Tin Kwong Rd (天光道 — LGV 2/2A & Moto 3/3A)**, **Chung Yee St (忠義街 — Private Car 1A/1 & LGV 2/2A)**, **Shek Yam (石蔭 — Private Car)**, **Wing Hau St (永孝街 — Private Car/LGV)**, **So Kon Po (掃桿埔 — Moto 3/3A)**, **Tsuen Wan / Pak Wan / Sheung On**.
- **Commercial Vehicles:** Medium/Heavy Goods (18/19), Bus (9/10), Public Light Bus (4/5), Taxi (6).

---

## 3. Core Driving Modes

### 3.1 Guided Lessons (教學模式)
- Step-by-step curriculum for Part B maneuvers and Part C street skills.
- Toggleable visual aids: ideal steering arcs, cone & mirror reference markers, clutch bite-point gauge, and **Top-Down / Chase Camera**.
- Real-time instructor hints in Cantonese or English reflecting the user's **Tutor Politeness** slider.

### 3.2 Micro-Drills & 100m Rewind (特訓模式 — "Practice 1,000 Times")
- **<0.5s 1-tap instant retry** on isolated skills (S-park, L-park, 3-point turn, 15%–20% slope start, 死車 overtake, zebra crossing, yellow-box jam).
- **100m Instant Rewind (100米回溯重練):** In Learning/Drill runs on Part C routes, players can rewind 100 meters before any fault to immediately re-run that exact junction or hazard until clean.
- Tracks 20-attempt pass rate and auto-builds a personalized **Weakness Drill Queue** from Mock Exam history.

### 3.3 Strict Mock Exam (模擬路試)
- Replicates real HK Transport Department exam conditions:
  - **Cockpit view locked** (no top-down/chase camera, no road trajectory overlays).
  - **Authentic silent examiner (考官):** Does not chat or coach during the test—issues only crisp turn/stop instructions (*「前面路口轉左」*, *「靠左邊適當位置停車」*, *"Turn right at the next junction"*).
  - Randomized traffic & HK road chaos seeded per run.
  - Supports **Part B Only**, **Part C Only**, or **Combined Test (Part B + Part C)** with authentic **Part-Pass results** (`Combined Pass`, `Part B Passed / Part C Failed`, `Part B Failed / Part C Passed`, or `Full Fail`).
  - Ends with a digital **Yellow Sheet (黃紙 / TD 553-inspired)** breakdown + **voiced AI debrief** (Standard/Premium tiers).

### 3.4 Free Drive (自由駕駛)
- Stress-free sandbox to swap between all unlocked vehicles (hatchback, sedan, SUV, cab-over van; auto & manual) across unlocked HK maps to learn turning circles, mirror blind zones, and clutch/gear behavior.

---

## 4. Authentic Hong Kong Exam Grading ("Yellow Sheet" / 黃紙 Engine)

A **deterministic, zero-latency rule engine** backed by a sourced, HK-instructor-verified **TD 553 Fault Catalog** (`packages/rule-packs/hk-td/catalog.json`) governs every verdict.

### Core TD Grading Logic
- **Minor Mistake (輕微錯誤 / 小剔):** Non-dangerous technical/hesitation fault.
- **Per-Item Escalation (`同一項目`):** Accumulating **3 or more Minor Mistakes on the EXACT SAME Yellow Sheet item ID** (NOT across unrelated items in a broad category) automatically escalates to a **Serious Mistake (Fail)**.
- **Serious Mistake (嚴重錯誤 / 大剔 — Instant Fail):** Any single serious fault fails that test part.
- **Combined Test Part-Pass State:** Passing Part B while failing Part C properly awards **Part B Passed (保留乙部合格)** while failing Part C, matching official TD scoring.

### Key Graded Part B & Part C Rules
1. **Part B Maneuvers:**
   - **One-Attempt Reverse Parking Rule:** S-bay and L-bay reverse maneuvers must be completed in a single continuous reverse attempt (pulling forward to re-adjust triggers a Serious fault).
   - **Bay Clearance (Analytic OBB Check):** Private Car (Class 1/1A) fully inside white bay lines; LGV (Class 2/2A) rear bumper/wheels cleanly inside the **1-meter yellow rear stopping zone**.
   - **Zero Contact:** Touching any cone, kerb, or roadside railing = **Serious**.
   - **Narrow-Road 3-Point Turn (窄路掉頭):** Forward–Reverse–Forward (up to permitted turns) without hitting kerbs/railings, with mandatory blind-spot & traffic checks before each direction change.
   - **Dry Steering (原地扭軚 / 死軚):** Repeated steering while stationary tracked per TD item severity.
   - **Hill Start Rollback:** Rolling backwards **≥ 0.5m** on an incline = **Serious**; minor creep/stall logged per item.
2. **Part C On-Road:**
   - **Observation & Blind Spots (`望鏡 / 擰頭`):** Mandatory Mirror → Signal → Left/Right Blind-Spot check sequence before moving off, changing lanes, overtaking parked cars, turning, or pulling over.
   - **Traffic Controls:** Red/amber light violations, unlawful **double white line (雙白線)** crossing, getting trapped inside a **Yellow Box Junction (黃格)**, ignoring `STOP (停)` / `Give Way (讓)` signs, unauthorized bus-lane entry, speeding or obstructing traffic by crawling.
   - **Hazard Response & Safe Clearance:** Yielding completely at zebra crossings (full stop + handbrake when appropriate), maintaining safe door-zone clearance around parked cars/pedestrians, avoiding collisions/examiner dual-brake intervention (**Instant Serious**).

---

## 5. Dynamic Unexpected Events & HK Road Chaos Engine

Every Part C Mock Exam and Hazard Drill runs a seeded **Scenario Hazard Director** injecting realistic Hong Kong urban chaos—governed by a **Stopping-Distance / Time-to-Collision (TTC) Fairness Solver** so legal, attentive driving always has a survivable reaction window:

| Event Category | Hong Kong Street Scenario | Expected Correct Response | Common Fail Trap |
|---|---|---|---|
| **Sudden Pedestrians / Children** | Children darting out from between parked vans near schools; phone-distracted jaywalkers stepping off kerbs; pedestrians stepping onto zebra crossings | Scan gaps early, reduce speed, brake smoothly to full stop, wait until pedestrian clears | Near-miss/hit (Instant Fail); rolling through active zebra crossing |
| **Aggressive / Bad Red Taxis** | Taxis abruptly cutting into your lane without signaling, braking sharply mid-lane to drop off/pick up passengers, or double-parking near junctions | Maintain 2-second buffer, anticipate brake lights, slow smoothly or execute full Mirror → Signal → Blind-Spot overtake | Rear-ending/tailgating; swerving across lane/double white line without blind-spot check |
| **Double-Parked Cars ("死車")** | Vans, private cars, or taxis blocking active lanes (classic on Hawthorn Rd, Sing Woo Rd, Man Fuk Rd, Chung Hau St) | Slow down, check oncoming gap, execute **Mirror → Signal → Blind-Spot (`擰頭`)** before pulling out AND returning, keep ~1m door-zone clearance | Missing blind-spot check on pull-out or pull-in; passing too close; forcing oncoming traffic to brake |
| **Vision-Blocking Cargo Lorries & Double-Decker Buses** | Oversized lorries and tall double-decker buses driving alongside/ahead, **physically occluding traffic lights, signs, zebra crossings, and oncoming turns** | Hang back instead of tailgating; pause at junctions until sightline clears before committing | Driving blindly through hidden red light or into hidden crossing pedestrian |
| **Traffic Jams & Yellow Box Traps (塞車 / 黃格)** | Stop-and-go congestion across multi-lane junctions (e.g., Waterloo Rd / Argyle St) and steep uphill queues (Blue Pool Rd / Man Fuk Rd) | Hold *before* Yellow Box until exit space is fully open; smooth uphill starts without rollback | Stopping inside Yellow Box (Instant Fail); rolling back ≥ 0.5m on slope |
| **Car Accidents & Roadworks Closures** | Minor collision with hazard flashers + warning triangle or roadworks cones shutting a lane | Spot early, reduce speed, yield to traffic in open lane, merge cleanly with full observation | Late swerve; cutting off adjacent lane; clipping cones |
| **Sudden Minibuses & Side-Alley Merges** | Minibuses pulling out abruptly from kerb stops; cars nosing out from car park exits | Cover brake, watch front wheels of stopped kerbside vehicles, yield smoothly | Late panic brake / failure to anticipate |
| **Weather & Lighting Variants** | HK daytime sun, dusk glare, heavy rainstorm (reduced grip + rain/wiper cues) | Longer braking distance, smoother inputs | Skidding past stop line |

---

## 6. Maps & Visual Direction (Phase 1 Launch)

- **Art Style:** Clean **stylized low-poly 3D** targeting **60 FPS on mid-range iOS & Android** with ultra-readable HK signs, road markings, double white lines, yellow boxes, pedestrian railings, and true real-world slopes.
- **Phase 1 Environments (Verified Official TD Centres):**
  1. **Shared Part B Maneuver Yard (乙部考場):** S-bay, L-bay (with LGV 1m yellow rear box), narrow 3-point turn lane with kerbs/railings, and 15% slope start ramp.
  2. **Happy Valley Driving Test Centre (跑馬地荷塘道15號 — HK Island, Private Car 1A/1):** Reference route loops covering Hawthorn Rd (narrow sloped dead-car gauntlet), Sing Woo Rd (dense commercial street), Blue Pool Rd (notorious ~17%–20% slopes & zebra crossings), Holly Rd / Yik Yam St / Shan Kwong Rd / Wong Nai Chung Rd.
  3. **Pui Ching Road Driving Test Centre (培正道19號 — Kowloon, Private Car 1A/1):** Reference route loops covering Man Fuk Rd / Man Wan Rd (~14% steep slopes), Sheung Shing St / Shek Ku St / Perth St, Chung Hau St / Chung Man St (residential schools & dead cars), and Princess Margaret Rd / Argyle St / Waterloo Rd (high-speed multi-lane merges & Yellow Box traps).
- *(All Part C routes are explicitly labeled **Reference Routes** since TD examiners choose exact routes on test day.)*

---

## 7. Controls, Immersion & Desktop Companion Mode

### 7.1 Mobile Touchscreen Controls (Primary)
- **Steering:** Customizable HUD — draggable **Virtual Steering Wheel** (default), optional **Gyroscope Tilt** (with recalibrate button), or **Left/Right Buttons**.
- **Pedals & Stalks:** Progressive throttle/brake pedals, handbrake, turn-signal stalk, hazard lights, horn.
- **Camera & Observation (`望鏡 / 擰頭`):** Live Rearview + Left/Right wing mirrors (Right-Hand Drive layout) + thumb-reachable `◀ 擰左` / `擰右 ▶` blind-spot glance buttons (and center-screen swipe).
- **Manual Clutch + Native Haptic Bite-Point (`吊極力子`):** Progressive clutch slider + Sequential/H-gate shifter; native iOS (`Core Haptics`) & Android (`VibrationEffect` with tiered fallbacks) vibrate progressively in the bite zone and shudder before stalling.

### 7.2 Desktop Web & Phone-as-Controller Companion Mode
- **Desktop Web:** Keyboard (smooth steer assist + Q/E blind-spot checks + Z/X signals + clutch/gears) + standard **Gamepad API** (controllers / USB wheels).
- **Phone-as-Controller Companion Mode (Play on PC / Laptop Monitor):**
  - Open the simulator in a **Desktop/Laptop browser**, scan a QR code with our **native mobile app** (native app required for iOS haptics since iOS Safari lacks the Vibration API), and connect via low-latency **WebRTC DataChannel** (with TURN fallback).
  - Hold phone horizontally like a steering wheel (gyro steering with vibration filtering) while thumbs run pedals, **haptic clutch slider**, signals, and blind-spot glances—and feel clutch bite vibration right in your hands while watching the big monitor!
- *(Deferred Post-Launch: Smart TV browsers — due to poor WebGL/WASM performance & lack of tvOS browser — and Desktop Chrome/Edge WebHID Switch Joy-Con support.)*

---

## 8. AI Agent Examiner & Bilingual HK Cantonese Tutor

- **Languages:** Native **Hong Kong Cantonese (`繁體中文` + spoken `口語`)** and **English**, switchable anytime.
- **Tutor Politeness / Persona Slider (0–100):**
  - **0–25 — 溫柔師傅 (Polite Tutor):** Calm, encouraging step-by-step guidance.
  - **50 — 專業導師 (Neutral Instructor):** Crisp, exam-focused feedback.
  - **75–100 — 惡師傅 / 串嘴師傅 (Strict HK Instructor):** Authentic witty HK driving-school toughness without profanity, slurs, or abusive personal attacks.
- **Tiered AI Features:**
  - **Free Tier:** Deterministic Yellow Sheet report + **1 free sample voiced AI debrief** on first Mock Exam.
  - **Standard Tier:** Unlimited **Voiced Post-Drive AI Debriefs** synced to 3D replay highlights + text Q&A + auto-generated weakness drills.
  - **Premium Tier:** Adds **Event-Triggered Live AI Voice Instructor** during Guided Lessons & Micro-Drills (capped at **60–90 active live voice min/mo** with optional top-ups to protect gross margins).
- **Legal & Privacy Disclaimers:** Explicit non-affiliation with HK Transport Department, no pass guarantee, and clear PDPO + Apple/Google privacy disclosure when sending telemetry/voice to third-party AI APIs.
