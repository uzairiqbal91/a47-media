# Wire in Google Gemini Omni Flash as a new AI Videos provider

## Context

We researched and pricing-validated Gemini Omni Flash as a new video-generation provider (see `docs/reference/video-model-pricing.md` and project memory `google-omni-flash-integration.md`): direct Gemini Developer API (not Vertex, not OpenRouter), billed at **2 credits/second flat**. A standalone script (`scripts/test-gemini-omni.mjs`) already proved the API works end-to-end against a real, billed GCP project (`GEMINI_API_KEY` in `.env.local`). This plan wires that same call into the real `/dashboard/ai-videos` product, following the existing BytePlus/DashScope provider pattern as closely as possible.

**The one place this *can't* just copy the existing pattern**: Gemini's `/v1beta/interactions` call is synchronous — it doesn't return until the video is fully generated (confirmed: our test call took long enough to need a follow-up file-processing poll before download). BytePlus/DashScope's "submit" calls return in ~1-2s because generation happens async server-side on their end; Gemini has no equivalent submit-then-poll-by-task-id primitive. Per your choice, we're blocking the request until Gemini finishes rather than introducing a new background-continuation pattern (`after()`) — this reuses the exact same `await`-then-branch shape the route already has for BytePlus/DashScope, at the cost of a slower "Generate" response for this one model.

**A second, security-driven deviation from the existing pattern**: every other provider's CDN video URL is safe to store in `video_url` and hand to the browser temporarily (webhook/poll marks `status: 'completed'` with the raw CDN URL immediately, then a separate cron reuploads to permanent Supabase storage later). Gemini's file-download URL has our own `GEMINI_API_KEY` baked in as a `?key=` query param — storing that in `video_url` would leak our API key to any user who opens dev tools while a Gemini video is still on Google's CDN. So for this provider we do the download-and-reupload-to-Supabase step ourselves, server-side, *before* ever marking the row `completed` — no separate reupload-cron leg needed for Gemini rows at all. A nice side effect: since the browser never touches Google's host directly, this integration needs **zero CSP changes** (`next.config.js` `media-src`/`connect-src`) — only the server-side SSRF allowlist needs the new host, unlike the "3 places" pattern CLAUDE.md documents for the CDN-exposing providers.

## Implementation

### 1. Model registry entry — `src/lib/ai/ai-video-models.ts`

Add one new entry to `AI_VIDEO_MODELS`, modeled on `seedance-2-0` (lines 57-107) for shape but with Gemini-specific fields:

```ts
'gemini-omni-flash': {
  label: 'Gemini Omni Flash',
  provider: 'google' as const,
  hidden: true as const, // un-hide after a live in-app test, matching seedance-2-0-fast precedent
  modelId: 'gemini-omni-flash-preview',
  description: 'Google — conversational, multimodal video generation',
  maxPromptChars: 5000,
  maxNegativePromptChars: 500,
  requiresImage: false as const,
  requiresReferences: false as const,
  options: {
    ratio: {
      label: 'Aspect Ratio',
      type: 'icon-grid' as const,
      choices: ['16:9', '9:16'] as const,
      labels: ['16:9', '9:16'] as const,
      default: '16:9',
    },
    duration: {
      // Omni doesn't accept a duration param — Google decides, capped at 10s.
      // min===max renders as a locked slider — no new form UI code needed.
      label: 'Duration', type: 'range' as const, min: 10, max: 10, step: 1, default: 10, suffix: 's',
    },
    resolution: {
      label: 'Resolution', type: 'pill-group' as const, choices: ['720p'] as const, default: '720p',
    },
    quantity: {
      // Capped to 1 — keeps worst-case latency (one blocking Gemini call) bounded
      // safely under the route's maxDuration=120s.
      label: 'Videos', type: 'range' as const, min: 1, max: 1, step: 1, default: 1, suffix: '',
    },
  },
},
```

No `generateAudio` option — Omni always includes audio natively, same as the HappyHorse entries.

`calculateVideoCreditCost` (line 540) needs one added branch — it already accepts `model` but doesn't use it:

```ts
export function calculateVideoCreditCost(model: string, duration: number, resolution: string): number {
  const isPremium = model === 'gemini-omni-flash'
  const is1080 = resolution === '1080P' || resolution === '1080p'
  const rate = isPremium ? 2 : (is1080 ? 2 : 1)
  return duration * rate
}
```

