# SmartBin OS

**Real-Time San Francisco Waste AI Vision, ChatGPT LIVE WebRTC Voice, Traffic Light Fine Alerts & Behavioral Pulse Platform**

[![License: MIT](https://img.shields.io/badge/License-MIT-0F766E.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-1D4ED8.svg)](tsconfig.base.json)
[![React + Vite](https://img.shields.io/badge/Frontend-React%2019%20%2B%20Vite-2563EB.svg)](apps/web)
[![Base44 Serverless](https://img.shields.io/badge/Backend-Base44%20Deno%20Functions-15803D.svg)](base44)
[![ChatGPT LIVE WebRTC](https://img.shields.io/badge/Voice-ChatGPT%20LIVE%20WebRTC-DC2626.svg)](apps/web/src/assistant/useLiveVoiceConversation.ts)
[![WCAG 2.2 AA](https://img.shields.io/badge/Accessibility-WCAG%202.2%20AA-7C3AED.svg)](apps/web/src/styles/smartbin-calm.css)
[![Tests](https://img.shields.io/badge/Unit%20Tests-33%2F33%20Passing-059669.svg)](apps/web/test)

---

## Live Demo & Production App

- **Demo Video:** [Watch SmartBin OS Live Demo on YouTube](https://youtu.be/-VuIZ_ORo8Q)
- **Live Base44 App:** [https://data.controlnautas.com](https://data.controlnautas.com) ([Base44 Preview](https://smart-bin-5e182162.base44.app))

[![SmartBin OS Demo Video](https://img.youtube.com/vi/-VuIZ_ORo8Q/hqdefault.jpg)](https://youtu.be/-VuIZ_ORo8Q)

---

## Why SmartBin OS Exists (San Francisco Ordinance & ROI)

In San Francisco Rate Year 2025, automated truck cameras flagged **10,700 contamination events**, yet only **286 violation letters** were mailed — and those went to billing contacts rather than the person standing at the bin. Crossing municipal contamination limits triggers real commercial exposure:

- **Green Compost (>5% contamination)** and **Blue Recycling (>10% contamination)** / **Black Trash (>25% mandatory sorting failure)** risk **up to $1,000/day ($30,000/month)** in San Francisco ordinance penalties, **24 months of mandatory Zero Waste Facilitator (ZWF) oversight**, and **Recology rate surcharges (+12.24%)**.
- SmartBin closes the feedback loop at **second 0** right in front of the bin: instant AI vision, visceral red/green pulsing visual borders on the camera viewfinder, proactive ChatGPT LIVE WebRTC voice coaching, deterministic San Francisco municipal rules with strict non-SF geographic abstention, and continuous habit formation via **SmartBin Pulse**.

---

## System Architecture

```mermaid
flowchart TB
  subgraph Client["SmartBin Calm OS · React 19 + TypeScript Web & Mobile App (apps/web)"]
    direction TB
    Cam["Live Camera Hero & Pulsing Verdict Border HUD (🔴/🟡/🟢)\nAI Frame Capture · Auto-Fill · On-Frame Rescue CTA"]
    Signal["Interactive Traffic Light & Animated Hand Celebration (👍 / 👌)\nSF Ordinance Penalty Callouts ($1,000/day · $30,000/mo · 24m ZWF) + Web Audio"]
    Voice["Proactive ChatGPT LIVE WebRTC Assistant\nFresh Frame on Start · 5s Continuous Watch · EN/ES Voice & TTS"]
    Pulse["SmartBin Pulse & Rewards\nBinHealthRing (0–100) · SF ROI Shield · Block League · Quests · Skins Shop"]
    Shell["Calm OS Shell & Global Nav Stack\nWorker Day Mode / Supervisor Midnight Night Mode · Back (←) / Home (⌂) · GPS Auto-Site"]
  end

  subgraph Domain["Shared Contracts, Pure Domain & Deterministic SF Rules (packages/* -> base44/shared)"]
    direction TB
    Contracts["@veriwaste/contracts\nRBAC Scopes · DTOs · Error Codes (VW_INSUFFICIENT_COINS, etc.)"]
    GamifyDomain["@veriwaste/domain\nDual Economy (XP Lv1–10 + EcoCoins) · Anti-Gaming Caps · Streak Shield · BinHealth Engine"]
    Rules["Deterministic SF Ruleset (sf-2026-12-05-v2)\n7 Verified SF Items · WHY Explanations · Non-SF City Abstention"]
  end

  subgraph Backend["Base44 Serverless Runtime (base44/ · App 6b1481aa4d8b5efc5e182162)"]
    direction TB
    FnOps["vw-ops-agents\nanalyze_camera_frame · create_live_voice_session · resolve_location_context · ask_assistant_llm/tts"]
    FnGam["vw-gamification\nget_pulse_summary · record_verified_action · claim_quests · purchase_shop_item · equip_cosmetic"]
    FnCore["vw-auth-health · vw-uploads · vw-evidence · vw-rsco-deposits\nTenant & Site RBAC · Signed Media URLs · Photo Confirmation -> Auto Pulse XP Hooks"]
    Entities["10 RLS-Enforced Base44 Entities\nSite · BinPhotoEvidence · CorrectiveAction · GamificationProfile · Append-Only GamificationEventLedger"]
    Gateway["Base44 AI Gateway\ngpt_live_1 Voice · gpt_6_luna Agent · Multimodal Vision · Neural TTS"]
  end

  Client --> Domain
  Client --> Backend
  FnOps --> Gateway
  FnOps --> Entities
  FnGam --> Entities
  FnCore --> Entities
  Domain -. "sync-shared.mjs (58 files, 0 drift)" .-> Backend
```

---

## Core Capabilities

| Module | What It Delivers | Key Implementation |
| --- | --- | --- |
| **Live Camera Pulsing Border HUD** | Instant glowing red/green/amber border around live video & frozen photo with pinned bottom verdict HUD and 1-tap `I moved it (+35 XP)` rescue button — zero scrolling required | [SmartBinCaptureView.tsx](apps/web/src/views/SmartBinCaptureView.tsx), [smartbin-calm.css](apps/web/src/styles/smartbin-calm.css) |
| **Interactive Traffic Light & 👍/👌 Celebration** | 3-lamp Traffic Light (`STOP` / `CHECK` / `ALL GOOD`), stream-aware SF penalty exposure (`>5%` / `>10%` / `>25%`), interactive green `👍 / 👌 OK! 100%` high-five medallion, and Web Audio cues | [SortingVerdictSignal.tsx](apps/web/src/components/SortingVerdictSignal.tsx), [verdictSound.ts](apps/web/src/utils/verdictSound.ts) |
| **Proactive Camera ↔ ChatGPT LIVE Bridge** | Auto-captures fresh camera frame on LIVE session start, continuously watches every 5s (`LIVE Vision Linked · Watching`), speaks proactive alerts & explanations (`gpt_live_1` + `gpt_6_luna`), and supports EN/ES voice | [useLiveVoiceConversation.ts](apps/web/src/assistant/useLiveVoiceConversation.ts), [vw-ops-agents](base44/functions/vw-ops-agents/handler.ts) |
| **SmartBin Pulse & Virtual Shop** | Oura-style `BinHealthRing`, SF Audit Shield ROI, monotonic XP (Lv 1–10) + spendable EcoCoins, anti-gaming server ledger, Streak Shields, Daily/Block Quests, Block League, and live `[data-skin]` themes | [SmartBinPulseView.tsx](apps/web/src/views/SmartBinPulseView.tsx), [vw-gamification](base44/functions/vw-gamification/handler.ts), [gamification.ts](packages/domain/src/gamification.ts) |
| **Worker Day / Supervisor Night & Global Nav** | Clean Worker warm Day Mode vs. Supervisor Midnight Navy-Indigo Night Mode (`data-env`), persistent `← Back` & `⌂ Main Menu` history stack (`popstate`), GPS site auto-selection, and mobile-first responsive grids | [App.tsx](apps/web/src/App.tsx), [TopBar.tsx](apps/web/src/components/TopBar.tsx), [SidebarNav.tsx](apps/web/src/components/SidebarNav.tsx) |

---

## Workspace Structure

```text
.
├── apps/
│   └── web/                  # SmartBin Calm OS React 19 + Vite frontend & Vitest UI suites
├── base44/
│   ├── entities/             # 10 JSONC schemas with declarative Base44 RLS rules
│   ├── functions/            # 6 Deno TypeScript serverless functions (vw-auth-health, vw-uploads, vw-evidence, vw-rsco-deposits, vw-ops-agents, vw-gamification)
│   ├── shared/               # Synced runtime contracts, domain engines & SF rules (verified zero-drift)
│   ├── scripts/              # sync-shared.mjs, seed-smartbin.mjs, verify-smartbin-backend.mjs
│   └── test/                 # Handler integration tests (Vitest + mock Base44 SDK harness)
├── packages/
│   ├── contracts/            # Shared RBAC roles, error catalog, API & gamification DTOs
│   ├── domain/               # Pure gamification economy, BinHealth & municipal rule engines
│   └── ...                   # Rules, factory & VeriWaste OS workspace packages
├── docs/                     # Architecture & product specifications
├── LICENSE                   # MIT License
└── README.md
```

---

## Verification & Deployment (CLI Quickstart)

```bash
# 1. Verify shared module parity (58 files across packages/* -> base44/shared)
node base44/scripts/sync-shared.mjs --check

# 2. Build packages & web app + TypeScript check
npx --yes pnpm@10.34.9 --filter @veriwaste/contracts --filter @veriwaste/domain --filter @veriwaste/web build
npx --yes pnpm@10.34.9 --filter @veriwaste/web typecheck

# 3. Deno typecheck across all 6 Base44 serverless functions
../node_modules/.bin/deno check --no-config base44/functions/*/entry.ts base44/functions/*/handler.ts

# 4. Run backend handler & frontend Vitest suites (33/33 tests)
npx --no vitest run --root base44
npx --yes pnpm@10.34.9 --filter @veriwaste/web test

# 5. Deploy full stack (entities, functions & Vite bundle) to Base44 and verify live
npx --no base44 deploy --build -y
node base44/scripts/verify-smartbin-backend.mjs
```

---

## License

Released under the [MIT License](LICENSE).
