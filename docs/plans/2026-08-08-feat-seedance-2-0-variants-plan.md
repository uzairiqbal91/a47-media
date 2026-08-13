---
title: "feat: Add Seedance 2.0 Standard, Fast, and Mini variants"
date: 2026-08-08
status: implementation-in-progress
linear: ENG-260
branch: feat/seedance-2-0-variants
prerequisite: "ENG-224 / PR #543 (merged)"
---

# Seedance 2.0 variants plan

## Outcome

Expose Seedance 2.0 Standard, Fast, and Mini as selectable variants under the Seedance family UI introduced by ENG-224, with model- and input-aware credit pricing, supported-resolution enforcement, and reliable refunds. ENG-224 / PR #543 is merged; this branch now targets `main` directly.

Seedance 2.5 is explicitly out of scope and will use a separate branch and Linear ticket because its input-video pricing shape differs materially.

## Requirements summary

- Keep the grouped provider/version/mode selector from ENG-224 as the UI foundation.
- Add the BytePlus model ID `dreamina-seedance-2-0-mini-260615` and expose the existing Fast model.
- Keep Standard, Fast, and Mini distinguishable in the selector and generation records.
- Expose only 720p and above. Standard supports 720p/1080p; Fast and Mini launch at 720p only. Never expose 480p.
- Replace the current resolution-only billing rule in `src/lib/ai/ai-video-models.ts:1045` with an authoritative model/resolution/input-mode pricing policy.
- Preserve reference-video duration currently read and discarded in `src/components/ai-videos/ReferenceUploadZone.tsx:88` so estimates can explain input-sensitive costs.
- Treat client media duration as display/estimate metadata, not a trusted billing fact. Validate the media shape server-side and reconcile against provider-returned usage when available.
- Preserve `ai_video_generations.credit_cost` as the exact charged amount and use that stored value for every failure/refund path. Do not add a parallel `credits_charged` column.
- Extend the database model constraint, API validation, help copy, and regression tests.

## Pricing basis and proposed credit policy

Official BytePlus token rates captured during discovery:

| Variant | Resolution | Without video input | With video input |
| --- | --- | ---: | ---: |
| Standard | 720p | $7.00/M tokens | $4.30/M tokens |
| Standard | 1080p | $7.70/M tokens | $4.70/M tokens |
| Fast | 720p | $5.60/M tokens | $3.30/M tokens |
| Mini | 720p | $3.50/M tokens | $2.10/M tokens |

Current product billing is model-agnostic: 1 credit/output-second at 720p and 2 credits/output-second at 1080p (`src/lib/ai/ai-video-models.ts:1045`). Credit packages imply $0.167-$0.25 revenue per credit. An observed Fast 720p generation with video input consumed 411,300 tokens over 11 output seconds, or $1.35729 total / $0.12339 per output second.

Do not hard-code a final commercial rate from token-list prices alone. First collect representative token usage for each supported variant/resolution/input-mode combination, then set integer credits per output second with a margin floor at the cheapest credit package. The calculation must be centralized and deterministic; the form estimate and server deduction must call the same policy.

Initial commercial guardrails:

- No supported combination may have expected provider cost greater than revenue at $0.167/credit.
- Use `ceil`, never rounding down, when converting a calculated charge to integer credits.
- If trustworthy input duration cannot be established before submission, use a documented conservative estimate and reconcile downward only if the billing ledger supports an idempotent refund adjustment.
- Standard 1080p must not retain the current 2 credits/second if measured cost confirms the estimated ~$0.374/output-second no-video cost; that rate can lose money on the cheapest package.
- Moderation fallback must preserve an explicit billing invariant. For ENG-260, the original `credit_cost` is the user's cap and fallback does not silently recompute, top up, or partially refund it. Tests must lock this behavior before model-aware rates ship.
- Provider usage fields are optional telemetry until live responses prove their shape. Initial billing must not depend on unverified usage fields.

## Implementation steps

1. **Lock current behavior and billing invariants.** Add focused tests around the current registry, visibility, resolution normalization, form/server cost agreement, deduction, retry, stored-`credit_cost` refunds, and moderation fallback behavior in `src/lib/ai/__tests__/ai-video-models.test.ts`, `src/app/api/ai-videos/route.test.ts`, and the reconciliation/fallback suites. Record provider-rate and observed-usage fixtures separately from product credit rates so commercial decisions are auditable.

