---
title: Post for Me social posting — webhook Svix verification and poller fallback
date: 2026-04-18
last_updated: 2026-07-25
category: integration-issues
tags:
  - post-for-me
  - postforme
  - social-posting
  - webhook
  - svix
  - oauth
  - cas
  - idempotency
  - vercel
  - supabase-migration
problem_type: integration_issue
component: social-posting
severity: p1
status: resolved
pr: "#196"
related:
  - docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md
  - docs/solutions/logic-errors/webhook-poll-race-cas-idempotency-downloading-status.md
  - docs/solutions/integration-issues/dashscope-t2i-storyboard-images-fire-and-forget-polling.md
  - docs/solutions/integration-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md
  - docs/solutions/security-issues/social-media-posting-idor-cross-platform-hardening.md
  - docs/solutions/architecture-decisions/youtube-direct-posting-vercel-after-pattern.md
  - docs/solutions/architecture-decisions/tiktok-direct-posting-vercel-after-pattern.md
---

# Post for Me social posting — webhook Svix verification and poller fallback

## The headline

If you are integrating **Post for Me** (or any webhook provider whose secret starts with `whsec_`), the secret is **not a shared-secret to compare against a header**. It is a Svix signing key. The provider signs every delivery with HMAC-SHA256 and sends the signature in an `svix-signature` header. A naïve `req.headers.get('x-webhook-secret') === process.env.SECRET` check will 401 every single delivery.

**Second headline**: treat webhook delivery as *best-effort*, even when the provider advertises it as the primary status channel. Post for Me silently dropped five consecutive YouTube-publish events against our endpoint, and delete-and-recreate of the webhook did not recover delivery. Pair every webhook-driven status flow with a cron that polls the provider's API for results. The webhook becomes a latency optimisation; the poller is the correctness guarantee.

## Symptom

