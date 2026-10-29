# Wan 3.0 Live Validation Runbook (ENG-417)

*Last updated: 2026-10-27*

The gate on un-hiding any Wan 3.0 model. Run after the registry change is deployed and the
migration is applied.

Un-hide (`hidden: true as const,` → line deleted, one per model in `src/lib/ai/ai-video-models.ts`)
is a **separate PR** after every step below passes — never bundled with the integration itself.

## What is already proven, and what is not

The **raw provider call is proven.** Three live tasks succeeded on 2026-08-25/26 against
`dashscope-intl.aliyuncs.com` with the production `DASHSCOPE_API_KEY`:

| Task | What it settled |
|---|---|
| `37ebd957-41d0-4f10-8f6f-bba9543f9f3c` | Flat endpoint + existing key accept `wan3.0-video`; `video_url` host is `oss-accelerate.aliyuncs.com` |
| `415658ec-a95c-4986-9a8b-9c3066335d22` | The exact payload `buildWanOptions()`/`submitWanJob()` emit — incl. `prompt_extend: false`, `negative_prompt`, `ratio` — is accepted |
| `8e8ee1b9-7102-46d3-9541-5a92c0d3f82b` | 30s ceiling is real (`output_video_duration: 30.0`) |
| `ce2dd9e9-cf54-4040-ab27-4fcf85556e31` | `reference_video` is accepted; a 1s input plus 2s output completed and returned both authoritative usage durations |

**Our reference-video billing pipeline is NOT yet proven end to end.** The reference-video smoke
task above proves the provider payload and usage fields, but it did not go through the submit route,
credit deduction, successful-completion reconciliation, or storage download. The earlier image-based
R2V validation below did exercise the existing pipeline, but not the new video-input refund delta.
Do not treat the smoke task as a substitute for post-deployment pipeline verification.

The original raw-provider tasks likewise did not go through the submit route, the credit deduction,
the poll cron, storage download, or the refund path. That is what this runbook covers. Do not
treat the smoke tasks as a substitute.

## Local pre-PR validation — 2026-09-04

The application pipeline was exercised locally against the configured Supabase and DashScope
services. These rows passed through the real submit, poll, storage and billing paths:

| Check | Generation ID | Result |
|---|---|---|
| Wan 3.0 T2V, 5s/720P | `d2e1eed8-f546-45bc-8493-bdf9fb072203` | Completed; stored video; 5 credits |
| Wan 3.0 I2V, 5s/720P | `d3e1a574-a347-42e1-bde7-1c42d135f287` | Completed; stored video; 5 credits |
| Wan 3.0 R2V, 5s/720P | `3223b6ea-6b79-48ac-87ce-d2de3b0d9f06` | Completed; stored video; 5 credits |
| Wan 2.7 T2V regression, 5s/720P | `0eb1b64e-00b3-463f-a376-fc96ce598d3c` | Completed; stored video; 5 credits |
| HappyHorse 1.1 T2V regression, 5s/720P | `afb38d83-9e1d-4ab6-8d9b-36c796522804` | Completed; stored video; 5 credits |
| Wan 3.0 IP-policy rejection | `e16eb397-4f1d-42df-af17-b74ed66a3534` | Failed with provider context; `credits_refunded = true` |

The development submit log confirmed `model: "wan3.0-video"` on the wire for a Wan 3.0
submission, while registry tests pin that wire model for all three product modes. Route tests
additionally pin the 15s T2V/I2V ceiling, 10s R2V ceiling, 720P/1080P-only choices, and
pre-credit rejection of 480P.

This evidence clears the hidden integration PR. Production deployment/migration verification and
the separate un-hide gate below remain distinct steps.

## Prerequisites

- [ ] Migration `supabase/migrations/20260826_add_wan3_video_models.sql` applied to prod **by hand
      in the Supabase SQL Editor**, with its pre-flight `pg_get_constraintdef` diff run first.
      Then verify:

      SELECT conname, convalidated, pg_get_constraintdef(oid)
      FROM pg_constraint
      WHERE conrelid = 'public.ai_video_generations'::regclass
        AND conname = 'ai_video_generations_model_check';

      Expect `convalidated = true` and all three `wan3.0-*` values present. **Absent → every
      insert 23514s and the POST 500s.**
- [ ] Deployed code includes the registry entries and the `submitWanJob` wire-model read.
- [ ] No new env vars. No new SSRF/CSP entries. If you think you need either, something is wrong —
      Wan 3.0 reuses Wan 2.7's transport exactly.
- [ ] Temporarily un-hide **locally**, or submit via curl with a staff account — do not un-hide in
      prod to test.

## 1. One generation per mode (5s, 720P)