2. **Extend the model registry.** Update `src/lib/ai/ai-video-models.ts` with explicit entries/capabilities for Standard, Fast, and Mini. Add `dreamina-seedance-2-0-mini-260615`, expose Fast and Mini, retain stable internal model IDs, and extend `isSeedance2` at `src/lib/ai/ai-video-models.ts:1059`. Give every entry explicit allowed resolutions instead of relying only on normalization.

3. **Add authoritative option validation.** In `src/app/api/ai-videos/route.ts`, reject unsupported model/resolution combinations with a 4xx response before deduction or provider submission. Continue normalizing harmless casing differences, but do not silently downgrade a requested unsupported resolution. Reject 480p for every Seedance 2.0 variant, allow Standard at 720p/1080p, and keep Fast/Mini at 720p only.

4. **Carry reference-video estimate metadata end to end.** Extend `UploadedReference` in `src/components/ai-videos/ReferenceUploadZone.tsx:13` with duration metadata, retain the value read at line 88, pass it through `src/components/ai-videos/VideoGeneratorForm.tsx`, and validate finite positive bounds in the API. Keep URL ownership/media validation authoritative on the server. Client duration may explain a conservative estimate but may never reduce the server charge. Parse or persist provider usage only after smoke responses prove a stable field shape; otherwise log structured pricing inputs without sensitive URLs.

5. **Centralize Seedance pricing without a new subsystem.** Keep a typed variant pricing table beside the existing model registry and extend `calculateVideoCreditCost` to accept model, output duration, resolution, and conservative input-mode metadata. Make the UI estimate at `src/components/ai-videos/VideoGeneratorForm.tsx:559`, server deduction at `src/app/api/ai-videos/route.ts:563`, retry/reconciliation at `src/app/api/ai-videos/route.ts:923`, and agent/story callers use the same contract. Preserve stored `credit_cost` as the refund source of truth. Do not activate final commercial rates until the smoke-test matrix supports them.

6. **Update provider submission and persistence.** Confirm `submitSeedance2Job` in `src/lib/ai/ai-video-providers.ts:139` passes each registry model ID unchanged and accepts supported resolution values. Capture provider usage fields only if live evidence proves their shape. Add a forward migration extending `ai_video_generations_model_check`; probe the deployed constraint first so the replacement preserves every production-only model value. Do not edit already-applied migrations or the baseline as the deployment mechanism. Committing the migration is part of ENG-260; applying it to Supabase production requires a separate approved deployment step and must happen before application code exposes Mini.

7. **Reflect variant capabilities in UI/help.** Ensure the grouped Seedance selector presents Standard/Fast/Mini cleanly, changes resolution and reference controls with the selected variant, and shows an exact pre-submit credit estimate with a brief explanation when video input changes the estimate. Update generated help facts so they derive from the registry/pricing policy instead of introducing duplicated constants.

8. **Run provider smoke tests behind credentials.** Submit minimal 4-second jobs for every newly exposed variant/resolution/input-mode combination, poll to completion, record task IDs/token usage/cost evidence in the Linear ticket, and immediately stop on an unsupported model ID or resolution. These calls require explicit credentialed-production authorization and are not part of ordinary local verification.

## Acceptance criteria

- The UI lists Seedance 2.0 Standard, Fast, and Mini within one Seedance family and preserves the selected variant when switching compatible modes.
- Fast and Mini submit their exact BytePlus model IDs and reject both 480p and 1080p before credits are deducted.
- Standard exposes 1080p at 2 credits per output second; Fast and Mini reject 1080p before credits are deducted.
- Changing model, resolution, output duration, or presence/duration of reference video updates the displayed credit estimate using the same function used by the API.
- Malformed, missing, negative, non-finite, or excessive client-supplied media duration cannot reduce the server charge.
- Every accepted generation stores the exact credits charged; failure, timeout, moderation fallback, and retry paths never double-charge and refund that stored amount exactly once.
- Moderation fallback keeps the original stored charge as a user cap; it never silently recomputes or tops up after switching provider/model.
- The database accepts all three internal model IDs after the forward migration and continues rejecting unknown IDs.
- Focused unit/API tests, TypeScript checking, lint/static checks, and the production-RPC guard pass.
- Provider smoke-test evidence and the final per-second credit matrix are attached to the Linear ticket before the feature is marked ready for review.

