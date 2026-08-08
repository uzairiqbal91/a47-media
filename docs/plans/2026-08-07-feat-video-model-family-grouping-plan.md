---
title: "feat: Group AI video models by family, version, and mode"
date: 2026-08-07
status: in-progress
linear: ENG-224
branch: feat/video-model-family-grouping
base: upstream/main@c57b61ae3b271792beb84c52d41e1073619e9422
---

# Video model family grouping

## Goal

Replace the flat AI Video model list with a family-first selection flow:

1. Family (`Seedance`, `Wan`, `HappyHorse`, `Kling`, `Gemini`)
2. Version or variant
3. Supported generation mode (`T2V`, `I2V`, `R2V`, multimodal, or motion control)

The resolved value submitted to the API and persisted in the database remains the existing
concrete model slug. This branch does not add Seedance 2.0 Mini or Seedance 2.5 and does not
change provider pricing.

## Current problems

- Wan and HappyHorse modes appear as unrelated top-level models.
- Seedance owns a separate mode switch while other families infer mode from model slugs.
- UI behavior is partly driven by scattered model-ID comparisons.
- Client and server capability validation can drift.
- Historical and hidden models must remain retryable without appearing in the creation picker.

## Scope

### Registry

- Add exhaustive presentation metadata for family, family label, version, mode, and mode label.
- Add pure shared helpers for visible family grouping, reverse-mapping a concrete slug to its
  family/version/mode presentation, and resolving a supported family/version/mode tuple to the
  existing concrete slug.
- Preserve all existing provider model IDs, stored slugs, hidden entries, and billing behavior.
- Reject unsupported family/version/mode tuples in the shared resolver instead of silently falling
  back. The submit API continues to accept only a concrete model slug; it does not accept or resolve
  a second family/version/mode request shape.

### UI

- Present a family selector first. After family selection, show a version/variant selector only when
  that family has more than one visible version/variant, then show a mode control only when the
  selected family/version has more than one concrete mode slug.
- Use a compact segmented mode control for T2V/I2V/R2V-style choices. Seedance and Gemini retain
  their existing internal multimodal/generate-edit controls rather than receiving duplicate generic
  mode controls. Kling 3.0 resolves multimodal versus motion control as modes of the same version;
  Turbo and Omni remain distinct variants.
- Reuse Seedance's existing text, first/last-frame, and multimodal reference upload experiences.
- Switch Wan and HappyHorse between T2V/I2V/R2V without presenting each mode as an unrelated model.
- Preserve Gemini generate/edit and Kling frame/reference/motion behavior.
- Clear incompatible uploaded media when family, version, or mode changes.
- Restore the correct family/version/mode when retrying a historical generation.
- Keep the selector menu keyboard-operable and viewport-bounded with vertical scrolling. Family,
  version, and mode controls expose their selected and expanded states to assistive technology.

### Resolution and API validation

- Resolve family/version/mode to a concrete slug through the shared pure resolver before submit.
  The request body continues sending `model: ModelId`, exactly as it does today.
- Validate duration and resolution against the submitted concrete slug's registry definition before
  charging. Preserve the current compatibility behavior: unsupported duration and resolution values
  normalize to the model's allowed bounds/default rather than introducing a new HTTP 400 contract.
- Reject missing required media and incompatible extra media before credit deduction.
- Keep provider request builders and database persistence keyed by the concrete slug.

### Persistence

- No database model-value migration is expected on this branch because no model slugs are added.
- Historical hidden slugs remain valid for history and retry flows.
- A retry of a hidden historical slug displays that model as the current historical selection and
  may resubmit it. Hidden models never appear in the choices for a fresh generation. If the operator
  changes away from a hidden historical selection, it cannot be reselected from the creation picker.

## Out of scope

- Seedance 2.0 Fast exposure, Mini registration, or Standard 1080p enablement.
- Seedance 2.5 registration or token reconciliation.
- New credit rates or provider pricing changes.
- Replacing the existing Kling, BytePlus, Google, or DashScope provider adapters.

Those changes will use separate worktrees, branches, plans, and Linear issues after this foundation.

## Acceptance criteria

1. The main selector provides family, conditional version/variant, and conditional mode controls
   derived from product-family metadata rather than transport provider.
