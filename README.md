<div align="center">

<img src="docs/assets/smartbin-logo.svg" alt="SmartBin OS Logo" width="76" height="76" />

# SmartBin OS

**Real-time San Francisco waste AI vision, ChatGPT LIVE WebRTC voice, pulsing fine-risk alerts, and behavioral gamification — powered by Base44.**

<p align="center">
  <a href="https://data.controlnautas.com"><img src="https://img.shields.io/badge/Live_App-data.controlnautas.com-059669?style=flat-square&logo=googlechrome&logoColor=white" alt="Live App" /></a>
  <a href="https://youtu.be/-VuIZ_ORo8Q"><img src="https://img.shields.io/badge/Demo-Watch_HD_on_YouTube-DC2626?style=flat-square&logo=youtube&logoColor=white" alt="Watch on YouTube" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-0F766E?style=flat-square" alt="MIT License" /></a>
  <a href="#verification--ci-checks"><img src="https://img.shields.io/badge/Tests-33%2F33_Passing-15803D?style=flat-square&logo=vitest&logoColor=white" alt="33/33 Tests Passing" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Backend-Base44_Deno-111827?style=flat-square&logo=deno&logoColor=white" alt="Base44 Deno" />
  <img src="https://img.shields.io/badge/Frontend-React_19_%2B_Vite-2563EB?style=flat-square&logo=react&logoColor=white" alt="React 19 + Vite" />
  <img src="https://img.shields.io/badge/Language-TypeScript_5.7-1D4ED8?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.7" />
  <img src="https://img.shields.io/badge/Voice-ChatGPT_LIVE_WebRTC-B91C1C?style=flat-square&logo=openai&logoColor=white" alt="ChatGPT LIVE WebRTC" />
  <img src="https://img.shields.io/badge/Accessibility-WCAG_2.2_AA-7C3AED?style=flat-square" alt="WCAG 2.2 AA" />
</p>

<p align="center">
  <a href="https://data.controlnautas.com">Live App</a> ·
  <a href="https://youtu.be/-VuIZ_ORo8Q">YouTube Demo (HD)</a> ·
  <a href="#-why-smartbin-os">Why SmartBin</a> ·
  <a href="#-product-tour">Product Tour</a> ·
  <a href="#-architecture">Architecture</a> ·
  <a href="#-quick-start">Quick Start</a> ·
  <a href="#-license">License</a>
</p>

</div>

https://github.com/user-attachments/assets/e01fb282-177e-4bd4-9976-939dad5424b7

---

## 🎯 Why SmartBin OS

In San Francisco Rate Year 2025, Recology truck cameras flagged **10,700 contamination events**, yet only **286 violation letters** were issued — mailed to billing departments instead of the person standing at the bin. **97% of mistakes never receive bin-side feedback.**

<div align="center">

| Contamination Audit Thresholds | Commercial Penalty Exposure | SmartBin Second-0 Intervention |
| :---: | :---: | :---: |
| **>5%** Compost · **>10%** Recycling · **>25%** Trash | **Up to $1,000/day** (`$30,000/mo`) + **24 mo ZWF** | **🔴→🟢 Pulsing Camera Border + ChatGPT LIVE + Pulse XP** |

</div>

---

## 📸 Product Tour

<div align="center">

| 🔴 Instant Fine Alert (`$1,000/day`) | 🟢 1-Tap Rescue → Green Celebration |
| :---: | :---: |
| <img src="docs/assets/camera-red-hud.png" alt="Live Camera Red Pulsing Border and Fine Alert HUD" width="240" /> | <img src="docs/assets/camera-green-hud.png" alt="Live Camera Green Pulsing Border and Top XP Toast" width="240" /> |
| *Glowing 5 px crimson frame + on-screen **I moved it (+35 XP)** rescue button* | *Instant flip to glowing emerald frame + **👍 OK!** celebration & top toast* |