## Verification

1. Run focused registry/pricing tests and API route tests.
2. Run reconciliation/refund and help-fact tests.
3. Run the repository TypeScript check, lint/static checks, and production RPC guard used by ENG-224.
4. Inspect the migration diff and test the model constraint against all supported and one unknown model ID.
5. Manually verify selector transitions and displayed costs for Standard/Fast/Mini at each allowed resolution, both with and without a reference video.
6. With explicit authorization and an available `ARK_API_KEY`, execute the bounded BytePlus smoke-test matrix and compare provider token usage to the pricing fixtures.

## Risks and mitigations

- **Token usage is not a fixed per-second constant.** Measure representative jobs and keep provider cost assumptions as versioned fixtures; price conservatively.
- **Client duration can be spoofed.** Never let client metadata independently lower the charge; use server/provider evidence or a conservative estimate.
- **Mainline drift.** Refresh this branch from `main` before review and rerun the full focused suite; ENG-224 is already merged.
- **Silent resolution downgrade creates billing mismatch.** Reject unsupported combinations instead of silently normalizing across capability boundaries.
- **Refund regressions after model-aware pricing.** Refund stored charge amounts and add idempotency tests for every terminal failure path.
- **Help text becomes stale.** Generate it from the same registry and pricing functions used by the product.
- **Rollback can misroute queued Mini rows through old code.** Hide new variants, stop new submissions, drain or fail pending Mini rows, then roll back application code or the database constraint.

## Stop condition

The branch is ready for review when all acceptance criteria pass, the supported resolution matrix has live evidence, the credit matrix has a documented margin at the cheapest package, and the branch is current with `main`. Do not merge from this worktree.

## Local implementation checkpoint — 2026-08-09

Completed locally:

- Registered and exposed Standard, Fast, and Mini under the existing Seedance family selector.
- Added 720p/1080p for Standard, 720p-only for Fast/Mini, and strict pre-charge rejection of unsupported resolutions.
- Preserved validated reference-video duration as estimate-only retry metadata.
- Locked the stored-`credit_cost` moderation-fallback invariant with existing regression coverage.
- Drafted the manual forward constraint migration with live preflight and verification queries.
- Applied and verified the widened constraint on staging and production (`convalidated = true`), preserving every existing model ID and adding Mini.

Still gated:

- Paid provider smoke tests must prove the model/resolution matrix and usage response shape.
- Final input-sensitive commercial rates, help copy, and estimate changes remain blocked on that evidence.

## Reference-video billing decision — 2026-08-10

Paid Standard 720p evidence proved that BytePlus returns stable `usage.completion_tokens` and that reference-video duration materially increases provider cost. ENG-260 will therefore keep whole integer credits and round up exactly once per generation row.

- Estimate combined input and output usage, apply the documented BytePlus minimum-token floor, and convert provider cost to credits using the cheapest-package revenue and a 30% target margin.
- Use coefficients of 0.795 credits/combined-second for Standard 720p, 1.954 for Standard 1080p, 0.610 for Fast 720p, and 0.388 for Mini 720p. These are estimate coefficients; actual successful usage remains authoritative.
- Enforce at most three reference videos, each 2–15 seconds, with no more than 15 seconds combined.
- Treat browser duration as display metadata only. It may not reduce the server-side hold.
- Reserve a conservative whole-credit cap before submission, then settle downward once after successful completion using `usage.completion_tokens`.
- Do not reuse the one-shot full-refund guard for successful partial settlement. Add a separately idempotent integer credit-adjustment operation so terminal failure refunds remain available.
- Keep `ai_video_generations.credit_cost` equal to the final net charge after a successful adjustment; all failure paths continue using the stored charge.
- SQL migrations are committed for manual application only and must not be run automatically.

Measured evidence: generation `850e2935-3b1d-4d36-9eef-6968618c868b`, BytePlus task `cgt-20260810004625-26hxp`, 10.053991s input + 11s output, 454,500 completion tokens, $1.95435 provider cost, and a recommended 17-credit final charge at the target margin.
