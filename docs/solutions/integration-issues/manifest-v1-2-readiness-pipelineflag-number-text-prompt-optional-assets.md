---
title: "Manifest v1.2 readiness — number flags, text-prompt input, and optional assets in prebuild pipeline"
date: 2026-05-06
category: integration-issues
tags:
  - manifest-sync
  - schema-driven
  - prebuild
  - type-system
  - video-pipeline
  - schema-evolution
severity: medium
components:
  - scripts/fetch-manifest.ts
  - src/lib/templates/types.ts
  - src/components/video-templates/a47-internal-templates-types.ts
  - src/components/video-templates/VideoCommandBuilder.tsx
  - src/components/video-templates/InternalTemplateSubSection.tsx
  - src/lib/templates/manifest-data.ts
related_features:
  - template-manifest-sync
  - a47-internal-templates
  - video-worker
---

# Manifest v1.2 Readiness — Number Flags, Text-Prompt Input, and Optional Assets

**Problem type:** Schema-evolution / build-time integration. The website's prebuild manifest pipeline must extend its TypeScript types, build-time validator, and runtime renderer in lock-step with every plugin-repo manifest schema bump, or new templates silently disappear from the UI.

**Component:** template-manifest-sync prebuild pipeline (`fetch-manifest.ts` validator → `manifest-data.ts` codegen → `VideoCommandBuilder.tsx` renderer).

## Problem symptom

The plugin manifest at `S-W-Leong/a47-10x-team` was about to evolve from v1.1 to v1.2 — adding two new template kinds (a skill-based `news-presenter` template with no asset bundle, and a `film` template that takes a free-text prompt instead of URLs) plus a new `number`-typed pipeline flag. Without this fix, `scripts/fetch-manifest.ts` would have failed validation against the new schema at prebuild time and silently fallen back to the v1.1 production snapshot, so both new templates would have been **absent from the dashboard UI even after the plugin merged**. The exact log line operators would have seen — and likely missed — was:

```
[fetch-manifest] WARNING: Manifest validation failed — missing required fields
[fetch-manifest] Keeping existing manifest-data.ts as fallback
```

This is a **latent** problem caught proactively while staging the v1.2 manifest locally; nothing broke in production. A stale repo URL (`a47-10x-team-plugins` vs. `a47-10x-team`) compounded the silent-fallback risk by making the live fetch 404 on every prebuild.

## Investigation steps

- **URL audit**: grep for `a47-10x-team-plugins` across `scripts/`. The brief flagged "line 14" but the broken repo name actually appeared in **3 places**: the manifest URL constant, the per-template guide-markdown URL builder, and the handbook docs URL builder. Fixing only line 14 would have left guides + handbook docs 404'ing at prebuild.
- **Type-system audit**: opened `src/lib/templates/types.ts` and confirmed `PipelineFlag` was a 3-arm union (`select | slider | toggle`). The renderer in [VideoCommandBuilder.tsx](../../../src/components/video-templates/VideoCommandBuilder.tsx) ends with a `const _exhaustive: never = flag` assertion — adding a `number` runtime case without a new union arm would have failed `tsc --noEmit`.
- **v1.2 fixture smoke-test**: pointed `MANIFEST_API_URL` at a local stub that read `~/Documents/a47-10x-team/templates/manifest.json` (commit `bf44b77`, not pushed) and ran the prebuild end-to-end. First run threw on the `number`-flag default; second run threw on `assets` being absent for `news-presenter`; third run emitted templates but the `film` template had `minUrls: 1` and no textarea wiring.
- **Validator schema check**: traced the `validate()` predicate and saw `if (!t.assets || typeof t.assets.storagePath !== 'string') return false` — a hard requirement that blocks any template without a downloadable ZIP.

## Root cause

The website's manifest pipeline has **three layers that must evolve in lock-step** when the plugin schema changes:

1. **Build-time validator** in `scripts/fetch-manifest.ts` — gates whether fresh data is even written.
2. **TypeScript discriminated union** in `src/lib/templates/types.ts` — forces every renderer branch to be covered.
3. **Runtime renderer** in `src/components/video-templates/VideoCommandBuilder.tsx` — actually paints the input controls and serialises them into a CLI command.

Add a new flag type or input shape to one layer without the others and templates silently fall back to the snapshot. The fallback is itself a hazard: the validator is fail-fast (it `throw`s, the caller catches, the snapshot is reused) but the only operator-visible signal is a `WARNING` log line — there is no CI failure, no Sentry event, and no UI indication that the dashboard is serving stale data.

## Working solution

### Fix 1 — URL repo-name correction (3 sites)

The plugin repo is `S-W-Leong/a47-10x-team`, not `a47-10x-team-plugins`. The wrong name appeared in the manifest URL, the guides URL builder, and the docs URL builder — all three returned 404 from the GitHub contents API.

```ts
// scripts/fetch-manifest.ts:14
const MANIFEST_API_URL =
  'https://api.github.com/repos/S-W-Leong/a47-10x-team/contents/templates/manifest.json?ref=master'

// scripts/fetch-manifest.ts:211 (guides)
const guideBaseUrl = (id: string) =>
  `https://api.github.com/repos/S-W-Leong/a47-10x-team/contents/plugins/a47-10x-team/skills/video/references/guides/${id}.md?ref=master`

// scripts/fetch-manifest.ts:242 (handbook docs)
const docUrl = (filename: string) =>
  `https://api.github.com/repos/S-W-Leong/a47-10x-team/contents/docs/${filename}?ref=master`
```

### Fix 2 — `PipelineFlagNumber` union arm

Added a fourth arm to the discriminated union with explicit `default: number | null` semantics so an empty input means "auto, omit the flag entirely". The new arm also picks up the shared `description`/`hideWhen` fields added to all arms.

```ts
// src/lib/templates/types.ts
export type PipelineFlagNumber = {
  key: string
  flag: string
  label: string
  type: 'number'
  default: number | null
  min?: number
  max?: number
  step?: number
  description?: string
  showWhen?: { key: string; equals: string | boolean }
  hideWhen?: { key: string; equals: string | boolean }
}

export type PipelineFlag =
  | PipelineFlagSelect
  | PipelineFlagSlider
  | PipelineFlagToggle
  | PipelineFlagNumber