| 🔥 SmartBin Pulse · Oura-Style Health Ring | 🌙 Supervisor Midnight Night Mode |
| :---: | :---: |
| <img src="docs/assets/pulse-dashboard.png" alt="SmartBin Pulse Bin Health Ring and SF ROI Shield" width="420" /> | <img src="docs/assets/supervisor-night.png" alt="Supervisor Midnight Navy-Indigo Night Mode" width="420" /> |
| *BinHealth 0–100, SF Audit Shield ROI, Block League & Shop* | *High-contrast navy-indigo Supervisor UI (`data-env="supervisor"`)* |

</div>

---

## 🏗 Architecture

```mermaid
flowchart TB
  classDef client fill:#ECFDF5,stroke:#059669,color:#064E3B,stroke-width:1.5px
  classDef domain fill:#EFF6FF,stroke:#2563EB,color:#1E3A8A,stroke-width:1.5px
  classDef backend fill:#F5F3FF,stroke:#7C3AED,color:#4C1D95,stroke-width:1.5px

  subgraph C["Client · SmartBin Calm OS (apps/web)"]
    direction LR
    C1["📷 Pulsing Camera HUD\n🔴 / 🟡 / 🟢 + Rescue CTA"]:::client
    C2["🎙️ ChatGPT LIVE WebRTC\nAuto Frame + 5s Watch"]:::client
    C3["🔥 SmartBin Pulse\nRing · League · Skins"]:::client
    C4["🧭 Day/Night & Nav\nBack ← · Home ⌂ · GPS"]:::client
  end

  subgraph D["Shared Contracts & Rules (packages/* → base44/shared)"]
    direction LR
    D1["@veriwaste/contracts\nRBAC & Typed DTOs"]:::domain
    D2["@veriwaste/domain\nDual Economy & Caps"]:::domain
    D3["SF Ruleset v2\n7 Items + Abstention"]:::domain
  end

  subgraph B["Base44 Serverless Runtime (App 6b1481aa4d8b5efc5e182162)"]
    direction LR
    B1["vw-ops-agents\nVision · Voice · GPS · TTS"]:::backend
    B2["vw-gamification\nPulse · Quests · Shop"]:::backend
    B3["Core Functions (×4)\nAuth · Media · Evidence"]:::backend
    B4["10 RLS Entities &\nBase44 AI Gateway"]:::backend
  end

  C --> D
  C --> B
  B1 --> B4
  B2 --> B4
  B3 --> B4
```

---

## ✨ Core Capabilities

| Capability | Highlights | Source |
| :--- | :--- | :--- |
| **Live Camera Pulsing Border HUD** | 5 px pulsing red/green/amber borders around `<video>` & frozen captures with zero-scroll HUD CTA | [`SmartBinCaptureView.tsx`](apps/web/src/views/SmartBinCaptureView.tsx), [`smartbin-calm.css`](apps/web/src/styles/smartbin-calm.css) |
| **Interactive Traffic Light & 👍/👌** | Stream-specific SF penalty box (`>5%` / `>10%` / `>25%`), `👍 ↔ 👌` high-five medallion & Web Audio tones | [`SortingVerdictSignal.tsx`](apps/web/src/components/SortingVerdictSignal.tsx), [`verdictSound.ts`](apps/web/src/utils/verdictSound.ts) |
| **Proactive Camera ↔ ChatGPT LIVE** | Captures fresh frame on WebRTC connect, watches every 5s, speaks EN/ES alerts & explains *why* rules apply | [`useLiveVoiceConversation.ts`](apps/web/src/assistant/useLiveVoiceConversation.ts), [`vw-ops-agents`](base44/functions/vw-ops-agents/handler.ts) |
| **SmartBin Pulse & Virtual Shop** | Oura-style `BinHealthRing`, monotonic XP + spendable EcoCoins, append-only ledger & Calm OS `[data-skin]` skins | [`SmartBinPulseView.tsx`](apps/web/src/views/SmartBinPulseView.tsx), [`vw-gamification`](base44/functions/vw-gamification/handler.ts) |
| **Worker Day / Supervisor Night & Nav** | Warm Day Mode for field workers, Midnight Indigo Night Mode for supervisors, global Back (`←`) / Home (`⌂`) | [`App.tsx`](apps/web/src/App.tsx), [`TopBar.tsx`](apps/web/src/components/TopBar.tsx), [`SidebarNav.tsx`](apps/web/src/components/SidebarNav.tsx) |