This bills every Omni generation at 10s × 2cr/s = **20 credits flat**, matching the "smart duration" precedent already in this codebase (`route.ts:391`, charge for max duration upfront, no post-completion true-up) — no new refund/adjustment logic needed.

`Provider` (line 498) widens automatically since it's derived from the literals in the registry — no separate type edit.

### 2. New provider client — `src/lib/ai/gemini-video-provider.ts`

New file, mirroring the header-comment-driven style of `dashscope-video-provider.ts`, but ONE function since there's no separate submit/poll:

```ts
export async function generateGeminiVideo(
  prompt: string,
  opts: { ratio: string; publisherId: string; rowId: string; serviceClient: SupabaseClient }
): Promise<{ videoUrl: string; storagePath: string; storageProvider: StorageProvider }>
```

Logic (reusing `scripts/test-gemini-omni.mjs`'s already-proven request shape):
1. `POST https://generativelanguage.googleapis.com/v1beta/interactions?key=${GEMINI_API_KEY}` with `{ model: 'gemini-omni-flash-preview', input: prompt, response_format: { type: 'video', aspect_ratio: opts.ratio, delivery: 'uri' } }`.
2. Extract the `files/{id}` URI from `model_output`, poll `GET /v1beta/files/{id}?key=...` until `state === 'ACTIVE'` (bounded — e.g. 20 attempts × 3s = 60s cap, throw on timeout or `FAILED`).
3. Build the authenticated download URL (`...:download?alt=media&key=...`).
4. **Explicitly re-check `isAllowedVideoUrl()`** on that URL before fetching (defense-in-depth, matching `handleVideoCompletion`'s own re-check pattern) — bail with a clear error if it fails.
5. Call the **existing** `downloadAndUploadVideo()` from `src/lib/storage/upload-video.ts` directly (reused as-is — it already does fetch + content-type/size validation + Supabase upload) with `{ videoUrl: downloadUrl, publisherId, rowId, serviceClient }`.
6. Return the resulting permanent Supabase URL. The Gemini-key-bearing URL never gets written to the DB or reaches the client.

Retry/timeout style should match `submitSeedance2Job`'s pattern (`AbortSignal.timeout`, retry only on 429/5xx) for the initial `/interactions` call.

### 3. SSRF allowlist — `src/lib/ai/ai-video-providers.ts`

Add to `ALLOWED_VIDEO_HOSTS` (line 15-28):
```ts
'generativelanguage.googleapis.com', // Gemini Omni Flash (server-side fetch only — never exposed to client)
```

**No `next.config.js` CSP change needed** — see Context above (browser never touches this host).

### 4. Route wiring — `src/app/api/ai-videos/route.ts`

- `providerOpts` construction (currently a two-way `if (provider === 'byteplus') {...} else {...}` at lines 417-498): add a third branch, `else if (provider === 'google') { providerOpts = { ratio: safeOptions.ratio } }`.
- Submit dispatch (currently `if (provider === 'byteplus') {...} else {...DashScope...}` at lines 542-630): convert to a three-way `if / else if / else`, adding:

```ts
} else if (provider === 'google') {
  await Promise.allSettled(
    rowIds.map(async (rowId) => {
      try {
        const result = await generateGeminiVideo(prompt.trim(), {
          ratio: (providerOpts as { ratio: string }).ratio,
          publisherId: user.id,
          rowId,
          serviceClient,
        })
        await serviceClient
          .from('ai_video_generations')
          .update({
            status: 'completed',
            video_url: result.videoUrl,
            provider_video_url: result.videoUrl,
            reupload_status: 'completed', // already permanent Supabase storage — reupload cron will skip it
            completed_at: new Date().toISOString(),
            completed_via: 'sync', // verified live: this column has no CHECK constraint, so a new descriptive value is free
          })
          .eq('id', rowId)
      } catch (err) {
        console.error('[ai-videos] Gemini submission error for row', rowId, ':', err)
        const errMsg = `Failed to generate: ${err instanceof Error ? err.message : 'Unknown error'}`.slice(0, 200)
        await serviceClient
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: errMsg })
          .eq('id', rowId)
        await refundVideoCredits(serviceClient, rowId, user.id, perVideoCost, errMsg)
      }
    })
  )
}
```

No queue/multi-account gate needed (matches DashScope's simplicity — no shared account pool at this scale). No `callbackUrl`/webhook wiring (matches DashScope — poll/sync only, no push).

### 5. Database migration (two files, additive — Ken runs manually per project rule, never via MCP)

**Verified directly against the live Supabase schema** (`cfsktcwxalknmohpuocg`, via read-only `pg_constraint` query), not just the repo's migration files:
- `ai_video_generations_model_check` live definition confirmed — does not include a Gemini model id.
- `ai_video_generations_provider_check` live definition confirmed exactly `CHECK (provider = ANY (ARRAY['byteplus', 'dashscope']))` — `'google'` genuinely needs a migration.
- `chk_reupload_status` confirmed allows `'completed'` — no new migration needed for that column.
- `completed_via` confirmed to have **no CHECK constraint** — free to use a descriptive value.

Following `supabase/migrations/20260624_add_happyhorse_1_1_models.sql`'s exact pattern:

- Widen `ai_video_generations_model_check` to add `'gemini-omni-flash'`.
- Widen `ai_video_generations_provider_check` to add `'google'`.

Both via `DROP CONSTRAINT IF EXISTS` + `ADD CONSTRAINT ... CHECK (... IN (...))`, keeping every existing value.

### 6. Env / deploy (manual, not code)

- `GEMINI_API_KEY` already in `.env.local` — needs adding to Vercel's project env vars before this ships to prod (flagging, not doing this myself).

## Explicitly out of scope for this pass

- Image/audio/video-as-input (Omni's full "any-to-any" capability) — MVP is text-to-video only, matching what's already tested.
- Multi-account key rotation / global concurrency queueing for Google (only relevant once volume justifies it, same reasoning DashScope already uses).
- Un-hiding the model in the UI — ships `hidden: true`, flipped after a live in-app test.

## As-built notes (audit corrections, 2026-07-14)
Verified the plan against the current `main` (post PR #293/#296/#298) before implementing:
- **`maxDuration` bumped 120 → 300.** Omni is synchronous; measured wall-clock for a 10s clip is **~34s** (ran the probe timed), but the `delivery:'uri'` poll path can add up to 60s and generation can vary under load. 300 removes any tail-risk of Vercel killing the function mid-generation (which would strand credits until the 30-min stale-job cleanup). Fast BytePlus/DashScope submits (~1-2s) are unaffected.
- **Kept `maxNegativePromptChars: 500`** (plan originally implied dropping it). `AI_VIDEO_MODELS` is a union and `modelConfig.maxNegativePromptChars` is read unconditionally (route + form), so dropping it breaks typecheck; and the form's negative field is gated on `!isSeedance2Model`, not on this property — so removing it wouldn't even hide the field. The route simply never forwards the negative prompt to Omni.
- **Route is 3-way, not 2-way.** `providerOpts` is `byteplus-seedance2 / byteplus / else=dashscope`; dispatch is `byteplus / else=dashscope`. The `provider === 'google'` branch is inserted **before** the dashscope `else` in both spots (else google silently takes the DashScope path).
- **`video_storage_path` does NOT exist** on `ai_video_generations` (verified live) — omitted from the completion update (would have 500'd). Set columns: `status/video_url/provider_video_url/storage_provider/reupload_status:'completed'/completed_at/completed_via:'sync'` — all confirmed to exist.
- **Test script** `scripts/test-gemini-omni.mjs` is untracked (local-only, in the newsroom worktree) — not on main; the request shape is reproduced in `gemini-video-provider.ts`.

## Verification

1. `npx tsc --noEmit` — confirm the new registry entry, credit-cost branch, and route changes typecheck (the `Provider` union widening is structural, worth confirming it doesn't break an exhaustive switch elsewhere).
2. Run the two migrations manually in the Supabase SQL Editor (Ken).
3. Temporarily flip `hidden` to `false` (or call the API route directly) and submit one real generation via `/dashboard/ai-videos`:
   - Confirm 20 credits deducted upfront.
   - Confirm the row lands on `status: 'completed'` with a **`supabase.co` URL** in `video_url` (never a `generativelanguage.googleapis.com` URL) and the video plays.
   - Confirm `reupload_status: 'completed'` so the existing reupload cron leaves it alone.
4. Force a failure path (e.g. temporarily point at a bad model id) and confirm `status: 'failed'` + credits refunded via `refundVideoCredits`.
5. Revert `hidden` back to `true` if not ready for general visibility yet.
