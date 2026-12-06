<div align="center">

  <a href="https://youtu.be/-VuIZ_ORo8Q">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/smartbin-hero-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="docs/assets/smartbin-hero-light.svg" />
      <img alt="SmartBin OS Banner" src="docs/assets/smartbin-hero-light.svg" width="100%" />
    </picture>
  </a>

  <h3 align="center">Teach the bin in real time — zero-scroll AI camera alerts, ChatGPT LIVE voice &amp; behavioral Pulse.</h3>

  <p align="center">
    <a href="https://github.com/armando-token/smartbin/releases"><img src="https://img.shields.io/github/v/release/armando-token/smartbin?style=flat-square&color=059669" alt="Release" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/armando-token/smartbin?style=flat-square&color=0F766E" alt="MIT License" /></a>
    <a href="https://github.com/armando-token/smartbin/commits/main"><img src="https://img.shields.io/github/last-commit/armando-token/smartbin?style=flat-square&color=1D4ED8" alt="Last Commit" /></a>
    <a href="#-quick-start"><img src="https://img.shields.io/badge/Archived-Redeployable_on_Base44-475569?style=flat-square" alt="Archived · Redeployable on Base44" /></a>
    <a href="https://youtu.be/-VuIZ_ORo8Q"><img src="https://img.shields.io/badge/YouTube-Full_HD_Demo-DC2626?style=flat-square&logo=youtube&logoColor=white" alt="YouTube Demo" /></a>
  </p>

  <p align="center">
    <a href="https://youtu.be/-VuIZ_ORo8Q"><strong>YouTube HD</strong></a> &middot;
    <a href="#-why-smartbin-os">Why SmartBin</a> &middot;
    <a href="#-architecture">Architecture</a> &middot;
    <a href="#-quick-start">Quick Start</a> &middot;
    <a href="CONTRIBUTING.md">Contributing</a> &middot;
    <a href="SECURITY.md">Security</a>
  </p>

</div>

https://github.com/user-attachments/assets/e01fb282-177e-4bd4-9976-939dad5424b7

<p align="center">
  <sub>Play inline above or watch the Full HD walkthrough on <a href="https://youtu.be/-VuIZ_ORo8Q">YouTube</a>.</sub>
</p>

---

## 🎯 Why SmartBin OS

In San Francisco Rate Year 2025, Recology truck cameras flagged **10,700 contamination events**, yet only **286 violation letters** were issued — mailed to billing departments instead of the person standing at the bin. **97% of mistakes never receive bin-side feedback.**

<div align="center">

| Municipal Audit Thresholds | Commercial Penalty Exposure | Second-0 Intervention |
| :---: | :---: | :---: |
| **>5%** Compost · **>10%** Recycling · **>25%** Trash | **Up to $1,000/day** (`$30,000/mo`) + **24 mo ZWF** | **🔴→🟢 Pulsing Camera Frame + ChatGPT LIVE + Pulse XP** |

</div>

---

## 🏗 Architecture

```mermaid
flowchart LR
  classDef box fill:#FFFFFF,stroke:#CBD5E1,color:#0F172A,stroke-width:1.2px
  classDef accent fill:#ECFDF5,stroke:#059669,color:#064E3B,stroke-width:1.4px

  subgraph Client["SmartBin Calm OS · React 19 (apps/web)"]
    direction TB
    C1["Live Camera Pulsing Border HUD (🔴/🟢)"]:::accent
    C2["Interactive Traffic Light & 👍/👌 Celebration"]:::box
    C3["ChatGPT LIVE · Mobile Loudspeaker +6dB Boost & 5s Watch"]:::box
    C4["Pulse Ring, Block League, Shop, Open Guest & Nav Stack"]:::box
  end

  subgraph Domain["Shared Contracts & SF Rules (packages/*)"]
    direction TB
    D1["@veriwaste/contracts · RBAC & DTOs"]:::box
    D2["@veriwaste/domain · Dual Economy Engine"]:::box
    D3["SF Ruleset v2 · 7 Items + Abstention"]:::box
  end

  subgraph Base44["Base44 Runtime (App 6b1481aa4d8b5efc5e182162)"]
    direction TB
    B1["vw-ops-agents · Vision & gpt_live_1 Voice"]:::accent
    B2["vw-gamification · Pulse, Quests & Skins"]:::box
    B3["Core ×4 · Auth, Uploads, Evidence, RSCO"]:::box
    B4["10 RLS Entities & AI Gateway (gpt_6_luna)"]:::box
  end

  Client -->|"HTTPS + WebRTC"| Base44
  Client -.->|"Type-safe contracts"| Domain
  Domain -.->|"sync-shared (58 files, 0 drift)"| Base44
```