---

## ⚡ Quick Start

### Local Verification & Testing

```bash
# 1. Verify shared module parity (58 synced files, 0 drift)
node base44/scripts/sync-shared.mjs --check

# 2. Build packages & inject Base44 App ID into web bundle
npx --yes pnpm@10.34.9 --filter @veriwaste/contracts --filter @veriwaste/domain build
npx --no base44 build

# 3. TypeScript & Deno typechecks (frontend + all 6 serverless functions)
npx --yes pnpm@10.34.9 --filter @veriwaste/web typecheck
../node_modules/.bin/deno check --no-config base44/functions/*/handler.ts

# 4. Run backend handler & frontend Vitest suites (33/33 tests)
npx --no vitest run --root base44
npx --yes pnpm@10.34.9 --filter @veriwaste/web test
```

### Deploy to Base44 & Verify Live

```bash
npx --no base44 deploy --build -y
node base44/scripts/verify-smartbin-backend.mjs
```

---

## ✅ Verification & CI Checks

| Suite | Scope Verified | Status |
| :--- | :--- | :---: |
| **`ci/shared-parity-and-deno`** | `sync-shared.mjs --check` (58 files) + `deno check` on 6 functions | ✅ Passed |
| **`ci/build-and-typecheck`** | `contracts`, `domain`, `base44 build` & `tsc --noEmit` | ✅ Passed |
| **`ci/unit-tests`** | `vitest` **33/33** (4/4 Base44 handlers + 29/29 Web UI/domain) | ✅ Passed |
| **`ci/base44-live-backend`** | Live Base44 E2E (`vw-gamification` + `gpt_live_1` WebRTC probe) | ✅ Passed |
| **`ci/playwright-e2e`** | Desktop `1280x800` & Mobile `390x844` / `360x780` (0 errors, 0 overlap) | ✅ Passed |

---

<details>
<summary><strong>📁 Workspace Layout &amp; Base44 Serverless Modules</strong></summary>

```text
smartbin/
├── apps/web/               # SmartBin Calm OS React 19 + Vite UI & Vitest suites
├── base44/
│   ├── entities/           # 10 JSONC schemas with declarative Base44 RLS rules
│   ├── functions/          # vw-auth-health, vw-uploads, vw-evidence, vw-rsco-deposits, vw-ops-agents, vw-gamification
│   ├── shared/             # Synced contracts, domain engines & SF ruleset
│   ├── scripts/            # sync-shared.mjs, seed-smartbin.mjs, verify-smartbin-backend.mjs
│   └── test/               # Handler integration tests (Vitest + Base44 mock client)
├── packages/
│   ├── contracts/          # RBAC roles, error codes, API & gamification DTOs
│   └── domain/             # Pure gamification economy, BinHealth & municipal logic
├── docs/assets/            # Brand mark & verified product screenshots
└── LICENSE                 # MIT License
```

</details>

---

## 🤝 Contributing

Contributions are welcome. Fork the repo, create a branch (`git checkout -b feat/my-change`), run `sync-shared.mjs --check` + Vitest, and open a Pull Request against `main`.

---

## 📄 License

Distributed under the **[MIT License](LICENSE)**.

<div align="center">
  <br />
  <sub>Built for San Francisco Zero Waste · <a href="https://data.controlnautas.com">data.controlnautas.com</a> · <a href="https://youtu.be/-VuIZ_ORo8Q">YouTube Demo</a></sub>
</div>