| Model | Input | Expect |
|-------|-------|--------|
| `wan3.0-t2v` | prompt only | $1.71 held (171 cents) |
| `wan3.0-i2v` | prompt + `imgUrl` | $1.71 held; media sent as `first_frame` |
| `wan3.0-r2v` | prompt + one `reference_image` | $1.71 held; images are not billed; media sent as `reference_image` |
| `wan3.0-r2v` | prompt + a reference clip | $6.81 held (5s output + the 15s clip allowance), then settle to the seconds DashScope reports |

For each, verify the full arc:

- [ ] Row inserted with `model` = the registry key (`wan3.0-t2v`, not the wire model) and
      `provider` = `dashscope`
- [ ] **The request on the wire carries `model: "wan3.0-video-prime"`** (`WAN3_WIRE_MODEL`) — check the
      `[dashscope] submitWanJob request:` dev log. This is the one genuinely new failure mode; if
      it shows the registry key, the wire-model read regressed and DashScope will 400.
- [ ] Row `pending` → `processing` with `external_task_id` set
- [ ] Poll cron `/api/cron/poll-dashscope` completes it (`status: completed`) — there is no
      webhook for DashScope, polling is the only completion path
- [ ] Video downloaded to our storage and plays in the app (not just the provider URL — that
      expires in 24h)
- [ ] Usage deducted exactly once; the hold matches `videoUsageCents` for that mode (5s at 720P is $1.71; a reference clip holds $6.81 and then settles down, never above the hold)

## 2. Failure and refund path

- [ ] Submit a prompt that trips moderation (`DataInspectionFailed`). Expect: row `failed`, a
      user-facing message from `getDashScopeUserMessage`, and **credits refunded exactly once**
      via `refundVideoCredits` (`refund_credits` RPC, idempotent on `p_video_gen_id`).
- [ ] Re-run the refund path twice on the same row if possible; the RPC returns `-1` on the second
      call (already-refunded sentinel), which is **not** an error.

## 3. Regression — the shared DashScope path

`submitWanJob` changed for every DashScope model, so confirm the neighbours still work:

- [ ] One `wan2.7-t2v` generation completes end to end
- [ ] One `happyhorse-1.1-t2v` generation completes end to end

Both should be unaffected (their `modelId` equals their registry key, so the new read is a no-op),
but this is the assertion that proves it rather than assuming it.

## 4. Bounds hold

- [ ] The form refuses > 15s on T2V/I2V and > 10s on R2V
- [ ] Only 720P and 1080P are offered — no 480P
- [ ] A crafted request with `duration: 30` or `resolution: '480P'` is rejected or clamped
      server-side, not silently honoured (the client is never trusted for billing inputs)

## 5. Un-hide

Only after 1–4 pass. Separate PR:

- [ ] Delete the three `hidden: true as const,` lines
- [ ] Update the two visible-picker assertions in `src/lib/ai/__tests__/ai-video-models.test.ts`
      (the `getVisibleModelGroups` wan-family list and the full visible-model list) — they pin the
      picker deliberately and will fail until updated. The Wan 3.0 `ships hidden` test must be
      updated or removed in the same change.
- [ ] Confirm the picker shows Wan → 2.7 / 3.0 as two variants of one family

## Notes

- `hidden` is a compile-time literal with no env or DB switch behind it. Re-hiding costs a code
  change and a redeploy, not a flag flip. That is the cost if these need to come out in a hurry.
- Wan 3.0 is **studio-only**. The agent path routes through `autoModel()`, a hardcoded
  HappyHorse/Seedance binary that does not read the registry, so no agent traffic can reach these
  models. Agent exposure would be a deliberate separate change.

## Reference — what Wan 3.0 is and how it is priced

Kept here because `docs/AI-VIDEOS.md` and `docs/reference/video-model-pricing.md`, where this
originally lived, were removed in the documentation cleanup. The registry entries in
`src/lib/ai/ai-video-models.ts` are the source of truth for limits and rates; this section
explains the decisions behind them.

### Integration

**Same everything as Wan 2.7**: same `dashscope-intl.aliyuncs.com` endpoint, same
`DASHSCOPE_API_KEY`, same submit/poll client, same poll cron, same SSRF allowlist and CSP entries.
Verified live, not assumed — the public docs advertise a workspace-scoped host
(`{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com`) that is **not** required.

