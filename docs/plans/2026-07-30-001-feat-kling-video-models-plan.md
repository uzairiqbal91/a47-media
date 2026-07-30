---
title: Kling Video Models - Plan
type: feat
date: 2026-07-30
topic: kling-video-models
artifact_contract: ce-unified-plan/v1
artifact_readiness: requirements-only
product_contract_source: ce-brainstorm
execution: code
---

# Kling Video Models - Plan

## Goal Capsule

- **Objective:** Add Kling as a fourth AI Videos provider, with Kling 3.0 as the default Kling model and Turbo plus Omni exposed alongside it.
- **Product authority:** Ken (ENG-205).
- **Open blockers:** No Kling API access. Signup at `kling.ai/dev` is self-serve and gates every requirement below — the adapter cannot be written and the capability unknowns in Dependencies cannot be resolved without a key.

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
- R2. Kling 3.0 Turbo and Kling 3.0 Omni (without video input) are selectable alongside it.
- R3. Audio defaults to off for every Kling model, with a user-facing toggle to enable it.
- R4. Kling models offer both 720p and 1080p.
- R5. All Kling entries ship `hidden: true` until a live generation has been validated end to end.

**Billing**

- R6. Kling generations bill on the existing resolution-only rate — 1 credit per second at 720p, 2 at 1080p — with no change to `calculateVideoCreditCost`.
- R7. Seedance 2.0 remains 720p-only; this brief does not add a 1080p option to it.
- R8. Every exposed Kling configuration clears a positive margin at the Enterprise per-credit rate, assessed at the *effective* unit price after breakage rather than the purchased unit price.
- R9. Kling submissions respect the package's bundled concurrency ceiling — 5 on trial, 20 on standard — through the same global queue that bounds BytePlus jobs.

**Integration safety**

- R10. Kling's CDN hostname is added to the SSRF allowlist, `media-src`, and `connect-src`. All three, or the failure is silent.
- R11. A widening migration for the model and provider CHECK constraints on `ai_video_generations` is written for manual application before any Kling row is inserted.
- R12. Provider behavior is driven by config flags (`requiresImage`, `requiresReferences`, `supportsAudio`, `provider`), never by hardcoded model-ID string comparisons in route or form code.
- R13. Credits deduct upfront and refund on failure, and completion is claimed by compare-and-swap so webhook and poll paths cannot double-process a row.
- R14. If Kling's output URL expires or embeds our credential, the video is reuploaded to our storage before the row is marked `completed`.
- R15. If Kling's API has no negative-prompt field, negatives ride inline through the shared Seedance prompt kit rather than a second bespoke path.

**Non-regression**

- R16. `autoModel`, Story Studio shot routing, and reel b-roll defaults are unchanged — Seedance and HappyHorse remain the routed models everywhere.

### Acceptance Examples

- AE1. Audio default. **Covers R3.** **Given** a user selects Kling 3.0 with no options changed, **when** they submit, **then** the request is silent and billed at 1 credit per second at 720p.
- AE2. Audio opt-in. **Covers R3, R6.** **Given** a user enables the audio toggle on Kling 3.0, **when** they submit at 720p, **then** audio is requested and the credit charge is unchanged, absorbing the higher provider cost into margin.
- AE3. Resolution asymmetry. **Covers R4, R7.** **Given** a user opens the model picker, **when** they select Seedance 2.0, **then** only 720p is offered; **when** they select any Kling model, **then** 720p and 1080p are both offered.
- AE4. Missing migration. **Covers R11.** **Given** the CHECK-constraint migration has not been applied, **when** a Kling generation is submitted, **then** the insert fails and the user's credits are refunded rather than silently consumed.

### Success Criteria

- Every exposed Kling configuration holds a positive margin at Enterprise; the worst case is Motion Control, Omni-with-video, or 3.0-with-audio at 720p, which clears roughly 24%.
- A Kling generation completes end to end and stores a permanent URL that outlives any provider CDN expiry.
- No change in behavior on any Seedance or HappyHorse path, verified by the existing AI Videos and Story Studio tests.
- The margin table in `docs/reference/video-model-pricing.md` covers Kling and Seedance 2.0 and matches the vendors' current published rates.

### Scope Boundaries

**Deferred for later**

- Omni with video input, and Motion Control — both need new input surfaces (video upload, motion path).
- Making Kling an auto-route target in `autoModel`, Story Studio, or reel b-roll. The cost case for this is strong but it is a separate change with its own regression surface.
- 1080p for Seedance 2.0, which needs either its own credit rate or an accepted loss at Pro and Enterprise.
- Evaluating Seedance 2.0 Mini at $0.08/s. It is not in the model registry, needs no new provider work, and may be a cheaper win than this brief — it deserves its own ticket.

**Outside this brief**

- Kling 4K. At $0.42/s against 2 credits per second it returns roughly 16% at Starter and is negative at Enterprise. It needs a dedicated credit rate to be viable.
- Kling Avatar. At $0.056/s it is the cheapest thing Kling sells, but it duplicates the HeyGen Avatar Studio already shipped at `/dashboard/ai-avatars` on a different product surface.

### Dependencies and Assumptions

- **Kling API access is a hard prerequisite.** Signup is self-serve; nothing below it can start.
- **Kling's effective unit price depends on which package we buy, and on how much of it we use.** $0.140/unit at list (Standard 1-2), $0.126 at Standard 3-5, $0.098 on the first-buy trial. Every per-second figure below is quoted at the $0.140 list rate, so the realistic steady state is roughly 10% cheaper. Breakage cuts the other way: a package consumed at 60% costs `$0.126 / 0.6 = $0.21` per used unit, which pushes the most expensive Kling configuration negative at Enterprise. Breakeven utilisation at Enterprise is about 45% for Kling 3.0 silent and about 68% for the worst configuration.
- **BytePlus rates are also list.** Its concurrency and creation rights are negotiated against annual spend, so real cost there may also be lower. Discounts on either side only improve the case.
- **Seedance's per-second figures assume 24fps.** Its cost is token-based on width x height x fps x duration, and we send no fps parameter anywhere in the video path, so the BytePlus default applies. At 30fps, Seedance 720p would rise to roughly $0.19/s. Kling bills flat per second and is unaffected.
- **Aspect ratio does not change cost.** 9:16 at 720p is 720x1280, the same pixel count as 1280x720.
- **Capability assumptions, all unverified.** The Kling docs site is a client-rendered shell with no scrapable API content, so first-and-last-frame support, submit shape, auth model, output-URL behavior, CDN hostname, failed-generation billing, concurrency limits, duration bounds, and aspect-ratio support are all unknown. R13 and R14 are written conditionally for this reason.

### Outstanding Questions

**Resolve before planning**

- Does Kling gate faces or likenesses behind a licensing tier, as BytePlus does at $14k/year? This decides whether Kling is a genuine alternative for face-bearing shots or another HappyHorse.
- Does Kling support first and last frame in one request? This decides whether it could ever carry Story Studio seams.
- Is the submit path synchronous, polled, or webhook-driven? Gemini's synchronous API forced `maxDuration` from 120 to 300; DashScope is poll-only.
- Does Kling charge for generations that fail moderation? BytePlus does not, which matters given Seedance's photoreal-face block rate.

**Deferred to planning**

- Auth model and environment-variable shape.
- Whether output URLs expire or embed our credential, which settles R13.
- Concurrency and rate limits, and whether they need the global queue that BytePlus rows use.
- Duration bounds and supported aspect ratios.

Key Flows are omitted: the submit, poll, and completion sequence depends entirely on the API shape, which is unverifiable until access exists. Writing flows now would invent them.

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
