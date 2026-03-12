---
status: pending
priority: p2
issue_id: "224"
tags: [code-review, ai-videos, security, webhook]
dependencies: []
---

# Webhook Secret Leaked in URL Query Parameter

## Problem Statement

`src/app/api/ai-videos/route.ts` line 196 embeds `BYTEPLUS_WEBHOOK_SECRET` in the callback URL as `?token=<secret>`. This URL is sent to BytePlus and will appear in:
- BytePlus server logs
- Vercel function invocation logs
- Any CDN/proxy access logs

## Proposed Solutions

### Option A: HMAC signature verification (Best)
Compute HMAC of request body using shared secret. Verify signature in webhook handler.

### Option B: Per-job token (Pragmatic)
Store a per-job random token in the DB row. Pass HMAC(taskId, secret) as the token. Verify on receipt.

### Option C: Accept risk, document and rotate (Hackathon)
Keep current approach, document as accepted risk, rotate secret periodically.

- **Effort**: Medium (A/B), Small (C)
- **Risk**: Medium if token leaks

## Acceptance Criteria

- [ ] Webhook secret not visible in URL query strings in logs
- [ ] OR risk documented and rotation schedule established