2. Wan 2.7 exposes T2V, I2V, and R2V modes and resolves to the existing matching slug.
3. HappyHorse 1.1 exposes T2V, I2V, and R2V modes and resolves to the existing matching slug.
4. Seedance retains its supported mode-specific inputs without duplicate top-level entries.
5. Kling and Gemini retain all existing behavior and supported controls.
6. Mode changes clear incompatible upload state.
7. Retry/prefill reverse-maps stored slugs and options to the correct selection, including a
   displayable and retryable hidden historical selection.
8. Unsupported family/version/mode tuples fail resolver validation; missing or incompatible media
   returns HTTP 400 before credit deduction; invalid duration/resolution values retain the existing
   model-aware normalization behavior before credit calculation.
9. Credit preview and server deduction remain unchanged for all existing models.
10. Hidden models remain absent from creation UI but remain valid for historical rows.
11. The selector is keyboard-operable and its menus remain usable within a mobile-height viewport.

## Implementation sequence

1. Characterize current registry, selector, form transitions, API validation, and tests.
2. Add exhaustive family/version/mode metadata plus grouping, forward-resolution, and reverse-mapping
   helpers.
3. Replace the flat picker with family, version, and mode selection surfaces.
4. Centralize selection transitions and incompatible-state cleanup.
5. Drive form labels, uploads, and options from resolved capabilities.
6. Keep the submit route concrete-slug-only; enforce capability/media validation and existing
   duration/resolution normalization before charging.
7. Add registry, component, route, retry, and provider-regression tests.
8. Run targeted tests, RPC guard, typecheck, and production build.

## Verification

- Registry tests cover every model and ensure presentation metadata is exhaustive.
- Resolver tests cover every visible tuple, unsupported tuples, and concrete-slug reverse mapping.
- Selector tests cover conditional family/version/mode controls, hidden filtering, active selection,
  keyboard interaction, and viewport-bounded scrolling.
- Form tests cover every supported mode transition and stale-upload cleanup.
- Retry tests cover visible and hidden stored slugs.
- Route tests prove incompatible media fails before the credit RPC, and — the other half, without
  which a `return 'nope'` mutation of the shape validator keeps the whole suite green — that a
  well-formed T2V/I2V/R2V/Seedance-2.0 request still reaches it. Duration/resolution normalization
  is covered by the registry tests (`normalizeModelResolution`), not by these route cases.
- `route.persisted-options.test.ts` asserts what the row's `options` ends up holding, since `GET`
  returns it verbatim and `DELETE` walks it: no BytePlus webhook secret, every Gemini media input
  present, and the image alias that was ownership-checked is the one persisted.
- Existing provider-builder and Kling billing tests remain green.

### Review follow-ups (post-review, same branch)

Fixes applied after the xhigh review, each pinned by a test proven to fail when the fix is reverted:

- The secret-bearing BytePlus `callbackUrl` is no longer persisted into the row (it was readable by
  any signed-in user via `GET`); it is spread in at submit time, as the Kling branch already did.
- `imgUrl`/`img_url` resolve through one helper, so the alias that is ownership-checked is the one
  persisted and submitted.
- Seedance 2.0 reference validation moved above `createServiceClient()` as a single copy, with a
  non-object-entry guard (`references: [null]` returned a 500 echoing the internal error).
- Gemini `firstFrameUrl` is persisted alongside `referenceUrls`/`editVideoUrl`, and `DELETE` learned
  both new keys so the uploads are reclaimed.
- The picker: a historical selection can escape its own family, family markers use the single
  editorial accent instead of per-family hues, and the registry `description` is rendered again.
- The form: mode/version switching inside a family carries still-legal options instead of resetting
  to defaults, `referenceImageUrl` round-trips a retry, the post-submit reset reuses
  `clearModelSpecificInputs`, and it only runs when the submit was accepted.
- `npm run test:run`
- `npm run lint:rpc-guard`
- `npm run build`

## Tracking

- Linear: [ENG-224](https://linear.app/a47-media/issue/ENG-224/group-ai-video-models-by-family-version-mode-t2v-i2v-r2v)
- Worktree: `a47-video-model-grouping`
- Branch: `feat/video-model-family-grouping`
