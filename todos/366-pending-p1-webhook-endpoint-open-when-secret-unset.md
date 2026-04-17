---
name: Post for Me webhook is unauthenticated when POSTFORME_WEBHOOK_SECRET is unset
description: /api/social/webhook accepts any request when the env var is missing, enabling forged completion/failure events from the internet
type: security
status: pending
priority: p1
issue_id: 366
tags: [code-review, security, pr-196, social-posting, webhooks]
dependencies: []
---

# Post for Me webhook is unauthenticated when POSTFORME_WEBHOOK_SECRET is unset

## Problem Statement

`/api/social/webhook` only enforces the shared secret when `POSTFORME_WEBHOOK_SECRET` is defined. If the env var is missing, empty, or trimmed to empty, the check is skipped entirely and any unauthenticated caller can POST arbitrary webhook payloads. Because the handler uses the service client to mutate `content_output_posts` and `social_connections`, a forged request can:

- Mark any in-flight post as `completed` with an attacker-controlled URL (phishing vector — the URL is surfaced to the publishing user as "View on <Platform>").
- Mark posts as `failed` (denial of service on publishing).
- Disconnect any `social_connections` row by guessing `postforme_account_id`.

Additionally, when the secret is set, `token !== webhookSecret` uses non-constant-time equality — marginal risk on its own but compounds with weak handling elsewhere.

## Findings

- `src/app/api/social/webhook/route.ts:34-43` — `if (webhookSecret) { ... }` allows the handler to proceed with no auth when the env var is unset.
- `src/app/api/social/webhook/route.ts:40` — uses `!==` against arbitrary-length strings.
- `src/app/api/social/webhook/route.ts:171-176` — account disconnects run on unauthenticated input.
- `src/app/api/social/webhook/route.ts:112-118` and `132-147` — stores attacker-supplied `data.url` as published URL, shown to users as a link.
- `src/app/api/social/webhook/route.ts:185-203` — `extractUrlFromWebhook` has no URL validation / host allowlist.

## Proposed Solutions

**Option 1 — Require the secret (recommended).**
Fail closed: if `POSTFORME_WEBHOOK_SECRET` is not set, return 503 (or log fatal at boot). Always reject if signature mismatches. Use `crypto.timingSafeEqual` with fixed-length buffer comparison. Pros: minimal code, eliminates the open door. Cons: deploy must include the env var.
Effort: S. Risk: low.

**Option 2 — Verify the signature via Post for Me's signing scheme.**
If Post for Me signs webhooks with HMAC (common pattern), compute HMAC-SHA256 over the raw body and compare to `x-signature` header with `timingSafeEqual`. Raw body preservation requires reading `req.text()` then parsing JSON manually. Pros: cryptographic integrity of payload. Cons: must confirm Post for Me's signing scheme first.
Effort: M. Risk: low.

**Option 3 — Allowlist published URL hosts per platform.**
Independent hardening: validate `data.url` matches the platform's expected host (e.g. `youtube.com`, `tiktok.com`, `linkedin.com`) before storing. Reduces blast radius of any bypass.
Effort: S. Risk: low.

## Recommended Action

Combine Option 1 (fail closed on missing secret) with Option 3 (URL host allowlist).

## Technical Details

- **Affected files**:
  - `src/app/api/social/webhook/route.ts`
- **Env vars**: confirm `POSTFORME_WEBHOOK_SECRET` is set in Vercel (prod + preview).

## Acceptance Criteria

- [ ] Webhook returns 503 when `POSTFORME_WEBHOOK_SECRET` is not configured.
- [ ] Signature comparison uses `crypto.timingSafeEqual`.
- [ ] Published `url` values are rejected unless they match a per-platform host allowlist.
- [ ] Manual test: hitting the endpoint without the header returns 401/503.

## Work Log

_2026-04-17_ — Finding raised in PR #196 review.

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/196
