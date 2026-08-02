---
title: Kling Video Models - Plan
type: feat
date: 2026-07-30
topic: kling-video-models
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Kling Video Models - Plan

## Goal Capsule

- **Objective:** Add Kling as a fourth AI Videos provider, with Kling 3.0 as the default Kling model and Turbo plus Omni exposed alongside it.
- **Product authority:** Ken (ENG-205).
- **Open blockers:** None remaining for planning. API access was acquired 2026-07-30 and the key is live; the documentation unknowns that gated this brief were resolved 2026-07-31 (see Outstanding Questions).
- **⚠ HARD DEADLINE — the trial package expires 2026-08-29.** 1,000 units, no rollover, no extension; whatever is unspent on that date is forfeited. R5 requires a live end-to-end generation before any Kling model is un-hidden, so **plan, build, and validate must all complete inside this window**, or the package must be re-bought to finish the work. Build starts as soon as the Omni scope question in R2 is locked (decision, Ken, 2026-07-31). Concurrency is 5 on this package against 20 on Standard, so R9's queue sizing is calibrated to the *trial* ceiling and will be conservative if a Standard package is bought later.
- **R2 is locked (Ken, 2026-07-31): all three models ship — 3.0, Turbo, and Omni.** Omni keeps its row on `refer_image`. This was the last gate on starting build.
- **Tracking:** ENG-205 (repurposed from the scoping spike to the build ticket; the spike's verified capability matrix and margin analysis live in its findings comment). Deferrals in Scope Boundaries are filed as sub-issues: ENG-207 Kling 2.6/2.5 Turbo, ENG-208 Motion Control and Omni-with-video, ENG-209 `autoModel` routing, ENG-210 Seedance 2.0 Mini.

---

## Product Contract

### Summary

Kling 3.0, Turbo, and Omni become selectable models in the AI Videos studio, shipped hidden until live-tested. Kling is offered at both 720p and 1080p; Seedance 2.0 stays 720p-only. The existing resolution-only credit rate carries over unchanged, so there is no billing work and no pricing migration.

### Problem Frame

Seedance 2.0 is the most expensive model in the roster at $0.15/s for 720p — above HappyHorse 1.1 at $0.14/s — and it is also the auto-route default for Story Studio face-less shots and all reel b-roll. That combination puts our highest-volume path on our thinnest margin: 40% at Starter, 10% at Enterprise, before compute, storage, TTS, or the GPT Image 2 keyframe that precedes most video generations.

Kling's published rates undercut it at every tier. The cheapest usable configuration is $0.084/s at 720p and $0.112/s at 1080p, and even Kling's most expensive non-4K configuration ($0.126/s and $0.168/s) beats Seedance. Nothing in the roster currently offers 1080p at a defensible margin: Seedance 2.0 is capped at 720p in config, and its 1080p rate of $0.37/s would lose money on Pro and Enterprise packages.

A second, non-price reason: Seedance 2.0 gates real or AI faces behind BytePlus Advanced Creation Rights at $14k/year minimum, plus company KYC scoring "High" and per-face QR verification, and guarantees no concurrency above roughly 10 jobs without a $400k/year commitment. That gate is why face-bearing shots route to HappyHorse at 16% Enterprise margin today. Whether Kling has an equivalent gate is unknown and is the single most consequential unknown in this brief.

### Key Decisions

- **Kling 3.0 is the default Kling model.** It carries both a silent and an audio mode in one entry, so one registry entry covers the cheap path and the audio path. Turbo is audio-native with no silent mode; Omni's distinguishing mode needs a video input.

- **Silent is the default, audio is an opt-in toggle.** Audio costs +50% on Kling ($0.084 to $0.126 at 720p). This diverges from `seedance-2-0`, which ships `generateAudio: true` because audio is free on Seedance — its price split is video-input, not audio. Two models in the same picker will therefore have opposite audio defaults. Accepted: the saving is worth the inconsistency, and our pipelines narrate separately through ElevenLabs and Qwen TTS, so paid provider audio is usually discarded anyway.

- **Kling gets the 1080p tier; Seedance 2.0 stays 720p-only.** A model is safe at 1080p only when its 1080p cost is at most twice its 720p cost, because the credit rate doubles. Kling is 1.33x, Wan 2.7 is 1.50x, HappyHorse 1.1 is 1.29x — Seedance 2.0 is 2.47x and is the only model in the roster that breaks the rule. Raising 1080p to 3 credits per second would fix Seedance by overcharging every other model, so the cheaper answer is to leave Seedance where it is.

- **The credit rate stays resolution-only and model-agnostic.** `calculateVideoCreditCost` already covers every Kling variant profitably, so no pricing change is needed. Model-specific pricing would also break the ENG-397 moderation auto-fallback, which works precisely because cost is resolution-only: a Seedance-to-HappyHorse-to-Gemini re-route keeps the row's original charge with no refund or recharge.

- **Variants ship in two stages.** Turbo and Omni-without-video-input are drop-in registry entries. Omni-with-video-input and Motion Control need new input surfaces — a video upload and a motion path — which is closer in size to the Gemini edit-mode work than to a config entry. Stage them behind the first pass.

- **Ship `hidden: true` until live-validated.** Matches Gemini Omni Flash and `seedance-2-0-fast`.

- **Kling is prepaid, not consumption-billed, so utilisation is a margin input.** Kling sells expiring unit packages — 100 or 1,000 units at $0.098/unit with 30-day validity, or 5,000 to 60,000 units at $0.140 falling to $0.126/unit with 180-day validity. There is no pay-as-you-go tier and no rollover or extension. Effective cost is therefore `unit price / utilisation`, unlike BytePlus and DashScope which bill only what we consume. Buy in sizes we expect to consume at least 70% of inside the validity window, and start on the $9.80 trial.

### Requirements

**Model exposure**

- R1. Kling 3.0 is the default selection among Kling models in the AI Videos studio model picker.
- R2. Kling 3.0 Turbo and Kling 3.0 Omni (without video input) are selectable alongside it. **Omni's justification, settled 2026-07-31:** at the API level `/omni-video/kling-3.0-omni` accepts three input types `/image-to-video/kling-3.0` does not — `refer_image`, `feature_video`, and `base_video`. Two are video inputs and are deferred, so **Omni's only in-scope addition over 3.0 is `refer_image`**: images used as scene and style references rather than as first/last frames, up to **7** when no reference video and no video-role elements are present. It prices identically to 3.0 ($0.084/s at 720p silent), so the capability is free, and the studio already carries a reference-image surface — `requiresReferences` is an existing registry flag with two models using it — so no new input surface is required. Omni earns its row on `refer_image` alone; if style and scene references are judged unwanted, Omni becomes a same-price duplicate of 3.0 that additionally *loses* Motion Control, and should be cut from v1.
- R3. Audio defaults to off for every Kling model, with a user-facing toggle to enable it.
- R4. Kling models offer both 720p and 1080p.
- R5. All Kling entries ship `hidden: true` until a live generation has been validated end to end.

**Billing**

- R6. Kling generations bill on the existing resolution-only rate — 1 credit per second at 720p, 2 at 1080p — with no change to `calculateVideoCreditCost`.
- R7. Seedance 2.0 remains 720p-only; this brief does not add a 1080p option to it.
- R8. Every exposed Kling configuration clears a positive margin at the Enterprise per-credit rate, assessed at the *effective* unit price after breakage rather than the purchased unit price.
- R9. Kling submissions respect the package's bundled concurrency ceiling — 5 on trial, 20 on standard — through the same global queue that bounds BytePlus jobs. **The queue must be proactive, and a 1303 at submit must not be treated as the over-limit signal.** Measured 2026-07-31: submitting 7 tasks against a cap of 5 returned **HTTP 200 with `code: 0` for all seven**, created seven task IDs, and then failed two *asynchronously* with `message: "parallel task over resource pack limit"`. The documented behaviour — an immediate 1303 — is only one of two ways over-limit surfaces. A client that trusts the 200 will deduct credits and mark a row `processing` for work that was never going to run, so the adapter must also classify that message as a **retryable infrastructure failure, never a generation failure** (no user-facing refusal, re-queue instead).

  **Queue shape, decided by Ken 2026-07-31: FIFO where queueing is needed, reusing the Seedance 2.0 pattern rather than a Kling-specific mechanism, and honouring the existing global per-user concurrency limit.** Kling's account-level ceiling (5 on trial, 20 on Standard) is a *provider* bound that sits above the per-user bound; both apply, and the provider bound is the one that produces the accepted-then-failed behaviour above. No new queueing primitive is introduced — Story Studio's existing drain already orders oldest-first and heals leaked slots, and Kling joins it.

**Integration safety**

- R10. Kling's CDN hostname is added to the SSRF allowlist, `media-src`, and `connect-src`. All three, or the failure is silent. **The observed host is `v15-kling-fdl.klingai.com`** (measured from real completions, 2026-07-31) — which appears in **none** of Kling's own documentation examples, where `p2-kling.klingai.com`, `v4-kling.kechuangai.com`, and `s15-kling.klingai.com` are used for input samples. Allowlisting from the docs would have shipped a silent failure. The `v15-` prefix also reads as a numbered pool, so a literal single-host entry is fragile; the allowlist should match the `klingai.com` suffix rather than pin one hostname, and note `kechuangai.com` is a *second* Kling-operated domain seen on input assets.
- R11. A widening migration for the model and provider CHECK constraints on `ai_video_generations` is written for manual application before any Kling row is inserted.
- R12. Provider behavior is driven by config flags (`requiresImage`, `requiresReferences`, `supportsAudio`, `provider`), never by hardcoded model-ID string comparisons in route or form code.
- R13. Credits deduct upfront and refund on failure, and completion is claimed by compare-and-swap so webhook and poll paths cannot double-process a row. **A Kling task that ends `failed` — including a moderation failure — refunds the user in full, whether or not Kling charged us for it** (product decision, Ken, 2026-07-31). Our refund is therefore unconditional on Kling's own billing behaviour: if Kling turns out to charge for moderated failures, that cost is absorbed as margin and must appear in the margin table, never passed to the user.
- R19. **The webhook is the primary completion path**; polling is the reconciliation fallback, not the mechanism (decision, Ken, 2026-07-31). `options.callback_url` is set on every submission, and the poll exists to catch missed or late callbacks. This matches the BytePlus precedent, and both paths converge on the same CAS claim required by R13.
- R14. Kling output URLs are reuploaded to our storage before the row is marked `completed`. **No longer conditional** — Kling states results are hotlink-protected and **deleted after 30 days**, so a stored provider URL is guaranteed to rot.
- R15. Negatives ride inline through the shared Seedance prompt kit rather than a second bespoke path. **No longer conditional** — Kling has no `negative_prompt` field; its docs state the single `prompt` text "can include both positive and negative descriptions," the same shape the Seedance kit's `withConstraintTail()` already targets.

- R17. **Kling requests send `settings.multi_shot: false` explicitly.** The API default is `true`, which makes Kling 3.0 and Omni auto-plan shot transitions and return a *multi-cut* video from a single prompt. Every surface this brief touches expects one continuous clip: the AI Videos studio renders a single asset, and Story Studio treats a shot as the atomic unit and stitches seams itself. Kling's user guide states that with Multi-Shot on "the model will generally follow the prompts" but "will flexibly adjust" if a scene suits a single shot — so the cut count is non-deterministic, and the failure mode is silent: a valid video returns, just not the one the pipeline assumed. Multi-shot is a genuine capability worth exposing later, but it must be opt-in.
- R18. Kling 3.0's `settings.audio` enum (`native`/`off`) and Motion Control's (`original`/`off`, defaulting to `original`) are not interchangeable. Any shared audio toggle resolves the enum per endpoint rather than assuming one vocabulary.

**Non-regression**

- R16. `autoModel`, Story Studio shot routing, and reel b-roll defaults are unchanged — Seedance and HappyHorse remain the routed models everywhere.

### Acceptance Examples

- AE1. Audio default. **Covers R3.** **Given** a user selects Kling 3.0 with no options changed, **when** they submit, **then** the request is silent and billed at 1 credit per second at 720p.
- AE2. Audio opt-in. **Covers R3, R6.** **Given** a user enables the audio toggle on Kling 3.0, **when** they submit at 720p, **then** audio is requested and the credit charge is unchanged, absorbing the higher provider cost into margin.
- AE3. Resolution asymmetry. **Covers R4, R7.** **Given** a user opens the model picker, **when** they select Seedance 2.0, **then** only 720p is offered; **when** they select any Kling model, **then** 720p and 1080p are both offered.
- AE4. Missing migration. **Covers R11.** **Given** the CHECK-constraint migration has not been applied, **when** a Kling generation is submitted, **then** the insert fails and the user's credits are refunded rather than silently consumed.

### Success Criteria

- Every exposed Kling configuration holds a positive margin at Enterprise. Among configurations this brief actually exposes, the worst case is **3.0-with-audio at 720p**, clearing roughly 24%. Motion Control and Omni-with-video share that $0.126/s rate but are deferred (see Scope Boundaries), so they do not bear on this criterion.
- A Kling generation completes end to end and stores a permanent URL that outlives any provider CDN expiry.
- No change in behavior on any Seedance or HappyHorse path, verified by the existing AI Videos and Story Studio tests.
- The margin table in `docs/reference/video-model-pricing.md` covers Kling and Seedance 2.0 and matches the vendors' current published rates.

### Scope Boundaries

**Deferred for later**

- Omni with video input, and Motion Control — both need new input surfaces (video upload, motion path).

  **Motion Control is not a 3.0 feature; it is its own capability with two model variants**, and it is available on exactly the models the rest of this brief does *not* centre on. Per Kling's capability map it is supported on **Kling 3.0** and **Kling 2.6**, and is **unsupported on 3.0 Turbo and on 3.0 Omni** — the reverse of the first/last-frame split, where Omni is supported and 2.6 is limited. Two endpoints. Diffed field by field on 2026-07-31, the request shapes differ in **exactly one respect — Element support** — and are otherwise identical (same required `character_orientation`, same `original`/`off` audio enum, same 720p/1080p ceiling with no 4K, same image and video constraints, same options, callback, and task-query surface):

  | Variant | Endpoint | 720p | 1080p | Accepted `contents[].type` |
  |---|---|---|---|---|
  | Motion Control 3.0 | `POST /motion-control/kling-3.0` | 0.9 Units ($0.126)/s | 1.2 Units ($0.168)/s | `prompt`, `image`, `video`, **`element`** (max 1) |
  | Motion Control 2.6 | `POST /motion-control/kling-2.6` | 0.5 Units ($0.07)/s | 0.8 Units ($0.112)/s | `prompt`, `image`, `video` |

  The 2.6 variant is **44% cheaper at 720p and 33% cheaper at 1080p**, and the single field that differs, `element`, is what the premium buys. Per Kling's Motion Control user guide, 3.0 Motion Control "builds upon the Motion Control introduced in VIDEO 2.6" and its upgrade is specifically **facial consistency** — stable features and expressions through complex, multi-angle, long-duration motion. **In Motion Control an Element is a face and nothing else**: the guide states the Element Library "only uses facial information for reference. It does not include clothing, hairstyle, makeup, or props." Element binding also requires `character_orientation: video`.

  That makes the 3.0 premium land on precisely the axis this brief cares about — faces are the non-price argument for Kling, since Seedance gates them behind $14k/year and face-bearing shots currently sit on HappyHorse at 16% Enterprise margin. **If facial identity consistency is not required, 2.6 is the same integration at a lower price**, so do not assume the 3.0 endpoint is the right target. Both take `settings.audio` on a **different enum from the rest of the 3.0 family**: `original`/`off` defaulting to `original`, where 3.0 text-to-video and image-to-video use `native`/`off` defaulting to `off`. A shared audio-toggle abstraction must not assume a single enum.

  Reference-video constraints: `.mp4`/`.mov`, max 100MB, 340-3850px, minimum 3s, and a maximum that depends on orientation — 30s when matching the video's character orientation, 10s when matching the image's.

  **The billing hazard whoever picks this up must design for**: Kling states "deduction is calculated based on the output video duration," and the output may be *shorter* than the supplied motion video because the model extracts only the usable continuous motion (it needs at least 3s of usable motion to produce anything). The charge is therefore unknowable at submit time, which our deduct-upfront credit model (R13) cannot express. It needs the charge-the-cap-then-refund-to-observed pattern already used for Gemini Omni Flash, not the standard path. Duration also **rounds to the nearest whole second** for billing — 3.4s bills as 3s, 3.6s as 4s.

  The user guide is blunter than the API reference on who absorbs the truncation, and states it twice: when the model shortens the output because the motion was too complex or too fast, "the consumed Credits are **non-refundable**." So a caller who submits a 20s reference and receives 8s has no recourse with Kling — meaning **we** would absorb it, or pass a failure to a user who was charged. That is a product decision, not just an adapter detail, and it should be settled before Motion Control is scoped in.

  Note the guide quotes prices in consumer **Credits** (12/9 per second for 3.0, 8/5 for 2.6), which are unrelated to the API **Units** above and are internally inconsistent in Kling's own table — rows labelled "Professional 12 credits/s" carry worked examples computed at 9. Do not cite the guide's figures for API costing.
- Making Kling an auto-route target in `autoModel`, Story Studio, or reel b-roll. The cost case for this is strong but it is a separate change with its own regression surface.
- 1080p for Seedance 2.0, which needs either its own credit rate or an accepted loss at Pro and Enterprise.
- Evaluating Seedance 2.0 Mini at $0.08/s. It is not in the model registry, needs no new provider work, and may be a cheaper win than this brief — it deserves its own ticket.
- **Kling 2.6 and 2.5 Turbo at $0.042/s (720p silent).** Verified against Kling's published pricing table on 2026-07-31: both are **half** the $0.084/s of Kling 3.0, this brief's default, and roughly 3.5x cheaper than Seedance 2.0. Because the highest-volume path in the Problem Frame is silent b-roll, 2.6 targets precisely the traffic this brief is trying to make cheaper, and would deliver about double the margin gain there. Deliberately deferred to keep this brief shippable, not because the case is weak — **it deserves its own ticket, and that ticket is worth more than this one on the b-roll path alone.** Caveats that make it a genuine evaluation rather than a swap: 2.6 caps at 3-10s against 3.0's 3-15s, its first/last-frame support is 1080p-silent-only at $0.07/s, its 720p text-to-video is silent-only, it has no multi-shot and no Element control, and its quality against 3.0 is unmeasured. Kling 2.1 and 1.6 at $0.056/s sit in the same unevaluated band.

**Outside this brief**

- Kling 4K. At $0.42/s against 2 credits per second it returns roughly 16% at Starter and is negative at Enterprise. It needs a dedicated credit rate to be viable.
- Kling Avatar. At $0.056/s it is the cheapest thing Kling sells, but it duplicates the HeyGen Avatar Studio already shipped at `/dashboard/ai-avatars` on a different product surface.

### Dependencies and Assumptions

- ~~**Kling API access is a hard prerequisite.**~~ **Acquired 2026-07-30.** Trial package `Trial-Video-1000Units-5Con-1Months`: 1,000 units at $0.098, 5 concurrent, **expires 2026-08-29 with no rollover**. The 30-day clock is the real constraint on this brief now — unused units are forfeited, so capability probing should front-load.
- **Kling's effective unit price depends on which package we buy, and on how much of it we use.** $0.140/unit at list (Standard 1-2), $0.126 at Standard 3-5, $0.098 on the first-buy trial. Every per-second figure below is quoted at the $0.140 list rate, so the realistic steady state is roughly 10% cheaper. Breakage cuts the other way: a package consumed at 60% costs `$0.126 / 0.6 = $0.21` per used unit, which pushes the most expensive Kling configuration negative at Enterprise. Breakeven utilisation at Enterprise is about 45% for Kling 3.0 silent and about 68% for the worst configuration.
- **BytePlus rates are also list.** Its concurrency and creation rights are negotiated against annual spend, so real cost there may also be lower. Discounts on either side only improve the case.
- **Seedance's per-second figures assume 24fps.** Its cost is token-based on width x height x fps x duration, and we send no fps parameter anywhere in the video path, so the BytePlus default applies. At 30fps, Seedance 720p would rise to roughly $0.19/s. Kling bills flat per second and is unaffected.
- **Aspect ratio does not change cost.** 9:16 at 720p is 720x1280, the same pixel count as 1280x720.
- **Capability assumptions, mostly unverified.** The Kling docs site is a client-rendered shell with no scrapable API content, so first-and-last-frame support, submit shape, output-URL behavior, CDN hostname, failed-generation billing, duration bounds, and aspect-ratio support remain unknown. R13 and R14 are written conditionally for this reason. Auth and concurrency are now verified — see Outstanding Questions.

### Outstanding Questions

**Resolved 2026-07-31 from Kling's published API docs** (`kling.ai/document-api`, read as the `.md` LLM-optimized variants listed in `llms.txt`; the HTML shell is client-rendered and yields nothing)

- **No likeness licensing tier exists.** The Terms of API Paid Service contain no BytePlus Advanced-Creation-Rights equivalent: no annual minimum, no company KYC score, no per-face QR verification. Section 8.3 instead places the obligation on *us* to hold portrait rights and consent — an indemnity clause, not a purchasing gate. Enforcement is runtime moderation (error `1301`, content security policy). **This was the brief's most consequential unknown and it resolves in Kling's favour**: unlike Seedance, face-bearing shots need no contract to attempt. The residual risk is the moderation *block rate*, which is unmeasured and cannot be read from docs.
- **First and last frame in one request: supported on 3.0 and 3.0 Omni, NOT on 3.0 Turbo.** Turbo's own docs say "First Frame + Last Frame and Last Frame-only are not supported yet." Kling can therefore carry Story Studio seams, but only on the 3.0 path — which is already this brief's default (R1). A Turbo default would have silently forfeited the capability. Last-frame-only is unsupported everywhere on 3.x.
- **The submit path is asynchronous, with both webhook and polling.** `POST` returns `{id, status: "submitted"}`; `options.callback_url` then fires on status change, and `GET /tasks?task_ids=` plus a cursor-paged `POST /tasks` cover polling. There is no synchronous variant, so none of the `maxDuration` 120-to-300 pressure Gemini's API forced. This is the same shape as the existing BytePlus webhook path.
- **Moderation billing is structurally answerable, not stated.** Error `1301` is an HTTP 400 at submit, so no task is created and nothing can be charged. A post-submit moderation failure instead surfaces as `status: "failed"` with the cause in `message`, and every task carries a `billing[]` array (`charge_type: cash|unit`, `amount`, `package_type`). Kling publishes no policy, but the charge is now directly observable per task rather than inferred — one deliberately-refused generation settles it.

**Also resolved, previously deferred**

- **Output URLs expire.** Results are hotlink-protected and **deleted after 30 days**. This settles R13/R14: reupload is mandatory, not conditional.
- **Duration bounds: 3-15s** on 3.0, Turbo, and Omni, at 1s granularity. Older Kling models are 5s/10s only. This is wider than Seedance and wider than the studio's current controls assume.
- **Aspect ratios: `16:9`, `9:16`, `1:1`** via `settings.aspect_ratio`. On image-to-video it is derived from the first frame; it is required only when no first frame or reference video is supplied.
- **Concurrency needs the global queue.** The limit is per account x model version x package type, **shared across all API keys**, and set by the highest-concurrency active package. A task holds its slot from `submitted` until completion **including failure**. Over-limit returns `1303`. There is **no QPS limit**. Kling explicitly recommends a task queue plus exponential backoff, which confirms R9.

**Resolved 2026-07-31 by live probe** — 7 text-to-video generations, Kling 3.0, 720p, silent, 5s, `multi_shot: false`; 21 of 1,000 units spent, 979 remaining

- **Photoreal faces are not blocked: 0 refusals in 6 attempts.** Close-up portrait of a woman, close-up of an elderly man's face, a two-person office conversation, a station crowd with visible faces, an over-the-shoulder cafe shot, and a suited news presenter addressing camera — all six produced video, with no `1301` at submit and no moderation failure after it. n=6 is a small sample and does not prove a low block rate across all content, but **zero blocks on the exact shot types that currently route to HappyHorse is a categorically different result from Seedance's licensing gate.** Named-public-figure likeness was deliberately not tested: that probes deepfake capability rather than the fallback-replacement question, and if a real-person-likeness policy answer is ever needed it should come from Kling's legal terms, not from an experiment.
- **Failed tasks are not charged.** Failures report `billing: [{"amount":"0"}]` with no `charge_type` and no `package_type`, and the account balance corroborates it arithmetically: 7 successes x 3 units = 21, and 1,000 - 979 = 21, with the two failures excluded. This supports R13's unconditional refund at no margin cost — though the evidence is from *concurrency* failures, since no moderation failure occurred to observe.
- **The published rate is confirmed live**: 3 units for a 5s 720p silent clip is exactly 0.6 units/s.
- **Requested duration is not returned duration.** Every 5s request produced a 5.041s asset, billed as 3 units — so billing rounds to the whole second while the file does not. Our own duration bookkeeping must not assume request and output are equal.
- **`/text-to-video` does not take `contents[]`.** It takes a **top-level `prompt` string**; only `/image-to-video`, `/omni-video`, and `/motion-control` use the `contents[]` array. A shared request builder that assumes the array fails on text-to-video with `1201 "prompt cannot be empty"` — a message that points at the prompt rather than at the schema, and cost a debugging cycle to find.

**Resolved 2026-07-30, verified against the live API**

- **Auth is a single static bearer token**, not an AccessKey/SecretKey pair and not JWT-signed — `Authorization: Bearer <key>`, 57 chars. Environment-variable shape is therefore one var, `KLING_API_KEY`, matching `DASHSCOPE_API_KEY` and `HEYGEN_API_KEY` rather than the two-var `TOS_ACCESS_KEY_ID`/`TOS_SECRET_ACCESS_KEY` pattern.
- **Both `api.klingai.com` and `api-singapore.klingai.com` accept the same key.** Region choice looks like a latency decision, not a credential-scoping one.
- **Concurrency is 5** on the trial tier, read from the package record rather than from docs — below the 20 the Standard tiers carry, so queue sizing calibrated here will under-represent the steady state.
- **`GET /account/costs?start_time=&end_time=` (epoch ms) reports remaining units**, giving a real balance probe for a prepaid model that would otherwise fail silently at exhaustion.

**Still open**

- Whether a *moderation* failure (as opposed to the concurrency failure observed) also reports `amount: "0"`. The probe produced no moderation failure to inspect. R13 is written so this does not block: the user is refunded either way.
- Whether the two regional hosts differ in latency or model availability. Both accept the same credential and both returned `code: 0`.
- The face block rate beyond n=6. Zero refusals is a strong directional signal, not a measured rate; if Kling becomes the routed model for face-bearing shots, this deserves a larger sample before `autoModel` changes.

Key Flows remain omitted. The request, response, submit, poll, and completion contracts are all now known and exercised against the live API — but this artifact is `requirements-only`, so sequencing them is `ce-plan`'s job rather than a gap to be filled here.

### Sources and Research

- Kling rate card: `kling.ai/dev/pricing`, read as server-rendered JSON. Billing basis 1 Unit = $0.14 per second at list. Every row cross-checks against Units x $0.14.
- Kling purchasing is prepaid packages only — no pay-as-you-go tier:

  | Package | Price | Units | $/unit | Validity | Concurrency |
  |---|---|---|---|---|---|
  | Trial | 9.80 | 100 | 0.098 | 30 days | 5 |
  | Trial | 98 | 1,000 | 0.098 | 30 days | 5 |
  | Standard 1 | 700 | 5,000 | 0.140 | 180 days | 20 |
  | Standard 2 | 2,100 | 15,000 | 0.140 | 180 days | 20 |
  | Standard 3 | 3,780 | 30,000 | 0.126 | 180 days | 20 |
  | Standard 4 | 5,670 | 45,000 | 0.126 | 180 days | 20 |
  | Standard 5 | 7,560 | 60,000 | 0.126 | 180 days | 20 |

  Trial discount is first-buy only, capped at 5 purchases. No rollover or extension on either tier. The $9.80 trial buys roughly 167 seconds of 720p silent Kling 3.0 at 0.6 units per second, which is enough to resolve the capability unknowns above.
- The package header reads "Full Video Capabilities Included" and lists Text-to-Video, Image-to-Video, Multi-image-to-Video, Multi-element Video Editing, Video Extension, Avatar, and Lip Sync. Capability access therefore appears bundled into the package rather than sold as a separate licence, unlike BytePlus Advanced Creation Rights. This does not settle whether real-person likenesses are permitted, which is a moderation question the pricing page cannot answer.
- Seedance 2.0 rate card: BytePlus ModelArk pricing docs. Token-based at $7.0/M tokens for 720p without video input, $7.7/M for 1080p. Their published per-second figures reproduce from their own formula: 720p 5s = 108,000 tokens = $0.756 against a published $0.76.
- Verified per-second cost, USD:

  | Model | 720p | 1080p |
  |---|---|---|
  | Kling 3.0 silent | 0.084 | 0.112 |
  | Kling 3.0 Turbo | 0.112 | 0.140 |
  | Kling 3.0 + audio / Omni + video / Motion Control | 0.126 | 0.168 |
  | Kling Avatar | 0.056 | 0.112 |
  | Seedance 2.0 | 0.150 | 0.370 |
  | Seedance 2.0 Fast | 0.120 | not supported |
  | Seedance 2.0 Mini | 0.080 | not supported |

- Credit packages: `src/lib/credits/constants.ts`. Starter $0.250/credit through Enterprise $0.167/credit; 30 free credits on signup.
- BytePlus creation rights, KYC, and concurrency-versus-commitment terms: `docs/reference/seedance-2-0-byteplus-tier-brief.md`.
- Provider integration surface: `src/lib/ai/ai-video-models.ts` (registry; `Provider` is derived from the registry so a new entry widens the union), `src/lib/ai/ai-video-providers.ts` (`ALLOWED_VIDEO_HOSTS`), `next.config.js` (`media-src`, `connect-src`), `src/lib/ai/seedance-prompt-kit.ts` (shared negatives).
- Provider dispatch is `if (provider === ...)` chains, not exhaustive switches — `src/app/api/ai-videos/route.ts` alone has roughly 13 provider branches, so TypeScript will not flag a new provider falling through them.
- Gemini Omni Flash is the closest precedent for adding a provider: `docs/reference/video-model-pricing.md` and the AI Videos gotchas in `CLAUDE.md`.
- **Kling API documentation, read 2026-07-31.** The HTML at `kling.ai/document-api` is a client-rendered SPA shell that yields no API content and returns HTTP 446 to non-browser user agents. The usable form is the LLM-optimized markdown: fetch `https://kling.ai/document-api/llms.txt` for the page index, then append `.md` to any doc path. Pages consulted: `guides/capability-map/video`, `guides/protocols/paid-service`, `api/get-started/{authentication,error-codes,concurrency-rules,callbacks}`, `pricing/base/video`, `api/video/3-0-turbo/{text-to-video,image-to-video}`, `api/video/3-0-omni/{text-to-video,image-to-video,video-omni}`, `api/video/motion-control` and `api/video/motion-control/2-6`.
- **The published rate card independently reproduces the pricing table used throughout this brief.** Every Kling per-second figure quoted above matches `pricing/base/video` exactly, including the 4K rows. No figure required correction.
- **Kling VIDEO 3.0 Model User Guide** (`kling.ai/quickstart/klingai-video-3-model-user-guide`, dated 2026-02-06), read the same way. Material points beyond the API reference:
  - **Multi-shot is two features, not one.** The `settings.multi_shot` boolean corresponds to the guide's "Multi-Shot" switch (model auto-plans transitions); the `"shot n, m, words;"` grammar in the API docs is the separate "Custom Multi-Shot" path, and the switch is its **prerequisite**. This is what R17 turns off.
  - **Element semantics are endpoint-specific and must not be generalised.** In 3.0 image-to-video an Element locks "characters, items, and the scene" and additionally **binds a voice tone** — the guide warns against re-specifying tone in the prompt when a subject carries a pre-bound one. In Motion Control the same field is facial-only. Elements are created from 2-4 reference images or from an uploaded/recorded character video, which also extracts a native voice.
  - **Native audio is materially richer than a TTS substitute**: multi-character coreference (3+ speakers matched to their own lines), five languages (Chinese, English, Japanese, Korean, Spanish) with mid-video code-switching, and named dialects and accents (Cantonese, Sichuanese, Beijing, Taiwanese, Northeastern; American, British, Indian). Dialogue in an unlisted language is **silently translated to English**. This does not overturn the audio-off default in R3 — our pipelines still narrate through ElevenLabs and Qwen — but multi-character lip-synced dialogue is not something silent-video-plus-TTS reproduces, so the decision is a cost trade rather than a no-loss one.
  - Native text rendering preserves signs, captions, and logos from a source image without displacement or blurring.
  - **A consumer/API divergence to watch**: the guide sells "Voice Control" as a 3.0 mode at +2 Credits/s, but the API capability map lists Voice Control as **unsupported** on 3.0 and available only on 2.6 image-to-video (1080p, 5s or 10s). The consumer product is ahead of the API here; do not scope against the guide's feature list.
  - Its pricing table is again consumer **Credits** (12/9/8/6 per second by mode and resolution), unrelated to API Units.
- **Prompt guidance exists but lives outside `document-api`.** `kling.ai/quickstart/motion-control-user-guide` (and the sibling VIDEO 3.0 / Element Library guides) carry the practical craft guidance; they are ordinary server-rendered pages, so plain `curl` plus tag-stripping reads them — no browser or scraping tooling required, despite the `.md` suffix trick not applying outside `document-api`. Substance for Motion Control: the prompt does **not** drive motion (the reference video does) but controls wardrobe, background, and added subjects; camera movement becomes prompt-controllable only under `character_orientation: image`; Element uploads should be facial close-ups chosen for the target result (front plus side views for head turns, neutral plus smiling for expressions, a video where identity fidelity matters most); and with multiple people in the first frame the largest on-screen person is chosen, with **no element selected at all** when two are similarly sized.
- Endpoint naming is not uniform and should not be pattern-guessed: `POST /text-to-video/kling-3.0`, `POST /image-to-video/kling-3.0`, `POST /omni-video/kling-3.0-omni`, `POST /motion-control/kling-3.0`. "Omni" is both a model id (`kling-3.0-omni`, priced separately) and a distinct endpoint, so the docs' combined "Kling 3.0 & 3.0 Omni" page headings describe two billable models, not one.
- **The callback protocol is real and documented** (`api/get-started/callbacks.md`), confirming R19. `options.callback_url` appears on the submit body of all three in-scope endpoints and fires on every status change. The payload carries task id, status, `outputs[].url`, `duration`, and a `billing[]` array with `charge_type`/`amount` — which is how the open moderation-billing question gets answered per task rather than by balance arithmetic.

---

## Planning Contract

**Product Contract preservation:** unchanged. R2's conditional ("cut Omni if references are unwanted") resolved in favour of keeping Omni; no requirement text was rewritten and no R-ID moved.

### Implementation Summary

Kling joins as a fourth provider by extending the four seams the existing providers already share — the model registry, the submit route's dispatch, the queue drain, and the completion/reupload legs — plus its own webhook receiver and poll cron. Two things are genuinely new rather than additive: the drain's concurrency counter becomes provider-scoped (Kling's ceiling is 5 against BytePlus's hundreds, and one shared counter cannot express both), and the submit route's per-provider `if`-chains for audio, duration, and resolution become registry lookups so a fourth provider stops inheriting the third's defaults by fall-through.

### Key Technical Decisions

**KTD1. The drain's concurrency counter becomes provider-scoped.** `drainPendingJobs` counts `processing` + `downloading` across every provider against a single `MAX_GLOBAL_CONCURRENT_JOBS`, whose default is BytePlus key-count × 200. Kling's ceiling is 5. Joined unchanged, Kling rows would be admitted whenever *total* activity is under a few hundred — the exact over-admission R9 warns about. Add a per-provider active count and a per-provider cap (`KLING_MAX_CONCURRENT_JOBS`, default 5).

This is **not** perfectly behaviour-neutral for BytePlus, and the difference should be made deliberately rather than discovered. Today DashScope and Google rows consume the same counter, so BytePlus's usable headroom is reduced by their activity. Scoping the counter per provider removes that coupling and gives BytePlus slightly *more* headroom than it has now. At a default ceiling of 200 per key against current DashScope volume the practical difference is negligible — but it is a real change, and it is in the direction of loosening a limit, so verify the BytePlus cap is still where it should be after the split rather than assuming the split preserved it.

Rejected: a Kling-only queue mechanism — R9 requires reusing the existing pattern, and Story Studio's drain already provides FIFO ordering and leaked-slot healing.

**KTD2. Over-limit is an asynchronous message, not a submit error.** Measured 2026-07-31: seven tasks against a cap of five returned HTTP 200 with `code: 0` and seven task ids; two then failed *asynchronously* with `message: "parallel task over resource pack limit"`. The documented immediate `1303` is only the other path. So the adapter classifies that message as **retryable infrastructure** — re-queue to `pending`, hold the charge, no user-facing refusal — and never as a generation failure. Trusting the 200 alone would mark rows `processing` for work that was never going to run.

**KTD3. Kling gets its own webhook receiver and poll cron.** Mirrors the BytePlus pair rather than teaching `/api/webhook/byteplus-video` a second payload shape and a second secret. The deciding factor is that the BytePlus receiver acks anything it does not recognise as `{ received: true }` — correct for BytePlus retry suppression, silently destructive for a second provider whose field names do not overlap.

**KTD4. The callback parser accepts both documented shapes and fails loudly on neither.** Kling publishes two mutually exclusive schemas sharing no field names, and its own docs disagree about which applies to 3.0 Omni:

| | New shape | Legacy shape |
|---|---|---|
| Task id | `id` | `task_id` |
| Status field | `status` | `task_status` |
| Success value | `succeeded` | `succeed` |
| Video URL | `outputs[].url` | `task_result.videos[].url` |
| Billing | `billing[]` | `final_unit_deduction` |

The Callback Protocol page calls the legacy shape "applicable to Kling 3.0 Omni and earlier models", while its own discriminator rule (model version in the path = new standard) and every in-scope endpoint's Query Task example say new. Two signals to one. Parse both, and treat an unrecognised payload as an error worth surfacing rather than a silent ack — the poll leg then reconciles it.

**KTD5. Per-model bounds come from the registry, not from provider conditionals.** This is R12 applied to code that predates it. `src/app/api/ai-videos/route.ts` resolves the audio flag (`:474-475`), duration clamp (`:419-420`), and resolution default (`:428-430`) through `if (provider === …)` chains with no Kling arm, so Kling silently inherits the DashScope tail: audio defaults to `true` when the caller omits it, duration floors at 2 (Kling's floor is 3), and resolution defaults to `'720P'` where Kling's enum is lowercase. The audio one is the costly one — audio is +50% on Kling and the credit charge is resolution-only, so a defaulted-on generation halves Enterprise margin from ~50% to ~25% with no error and no user-visible symptom. Derive all three from the registry entry the model already declares. Behaviour-identical for the four existing providers with one exception: `wan2.7-r2v`'s registry caps duration at 10s while the route currently allows 15, so registry-derivation tightens it. Only a non-form caller could have reached 11-15; treat the tightening as intended.

**KTD6. Request shape is per endpoint, and text-to-video is the exception.** `/text-to-video/*` takes a top-level `prompt` string; `/image-to-video/*` and `/omni-video/*` take a `contents[]` array. A shared builder that assumes the array fails on text-to-video with `1201 "prompt cannot be empty"` — a message that points at the prompt rather than the schema and already cost one debugging cycle during the probe.

**KTD7. The allowlist matches the `klingai.com` suffix, not a pinned hostname.** The observed output host `v15-kling-fdl.klingai.com` appears in none of Kling's own doc examples, so allowlisting from documentation would have shipped a silent failure. The `v15-` prefix reads as a numbered pool, making a literal single-host entry fragile. `kechuangai.com` is a second Kling-operated domain seen on input assets. The existing `isAllowedVideoUrl` already does suffix matching, so this is a one-line addition — but R10's three surfaces (SSRF allowlist, `media-src`, `connect-src`) must land together or the failure is silent.

**KTD8. The refund is unconditional on Kling's own billing.** R13. `billing[]` is observable per task, so record what Kling charged for diagnostics and margin tracking — but never gate the user's refund on it. If Kling turns out to charge for moderated failures, that lands on margin.

### High-Level Technical Design

Row lifecycle. The re-queue arc from `processing` back to `pending` is the Kling-specific addition — it is how KTD2's asynchronous over-limit failure avoids being mistaken for a generation failure.

```mermaid
stateDiagram-v2
    [*] --> pending: credits deducted, row inserted
    pending --> processing: submitted, task id returned
    processing --> pending: over resource pack limit (charge held, no refund)
    processing --> downloading: callback or poll reports success
    processing --> failed: task reports failed
    downloading --> completed: provider URL stored, reupload queued
    completed --> [*]
    failed --> [*]: credits refunded in full
```

Queue admission. Two independent ceilings apply — the existing per-user limit and the new provider limit — and the provider ceiling is the one that produces accepted-then-failed behaviour.

```mermaid
flowchart TD
    A[Kling submit] --> B{per-user active + quantity within limit?}
    B -->|no| R1[429, no charge]
    B -->|yes| C{Kling active below provider cap?}
    C -->|no| Q[insert pending; drain submits when a slot frees]
    C -->|yes| D[submit to Kling]
    D --> E{HTTP 200 and code 0?}
    E -->|no| F[classify error code, fail and refund]
    E -->|yes| G[status = processing]
    G --> H{async failure says over resource pack limit?}
    H -->|yes| Q
    H -->|no| I[terminal: succeeded or failed]
```

Completion path. The webhook is primary; the poll cron exists only to catch callbacks that never arrive; reupload is mandatory because provider URLs are deleted after 30 days.

```mermaid
sequenceDiagram
    participant K as Kling API
    participant W as webhook kling-video
    participant C as cron poll-kling
    participant D as ai_video_generations
    participant U as cron ai-video-reupload
    K-->>W: callback on status change
    W->>D: CAS processing to downloading
    W->>D: completed + provider URL, reupload_status pending
    Note over C: only fires when no callback arrived
    C->>K: GET /tasks?task_ids=
    C->>D: same CAS, same completion path
    U->>K: fetch provider URL
    U->>D: storage_path, reupload_status completed
```

### System-Wide Impact

- **The `Provider` union widens automatically.** `Provider` is derived from the registry and `PROVIDER_LABELS` is `Record<Provider, string>`, so adding `provider: 'kling'` is a compile error until the label is named. Use that as the forcing function to find dispatch sites — but note it only catches exhaustive records, not the `if (provider === …)` chains, which stay silent (the reason KTD5 exists).
- **Four known fall-through sites** where a new provider inherits another's behaviour: the three in `route.ts` from KTD5, plus `src/app/api/ai-videos/[id]/route.ts:94-111`, where anything not `dashscope` is polled as BytePlus — Kling would be polled with a Kling task id against a BytePlus key.
- **Reupload needs no work.** `src/app/api/cron/ai-video-reupload/route.ts` keys on `reupload_status='pending'` and `isAllowedVideoUrl`, both provider-agnostic. R14 costs only the allowlist entry.
- **Help content must not name the new models.** `src/lib/help/__tests__/knowledge-facts.test.ts` and `faq-entries.test.ts` derive hidden-model labels from the registry and assert help copy excludes them. Three hidden Kling entries join that set; adding help copy for them before un-hiding fails those tests.
- **No change to routing.** R16 — `autoModel`, Story Studio shot routing, and reel b-roll defaults stay on Seedance and HappyHorse. Kling is not added to the moderation-fallback chain.

### Risks & Dependencies

- **The trial package expires 2026-08-29 with no rollover.** 979 units remain. R5 blocks un-hiding until a live generation passes, so plan, build, and validate must all land inside that window. Front-load U1-U7 and leave slack for U8.
- **The callback shape is unresolved until a real callback arrives** (KTD4). The dual-shape parser is the mitigation; the poll leg is the backstop if both parse paths miss.
- **Concurrency sizing is calibrated to the trial's 5**, not Standard's 20. Moving to a Standard package means raising one env var, not changing code.
- **Moderation block rate is unmeasured beyond n=6.** Zero refusals on face-bearing shots is directional, not a rate. It does not block this plan because Kling is not a routing target here.
- **The 30-minute stale sweep is calibrated to a provider with hundreds of slots, not five.** `cleanupStaleJobs` fails and refunds any row in `pending`, `processing`, or `downloading` older than 30 minutes, measured from `created_at`. With BytePlus that rarely fires against a *queued* row because the queue drains fast. With five Kling slots, a modest burst can leave a legitimately-queued row waiting past 30 minutes, at which point it is failed and refunded despite nothing having gone wrong. See Open Questions.

### Open Questions

Both are deferred, not launch-blocking: each has a safe default an implementer can take without further input.

- **Does the stale sweep need a queue-aware exemption for Kling?** A row that is `pending` with no `external_task_id` has not been submitted to anyone and cannot be stuck at the provider — it is waiting on our own queue. Suggested default: exclude never-submitted pending rows from the age-based sweep and let the drain own them, rather than lengthening the timeout for everyone. Decide during U6, where the queue behaviour is already being changed.
- **Where does the provider concurrency cap live?** U6 names `src/lib/ai/kling-accounts.ts` by analogy to `byteplus-accounts.ts`, but that module exists to rotate multiple keys and Kling has exactly one — the analogy imports structure Kling does not need. Since KTD1 makes the counter provider-scoped in general, a small shared concurrency module is likely the better home than a per-provider one. Suggested default: shared module; fall back to the Kling-specific file only if the shared shape fights the existing BytePlus accessors.

---

## Implementation Units

### U1. Widen the model and provider CHECK constraints

**Goal:** Let Kling rows insert at all.
**Requirements:** R11.
**Dependencies:** none — must land before any other unit runs live.
**Files:** `supabase/migrations/20260731_add_kling_video_models.sql`
**Approach:** Follow `supabase/migrations-archive/20260714_add_gemini_omni_flash.sql` verbatim in shape — drop and re-add both constraints with the full additive value list, adding `kling-3-0`, `kling-3-0-turbo`, `kling-3-0-omni` to the model list and `kling` to the provider list. Manual-run only: Ken applies it in the Supabase SQL editor. Header must say so, and must say it is load-bearing.
**Patterns to follow:** the Gemini migration's comment header, which states the manual-run rule and the consequence of skipping it.
**Test scenarios:** *Test expectation: none* — DDL with no behavioural surface of its own. The missing-migration case is covered as an integration scenario in U6 (AE4).
**Verification:** constraint definitions in `pg_constraint` list all four providers and every historical model value; no existing row violates either constraint.

### U2. Register the three Kling models

**Goal:** Three hidden registry entries that drive the picker, validation, and defaults.
**Requirements:** R1, R2, R3, R4, R5.
**Dependencies:** U1.
**Files:** `src/lib/ai/ai-video-models.ts`
**Approach:** Add `kling-3-0` (default among Kling), `kling-3-0-turbo`, `kling-3-0-omni`, each `hidden: true`, `provider: 'kling'`. Note the registry key is not the wire identifier: every existing entry carries `modelId` as a value sent in the request *body*, but Kling puts the model in the request *path* (`/text-to-video/kling-3.0`). Store the Kling path segment (`kling-3.0`, `kling-3.0-turbo`, `kling-3.0-omni`) in `modelId` and let the client compose endpoint prefix plus `modelId`; do not let the dashed registry key and the dotted wire value drift into two hand-maintained lists. Duration range 3-15 step 1. Resolution choices `['720p', '1080p']`, default `720p`. Ratio `['16:9', '9:16', '1:1']`. `generateAudio` boolean option defaulting to **false** on all three — the first registry entry in the file where it does. Omni carries `requiresReferences: false` but accepts up to 7 optional reference images; Turbo omits first/last-frame support. Add `kling: 'Kling'` to `PROVIDER_LABELS` — the build fails until you do.

Two values must be stated rather than defaulted, both instances of the KTD5 fall-through class:

- **`quantity` max is 1 on all three entries.** The route derives it as `options.quantity?.max ?? 2`, so omitting the option silently permits two videos per submit against a five-slot provider ceiling. State it.
- **Omni's reference cap is 7, and the route's generic reference validation caps at 5.** Omni reaches that validation only if its references arrive through the shared `media` field; route Omni's references so the 7-image allowance is not silently truncated to 5, or state that 5 is the accepted v1 limit. Decide it in this unit rather than discovering it at submit time.
**Patterns to follow:** `seedance-2-0`'s entry shape; `gemini-omni-flash` for a hidden-on-arrival model.
**Test scenarios:**
- Each Kling entry reports `generateAudio.default === false`, and every non-Kling entry that has the option still reports `true` (pins the divergence deliberately rather than letting a later edit normalise it).
- Each Kling entry offers both `720p` and `1080p`; `seedance-2-0` still offers only `720p` (Covers AE3).
- All three Kling entries are `hidden`, so `ModelTabSelector`'s visible list is unchanged in length (Covers R5).
- `calculateVideoCreditCost` returns duration × 1 at `720p` and duration × 2 at `1080p` for each Kling id, identical to Seedance at the same inputs (Covers R6).
- `getDefaultOptions('kling-3-0')` yields duration 5, resolution `720p`, audio false.
- Each Kling entry declares `quantity.max === 1`, so the route's `?? 2` fallback is never reached.
**Verification:** `next build` type-checks; the picker renders no new tabs.

### U3. Derive audio, duration, and resolution bounds from the registry

**Goal:** Remove the provider fall-through that would hand Kling DashScope's defaults.
**Requirements:** R3, R12.
**Dependencies:** U2.
**Files:** `src/app/api/ai-videos/route.ts`, `src/lib/ai/ai-video-models.ts`, `src/lib/ai/__tests__/ai-video-models.test.ts`
**Approach:** Replace the three conditional chains (`:419-420` duration, `:428-430` resolution, `:474-475` audio) with lookups against the model's own registry entry. Add small registry accessors rather than reaching into `options` inline at the call site. Preserve two existing special cases explicitly: Gemini's server-pinned `720p` billing resolution, and Seedance 2.0's `-1` smart duration. This is a refactor of working code — behaviour must be identical for all four existing providers except `wan2.7-r2v`'s duration ceiling, which tightens from 15 to 10 to match its own registry entry.
**Execution note:** characterization-first. Pin current behaviour for all existing models before changing the resolution, so the diff proves equivalence rather than asserting it.
**Test scenarios:**
- For each existing model id, the resolved duration clamp, resolution default, and audio default match the pre-refactor values — table-driven across the whole registry, so a future model cannot silently change one.
- `wan2.7-r2v` clamps a 15s request to 10s (the one intended behaviour change).
- A Kling request omitting `generateAudio` resolves to **false**, not true (Covers AE1, R3).
- A Kling request sending `generateAudio: true` resolves to true and the credit charge is unchanged from the silent case at the same duration and resolution (Covers AE2).
- A Kling request for 2s clamps to 3s, not 2s.
- A Kling request omitting resolution resolves to lowercase `720p`, not `720P`.
- Gemini still bills at `720p` when the client sends `1080p`; Seedance 2.0 still accepts `-1`.
**Verification:** existing AI Videos and Story Studio suites pass unchanged (R16's non-regression claim).

### U4. Kling provider client

**Goal:** Submit, poll, and error-classification for the three endpoint shapes.
**Requirements:** R15, R17, R18, R9 (error classification half).
**Dependencies:** U2.
**Files:** `src/lib/ai/kling-video-provider.ts`, `src/lib/ai/__tests__/kling-video-provider.test.ts`
**Approach:** One module exposing submit and poll. Auth is a single static bearer token from `KLING_API_KEY`. Submit routes per model to `/text-to-video/kling-3.0`, `/image-to-video/kling-3.0`, or `/omni-video/kling-3.0-omni` — never pattern-guessed from the model id. Text-to-video takes a top-level `prompt`; the other two take `contents[]` (KTD6). Always send `settings.multi_shot: false` (R17). Resolve `settings.audio` per endpoint (`native`/`off` here; R18's warning about Motion Control's different enum is future-proofing, not in scope). Negatives ride inline through `withConstraintTail` from the shared Seedance kit — Kling has no `negative_prompt` field (R15). Poll uses `GET /tasks?task_ids=` and supports batching. Classify errors into three buckets: retryable infrastructure (including the `parallel task over resource pack limit` message, KTD2), user-facing generation failure, and configuration error.
**Patterns to follow:** `src/lib/ai/ai-video-providers.ts` for the submit/poll pair, retry-with-jitter, and `isRetryableStatus`; `src/lib/ai/dashscope-video-provider.ts` for provider-code-to-user-message mapping.
**Test scenarios:**
- Text-to-video submission body carries a top-level `prompt` string and **no** `contents` key; image-to-video and omni-video carry `contents[]` and no top-level `prompt` (Covers KTD6).
- Every submission body carries `settings.multi_shot: false`, including when the caller passes no settings at all (Covers R17).
- Audio off resolves to `settings.audio: 'off'`; audio on resolves to `'native'` (Covers R3, R18).
- A negative prompt appears as a trailing inline constraint in the prompt text and no `negative_prompt` key is emitted anywhere in the body (Covers R15).
- A response of HTTP 200 with `code: 0` returns the task id; HTTP 200 with a non-zero `code` is treated as a failure, not a success.
- A task whose status is `failed` with message `parallel task over resource pack limit` classifies as **retryable**, not as a generation failure (Covers R9).
- A task whose status is `failed` with a moderation message classifies as a user-facing generation failure.
- Poll parses `outputs[]`, selecting the entry whose `type` is `video`, and tolerates additional entry types in the array.
- Poll surfaces `billing[]` when present and does not throw when it is absent (Covers KTD8).
- A 429 or 5xx retries with backoff; a 400 does not.
**Verification:** unit suite green. No live API call in CI.

### U5. Open the three network surfaces together

**Goal:** Let Kling media through SSRF, CSP media, and CSP connect in one change.
**Requirements:** R10.
**Dependencies:** none (independent of U4).
**Files:** `src/lib/ai/ai-video-providers.ts`, `next.config.js`
**Approach:** Add `klingai.com` and `kechuangai.com` to `ALLOWED_VIDEO_HOSTS` — suffix entries, not the observed `v15-kling-fdl.klingai.com` (KTD7). Add `https://*.klingai.com` and `https://*.kechuangai.com` to both `media-src` and `connect-src`. All three edits in one unit because R10's failure mode when one is missed is silent.
**Patterns to follow:** the DashScope entry, which is already a suffix (`oss-accelerate.aliyuncs.com`) with a note that the subdomain varies per task; `docs/solutions/integration-issues/dashscope-video-url-ssrf-csp-dual-allowlist.md` is the write-up of the last time this was missed.
**Test scenarios:**
- `isAllowedVideoUrl` accepts the observed host `https://v15-kling-fdl.klingai.com/...` and a differently-numbered sibling (`v16-…`), proving the pool is covered.
- It accepts a `kechuangai.com` subdomain.
- It rejects `https://klingai.com.evil.test/...` and `https://notklingai.com/...` — suffix matching must not become substring matching.
- Existing BytePlus, DashScope, HeyGen, and Google hosts still resolve as before.
**Verification:** a Kling CDN URL loads in a browser `<video>` without a CSP violation in the console.

### U6. Dispatch and admit Kling in the submit route and drain

**Goal:** Route Kling submissions through the queue with a provider-scoped ceiling.
**Requirements:** R9, R13, R12.
**Dependencies:** U2, U3, U4, U5.
**Files:** `src/app/api/ai-videos/route.ts`, `src/lib/ai/drain-pending-jobs.ts`, a provider-concurrency module (see Open Questions for whether that is shared or Kling-specific), `src/lib/ai/__tests__/drain-pending-jobs.test.ts`
**Approach:** Add a `kling` dispatch branch to the submit route alongside `byteplus`/`google`/`dashscope`, and extend the `shouldQueue` gate — today `provider === 'byteplus'` only, so Kling would bypass the queue entirely on the fast path. Make the drain's active count provider-scoped (KTD1): count active rows per provider and compare against that provider's cap, `KLING_MAX_CONCURRENT_JOBS` defaulting to 5. BytePlus keeps its existing effective limit. Add `kling` to the drain's provider allowlist so rows are not skipped as unknown. Credits deduct upfront and refund on failure through the existing `refundVideoCredits`; the CAS claim pattern is unchanged. Kling is **not** added to `attemptModerationFallback` (R16).
**Patterns to follow:** `src/lib/ai/byteplus-accounts.ts` for the count-and-cap shape; the DashScope drain branch, which is the simpler single-key case Kling resembles.
**Test scenarios:**
- With Kling at its cap and BytePlus idle, a new Kling submission stays `pending` and is not submitted (Covers R9).
- With Kling idle and BytePlus at its cap, a Kling submission proceeds — the two ceilings are independent (Covers KTD1).
- The drain submits pending Kling rows oldest-first as slots free.
- Concurrent drain calls cannot double-submit the same row — the CAS claim admits exactly one.
- A submit that fails with the over-limit message returns the row to `pending` with the charge held and no refund issued (Covers R9, KTD2).
- A submit that fails with a moderation error marks the row `failed` and refunds in full (Covers R13).
- A Kling row is never re-routed by the moderation-fallback chain (Covers R16).
- With the CHECK migration unapplied, the insert fails and credits are refunded rather than consumed (Covers AE4).
- A Kling submission with no `generateAudio` field bills 1 credit per second at 720p (Covers AE1, R6).
**Verification:** Seedance and HappyHorse submission paths behave identically before and after — existing suites are the proof.

### U7. Kling webhook receiver and poll cron

**Goal:** Complete Kling rows from the callback, with polling as reconciliation.
**Requirements:** R19, R13, R14.
**Dependencies:** U4, U5, U6.
**Files:** `src/app/api/webhook/kling-video/route.ts`, `src/app/api/cron/poll-kling/route.ts`, `src/app/api/ai-videos/[id]/route.ts`, `vercel.json`, `src/app/api/webhook/kling-video/__tests__/route.test.ts`
**Approach:** Mirror the BytePlus webhook/cron pair (KTD3). Auth by shared secret in the callback query param using a timing-safe compare, from `KLING_WEBHOOK_SECRET`. Parse both documented payload shapes (KTD4) and treat an unrecognised body as a surfaced error, not a silent ack. Terminal handling reuses `handleVideoCompletion` unchanged, which already re-validates the URL against the SSRF allowlist and queues the reupload that R14 requires. CAS-claim `processing → downloading` so webhook and poll cannot both process a row. Scope the row lookup by `provider = 'kling'` as well as `external_task_id` — task ids are provider-namespaced only by convention, and the BytePlus receiver's id-only lookup is safe there solely because it is the only writer of those ids. Drain after every terminal transition, as the BytePlus routes do. Fix the fall-through in `[id]/route.ts:94-111` so a Kling row polls Kling rather than BytePlus. Register the cron in `vercel.json` on the same one-minute cadence as `poll-byteplus`.
**Patterns to follow:** `src/app/api/webhook/byteplus-video/route.ts` end to end; `src/app/api/cron/poll-byteplus/route.ts` for the provider-filtered poll query.
**Test scenarios:**
- A new-shape success payload (`id`, `status: 'succeeded'`, `outputs[].url`) completes the row and sets `reupload_status: 'pending'`.
- A legacy-shape success payload (`task_id`, `task_status: 'succeed'`, `task_result.videos[].url`) completes the row identically — the one-character enum difference must not be the thing that drops it (Covers KTD4).
- A payload matching neither shape is surfaced as an error rather than acked as received.
- A `failed` payload marks the row failed and refunds in full, whatever `billing[]` reports (Covers R13, KTD8).
- Webhook and poll racing the same row: exactly one claims it, the loser is a no-op, and no double-refund occurs.
- A callback for an unknown or already-terminal task id acks without mutating anything.
- A callback with a wrong or absent token is rejected.
- A completion whose URL fails the allowlist marks the row failed and refunds, rather than storing an unreachable URL.
- After a terminal transition, the drain is invoked so a queued Kling row can take the freed slot.
- The poll cron only selects `provider = 'kling'` rows and leaves other providers untouched.
**Verification:** a row driven end-to-end against a stubbed provider reaches `completed` with a stored `storage_path`, and the provider URL is no longer the served URL.

### U8. Pricing reference, environment, and the live-validation runbook

**Goal:** Make the margin claims checkable and give Ken a repeatable validation script before the trial expires.
**Requirements:** R8, and the plan's success criteria.
**Dependencies:** U1-U7.
**Files:** `docs/reference/video-model-pricing.md`, `.env.example`, `docs/runbooks/kling-live-validation.md`
**Approach:** Extend the margin table to cover every exposed Kling configuration and Seedance 2.0, at Enterprise and Starter, quoted at effective unit price after breakage rather than list. Record the breakeven utilisation figures. Add `KLING_WEBHOOK_SECRET` and `KLING_MAX_CONCURRENT_JOBS` to `.env.example` alongside the already-added `KLING_API_KEY`. Write the validation runbook as an ordered checklist covering the R5 gate: one generation per model, one deliberate over-limit burst to observe the re-queue arc, one moderation refusal to settle the open billing question, and a balance check against `GET /account/costs`. Estimate unit spend so the run fits inside the remaining 979.
**Test scenarios:** *Test expectation: none* — documentation and configuration. The margin figures are checked by review against the vendor rate cards cited in Sources.
**Verification:** every Kling row in the table reproduces from Units × effective unit price; the runbook's steps are executable in order without reference to this plan.

---

## Verification Contract

- `npm run test:run` — full unit suite. Must be green, with particular attention to the AI Videos, Story Studio, and help-content suites, which are the non-regression evidence for R16.
- `npx tsc --noEmit` — type check. `PROVIDER_LABELS` will not compile until `kling` is named, which is intended.
- `npm run build` — `next build` type-checks the whole repo and is the gate the CI deploy runs.
- `npm run lint:rpc-guard` — the credit deduct and refund paths touch RPCs; this guard enforces the `{ error }`-inspection convention rather than try/catch.
- **Manual, and the gate on R5:** run `docs/runbooks/kling-live-validation.md` against the live trial package before un-hiding anything. No live-API test runs in CI — trial units are finite and expire 2026-08-29.

---

## Definition of Done

**Global**

- The CHECK migration is applied to production and verified by probing `pg_constraint`, not by trusting an applied-claim.
- All three Kling models are present in the registry, all `hidden: true`, and the visible picker is unchanged.
- A Kling generation completes end to end and serves from our storage, not from a provider URL.
- Seedance, HappyHorse, Wan, and Gemini paths are behaviourally unchanged, evidenced by the existing suites passing without modification.
- The three network surfaces (SSRF allowlist, `media-src`, `connect-src`) all carry Kling.
- No abandoned experimental code remains in the diff — dead adapters, unused flags, or scratch endpoints from approaches that did not pan out are removed.

**Per unit**

Each unit is done when its test scenarios pass, its verification statement holds, and the requirements it cites are demonstrably satisfied rather than merely touched.

**Explicitly not in this plan's diff**

- Flipping `hidden: false`. That follows the live validation in U8 and is a separate one-line change, deliberately outside this plan so no model can go visible on an unvalidated adapter.
- Motion Control, Omni with video input, `autoModel` routing, Kling 2.6 evaluation, 4K, and Avatar — all deferred per Scope Boundaries.
