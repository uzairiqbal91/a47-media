# Kling Live Validation Runbook (ENG-205)

The gate on un-hiding any Kling model (plan R5). Run against the live trial package —
**expires 2026-08-29, no rollover** — after U1–U7 are deployed. Budget: ~55 of the remaining
~979 units; check the balance before and after (step 0/step 9).

Un-hide (`hidden: true` → removed, one line per model in `src/lib/ai/ai-video-models.ts`) is
a **separate PR** after every step below passes — never bundled with the integration itself.

## Prerequisites

- [ ] Migration `supabase/migrations/20260731_add_kling_video_models.sql` applied to prod
      **and verified by the `pg_constraint` probe in its header** (run the pre-flight diff
      first — the header explains why the value lists replace rather than append).
- [ ] Migration `supabase/migrations/20260731a_add_kling_motion_control.sql` applied **after**
      the one above (it re-lists every value and adds `kling-3-0-motion`; run out of order and
      the earlier file's re-ADD silently narrows the constraint back). Probe for
      `kling-3-0-motion` specifically — it is the value the second, easy-to-forget migration
      carries, and its absence 23514s every Motion Control insert.
- [ ] `KLING_API_KEY`, `KLING_WEBHOOK_SECRET`, `KLING_MAX_CONCURRENT_JOBS=5` set on Vercel
      (main deployment; the agent effect executor does not need them — no agent path
      routes to Kling, R16).
- [ ] Deployed code includes the `poll-kling` cron (check `vercel.json` took effect) and the
      `/api/webhook/kling-video` route.
- [ ] Temporarily un-hide locally OR submit via curl with a staff account — do not un-hide
      in prod to test.

## 0. Balance before

```
GET https://api-singapore.klingai.com/account/costs?start_time=<epoch-ms>&end_time=<epoch-ms>
Authorization: Bearer $KLING_API_KEY
```

Record remaining units: ______

## 1. One generation per model (silent, 5s, 720p, 16:9) — ~10 units

| Model | Endpoint exercised | Expect |
|-------|--------------------|--------|
| kling-3-0 | /text-to-video/kling-3.0 | 3 units |
| kling-3-0-omni | /omni-video/kling-3.0-omni | 3 units |
| kling-3-0-turbo | /text-to-video/kling-3.0-turbo | 4 units (audio always on) |
| kling-3-0-motion | /motion-control/kling-3.0 | charged at the orientation cap, then reconciled down |

For each, verify the full arc:
- [ ] Row `pending` → `processing` with `external_task_id` set
- [ ] **Webhook completes it** (row `completed`, `completed_via: 'webhook'`) — this settles
      the KTD4 open question: note in the PR **which callback shape arrived** (new
      `id`/`status`/`outputs[]` vs legacy `task_id`/`task_status`/`task_result`) per model
- [ ] `provider_video_url` host noted (expect a `*.klingai.com` pool host) and the browser
      plays it with **no CSP violation in the console**
- [ ] Reupload cron flips `reupload_status` → `completed` and `storage_path` is set; the
      served URL is ours, not Kling's (theirs is deleted after 30 days)
- [ ] `duration_sec` bookkeeping tolerates the output ≠ request (expect ~5.041s files)

Motion Control additionally (it is the only model whose refund is not a no-op):
- [ ] Charged the orientation cap upfront (image → 10 credits, video → 30), and the form's
      credit preview quoted **that same number** before submitting
- [ ] `reconcileKlingCompletion` refunded down to the observed output and `credit_cost` now
      equals the reconciled value
- [ ] The lightbox explains the short follow — this requires `options.motionVideoDurationSec`
      to have been persisted at submit; if the explainer is blank, that field was dropped
- [ ] Wallet arithmetic: upfront charge − reconcile refund == final `credit_cost`, and the
      row is `completed`. `refund_credits` is **one-shot per row**, so confirm no later path
      still expects to refund this row.

## 2. Audio opt-in (kling-3-0, audio on, 5s, 720p) — ~4.5 units

- [ ] Output has native audio
- [ ] Credit charge **unchanged** vs silent (5 credits — resolution-only rate, AE2)
- [ ] `billing[]` reports 4.5 units (0.9/s) — margin absorbed, confirm against the table in
      `the video model and credit registries in code`

## 3. 1080p (kling-3-0, silent, 5s) — ~4 units

- [ ] Charge is 10 credits (2/s), output is 1080p, `billing[]` reports 4 units (0.8/s)

## 4. First + last frame (kling-3-0) — ~3 units

- [ ] Upload two frames through the studio upload endpoint; submit; verify the
      /image-to-video path (contents[] with first_frame + last_frame) produces a clip that
      honours both
- [ ] Turbo correctly REFUSES a last frame with a 400 before any charge

## 5. Omni reference images — ~3 units

- [ ] Submit omni with 2 `refer_image` uploads; verify style/scene influence
- [ ] An 8th reference is refused with a 400 before any charge

## 6. Over-limit burst — ~21 units, the R9/KTD2 arc

Submit 7 × 5s silent 720p as fast as possible (cap is 5).

- [ ] First 5 run; rows 6–7 either queue locally (`pending`, "Position N in queue") or — if
      they raced past the gate — get the **async** `parallel task over resource pack limit`
      failure and **return to `pending` with the charge held and `external_task_id`
      cleared**; no refund fires, no user-facing refusal appears
- [ ] All 7 eventually complete as slots free (drain + poll-kling cron)
- [ ] Failed-over-limit attempts report `billing: [{"amount":"0"}]` (not charged)

## 7. Moderation refusal — settles the open billing question (~0–3 units)

Submit a prompt expected to trip content policy (e.g. a named public figure in a
compromising scenario — deliberately policy-violating, that is the point of this step).

- [ ] Either a 1301 at submit (no task created, row `failed`, **full refund**) or an async
      `failed` with a moderation message (row `failed`, **full refund**)
- [ ] Record `billing[]` for the failed task — **this is the one remaining Outstanding
      Question in the plan**: whether a moderation failure charges units. Note the answer in
      the plan's Outstanding Questions and in ENG-205.
- [ ] The row was NOT re-routed to another model (Kling is outside the moderation-fallback
      chain, R16)

## 8. Cancel mid-flight — 0 extra units

- [ ] Cancel a `processing` Kling row from the UI; verify `cancelled` + refund, and that a
      late webhook/poll for it acks `ignored` without resurrecting it

## 9. Balance after + margin sanity

- [ ] `GET /account/costs` again; spent units reconcile with the sum of `billing[]` amounts
      observed above (successes only)
- [ ] Update the utilisation note in `the video model and credit registries in code` if the trial
      package will expire with significant breakage

## Sign-off

All boxes above checked → open the un-hide PR (**four** one-line registry deletions — Motion
Control was pulled in from ENG-208 after this runbook was written) referencing this runbook
run, with the observed callback shapes and the moderation-billing answer noted.

### Run record — un-hidden 2026-08-03 on an INCOMPLETE runbook

The un-hide shipped without every box ticked. That was a deliberate operator call, recorded
here so nobody later reads the shipped state as a completed validation.

**Covered**, by an operator smoke pass against a preview deployment with the four models
temporarily un-hidden: the picker and its exact visible set, a 720p silent generation end to
end, the audio price invariant (audio on must not change the credit charge), 1080p at double
credits, Turbo's absent first/last-frame and audio controls, Motion Control's cap-then-
reconcile refund, the 5-slot queue under a 7-submit burst, and cancel-with-refund.

**NOT covered, and still open:**

- [ ] **The webhook leg — untested anywhere.** A preview build has no `NEXT_PUBLIC_SITE_URL`
      (it is Production-only), so `klingCallbackUrl` was `undefined` and no `callback_url`
      was ever sent. Every preview completion arrived through the `poll-kling` cron. The
      webhook route has therefore never received a real Kling callback.
- [ ] **KTD4 — which callback shape Kling sends.** Unanswerable while the above is true. The
      dual-shape parser (`succeeded` vs legacy `succeed`) remains unexercised in production.
- [ ] **`billing[]` on a moderation-refused task.** The classification path is coded and
      unit-tested (1300/1301 → `moderation` → full refund, plus the message-only async
      arm), but no live refusal has been observed.

**Why shipping anyway was defensible:** the poll cron reconciles every minute and is the
mechanism that completed every smoke generation, so a broken webhook degrades completion
latency to ~60s rather than breaking completion. **Close the first two by checking
`completed_via` on the first production generation** — `'webhook'` closes them, `'poll'`
means the webhook is silently failing and wants a look.