- User clicks "Post to YouTube" in `/dashboard/library`; the UI shows "Posting…" and never transitions.
- The video actually publishes on YouTube (and Post for Me's `social-post-results` endpoint confirms `success: true` with the YouTube URL).
- `content_output_posts` row stays at `status = 'uploading'` forever, eventually flipped to `failed` / "Post timed out" by the 30-minute stale-cleanup cron.
- Vercel logs: either zero webhook hits, or a burst of 401s from our `/api/social/webhook` endpoint.

## What we shipped (PR #196 + follow-ups)

End-to-end Post for Me integration covering OAuth, posting, webhook, and a poll-based fallback. See [CLAUDE.md](../../../CLAUDE.md) → *Critical Gotchas → Social posting status*, [docs/SOCIAL-POSTING.md](../../SOCIAL-POSTING.md), and [src/app/api/social/](../../../src/app/api/social/) for the canonical file pointers.

Key files and migrations:

- `src/app/api/social/connect/route.ts` — generates Post for Me OAuth URL (Quickstart app).
- `src/app/api/social/callback/route.ts` — OAuth return handler. **Must filter by `external_id === user.id`** (see below).
- `src/app/api/social/post/route.ts` — unified dispatcher; uses `try_claim_post_upload` RPC for atomic claim.
- `src/app/api/social/webhook/route.ts` — Svix-verified handler.
- `src/app/api/cron/poll-postforme-posts/route.ts` — per-minute reconciler (the correctness guarantee).
- `src/lib/social/postforme-client.ts` — thin API client.
- `src/lib/social/post-helpers.ts` — shared helpers, including `tryClaimPostUpload`.
- `supabase/migrations-archive/20260416_postforme_migration_prep.sql` — adds `postforme_account_id` column + bulk disconnects legacy rows.
- `supabase/migrations-archive/20260417_social_post_upload_cas.sql` — `try_claim_post_upload` Postgres function.

Scope (as of this doc's original writing, #196): Facebook, Instagram, TikTok, YouTube go through Post for Me. LinkedIn and X kept their **direct** integrations under `src/app/api/linkedin/*` and `src/app/api/x/*` — LinkedIn because PFM's LinkedIn OAuth was broken, X because we needed multi-tweet thread support PFM doesn't provide.

> **Superseded 2026-07-25 (ENG-89 / PR #438):** all six platforms now go through Post for Me, including LinkedIn and X. The direct routes remain deployed and callable for legacy rollback but no unified flow dispatches to them. X thread support was the accepted trade — PFM posts a single X post, so the composer enforces a 280-character limit. This changes who depends on the poller cron below: everyone.

## Root causes that cost us time

### 1. Post for Me uses Svix signatures, not shared secrets

`POST /v1/webhooks` responds with `{ id, url, secret, event_types }` where `secret` is prefixed `whsec_`. That prefix is the tell: it's a [Svix](https://docs.svix.com/receiving/verifying-payloads/how-manual) signing key.

Svix adds three headers to every delivery:

```
svix-id:         msg_<unique-delivery-id>
svix-timestamp:  <unix-seconds>
svix-signature:  v1,<base64(HMAC-SHA256(key_bytes, "id.ts.body"))>
```

- The **key bytes** are the `whsec_`-prefix **stripped** and the remainder **base64-decoded**.
- The **signed content** is the literal string `{svix-id}.{svix-timestamp}.{raw-body}`. You must read the raw request body *before* JSON-parsing, because any re-serialisation breaks the HMAC.
- The **`svix-signature` header may contain multiple space-separated signatures** (key rotation). Accept on any match.

Our original handler was comparing the secret string against `Authorization: Bearer`, `x-webhook-secret`, and `x-signature`. Svix sends none of those. Every delivery returned 401.

### 2. Cross-tenant account hijacking in `/api/social/callback`

Post for Me's `GET /v1/social-accounts` returns every account connected under the API key — and the API key is tenant-wide (one key for the whole A47 tenant). Without filtering, our callback upserted *other users'* accounts into the current user's `social_connections` row, letting User B post to User A's YouTube channel.

Fix: `listAccounts()` returns an `external_id` field that is whatever we passed at `auth-url` creation (we pass `user.id`). Filter client-side after fetching: `accounts.filter(a => a.external_id === user.id)`. See [#196 PR description](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/196).

### 3. Race between `isPostAlreadyInProgress` and `markPostUploading`

The original pattern was:

```ts
if (await isPostAlreadyInProgress(...)) return 409
await markPostUploading(...)   // upsert status = 'uploading'
```

Double-click produces two concurrent requests; both see `false` and both call upsert; both proceed to Post for Me and both publish. Fixed by replacing with an atomic Postgres function `try_claim_post_upload` that does `INSERT ... ON CONFLICT DO UPDATE ... WHERE status NOT IN ('uploading','completed')` in a single statement — see [webhook-poll-race-cas-idempotency-downloading-status.md](../logic-errors/webhook-poll-race-cas-idempotency-downloading-status.md) for the same pattern in BytePlus.

### 4. Post for Me webhook dispatcher silently drops deliveries

Even with everything on our side correct (Svix signatures, correct URL, correct events, handler verified via self-signed test returning HTTP 200), Post for Me stopped delivering webhooks to our endpoint after 16 consecutive 401s from the earlier-broken handler. We tried:

- Delete + recreate the webhook (same URL) → no effect
- Delete + recreate with a cosmetic `?v=2` query param → no effect
- Rotate the signing secret → no effect

Five real YouTube posts published successfully with zero webhook deliveries reaching our server. That's the motivation for the poller cron described below.

### 5. Operational gotchas that cost time, not logic

Each of these cost 10–30 minutes to chase down. Future-you: read these first if something "should work but isn't".

- **Apex vs `www` redirect**: the canonical direction flipped on 2026-07-22 (ENG-28 / PR #420) — `www.a47media.com` now 308-redirects to the apex `a47media.com` (this note predates the flip; apex used to 307 to www). The principle is unchanged: webhook senders do not follow POST redirects. Always register the webhook URL against the canonical host (check with `curl -sIL https://<host>/api/path`).
- **`rm -rf` does not stage deletions**: deleting directories under `src/` with `rm -rf` leaves them as unstaged deletions. If you then `git add <specific-file>` for your intentional changes, the deletions don't ship. Vercel pulls the *tracked* tree and the old files still compile. Use `git rm -rf` for directory removals, or `git add -A` if you're confident the whole working tree should go.
- **Vercel env vars are injected at deploy time**: rotating `POSTFORME_WEBHOOK_SECRET` via `vercel env rm/add` does not affect running functions. You must trigger a new deploy (an empty commit is the fastest way) for the function to see the new value.
- **Vercel 0ms build errors**: the first post-merge deployment errored with `state: ERROR` but `duration: 0ms` and empty build logs. That's a Vercel-side transient — not a code bug. An empty commit retriggered and built cleanly. Don't debug code for 0ms build errors; just retrigger.
- **`vercel logs <url>` streams against a specific deployment**: when a new deploy rolls over, the old stream dies. For ongoing observability use `vercel logs https://<prod-domain>` (it resolves to current-live each time) rather than a specific `*-a47-media.vercel.app` URL.
- **Stuck-post cleanup timer**: [`src/lib/social/cleanup-stale-posts.ts`](../../../src/lib/social/cleanup-stale-posts.ts) flips any row sitting at `uploading` for 30 min to `failed` with "Post timed out". With the new poller running every minute, this should rarely fire. If you see it firing, that's a signal either the poller crashed or Post for Me's API is down — alert, don't ignore.

## The working architecture: webhook-primary, poll-fallback

```
┌──────────────────────────┐                    ┌────────────────────────┐
│ User clicks Post         │                    │ Post for Me            │
│  → /api/social/post      │───submit post─────▶│  (receives + queues)   │
│    • tryClaimPostUpload  │                    │                        │
│    • createPost (PFM)    │                    │                        │
│    • after() stores post │                    │   uploads to YouTube   │
│       id then exits      │                    │     / TikTok / etc.    │
└──────────────────────────┘                    └───────────┬────────────┘
                                                             │
               ┌─────────────────────────────────────────────┤
               │                                             │
   WEBHOOK (latency optimisation):          POLLER (correctness guarantee):
   /api/social/webhook                      /api/cron/poll-postforme-posts
   ─────────────────────────                ────────────────────────────────
   • Svix HMAC verify                       • Every minute
   • 5-min replay window                    • SELECT uploading rows, PFM
   • Updates row to completed/failed        • GET /social-post-results
   • Fires notifyPublisher                  • Same markPostCompleted/Failed
                                            • Same notifyPublisher
                                            (Idempotent with webhook)
```

Both paths end in `markPostCompleted` / `markPostFailed` with the same idempotency guard, so whichever arrives first wins and the other becomes a no-op.

## Canonical code

### Svix signature verification (minimal, constant-time)

```ts
// src/app/api/social/webhook/route.ts
import { createHmac, timingSafeEqual } from 'crypto'

function verifySvixSignature(
  secret: string,                // "whsec_..."
  svixId: string,                // from svix-id header
  svixTimestamp: string,         // from svix-timestamp header (unix seconds)
  rawBody: string,               // from await req.text() BEFORE JSON.parse
  svixSignatureHeader: string    // from svix-signature header, "v1,<b64> v1,<b64>"
): boolean {
  const ts = Number(svixTimestamp)
  if (!Number.isFinite(ts)) return false

  // Replay protection: 5-minute window either side of now
  const nowSec = Math.floor(Date.now() / 1000)
  if (Math.abs(nowSec - ts) > 5 * 60) return false

  // whsec_<base64-key> → raw key bytes
  const keyBytes = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  if (keyBytes.length === 0) return false

  const toSign = `${svixId}.${svixTimestamp}.${rawBody}`
  const expected = createHmac('sha256', keyBytes).update(toSign).digest('base64')
  const expectedBuf = Buffer.from(expected, 'base64')

  // Header may contain multiple signatures (key rotation). Accept on any match.
  for (const part of svixSignatureHeader.split(/\s+/).filter(Boolean)) {
    const sig = part.startsWith('v1,') ? part.slice(3) : part
    try {
      const sigBuf = Buffer.from(sig, 'base64')
      if (sigBuf.length === expectedBuf.length && timingSafeEqual(sigBuf, expectedBuf)) return true
    } catch {
      continue
    }
  }
  return false
}
```

Handler skeleton (fail-closed when the secret is unset, raw body before parse, signature before any side effects):

```ts
export async function POST(req: NextRequest) {
  const secret = process.env.POSTFORME_WEBHOOK_SECRET?.trim()
  if (!secret) return NextResponse.json({ error: 'Webhook not configured' }, { status: 503 })

  const rawBody = await req.text()                          // MUST be before JSON.parse
  const svixId        = req.headers.get('svix-id')
  const svixTimestamp = req.headers.get('svix-timestamp')
  const svixSignature = req.headers.get('svix-signature')
  if (!svixId || !svixTimestamp || !svixSignature) {
    return NextResponse.json({ error: 'Missing Svix headers' }, { status: 401 })
  }
  if (!verifySvixSignature(secret, svixId, svixTimestamp, rawBody, svixSignature)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  const { event, data } = JSON.parse(rawBody)
  // ... dispatch on event type ...
}
```

### Atomic upload claim (prevents double-post on double-click)

```sql
-- supabase/migrations/20260417_social_post_upload_cas.sql
CREATE OR REPLACE FUNCTION try_claim_post_upload(
  p_publisher_id       UUID,
  p_content_output_id  UUID,
  p_platform           TEXT,
  p_post_type          TEXT DEFAULT NULL,
  p_payload            JSONB DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql AS $$
DECLARE v_affected INTEGER;
BEGIN
  INSERT INTO content_output_posts (
    publisher_id, content_output_id, platform, method,
    status, error_message, post_type, payload
  ) VALUES (
    p_publisher_id, p_content_output_id, p_platform, 'api',
    'uploading', NULL, p_post_type, p_payload
  )
  ON CONFLICT (content_output_id, platform) DO UPDATE
    SET status        = 'uploading',
        error_message = NULL,
        publisher_id  = EXCLUDED.publisher_id,
        method        = 'api',
        post_type     = COALESCE(EXCLUDED.post_type, content_output_posts.post_type),
        payload       = COALESCE(EXCLUDED.payload,   content_output_posts.payload)
    WHERE content_output_posts.status NOT IN ('uploading', 'completed');

  GET DIAGNOSTICS v_affected = ROW_COUNT;
  RETURN v_affected > 0;           -- true = claimed; false = someone else owns the slot
END;
$$;

GRANT EXECUTE ON FUNCTION try_claim_post_upload TO service_role;
```

JS wrapper in `src/lib/social/post-helpers.ts`:

```ts
export async function tryClaimPostUpload(serviceClient, opts): Promise<boolean> {
  const { data, error } = await serviceClient.rpc('try_claim_post_upload', {
    p_publisher_id: opts.publisherId,
    p_content_output_id: opts.contentOutputId,
    p_platform: opts.platform,
    p_post_type: opts.postType ?? null,
    p_payload: opts.payload ?? null,
  })
  if (error) throw error
  return data === true
}
```

Caller pattern:

```ts
const claimed = await tryClaimPostUpload(serviceClient, { publisherId, contentOutputId, platform, postType, payload })
if (!claimed) return NextResponse.json({ error: 'Already in progress' }, { status: 409 })
// ... fire-and-forget after(() => submit to PFM) ...
```

See [webhook-poll-race-cas-idempotency-downloading-status.md](../logic-errors/webhook-poll-race-cas-idempotency-downloading-status.md) for the same CAS pattern applied to BytePlus video processing.

### Cross-tenant filter in the OAuth callback

```ts
// src/app/api/social/callback/route.ts
const allAccounts = await listAccounts()                            // tenant-wide list
const accounts    = allAccounts.filter(a => a.external_id === user.id)  // scope to this user

if (accounts.length === 0) {
  settingsUrl.searchParams.set('error', 'no_account_found')
  return NextResponse.redirect(settingsUrl)
}

// upsert only `accounts`, not `allAccounts`
```

`SocialAccount` type must include `external_id?: string | null`. See [social-media-posting-idor-cross-platform-hardening.md](../security-issues/social-media-posting-idor-cross-platform-hardening.md) for the broader lesson.

### Poller cron (the correctness guarantee)

> **Updated 2026-07-25 (ENG-89 / PR #438).** Two of this query's predicates were wrong
> and are corrected below — see "Two ways this poller silently stopped covering rows"
> immediately after the snippet. The scope note above ("LinkedIn and X keep their
> direct integrations") no longer holds either: all six platforms now go through
> Post for Me, so all six depend on this cron.

```ts
// src/app/api/cron/poll-postforme-posts/route.ts
const { data: rows } = await serviceClient
  .from('content_output_posts')
  .select('content_output_id, publisher_id, platform, external_id')
  .eq('status', 'uploading')
  .in('platform', ['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x'])  // ALL six since ENG-89
  .gte('updated_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())      // updated_at, NOT created_at
  .not('external_id', 'is', null)
  .limit(50)

for (const row of rows ?? []) {
  const resp = await fetch(
    `https://api.postforme.dev/v1/social-post-results?post_id=${row.external_id}`,
    { headers: { Authorization: `Bearer ${pfmApiKey}` }, signal: AbortSignal.timeout(10_000) }
  )
  if (!resp.ok) continue
  const json = await resp.json()
  const result = json.data?.[0]
  if (!result) continue                                             // still processing — retry next minute

  if (result.success) {
    const rawUrl = result.platform_data?.url ?? null
    const url = rawUrl && isUrlAllowedForPlatform(rawUrl, row.platform) ? rawUrl : null
    await markPostCompleted(serviceClient, { ... })
    await notifyPublisher(...)
  } else {
    await markPostFailed(serviceClient, row.content_output_id, row.platform, result.error || 'Post failed')
    await notifyPublisher(...)
  }
}
```

Registered at `"* * * * *"` in `vercel.json`. Idempotent with the webhook via `markPostCompleted`'s own guard.

### Two ways this poller silently stopped covering rows (ENG-89 / PR #438)

Both were found in review, three months after the poller shipped. Neither would ever fail a test or raise an error — the cron kept running and reporting success, it just quietly scanned fewer rows than anyone believed.

**1. The platform allowlist outlived its rationale.** The original `NOT linkedin/x — those are direct` comment was correct when written: those two settled `content_output_posts` synchronously in-request, so polling them was pointless. ENG-89 moved both onto Post for Me's fire-and-forget path, which made this cron their **only** settlement mechanism — so at the exact moment they needed the fallback most, they were the two platforms excluded from it. The comment justifying the exclusion survived the change that falsified it, which is what made it read as deliberate.

The general lesson: **a hardcoded allowlist carrying a rationale is a claim about the rest of the system.** When you migrate a platform across an architectural boundary, grep for every place the old boundary was encoded — the comment explaining *why* something is excluded is the thing that stops the next reader from questioning it.

**2. Freshness keyed on `created_at`, which never advances.** `try_claim_post_upload` is `INSERT ... ON CONFLICT DO UPDATE` — a retry **re-claims the existing row** rather than inserting a new one, so `created_at` keeps the first-ever attempt's timestamp. A re-post of any output older than 24h therefore fell outside `.gte('created_at', ...)` and got no poll coverage at all.

`updated_at` is maintained by a `BEFORE UPDATE` trigger (`trg_set_content_output_posts_updated_at`), which the CAS re-claim fires, so it tracks the actual attempt. `cleanup-stale-posts.ts` already keyed on `updated_at`; the two are now consistent.

The general lesson: **`created_at` is the wrong freshness key for any row a CAS upsert re-claims.** Ask whether the row is inserted once and mutated, or inserted-or-updated — only the former makes `created_at` meaningful as "when this attempt started."

**Confirmed live.** A LinkedIn post submitted 2026-07-24 15:23 sat at `uploading` for ~16 hours because no poller covered LinkedIn. On the first cron run after PR #438 deployed it settled itself to `completed` with a real permalink. The 16-hour age is the point: on `created_at` it was inside the window only by luck of the merge timing, and any older re-post would have been skipped entirely.

Worth noting for anyone triaging a similar stuck row: **do not assume a long-stuck `uploading` row failed.** This one had published successfully to LinkedIn the whole time; marking it `failed` — which is what `cleanup-stale-posts.ts` does at 30 minutes, and what a human would reasonably do by hand — would have recorded something false. Ask the provider before writing a terminal state.

## Prevention checklist

If you are about to integrate **any** third-party webhook provider on this platform:

- [ ] **Before writing auth code, inspect the secret format.** A `whsec_` prefix ⇒ Svix. `v0=` prefix in GitHub-style ⇒ HMAC over raw body with the `x-hub-signature-256` header. A long opaque string with no prefix is usually a shared bearer. Implement the right one.
- [ ] **Read raw request body before parsing.** Any HMAC scheme hashes bytes. `await req.text()` before `JSON.parse`, not after `await req.json()`.
- [ ] **Fail closed when the secret env var is unset.** Do not silently allow. Return 503 and log fatal.
- [ ] **Constant-time compare.** `timingSafeEqual(Buffer.from(a), Buffer.from(b))` after length check. Never `===` for secret comparisons.
- [ ] **Reject stale timestamps** (5-minute replay window is standard).
- [ ] **Validate URLs from webhook payloads against a per-platform host allowlist** before persisting — if auth is ever bypassed, stored URLs are rendered back to users as "View on X" links and become a phishing vector.
- [ ] **Build a poll-based reconciler on day one.** Do not assume webhooks are reliable. A per-minute cron that queries the provider's results API is the correctness guarantee; webhooks are the latency optimisation.
- [ ] **Scope every per-user callback by a server-side identifier you control.** External providers with tenant-wide API keys return tenant-wide data. Filter by `external_id` / your user id / your session token every time.
- [ ] **Atomic state transitions via CAS, not check-then-set.** Two concurrent handlers always collide in check-then-set.
- [ ] **Verify the redirect URL host matches what the app actually serves on.** `curl -sIL` is your friend.
- [ ] **Use `git rm -rf` for directory deletions.** `rm -rf` + file-by-file `git add` is the single most common reason for "but it worked locally" in this codebase.

## Operational runbook

### When a user reports "my post is stuck at uploading"

1. Find their publisher_id from `auth.users` by email.
2. Query `content_output_posts WHERE publisher_id = ? ORDER BY updated_at DESC LIMIT 10` — look at `status`, `external_id`, `updated_at`.
3. If `status = uploading` with an `external_id`: the poller should have caught this within a minute. Check `vercel logs | grep poll-postforme` to confirm the cron is running cleanly.
4. Ground truth: `GET https://api.postforme.dev/v1/social-post-results?post_id=<external_id>` with the tenant API key. If `data[0].success === true`, the post *did* publish; the status sync is the bug.
5. Manual recovery (only if the poller is confirmed broken): run the same UPDATE the poller runs — set `status = 'completed'`, `url = <platform_data.url>`, `error_message = NULL` via Supabase MCP or SQL editor.
6. If `status = 'failed'` with "Post timed out": the 30-minute dead-man fired. Check if the poller is running (`grep poll-postforme` in Vercel logs) and whether PFM's API is reachable. If the post actually did publish, run the same manual UPDATE as above.

### When Post for Me webhook stops delivering entirely

Symptoms: zero hits on `/api/social/webhook` in `vercel logs`, while `social-post-results` shows successes on PFM's side.

1. Confirm the webhook is still registered: `curl -H "Authorization: Bearer $POSTFORME_API_KEY" https://api.postforme.dev/v1/webhooks`.
2. Confirm the URL there matches what the app serves on (not the apex if it redirects to www).
3. Rotate by DELETE + POST a fresh webhook. Update `POSTFORME_WEBHOOK_SECRET` in Vercel (production **and** preview **and** development) with the newly-generated secret. Trigger an empty commit deploy so the function picks up the new env var.
4. If still nothing: the poller already keeps users unblocked. File a ticket with Post for Me support referencing the webhook id and the last several post ids that should have fired `social.post.result.created` but didn't.

### Required env vars

| Name                        | Where it lives            | Notes |
|-----------------------------|---------------------------|-------|
| `POSTFORME_API_KEY`         | Vercel (all 3 envs)       | Tenant-wide; bootstrap from Post for Me dashboard |
| `POSTFORME_WEBHOOK_SECRET`  | Vercel (all 3 envs)       | Must equal the `secret` field of the active webhook registration; `whsec_...` format |
| `CRON_SECRET`               | Vercel (automatic)        | Vercel auto-injects; used by the poller's Bearer auth |

## Things this doc does NOT cover (yet)

- Post for Me's LinkedIn OAuth bug — we bypass with the direct integration under `src/app/api/linkedin/*`. See [CLAUDE.md LinkedIn OAuth note](../../../CLAUDE.md) about the no-PKCE-with-client_secret gotcha.
- X thread support — we bypass with the direct integration under `src/app/api/x/*`. PFM doesn't split captions into 280-char tweet chains.
- HeyGen / Seedance / BytePlus webhooks — different providers with their own signing. See related docs for patterns.

## References

- PR #196: [A47-AI/a47-newsroom-platform-andre#196](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/196)
- Commits of interest: PR #196 (P1/P2/P3 fixes — the original commit was rebased away, cite the PR), `292a4f9b` (Svix signature verification), `14587b30` (poller cron)
- Svix signature verification algorithm: <https://docs.svix.com/receiving/verifying-payloads/how-manual>
- Post for Me API reference: <https://api.postforme.dev/docs>
- CAS pattern used elsewhere in codebase: [byteplus-webhook-polling-race-condition-cas-idempotency.md](byteplus-webhook-polling-race-condition-cas-idempotency.md)
- OAuth callback IDOR (broader pattern): [social-media-posting-idor-cross-platform-hardening.md](../security-issues/social-media-posting-idor-cross-platform-hardening.md)
- Fire-and-forget + polling pattern: [dashscope-t2i-storyboard-images-fire-and-forget-polling.md](dashscope-t2i-storyboard-images-fire-and-forget-polling.md)