---

## ✨ Core Capabilities

| Capability | Highlights | Source |
| :--- | :--- | :--- |
| **Live Camera Pulsing Border HUD** | 5 px glowing red/green/amber borders around `<video>` & frozen frames with zero-scroll HUD CTA | [`SmartBinCaptureView.tsx`](apps/web/src/views/SmartBinCaptureView.tsx), [`smartbin-calm.css`](apps/web/src/styles/smartbin-calm.css) |
| **Interactive Traffic Light & 👍/👌** | Stream-specific SF fine callouts (`>5%` / `>10%` / `>25%`), `👍 ↔ 👌` high-five medallion & Web Audio cues | [`SortingVerdictSignal.tsx`](apps/web/src/components/SortingVerdictSignal.tsx), [`verdictSound.ts`](apps/web/src/utils/verdictSound.ts) |
| **Mobile Loudspeaker & Boosted WebRTC** | Bottom-speaker `playback` TTS (`gpt_4o_mini_tts`), +6dB WebRTC compressor/limiter & auto mic-gate, proactive 5s watch | [`liveAudioPlayer.ts`](apps/web/src/assistant/liveAudioPlayer.ts), [`useLiveVoiceConversation.ts`](apps/web/src/assistant/useLiveVoiceConversation.ts), [`vw-ops-agents`](base44/functions/vw-ops-agents/handler.ts) |
| **SmartBin Pulse & Virtual Shop** | Oura-style `BinHealthRing`, monotonic XP + EcoCoins, append-only ledger & persistent `[data-skin]` skins | [`SmartBinPulseView.tsx`](apps/web/src/views/SmartBinPulseView.tsx), [`vw-gamification`](base44/functions/vw-gamification/handler.ts) |
| **Day / Night, Public Access & Nav** | Warm Day Mode, Midnight Indigo Night Mode, optional Public Guest (`org_smartbin_sf`) or Google Sign-In, global Back/Home | [`App.tsx`](apps/web/src/App.tsx), [`rbac.ts`](base44/shared/rbac.ts), [`TopBar.tsx`](apps/web/src/components/TopBar.tsx) |

---

## ⚡ Quick Start

```bash
# 1. Verify shared module parity (58 synced files, 0 drift)
node base44/scripts/sync-shared.mjs --check

# 2. Build packages & bundle web app with Base44 App ID
npx --yes pnpm@10.34.9 --filter @veriwaste/contracts --filter @veriwaste/domain build
npx --no base44 build

# 3. TypeScript & Deno typechecks across UI + 6 serverless functions
npx --yes pnpm@10.34.9 --filter @veriwaste/web typecheck
../node_modules/.bin/deno check --no-config base44/functions/*/handler.ts

# 4. Run backend handler & frontend Vitest suites (37/37 tests)
npx --no vitest run --root base44
npx --yes pnpm@10.34.9 --filter @veriwaste/web test
```

### Deploy & Verify Live on Base44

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
| **`ci/unit-tests`** | `vitest` **37/37** (5/5 Base44 handlers + 32/32 Web UI/domain) | ✅ Passed |
| **`ci/base44-live-backend`** | Live Base44 E2E (`vw-gamification` + `gpt_live_1` WebRTC probe) | ✅ Passed |
| **`ci/playwright-e2e`** | Desktop `1280x800` & Mobile `390x844` / `360x780` (0 errors, 0 overlap) | ✅ Passed |

<details>
<summary><strong>📁 Workspace Layout &amp; Base44 Serverless Modules</strong></summary>

```text
smartbin/
├── .github/                # Bug/feature issue forms & PR checklist template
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
├── docs/assets/            # Adaptive Light/Dark hero cover SVGs
├── CODE_OF_CONDUCT.md      # Contributor Covenant v2.1
├── CONTRIBUTING.md         # Contributor setup & PR workflow
├── LICENSE                 # MIT License
└── SECURITY.md             # Vulnerability reporting & security model
```

</details>

---

## 🤝 Contributing & Security

- Read [CONTRIBUTING.md](CONTRIBUTING.md) for local setup and PR checks.
- Participation follows the [Code of Conduct](CODE_OF_CONDUCT.md).
- To report a security issue privately, see [SECURITY.md](SECURITY.md).

## 📄 License

Distributed under the **[MIT License](LICENSE)**.

<div align="center">
  <br />
  <sub>Built for San Francisco Zero Waste · Archived on Base44 (redeployable) · <a href="https://youtu.be/-VuIZ_ORo8Q">YouTube Demo</a></sub>
</div>