**The one structural difference — registry key ≠ wire model.** Wan 3.0 is All-in-One: a *single*
wire model `wan3.0-video-prime` (`WAN3_WIRE_MODEL`) infers T2V/I2V/R2V from the media in `input`.
Our three registry entries are product-level modes and all declare `modelId: WAN3_WIRE_MODEL`.
`submitWanJob()` therefore reads `modelId` rather than sending the registry key — a no-op for every
Wan 2.7 / HappyHorse entry (where key === modelId) and mandatory here. Do not "normalise" those
three `modelId` values to match their keys; DashScope 400s on `wan3.0-t2v`. The shorter name
`wan3.0-prime` returns "Model not exist".

**Accepted parameters** (confirmed against a live task carrying the exact payload our builders
emit): `prompt_extend`, `negative_prompt`, `ratio`, `duration`, `resolution`, `watermark`. No
provider-client change was needed beyond the wire-model read above.

**Deliberately withheld in v1** — capability exists, product decision pending:

- **480P.** Verified working; omitted because our credit rate is resolution-only and integer, so
  480P would bill identically to 720P at 1 cr/s — pricing a draft tier as a delivery tier.
- `reference_audio`, `file` (document-to-video), `link` (webpage-to-video).

**Start and last frame (ENG-1743).** `wan3.0-i2v` takes an optional `lastFrameUrl`, stored on the
row like Kling's and sent as `media: [first_frame, last_frame]`. Verified live 2026-10-28 on
`wan3.0-video-prime`:

- A last frame alone fails with `InvalidParameter: last_frame must be accompanied by first_frame`,
  so the server refuses it before billing ("Last frame requires a first frame") and the Frames tab
  locks the Last frame card until a start frame is added.
- A last frame of another shape is accepted: the output follows the start frame's shape and the
  last frame is centre-cropped to fit (task `1a3c35e0-6b51-4235-a662-87b124626129`). The Frames tab
  shows a crop note; nothing is blocked.
- `first_frame` cannot ride with any reference type ("first_frame cannot be combined with other
  media types except last_frame"), which is why Frames and References are separate tabs.

**No custom soundtrack (ENG-1743).** Prime accepts `input.audio_url` without an error and then
ignores it: every video carries Wan's own generated sound (text, start frame, and start + last
frame all checked with a two-tone test file; the tones were under 6% of each output's sound).
`driving_audio` is not a Wan 3.0 media type. So Wan 3.0 T2V/I2V declare no `supportsAudio`, the
panel offers no soundtrack, and Auto sends a soundtrack to Seedance 2.5 as an audio reference
(a lone soundtrack asks for a picture). Live check tasks are on ENG-1743.

`reference_video` is admitted with one product upload (the provider allows up to five). The API
reserves against the full 15-second input cap, then reconciles once to DashScope's successful-task
`input_video_duration + output_video_duration`. The browser duration is validation metadata only;
it never reduces the wallet hold.

### Provider cost and margin

Since ENG-1729 every Wan 3.0 mode calls **`wan3.0-video-prime`** (`WAN3_WIRE_MODEL` in
`src/lib/ai/ai-video-models.ts`), the faster tier. The standard `wan3.0-video` it replaced listed
$0.05 / $0.10 / $0.20. Prime, Singapore (international) list price, checked 2026-10-27 on
alibabacloud.com/help/en/model-studio/wan3-0-video-prime:

| Resolution | List/second | With 8% tax (our rate) | Exposed in product? |
|-----------|------------|------------------------|---------------------|
| 480P | **$0.068** | — | No — see above |
| 720P | **$0.14** | $0.1512 | Yes |
| 1080P | **$0.28** | $0.3024 | Yes |

- Flat rate — audio is **not** surcharged (contrast Kling, where audio is +50%), so there is no
  margin trap in leaving it on.
- Reference **images** are not billed. Reference **video** is billed on the combined
  input + output seconds DashScope reports; the hold reserves the full 15 s clip allowance and
  the settle step refunds down to the reported usage (it never charges more than the hold).
- Model supports 2–30s output and a `-1` "smart duration" mode. ENG-1531 opened the full 2–30s
  range on T2V, I2V and R2V; with a reference video, input + output must stay within 30s.

Usage charged = rate with tax × billed seconds × 2.25, rounded up to a cent
(`videoUsageCents` in `src/lib/usage/prices.ts`). Worked: 5 s at 720P = 5 × $0.1512 × 2.25 =
**$1.71** (was $1.22); 5 s at 1080P = **$3.41** (was $2.43); a 5 s 720P reference job holds
(5 + 15) × $0.1512 × 2.25 = **$6.81** (was $4.86).

Verified live 2026-08-25/26 (ENG-417): tasks `37ebd957-…` (480P/2s), `415658ec-…` (full pipeline
payload incl. `prompt_extend` + `negative_prompt`), `8e8ee1b9-…` (30s ceiling, returned
`output_video_duration: 30.0`).
