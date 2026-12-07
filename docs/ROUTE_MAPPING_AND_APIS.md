# Authentic Hong Kong Road Mapping, Centre Matrix & API Sourcing Guide

**Version:** 2.0 (Post-Audit Revision — Verified TD Centre Matrix & Legal Licensing Compliance)

---

## 1. Verified HK Transport Department Centre × Vehicle-Class Matrix

> **Important Ground Truth:** Official Hong Kong driving test centres are **class-specific** (e.g., Tin Kwong Rd is an LGV/Motorcycle centre, *not* a Private Car centre), and **examiners choose exact test paths on exam day**—all route loops below are therefore labeled **Reference Routes** rather than "official fixed routes."

| Test Centre | Address | Official TD Classes | Phase | Notes |
|---|---|---|---|---|
| **Happy Valley (跑馬地)** | 15 Hawthorn Rd, HK Island | **Private Car (1A / 1)** | **Phase 1 Launch** | Sole public HK Island private-car centre; steep slopes (up to ~17–20%), narrow dead-car streets |
| **Pui Ching Road (培正道)** | 19 Pui Ching Rd, Ho Man Tin, Kowloon | **Private Car (1A / 1)** | **Phase 1 Launch** | Major Kowloon private-car centre; ~14% Man Fuk Rd slope, busy Argyle/Waterloo Yellow Boxes |
| **Shared Part B Yard (乙部考場)** | Dedicated training/exam yard | **1A / 1 Private Car** & **2 / 2A LGV** | **Phase 1 (M0)** | S-bay, L-bay (+ 1.0m LGV yellow rear zone), narrow 3-pt turn, 15% slope start |
| **Chung Yee Street (忠義街)** | Ho Man Tin, Kowloon | **Private Car (1A / 1)** & **LGV (2 / 2A)** | Phase 2 | First expansion adding Kowloon LGV + Private Car overlap |
| **Tin Kwong Road (天光道)** | 11 Tin Kwong Rd, Kowloon | **LGV (2 / 2A)** & **Motorcycle (3 / 3A)** | Phase 2 | Core LGV Part C centre + Motorcycle Part C Slope Figure-8 (敬德街) |
| **Shek Yam (石蔭)** / **Wing Hau St (永孝街)** | New Territories | **Private Car (1A / 1)** / **LGV (2 / 2A)** | Phase 2 | NT public centres |
| **So Kon Po (掃桿埔)** | HK Island | **Motorcycle (3 / 3A)** | Phase 2 | HK Island Moto Part C Slope Figure-8 (樂活道) |
| **Pak Wan / Tsuen Wan / Sheung On** | Kowloon / NT / HK | Various TD classes | Phase 2+ | Future expansion packs |

