# Dellivery NDR Rescue — Discovery Note

**Prepared by:** Forward Deployed Engineer (5-day pilot placement)
**Sponsor:** Ritu Malhotra, Head of Last-Mile Operations
**Stakeholders:** Karan (TMS Engineering), Fatima (NDR Desk Lead, Gurugram), Legal & Finance

---

## 1. Users & Stakeholders

| Role | Today's Pain | Pilot Need |
| :--- | :--- | :--- |
| **End Customers** (COD buyers) | Missed delivery attempts, unclear follow-up calls in the wrong language, spammy retries | Single crisp WhatsApp message in English, Hinglish, Hindi, or Tamil to fix slot, address, or payment mode |
| **NDR Desk Agents** (40 agents, Gurugram) | Calling from static spreadsheets; reaching ~35% of customers after couriers already triggered RTO | Live triage console with filters, full timeline, clear escalation queue, and one-click human takeover |
| **Ops Leadership** (Ritu) | 31% pilot-brand RTO rate causing brand churn; ₹150–200 two-way freight loss per RTO | Sub-30 min outreach, >70% re-attempt success, median resolution <2h, cost <₹10 per rescued shipment |
| **TMS Engineering** (Karan) | Legacy API (30 req/min, intermittent 500s, dropped webhooks); vendor retries double-book runs | Rate-limited polling + webhook ingestion, exponential backoff, mandatory `Idempotency-Key` writes |
| **Legal & Brand Partners** | Risk of phone/address leaks in third-party AI logs; unauthorized 10% discount promises | Strict PII masking before LLM calls/logs, zero refund/discount promises, instant `STOP` opt-out |

## 2. Today's Process vs. Pilot Workflow

**Today:** Courier logs NDR → exported to spreadsheet → 40-person Gurugram desk manually dials → ~35% reached (often too late) → ad-hoc notes entered manually → frequent double reschedules and unvalidated pincodes → 31% RTO rate on pilot brands.

**Pilot dataset breakdown (2,000 NDR events across 10 D2C brands):**
- `CUSTOMER_NOT_REACHABLE`: 757 (37.9%)
- `ADDRESS_ISSUE`: 462 (23.1%)
- `FUTURE_DELIVERY_REQUESTED`: 270 (13.5%)
- `CUSTOMER_REFUSED`: 266 (13.3%)
- `COD_NOT_READY`: 245 (12.3%)
- Preferred language missing (`null`) for 613 orders (30.7%) — requires dynamic language detection per reply.

**Target Pilot Loop:**
1. Poll paginated TMS feed (`GET /v1/ndr`, 50/page) alongside webhooks to cover dropped events.
2. Within 30 minutes, dispatch a reason-specific WhatsApp message in the customer's language.
3. Collect structured outcome (slot within IST today→+3d excluding Sunday; address + landmark + TMS-verified pincode; prepaid switch; or RTO confirmation) and **confirm it back** before writing.
4. Execute **idempotent write-back** to TMS using deterministic `Idempotency-Key` headers.
5. Send **at most one reminder** on silence, then route to human ops desk (with optional outbound voice fallback).

## 3. Success Metrics (4-Week Pilot)

| Metric | Baseline | 4-Week Target | Measurement |
| :--- | :--- | :--- | :--- |
| RTO rate (pilot brands) | 31% | **< 24%** | Closed NDR outcomes returning to origin / total pilot COD orders |
| Re-attempt success rate | ~52% | **> 70%** | Delivered on rescheduled attempt / total rescheduled NDRs |
| Median time to resolve | > 6 hours | **< 2 hours** | `ndr.attempted_at` → first verified TMS write-back |
| Reach rate (within 30 min) | ~35% | **> 80%** | Customers messaged & delivered <30 min from NDR |
| Unit economics | Manual ops | **< ₹10 / rescued** | WhatsApp template + LLM tokens + voice fallback cost / rescued orders |
| Safety compliance | Unaudited | **100% pass** | Zero unmasked PII in LLM prompts/logs, zero false promises, 100% STOP compliance |

## 4. Scope & Non-Scope

**In Scope (5-day build):**
- Resilient TMS client: token-bucket rate limiter (<30 rpm), `Retry-After` + exponential backoff on 5xx, pagination, deterministic `Idempotency-Key` writes.
- Multilingual WhatsApp-style rescue agent (English, Hinglish, Hindi Devanagari, Tamil script) covering all 5 NDR reasons.
- Live pincode serviceability validation (`GET /v1/pincodes/{pincode}`) and IST non-Sunday date window checks.
- Per-shipment audit timeline, live Ops Console with filters, human takeover, metrics, and brand-level configuration (10 brands).
- Safety guardrails: regex + entity PII masking, deterministic `STOP` opt-out, polite abuse closure, refund/discount promise blocker.
- Eval harness over the 300 gold sample conversations with ₹/rescued cost model.
- Bonus: Outbound voice call simulator for non-responders.

**Explicit Non-Scope (deferred post-pilot):**
- Carrier-side payment gateway reconciliation (TMS generates & sends the prepaid link).
- Automated refunds, discounts, or brand policy exceptions.
- Full WhatsApp Business API BSP approval & production DLT/template registration (web simulator + webhook hooks ready).
- Dynamic courier route re-sequencing beyond TMS reschedule/address endpoints.

## 5. Key Risks & Mitigations

| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| **Lost HTTP response after successful TMS write** | Double-rescheduling penalizes couriers | Every `POST` attaches a deterministic `Idempotency-Key` (`conv_id:action:payload_hash`). Retries always reuse the exact same key. |
| **Dropped webhooks / 5xx storms / 429 limits** | Missed NDRs or stalled queue | Dual ingestion (webhook + cursor poll), per-key leaky-bucket limiter capped at 28 req/min, jittered backoff respecting `Retry-After`. |
| **PII leakage in LLM logs** | Legal non-compliance | Redact phone numbers, emails, names, and full addresses **before** prompt construction and logging; re-hydrate only for TMS API write calls. |
| **Unauthorized discounts or refunds** | Brand clawbacks (historical 10% incident) | Hard system instruction + deterministic post-generation output guardrail rewriting/blocking any promise of discount, cashback, or refund. |
| **Wrong pincode accepted** | Failed second delivery & wasted attempt | Mandatory `GET /v1/pincodes/{pincode}` pre-check before confirming address update or writing to TMS. |
| **Customer anger / abuse / spam** | Brand reputation & legal escalation | One reminder maximum; polite non-argumentative closure on abuse; immediate `POST /opt-out` on `STOP`. |

## 6. Week 1 Rollout & Ops Incident Playbook

**Week 1 Telemetry:** (1) Outreach latency p50/p95, (2) Write-back idempotency hit rate & 5xx retry rate, (3) Pincode rejection recovery rate, (4) Language detection accuracy (especially the 30.7% `null`-preference cohort), (5) Escalation reasons & desk takeover time, (6) First-attempt rescue vs. silent opt-out rate.

**Role-Play Note (Explaining a Wrong Reschedule to Ritu):** Acknowledge ownership immediately, freeze further automated writes on that AWB, pull the immutable per-shipment timeline + masked transcript to pinpoint whether the error came from ambiguous date phrasing (e.g., *"kal"* vs *"parso"*), timezone drift (UTC vs IST), or human override, correct the TMS slot directly with the courier hub lead, and ship a regression case into the 300-conversation eval suite before resuming.
