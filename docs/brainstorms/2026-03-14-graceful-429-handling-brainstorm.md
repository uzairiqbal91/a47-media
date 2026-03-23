---
title: Graceful 429 Handling — Concurrency Limit + Rate Limit + UI
topic: hackathon-hardening
date: 2026-03-14
status: active
approach: server-limits-plus-friendly-toasts
---

# Graceful 429 Handling — Concurrency Limit + Rate Limit + UI

## What We're Building

Two server-side limits on POST `/api/ai-videos` that return 429 with specific error messages, plus a client-side 429 handler in `AiVideoStudio.tsx` that shows friendly toasts instead of the generic "Failed to start generation".

### The Two Limits

**1. Per-user concurrency limit (max 2 active jobs)**
- Count rows with `status IN ('pending', 'processing', 'downloading')` for the current user
- If >= 2, return 429 with `{ error: 'You already have 2 videos generating. Please wait for one to finish.', type: 'concurrency' }`
- Configurable via `MAX_USER_CONCURRENT_JOBS` env var (default 2)

**2. Per-user rate limit (50/hr)**
- Count rows created in the last hour for the current user
- If >= 50, return 429 with `{ error: "You've hit the hourly limit (50 videos). Please wait before generating more.", type: 'rate_limit' }`
- DB index already exists for this query — enforcement code is missing

### The UI Handler

In `AiVideoStudio.tsx` `handleSubmit`, add a 429-specific handler between the existing 402 handler and the generic `!res.ok` fallback:

```
if (res.status === 429) → toast.error(message, { description })
```

The `type` field in the response lets the UI show different descriptions:
- `concurrency` → "Your videos are still generating. You can submit more once one finishes."
- `rate_limit` → "This limit resets every hour."

## Why This Approach

- **Two checks, not one**: Concurrency limit prevents slot hogging (the hackathon abuse vector). Rate limit prevents scripted spam. Different failure modes need different messages.
- **Server returns the message**: The API response includes the human-readable error. The UI just displays it. No client-side message logic needed.
- **`type` field for optional differentiation**: UI can show different descriptions per type, or just show the error message directly. Either works.
- **Follows existing 402 pattern**: Same toast.error with title + description, same position in the handler chain.

## Key Decisions

1. **Both limits in one PR** — they're both pre-insert checks in the same route, ~15 lines each
2. **Concurrency counts `pending + processing + downloading`** — not just `processing`. A `pending` row is already holding a BytePlus slot (submission is about to happen). A `downloading` row is actively using server resources.
3. **Rate limit uses row count, not a separate counter** — no new table or Redis. Just `COUNT(*) WHERE created_at > now() - interval '1 hour'`. Simple, accurate, auditable.
4. **Default concurrency = 2** — users can submit 1 video and start another while waiting. See hackathon.md for the full rationale.
5. **Default rate = 50/hr** — already decided and documented. Even at shortest video (4s 720p = 4 credits), 50 videos = 200 credits, nearly a user's full hackathon allocation.
6. **Concurrency check runs BEFORE credit deduction** — no point deducting credits if the user can't submit. Avoids unnecessary refund path.
7. **Rate limit check runs BEFORE credit deduction** — same reasoning.
8. **No retry-after header needed** — for concurrency, the wait time is unpredictable (depends on generation time). For rate limit, telling users "try again in X minutes" adds complexity for little value. The toast message is sufficient.
9. **Both limits configurable via env vars** — `MAX_USER_CONCURRENT_JOBS` (default 2) and `MAX_USER_HOURLY_VIDEOS` (default 50). Change in Vercel dashboard → redeploy → takes effect on next function cold start (~2 min). No code change needed. Example: set `MAX_USER_CONCURRENT_JOBS=5` to allow 5 concurrent videos per user.

## Resolved Questions

1. **Should the form stay populated on 429?** → Yes. The `finally` block re-enables submit but doesn't clear fields (fields only clear on success). User can just click Generate again after waiting. This already works correctly.
2. **Should we disable the submit button while at concurrency limit?** → No. The form doesn't know the server-side state. The 429 toast is fast enough feedback. Adding a client-side check would require an extra API call or websocket — YAGNI.
3. **What about the quantity selector (1-4)?** → Each video in a batch counts as a separate active job. Submitting a batch of 4 when you already have 1 active → 5 total → over the limit of 2. The check should happen before batch insert. Return 429 if `currentActive + requestedQuantity > limit`.

## References

- hackathon.md — concurrency limit rationale with math
- `src/components/ai-videos/AiVideoStudio.tsx` — submit handler (lines 116-166)
- `src/app/api/ai-videos/route.ts` — POST handler (no 429 today)
- `src/app/api/runs/[id]/content/route.ts:222-226` — existing 429 pattern (3 concurrent content outputs)
- `src/app/api/generate-image/route.ts:15-17` — existing rate limit pattern (20/day image gen)