*(Note: Verify latest active TD centre schedules against `td.gov.hk` before shipping each map pack. All LGV 2/2A vehicles are fully drivable in Phase 1's Part B Yard + Free Drive, with dedicated official LGV Part C centres arriving first in Phase 2.)*

---

## 2. Phase 1 Launch Reference Routes & YouTube Walkthrough Index

### 2.1 Happy Valley Driving Test Centre (跑馬地荷塘道15號 — Private Car 1A/1)
- **Start / Return Spine:** **Hawthorn Rd (荷塘道)** — narrow sloped residential street directly outside the test gate packed with parked dead cars (`死車`), forcing immediate Mirror → Signal → Blind-Spot pull-outs and oncoming-traffic yields.
- **Reference Route Loops (Data-Driven & Swappable — Sources vary slightly by instructor):**
  1. **Blue Pool Rd Slope Loop (藍塘道線):** Hawthorn Rd → Sing Woo Rd (成和道) → **Blue Pool Rd (藍塘道)** (notorious **~17%–20% gradients**, uphill stops/starts, zebra crossings) → Wong Nai Chung Rd (黃泥涌道) / Shan Kwong Rd (山光道) return.
  2. **Sing Woo / Holly / Yik Yam Loop (成和道 / 冬青道 / 奕蔭街線):** Dense commercial street with shopfront unloading vans, sudden red taxi stops, jaywalkers, and Yellow Box junctions.
  3. **Morrison Hill / Leighton / Cotton Path Extended Variant:** Longer traffic-light and multi-lane urban variant noted by secondary route guides.
- **YouTube Walkthrough Search Terms:** `跑馬地 考試路線 荷塘道 藍塘道線`, `跑馬地 成和道 冬青道 奕蔭街 考車`, `陳師父 跑馬地 考車`, `黃葉明師傅 跑馬地`.

### 2.2 Pui Ching Road Driving Test Centre (培正道19號 — Private Car 1A/1)
- **Start / Return Spine:** **Pui Ching Rd (培正道)** / **Man Fuk Rd (文福道)** / **Man Wan Rd (文運道)** — steep **~14% slopes**, school drop-off traffic, and tight gate exit timing.
- **Reference Route Loops (Data-Driven & Swappable):**
  1. **Sheung Shing / Shek Ku / Argyle–Waterloo Loop (常盛街 / 石鼓街 / 亞皆老街 / 窩打老道線):** Pui Ching Rd → Sheung Shing St → Shek Ku St → Perth St (巴富街) → Princess Margaret Rd (公主道) → Argyle St (亞皆老街) → Waterloo Rd (窩打老道) → Pui Ching Rd / Man Fuk Rd return. *Traps:* Fast multi-lane merges, underpass **Yellow Box junctions**, early lane selection returning to Pui Ching Rd.
  2. **Sheung Hing / Chung Hau / Chung Man Inner-Hill Loop (常興街 / 忠孝街 / 忠民街線):** Pui Ching Rd → Sheung Hing St → Princess Margaret Rd → Chung Man St → Chung Hau St → Fat Kwong St (佛光街) → Pui Ching Rd / Man Fuk Rd. *Traps:* Residential estate schools, frequent double-parked cars, blind curves, pedestrian refuge islands.
  3. **Sheung Shing / Tin Kwong Hybrid Loop:** Connects via Sheung Shing St (zebra crossing & two-lanes-to-one merge) back through Argyle St / Waterloo Rd.
- **YouTube Walkthrough Search Terms:** `培正道 考車路線 2025`, `培正道 實戰 忠孝街 文福道`, `培正道 亞皆老街 窩打老道 黃格`, `Fai Sir 培正道 一Take Pass`.

---

## 3. Spatial Data Pipeline & Legal Licensing Compliance

### 3.1 Why We Do NOT Scrape or Trace Google Maps APIs
- **Google Maps Platform ToS §3.2.3** explicitly prohibits caching, pre-fetching, scraping, tracing roadways, or extracting 3D meshes / Street View imagery into standalone game assets.
- Using YouTube POV videos and manual field surveys strictly as *human reference* (authoring our own independent road parameters, markings, and hazard zones) avoids ToS violations cleanly.

### 3.2 Free Open Spatial Data & Exact License Obligations

| Source | Format & License | Legal Compliance Requirements | Practical Caveat (Audit Verified) |
|---|---|---|---|
| **HK Lands Dept CSDI / `DATA.GOV.HK` (`3D-BIT00` + DTM)** | Commercial use **FREE**; `3D-BIT00` ships in **`3ds / FBX / VRML / Max`** (requires offline Blender/CLI conversion to Draco `.glb`!) | Mandatory attribution to **HK Lands Department / CSDI Portal** inside app; **legal review required for CSDI indemnity clause** before commercial launch | Download only the specific map grid tiles covering Happy Valley & Pui Ching Rd (not territory-wide bulk); validate DTM gradients against known **14%, 17%, 20%** slopes |
| **OpenStreetMap (`Overpass API`)** | **ODbL** (Share-Alike on derivative databases!) | If a shipped `RouteGraph.json` is generated from OSM, that database must be shared under **ODbL** + OSM attribution | **Critical:** OSM lacks exact HK lane markings, double white lines, yellow box footprints, and traffic signal phase timings—those MUST be manually authored from survey / reference video! **Recommended:** Author our semantic `RouteGraph.json` cleanly from HK CSDI road geometry + manual survey to keep proprietary game data free of ODbL share-alike obligations (or explicitly open-source `RouteGraph.json` under ODbL). |
| **Mapillary** | **CC BY-SA 4.0** (Share-Alike) | Attribution + share-alike if bundling derivative imagery | Use strictly for human sign/marking verification during authoring (do not ship Mapillary imagery in app). |

---

## 4. Paid APIs & Services Worth Paying For (Verified Pricing)

| Service | Purpose | Verified / Realistic Pricing | When Needed |
|---|---|---|---|
| **Anthropic Claude API** | Colloquial HK Cantonese (`口語`) & `溫柔 ↔ 惡師傅` AI tutor | **Sonnet 5.5:** ~$2 / $10 per 1M in/out tokens (~$0.0056/debrief); **Haiku 5.5:** lower cost for fast live cues | **Milestone 2** |
| **MiniMax Speech API** | Expressive HK Cantonese TTS (`language_boost: "Chinese,Yue"`, inline Jyutping + `pronunciation_dict`) | **`speech-2.8-hd`:** **$100 / 1M chars** (~$0.03 per 300-char debrief); **`speech-2.8-turbo`:** **$60 / 1M chars** (use for Premium Live Voice!) | **Milestone 2** |
| **Local HK Voice Actor *(Recommended for Static Examiner Cues)*** | ~40 crisp examiner turn commands (*「前面路口轉左」*, *「停車」*) | **~$150–300 one-time buyout** (avoids MiniMax/Azure redistribution & caching ToS ambiguity AND guarantees 100% authentic HK考官 tone!) | **Milestone 1 / 2** |
| **Supabase Pro** | Auth, Postgres DB, Storage (pose replays), Edge Functions, Realtime signaling | Free in dev; **$25/mo** prod | **Milestone 2** |
| **TURN Server (Cloudflare Calls / Metered)** | Reliable Phone-as-Controller WebRTC traversal behind NAT / AP isolation | Free tier in dev; ~$5–15/mo prod | **Milestone 2** |
| **RevenueCat** | Unified iOS App Store, Google Play & Web Stripe entitlements | Free until $2.5k MTR; **1%** above $2.5k MTR | **Milestone 2** |
| **Apple Developer + Google Play** | Store publishing | **$99/yr** (Apple) + **$25 one-time** (Google) | **Pre-Launch** |
| **Optional Low-Poly Generic Vehicle Shells** | Stylized `.glb` silhouettes (Hatchback, Sedan, SUV, Cab-Over Van, HK-style Taxi/Bus/Minibus without third-party trademarks) | $0 in M0 (procedural Three.js); optional $50–200 one-time polish in M1 | **Optional M1** |

**M0 Paid API Spend Required:** **$0** — all of Milestone 0 runs completely locally with zero paid API keys required!