```

The renderer side gained a matching `case 'number'` that handles the null-as-auto convention and omits the flag from the built command when empty:

```tsx
// src/components/video-templates/VideoCommandBuilder.tsx (buildPipelineFlagParts)
} else if (flag.type === 'number') {
  // null / undefined / empty means "auto" — omit the flag entirely.
  if (value === null || value === undefined || value === '') continue
  parts.push(`${flag.flag} ${value}`)
}
```

The validator gained range/type checks so a malformed `number` flag fails prebuild loudly instead of being silently coerced.

### Fix 3 — Text-prompt input as positional arg

The `film` template uses a free-text prompt instead of URLs. The fetcher now extracts it from the manifest's `inputs[]`, the type now exposes a `textPrompt?: TextPromptInput` field on `DownloadableTemplate`, and the builder swaps URL inputs for a `<Textarea>` and uses the prompt as the positional command argument.

```ts
// scripts/fetch-manifest.ts (manifestToTypeScript)
const urlInput = t.inputs.find((i) => i.type === 'url-list' || i.key === 'urls')
const textPromptInput = t.inputs.find((i) => i.type === 'text-prompt')
// ...
minUrls: ${urlInput?.min ?? (textPromptInput ? 0 : 1)},
maxUrls: ${urlInput?.max ?? (textPromptInput ? 0 : 1)},
textPrompt: ${textPromptLiteral},
```

```tsx
// src/components/video-templates/VideoCommandBuilder.tsx (buildUrlParts)
if (isTextPrompt) {
  const safePrompt = promptText.trim().replace(/[\\"`$]/g, c => '\\' + c)
  parts.push(`"${safePrompt}"`)
} else if (isMultiUrl) {
  // ...
}
```

`InternalTemplateSubSection.tsx` now forwards `template.textPrompt` to the builder so the new field actually reaches the component.

### Fix 4 — Optional `assets` for skill-based templates

`news-presenter` runs entirely from the `/video` skill and ships no downloadable ZIP, so its manifest entry has no `assets` block. The validator now treats `assets` as optional (only validating `storagePath` when the block exists), and the emitter gracefully degrades to an empty `downloadUrl`.

```ts
// scripts/fetch-manifest.ts (validate)
// Assets are optional (skill-based templates have no downloadable ZIP).
// When present, storagePath must be a string.
if (t.assets && typeof t.assets.storagePath !== 'string') return false

// scripts/fetch-manifest.ts (manifestToTypeScript)
const downloadUrl = t.assets ? `${SUPABASE_STORAGE_BASE}/${t.assets.storagePath}` : ''
// ...
previewVideoUrl: ${JSON.stringify(t.assets?.previewVideoUrl ?? undefined)},
previewImageUrl: ${JSON.stringify(t.assets?.previewImageUrl ?? undefined)},
```

Verified safe: only `src/app/api/internal-templates/download/route.ts` reads `template.downloadUrl`, and that route is no longer surfaced in the UI per the "ZIP download removed" note in CLAUDE.md.

## Verification

- **`npx tsc --noEmit` exits 0** — the renderer's `const _exhaustive: never = flag` assertion now compiles because every `PipelineFlag` arm (including the new `number` case) has a matching branch in `VideoCommandBuilder.tsx`.
- **Production prebuild emits the current 2 active templates from `S-W-Leong/a47-10x-team`** — confirming the URL fix is correct against the live (still-v1.1) manifest. Previously, with `a47-10x-team-plugins`, the fetch returned 404 and silently fell back to the snapshot.
- **v1.2 fixture prebuild emits 4 active templates** — `daily-highlight`, `weekly-replay`, `news-presenter` (no `assets`, empty `downloadUrl`), and `film` (`textPrompt` populated, `minUrls: 0`). The `number` pipeline flag on `film` serialises correctly to `manifest-data.ts` (`"type":"number","default":null,"min":2,"max":12` for `--shots`; `"default":6,"min":3,"max":12` for `--duration`) and disappears from the generated command when left empty, matching the "auto" contract.

## Prevention

### How to avoid this in the future

The silent-fallback failure mode is the real hazard here: validation fails, the build keeps the stale snapshot, the deploy succeeds, and new templates simply never appear in production. The four fixes just shipped were caught proactively, but the broken GitHub URL had been wrong long enough to prove the system tolerates schema drift without complaint. Tighten the loop with the following practices.

#### 1. Cross-repo schema-evolution checklist

When adding a new `PipelineFlag` variant or top-level input `type`, the contributor must touch all three layers in a single website PR before the plugin manifest is pushed:

- [ ] Validator branch in `scripts/fetch-manifest.ts` (`validatePipelineFlags` / input-type guard)
- [ ] Discriminated-union member in `src/lib/templates/types.ts`
- [ ] Render branch in `VideoCommandBuilder.renderFlag()` (or input renderer)
- [ ] Add the new variant to a checked-in `templates/manifest.fixture.json`
- [ ] Run `npm run prebuild` locally against the fixture and confirm `manifest-data.ts` regenerates cleanly

Add this checklist to `CLAUDE.md` under a "Plugin manifest schema changes" section so it survives across sessions.

#### 2. CI guard via fixture

Commit `templates/manifest.fixture.json` containing every flag variant (`select`, `slider`, `toggle`, `number`) and every input `type` (`url-list`, `text-prompt`, future variants). Add a CI step `npm run prebuild:fixture` that points the fetcher at the local file and fails the build on validation error. This catches schema drift even when the live `master` manifest still matches the old shape.

#### 3. Make the fallback loud in CI

Today, validation failure logs `WARNING: Manifest validation failed` and reuses the snapshot. In CI environments (`process.env.CI === '1'`, `VERCEL === '1'`, or `NODE_ENV === 'production'`), promote that warning to `process.exit(1)`. Local dev keeps the soft-fallback for offline work; production never silently ships stale templates.

> ✅ **Implemented in PR #220** (commit `8c44df63`, merged 2026-05-06). Generalised as a reusable pattern in [`../best-practices/loud-fallback-ci-build-time-external-fetches.md`](../best-practices/loud-fallback-ci-build-time-external-fetches.md). The same `isCI` gate now also covers the per-template guides fetch and handbook-docs fetch in the same script. Validator throws also bumped from `console.warn` to `console.error`.

#### 4. TypeScript exhaustiveness as canonical pattern

`VideoCommandBuilder.renderFlag()` already has a `const _exhaustive: never = flag` branch — that single line is what would have caught a new variant at `tsc --noEmit`. Mirror this pattern in every switch over `PipelineFlag['type']` and input `type`. Document it in CLAUDE.md as required for any discriminated union touching the manifest.

#### 5. Cross-repo PR ordering rule

Encode in CLAUDE.md and PR templates: **"When plugin manifest schema changes, the website PR merges first; the plugin push follows."** Reversing it guarantees a production fallback to the stale snapshot.

### Test ideas

- **Unit (validator, negative):** `validatePipelineFlags(...)` throws on `{ type: 'number', default: 'foo' }` — the `number` branch must reject non-numeric defaults.
- **Unit (validator, positive):** `validate({ ..., assets: undefined })` passes — the `assets` field is optional and absence must not trigger the missing-required-fields path.
- **Integration (prebuild against fixture):** running `npm run prebuild` with a fixture containing one template per flag variant plus a `text-prompt` input emits a `manifest-data.ts` that (a) compiles under `tsc --noEmit`, (b) exports exactly 4 template entries, and (c) round-trips through `VideoCommandBuilder` rendering without hitting the `_exhaustive: never` branch.

## Related documentation

This change builds on prior manifest/pipeline work:

- [Video command builder: dynamic pipeline flags from manifest](./video-command-builder-dynamic-pipeline-flags-from-manifest.md) — Established the `PipelineFlag*` type pattern that this PR extends with `PipelineFlagNumber`; the website's flag rendering layer is what consumes the new type.
- [Manifest pipeline sync gap: B-roll modes & model registry](./manifest-pipeline-sync-gap-broll-modes-model-registry.md) — Same class of "manifest evolves, website lags" drift this PR pre-empts by landing v1.2 type support before the plugin repo pushes.
- [Video template manifest plugin mismatch audit](./video-template-manifest-plugin-mismatch-audit.md) — Audit methodology for plugin↔website schema parity; this PR is a direct application (close gaps before they ship).
- [Video command builder memoization & manifest filesize schema drift](./video-command-builder-memoization-and-manifest-filesize-schema-drift.md) — Prior precedent for adding new manifest field types without breaking older templates; same backward-compat approach used here for `text-prompt` and optional `assets`.
- [Schema-driven UI stale state on data switch & warn-only validators](./schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md) — New `text-prompt` input type plugs into the same schema-driven UI layer; warn-only validator pattern applies to optional-`assets` skill templates.
- [Video template handbook: build-time GitHub fetch](./video-template-handbook-build-time-github-fetch.md) — Documents `scripts/fetch-manifest.ts` build-time fetch; this PR fixes the broken `a47-10x-team-plugins` → `a47-10x-team` repo URL in 3 places in that script.

### Cross-repo coordination

Manifest v1.2 source lives in `~/Documents/a47-10x-team` on branch `feat/news-video-producer` @ `bf44b77` (committed locally, **not yet pushed**). Push intentionally follows this PR's merge so the website handles `PipelineFlagNumber`, `text-prompt`, and optional `assets` before they appear in production manifest fetches. Reverse order would break prebuild for any template using the new types.
