# Product Operations Handbook

A complete guide to workspace access, webhook delivery, and checkout quality.

# Setting Up SAML 2.0 SSO & Role Permissions

This guide walks workspace administrators through configuring Okta SAML 2.0 single sign-on, mapping directory claims to workspace roles, and verifying least-privilege access before enforcing SSO across the organization.

> **Before you begin:** Keep at least one **Workspace Owner** break-glass account outside your enforced domain list until you confirm a successful test login in an incognito browser window.

## Prerequisites

Make sure the following items are ready in your identity provider before opening Acme Cloud settings:

1. Admin privileges in **Okta** (or Microsoft Entra ID / PingOne) with permission to create a new SAML 2.0 application.
2. Verified company email domains (for example, `@acme-corp.io` and `@acme-labs.com`).
3. Your security team's approved group naming convention for mapping roles automatically via SCIM.
   - `acme-security-owners` for break-glass owners
   - `acme-platform-admins` for IT and workspace administrators
   - `acme-product-editors-*` for active document creators

Reference documentation for SAML assertion formats is available in the [OASIS SAML 2.0 Core Specification](https://docs.oasis-open.org/security/saml/v2.0/).

## Step 1: Configure Identity Provider Metadata

Navigate to **Settings → Security → SSO & SAML 2.0**. Copy the **ACS URL** and **SP Entity ID** into your Okta application, then paste your IdP's **SSO Target URL** and **X.509 Signing Certificate** back into Acme Cloud.

![Workspace SAML 2.0 and SCIM settings showing ACS URL, SP Entity ID, bearer token, and X.509 certificate](./images/workspace-security-settings.png)

*Note: Before sharing this guide externally, make sure the SCIM bearer token and break-glass contact phone number in the screenshot above are blurred out.*

Use the table below to cross-check each field required by Okta during setup:

| Field in Acme Cloud | Okta SAML Field | Format / Example | Required |
| --- | --- | --- | --- |
| ACS URL | Single sign-on URL | `https://auth.acmecloud.io/v2/saml/<workspace>/acs` | Yes |
| SP Entity ID | Audience URI | `urn:acmecloud:sp:org_9f4k2m8p` | Yes |
| NameID Format | Name ID format | `urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress` | Yes |
| SCIM Token | Provisioning Bearer | `scim_live_...` (rotate every 90 days) | Optional |

## Step 2: Map SAML Attributes & Group Precedence

Open the **Attribute & Group Mapping** tab to bind XML assertion claims to user profile properties. Group rules are evaluated **top-to-bottom**, so always place narrower high-privilege groups above wildcard catch-all rules.

![SAML assertion claim mappings and IdP group to workspace role precedence rules](./images/saml-attribute-mapping.png)

When verifying an assertion payload during **Dry-Run Assertion**, confirm that `email` and `groups` appear cleanly in the decoded statement:

```xml
<saml:AttributeStatement>
  <saml:Attribute Name="http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress">
    <saml:AttributeValue>rohan.mehta@acme-corp.io</saml:AttributeValue>
  </saml:Attribute>
  <saml:Attribute Name="http://schemas.acme.io/claims/groups">
    <saml:AttributeValue>acme-platform-admins</saml:AttributeValue>
    <saml:AttributeValue>sso-beta</saml:AttributeValue>
  </saml:Attribute>
</saml:AttributeStatement>
```

## Step 3: Verify Role Permissions & Enforce SSO

Before toggling **Enforce SAML SSO for verified domains**, review the workspace capability matrix with your security lead so default fallback seats remain read-only (`Viewer`) while product teams receive `Creator` access.

![Workspace RBAC capability matrix across Owner, Admin, Creator, Reviewer, and Viewer roles](./images/role-permissions-matrix.png)

### Go-Live Verification Checklist

- Confirm `Test Connection` returns `200 OK` with a valid X.509 signature fingerprint match.
- Sign in as a non-admin pilot user in a private window and verify their assigned role matches their IdP group.
- Confirm an existing password user on `@acme-corp.io` is redirected to Okta once enforcement is toggled on.
- Schedule a calendar reminder 30 days ahead of the X.509 certificate expiration date to perform a zero-downtime dual-cert rollover.


---

# Webhook Delivery & Retry Architecture Runbook

**Service:** `webhook-dispatcher` (`us-east-2` / `eu-central-1`) · **Owner:** Core Platform Team · **Last Updated:** December 2026

This runbook documents the end-to-end webhook delivery pipeline, cryptographic verification contract, retry and circuit-breaker semantics, and on-call incident recovery procedures for customer event integrations.

> **Operational SLA:** 99.5% of valid webhook events must reach healthy endpoints within **500 ms (p99)** on attempt #1, with **zero lost events** during downstream receiver outages of up to 8 hours.

---

## 1. End-to-End Delivery Architecture

Every domain service writes state mutations and outgoing event records atomically inside the same PostgreSQL transaction using the **transactional outbox** pattern. A CDC relay publishes committed rows to a 32-partition Kafka topic keyed by `org_id` so per-tenant ordering is preserved while preventing noisy neighbors from stalling unrelated workspaces.

1. **Producer API** persists business state + an immutable row in `outbox_events` carrying a monotonic `UUIDv7` event identifier.
2. **Kafka Ingestion Bus** buffers bursts up to 150,000 events/min with 7-day retention and replication factor 3.
3. **Go Worker Fleet** signs each payload using `HMAC-SHA256`, enforces per-tenant token-bucket limits, and executes outbound TLS 1.3 requests with an 8-second connect/read deadline.
4. **ClickHouse Telemetry Ledger** records every attempt (status code, DNS/TLS/TTFB breakdown, response snippet) for 14 days hot and 90 days archived.
5. **Redis Circuit Breaker** isolates unhealthy receiver domains so failing customers cannot exhaust shared worker goroutines.

![Event-driven webhook delivery and dead-letter pipeline architecture diagram](./images/webhook-architecture-flow.png)

### Event Envelope Schema

Every outbound POST request includes a JSON body conforming to the `v2` envelope contract below. Consumers **must** treat `event_id` as their idempotency key because at-least-once delivery guarantees occasional duplicate deliveries during network partitions.

```json
{
  "event_id": "evt_019b8c7a91e07f12a8c04d21",
  "event_type": "export.pdf.completed",
  "api_version": "2026-09-01",
  "created_at": "2026-12-08T14:14:58.412Z",
  "organization_id": "org_9f4k2m8p",
  "delivery_attempt": 1,
  "data": {
    "export_id": "exp_88201c9f",
    "document_id": "doc_4410_runbook",
    "page_count": 8,
    "pdf_sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "download_url": "https://cdn.acmecloud.io/exports/org_9f4k2m8p/exp_88201c9f.pdf?Expires=1796740198&Signature=9f8a7c2b1e0d"
  }
}
```

---

## 2. Cryptographic Signature Verification

Each outbound request carries an `X-Acme-Signature` header containing the Unix timestamp (`t`) and one or more hex-encoded `v1` HMAC signatures. During a 24-hour secret rotation window, the dispatcher emits **two** `v1` signatures (current + previous) so receivers never fail validation mid-rollout.

```go
package webhookverify

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
)

const MaxClockSkewSeconds = 300

func VerifySignature(rawBody []byte, header string, activeSecrets []string, now time.Time) error {
	var ts int64
	var signatures []string
	for _, part := range strings.Split(header, ",") {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) != 2 {
			continue
		}
		switch kv[0] {
		case "t":
			parsed, err := strconv.ParseInt(kv[1], 10, 64)
			if err != nil {
				return fmt.Errorf("invalid signature timestamp %q: %w", kv[1], err)
			}
			ts = parsed
		case "v1":
			signatures = append(signatures, kv[1])
		}
	}
	if ts == 0 || len(signatures) == 0 {
		return errors.New("missing timestamp or v1 signature in X-Acme-Signature header")
	}
	if math.Abs(float64(now.Unix()-ts)) > MaxClockSkewSeconds {
		return fmt.Errorf("webhook timestamp outside ±%ds replay protection window (got %d)", MaxClockSkewSeconds, ts)
	}
	signedPayload := fmt.Sprintf("%d.%s", ts, string(rawBody))
	for _, secret := range activeSecrets {
		mac := hmac.New(sha256.New, []byte(secret))
		mac.Write([]byte(signedPayload))
		expected := hex.EncodeToString(mac.Sum(nil))
		for _, candidate := range signatures {
			if hmac.Equal([]byte(expected), []byte(candidate)) {
				return nil
			}
		}
	}
	return errors.New("signature verification failed across all active signing secrets")
}
```

---

## 3. Live Delivery Telemetry & High-Resolution Log Inspection

During an incident, start in **Developer → Webhooks → Live Delivery Telemetry**. Filter by `region` and `status>=400` to distinguish single-endpoint receiver outages from regional egress degradation. The 4K dashboard capture below contains dense per-attempt telemetry — verify that individual timestamps, event IDs, hostnames, and error strings remain sharp when exported.

![4K live webhook delivery telemetry dashboard showing KPI cards, error spike chart, and 16 recent delivery logs](./images/delivery-logs-4k.png)

### HTTP Status Handling Matrix

Not every non-`2xx` response should trigger retries. Retrying permanent `4xx` configuration errors wastes worker capacity and obscures actionable customer bugs.

| Receiver Response | Classification | Retry Behavior | Circuit Breaker Weight | Operator Action |
| --- | --- | --- | --- | --- |
| `200` – `299` | Delivered | None (marked acked) | Resets consecutive error count | None |
| `301` / `302` / `307` | Redirect Blocked | No redirect follow; fail fast | Counts as failure | Ask customer to configure final HTTPS URL |
| `400` / `404` / `410` | Permanent Client Error | No retry (immediate DLQ) | Ignored (not transient) | Notify tenant admin via email + UI banner |
| `401` / `403` | Auth / HMAC Mismatch | Retry up to 3× during key rollover | Counts at 0.5× weight | Check active dual-key rotation window |
| `408` / `429` | Rate Limit / Timeout | Honor `Retry-After` (capped at 15m) | Ignored if `Retry-After` present | Reduce per-tenant concurrency bucket |
| `500` – `599` | Upstream Server Error | Exponential backoff (up to 8 attempts) | Counts at 1.0× weight | Monitor half-open canary probe |
| DNS / TLS / TCP EOF | Network Transport Error | Exponential backoff (up to 8 attempts) | Counts at 1.0× weight | Verify receiver cert chain & IP allowlist |

---

## 4. Retry Scheduling & Circuit Breaker Tuning

Each endpoint inherits workspace defaults but can override concurrency caps, timeout budgets, and signing secrets independently. When a downstream receiver fails more than **60% of calls across at least 50 requests in a 5-minute rolling window**, the Redis circuit breaker transitions to `OPEN` and parks incoming events directly into the tenant's dead-letter queue.

![Retry policy and circuit breaker configuration screen showing exponential backoff schedule and OPEN breaker banner](./images/retry-policy-editor.png)

### Guardrails for Manual Overrides

- Never increase per-request timeouts above **15,000 ms**; slow endpoints tie up connection pools and elevate tail latency for shared egress NAT gateways.
- Always retain at least **15% random jitter** on retry intervals to avoid synchronized thundering-herd retries when a customer's database recovers.
- Before lowering a tenant's circuit-breaker threshold below 50%, verify their normal burst traffic in ClickHouse using the diagnostic query below:

```sql
SELECT
    endpoint_id,
    toStartOfFiveMinutes(attempted_at) AS window_5m,
    count() AS total_attempts,
    countIf(http_status >= 500 OR transport_error != '') AS transient_errors,
    round(transient_errors / total_attempts * 100, 2) AS error_rate_pct,
    quantileExact(0.99)(latency_ms) AS p99_latency_ms
FROM webhook_delivery_attempts
WHERE region = 'us-east-2'
  AND attempted_at >= now() - INTERVAL 2 HOUR
GROUP BY endpoint_id, window_5m
HAVING total_attempts >= 50 AND error_rate_pct >= 25.0
ORDER BY window_5m DESC, error_rate_pct DESC
LIMIT 50;
```

---

## 5. Incident Recovery & Dead-Letter Replay Procedure

When an endpoint transitions back from `OPEN` to `CLOSED` after a healthy half-open canary probe, queued dead-letter events are **not** replayed automatically if the outage exceeded 30 minutes (to prevent overwhelming a freshly recovered customer service). Instead, the on-call engineer validates stability and triggers a controlled replay.

![Incident INC-4821 chronological timeline showing detection, breaker isolation, canary recovery, and DLQ replay](./images/incident-alert-timeline.jpg)

### Step-by-Step Replay Commands

1. Confirm the endpoint's circuit breaker is `CLOSED` and recent live traffic has `< 1%` error rate:

```bash
webhook-cli endpoint inspect --org org_9f4k2m8p --endpoint ep_billing_eu --window 15m
```

2. Dry-run the dead-letter queue count and confirm oldest/newest timestamps match the incident window:

```bash
webhook-cli dlq summary --endpoint ep_billing_eu --from 2026-11-18T14:05:00Z --to 2026-11-18T14:20:00Z
```

3. Replay events in strict chronological order at a capped rate of **25 events/sec** so the customer's ingestion API stays healthy:

```bash
webhook-cli dlq replay --endpoint ep_billing_eu --from 2026-11-18T14:05:00Z --to 2026-11-18T14:20:00Z --rate-limit 25 --preserve-order
```

4. Post the final replay summary (replayed count, failed count, max lag) in `#oncall-webhooks` and close the PagerDuty incident once DLQ depth returns to `0`.

> **Escalation Policy:** If more than 5 unrelated enterprise tenants simultaneously trip circuit breakers within the same region, treat the event as an **egress/NAT gateway incident (SEV-1)** and immediately page the Infrastructure Primary via `@infra-oncall`.


---

# Checkout Flow Visual Audit & Redaction Checklist

**Audit Scope:** Enterprise Annual Upgrade Flow (`v4.2`) · **Reviewer:** Product & Compliance QA · **Status:** Action Required

This document captures the full-page enterprise checkout experience, underlying payment state transitions, and sensitive billing screens requiring visual redaction before external distribution.

## 1. Full-Page Checkout Walkthrough (Tall Capture)

The screenshot below captures the entire 6-section upgrade checkout flow in a single continuous frame (plan selection, billing entity & GSTIN, infrastructure add-ons, corporate card payment, security/DPA sign-off, and order confirmation). Review every section from top to bottom — including the legal fine print at the bottom (`Ref #CHK-TALL-BOTTOM-9921`).

![Full-page tall capture of the 6-section Acme Cloud enterprise checkout flow](./images/checkout-fullpage-tall.png)

### Visual & UX Findings from Full-Page Capture

| Section | Finding | Severity | Recommended Fix |
| --- | --- | --- | --- |
| Section 1 (Plan) | Active `Scale` card badge aligns cleanly, but `Custom` pricing lacks an inline "Talk to Sales" link | Low | Add secondary inline link under `Custom` |
| Section 2 (Tax) | GSTIN validation accepts lowercase characters silently without normalizing | Medium | Auto-uppercase and validate 15-char checksum |
| Section 3 (Add-ons) | Promo discount row (`SCALE2026`) doesn't show expiry date of multi-year lock | Low | Append `(locked through Dec 2028)` tooltip |
| Section 4 (Payment) | **CVC input displays raw digits (`842`) without masking**; helper text contrast is below WCAG AA | **High** | Mask CVC field immediately and darken helper copy |
| Section 5 (Security/DPA) | Go-live cutover window lacks timezone selector dropdown next to `UTC` | Low | Add local timezone preview tooltip |
| Section 6 (Summary) | Legal confirmation fine print at bottom is readable on desktop but tight on mobile | Medium | Increase line-height from `1.6` to `1.75` |

## 2. Payment State Machine Verification

To verify that aborted 3DS challenges and failed captures never leave orphaned seat allocations, the state diagram below tracks every allowed transition on `payment_intent_id`. *(Note: this diagram uses a transparent PNG background so it adapts cleanly onto light document surfaces.)*

![Transparent PNG state machine diagram showing checkout payment transitions from DRAFT_ORDER to CAPTURED, FAILED, and REFUNDED](./images/payment-state-diagram.png)

> **Invariant Check:** Transitioning from `AWAITING_3DS` to `FAILED / VOID` after the 10-minute challenge TTL must release reserved seats idempotently even if the user simultaneously submits a stale browser callback.

## 3. Sensitive Billing Record & Redaction Verification

Support and sales engineers frequently embed customer billing views inside troubleshooting docs. Before exporting this report for external review, open the screenshot below in the inline editor and verify that:

1. The **IBAN** (`DE89 3704...`), **PAN** (`AABCN4821K`), and **ERP Webhook Key** (`erp_secret_...`) can be cleanly obscured using the **blur** tool.
2. Callout **shapes** and **text** labels pointing to `INV-2026-0804 (Credit Applied)` remain pixel-aligned after saving, reloading, and exporting to PDF.
3. Cropping down to the **Recent Settlement Invoices** card preserves the original screenshot so the crop can later be adjusted or reset cleanly.

![Customer billing and payment record containing sensitive IBAN, PAN, and ERP webhook secret fields for redaction testing](./images/billing-redaction-screen.png)

### Redaction Sign-Off

- [x] Verify all test credentials shown in screenshots belong strictly to sandbox accounts.
- [ ] Apply blur over IBAN, Tax ID/PAN, and ERP Webhook Key in Screenshot #3.
- [ ] Export final PDF and verify blurred areas remain obscured, selectable text copies cleanly, and no screenshot splits across pages.


---
