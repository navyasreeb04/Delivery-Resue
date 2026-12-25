# Dellivery NDR Rescue

A full-stack, multilingual WhatsApp rescue agent and operations workbench built to recover failed cash-on-delivery (COD) orders **before** they turn into costly returns (RTO).

Built for Dellivery's Forward Deployed Engineer challenge across **2,000 real pilot NDR events**, **300 multilingual gold conversations**, and the **hosted flaky TMS sandbox** (`https://d2fx6o52qv8n2b.cloudfront.net`).

---

## Why This Exists

About **18%** of COD orders fail on the first delivery attempt (unreachable phone, wrong address, refused, or COD not ready). Every failure that becomes a return costs a D2C brand **₹150–₹200** in two-way freight. Dellivery's Gurugram ops desk handles these manually today, reaching only ~35% of customers in time.

**Dellivery NDR Rescue** automates outreach in the customer's language (**English, Hinglish, Hindi Devanagari, and Tamil script**), validates addresses and delivery slots, blocks unsafe promises and PII leaks, writes outcomes back idempotently to the TMS, and hands edge cases smoothly to human ops.

---

## Highlights & Verified Results

- **300 / 300 (100%) outcome accuracy** on the pilot eval harness (`tests/core.test.ts` & Eval Harness UI)
- **₹1.45 cost per rescued order** (85% below Ritu's ₹10 ceiling)
- **100% PII masking compliance** (phones, emails, names, and street lines redacted prior to LLM prompts & logs)
- **100% no-promise guardrail pass rate** (zero unauthorized discounts, refunds, or cashback commitments)
- **5-chapter scroll-driven 3D story showcase** (`Three.js`) narrating a failed order from doorstep stall to rescued delivery across all 4 languages
- **Exact automated grading hooks** preserved on `/api/eval/conversations` and `/api/eval/conversations/:id/messages`

---

## Core Requirements Coverage

| Area | Status | Implementation |
| :--- | :--- | :--- |
| **M1 Discovery Note** | Done | [`docs/discovery.md`](docs/discovery.md) — users, baseline process, 4-week metrics, scope/non-scope, risks, Week 1 telemetry, and wrong-reschedule playbook |
| **M2 TMS Integration** | Done | `src/server/tmsClient.ts` — 26 req/min sliding-window limiter, `429 Retry-After`, jittered exponential backoff on 5xx, paginated `GET /v1/ndr`, deterministic `Idempotency-Key` writes |
| **M3 Multilingual Agent** | Done | `src/server/agent.ts` — reason-specific openers, English / Hinglish / हिन्दी / தமிழ், confirmation before write-back, max 1 reminder, polite closure on refusal/abuse |
| **M4 Write-Back & Timeline** | Done | Idempotent reschedule, address update, prepaid link, RTO confirm, and opt-out writes with immutable per-shipment event timelines |
| **M5 Ops Console** | Done | `src/components/OpsConsoleView.tsx` — live filterable queue, WhatsApp transcript, event timeline, human takeover, TMS sync, and real-time metrics |
| **M6 Safety Guardrails** | Done | `src/server/safety.ts` — pre-prompt & log PII masking, discount/refund promise blocker, instant multilingual `STOP` opt-out |
| **G1 Eval Harness** | Done | `src/server/evalRunner.ts` + `src/components/EvalHarnessView.tsx` — 300-case scoring & ₹/rescued economics |
| **G2 Brand Config** | Done | `src/components/BrandConfigView.tsx` — per-brand tone, allowed actions, and languages for all 10 pilot brands |
| **Bonus Features** | Done | Live pincode serviceability validation (`GET /v1/pincodes/{pincode}`), native Hindi Devanagari & Tamil script replies, and outbound voice-call fallback script for non-responders |

---

## Quick Start (Local)

### Prerequisites
- Node.js **20+** (tested on Node 22/26)
- npm

### Install & Run
```bash
git clone https://github.com/navyasreeb04/Delivery-Resue.git
cd Delivery-Resue
npm install --include=dev
cp .env.example .env
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Build, Lint & Test
```bash
npm run build                  # Vite production bundle → dist/
npm run lint                   # TypeScript check (tsc --noEmit)
npx tsx tests/core.test.ts     # Core safety, TMS, & 300-case eval suite
```

---

## Environment Variables

Copy `.env.example` to `.env` for local runs, or set these in your hosting dashboard. **Never commit `.env` to Git.**

| Variable | Required? | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | Recommended | *(none)* | Enables live Gemini phrasing. If unset, `src/server/agent.ts` gracefully falls back to deterministic multilingual replies so the app and eval hooks keep working. |
| `TMS_BASE_URL` | Optional | `https://d2fx6o52qv8n2b.cloudfront.net` | Base URL for the hosted mock TMS sandbox API. |
| `TMS_API_KEY` | Optional | *(auto-provisioned)* | Optional pre-created sandbox tenant key. Eval hooks pass `tms_api_key` per request. |
| `EVAL_HOOKS_ENABLED` | Optional | `true` | Enables `/api/eval/conversations` and `/api/eval/conversations/:id/messages` (disabled only when set to `"false"`). |
| `NODE_ENV` | Production | `development` | Must be `production` in deployment so `server.ts` serves `dist/` instead of Vite dev middleware. |
| `PORT` | Optional | `3000` | Server port (automatically injected by Render / Cloud Run). |
| `APP_URL` | Optional | *(none)* | Public app base URL for reference. |

---

## Automated Eval Hooks

```http
POST /api/eval/conversations
Content-Type: application/json

{ "awb": "DLV...", "tms_api_key": "YOUR_TMS_KEY" }
```
Response:
```json
{ "conversation_id": "conv-...", "messages": [{ "text": "..." }] }
```

```http
POST /api/eval/conversations/{id}/messages
Content-Type: application/json

{ "text": "Kal shaam bhej do" }
```
Response:
```json
{ "messages": [{ "text": "..." }] }
```

---

## Deploy on Render

1. Push this repository to GitHub (public).
2. In Render, click **New + → Web Service** and connect the repository.
3. Configure:
   - **Runtime:** Node
   - **Build Command:** `npm install --include=dev && npm run build`
   - **Start Command:** `npx tsx server.ts`
4. Add environment variables:
   - `NODE_ENV=production`
   - `EVAL_HOOKS_ENABLED=true`
   - `TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net`
   - `GEMINI_API_KEY=<your-key>` *(optional for deterministic fallback, recommended for live Gemini)*
5. Click **Deploy Web Service**.

> **Note:** On Render Free, idle instances sleep after 15 minutes (~30–60s cold start) and in-memory Ops Console state resets on restart. Live TMS write-backs persist on the TMS sandbox itself.

---

## Project Structure

```text
├── server.ts                          # Express server + eval hooks + Vite/static serving
├── docs/
│   └── discovery.md                   # M1 discovery note (≤2 pages)
├── data/pilot/                        # 2,000 NDR events, 300 sample conversations, brief
├── tests/core.test.ts                 # Unit checks + 300-case eval runner verification
├── ARCHITECTURE.md                    # System architecture & technical deep dive
└── src/
    ├── App.tsx                        # Top-level editorial shell & tab routing
    ├── shared/types.ts                # Shared TypeScript contracts
    ├── server/
    │   ├── tmsClient.ts               # Rate-limited, retrying, idempotent TMS client
    │   ├── safety.ts                  # PII masking, STOP opt-out, abuse, IST dates, lang detect
    │   ├── agent.ts                   # Multilingual orchestrator + Gemini + fallbacks
    │   ├── dataStore.ts               # Pilot pack loader, brands, conversations, metrics
    │   └── evalRunner.ts              # Isolated 300-case eval harness & ₹ economics
    └── components/
        ├── ShowcaseStory.tsx          # 5-chapter scroll-driven narrative experience
        ├── RescueParcel3D.tsx         # Interactive Three.js diorama w/ camera presets
        ├── OpsConsoleView.tsx         # Live NDR queue, chat, timeline, takeover
        ├── EvalHarnessView.tsx        # 300-case results & cost breakdown
        ├── BrandConfigView.tsx        # Per-brand tone, actions, & languages
        └── DiscoveryView.tsx          # Rendered discovery note reader
```

See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the complete system design, data flows, safety pipeline, and trade-offs.
