---
title: Manifest codegen drift and suppressed useMemo deps (PR #210 review follow-up)
date: 2026-04-24
category: integration-issues
tags: [code-review, usememo, exhaustive-deps, eslint-disable, codegen, schema-drift, manifest, react-hooks]
severity: low
component: scripts/fetch-manifest.ts, src/components/video-templates/VideoCommandBuilder.tsx, src/lib/templates/manifest-data.ts
symptoms:
  - "eslint-disable-next-line react-hooks/exhaustive-deps directives suppressing a missing validUrls dependency in two useMemos"
  - "validUrls recomputed on every render, risking stale closures in command/resumeCommand memos"
  - "ManifestTemplate interface and codegen string template in fetch-manifest.ts missing fileSize field that exists on website-side DownloadableTemplate type"
  - "Any future manifest.json fileSize value would be silently stripped during prebuild codegen with no error"
root_cause: Two latent correctness gaps masked by signal suppression — eslint-disable hid an exhaustive-deps violation, and a codegen string template drifted out of sync with its target TypeScript type so new fields would be silently dropped.
---

# Manifest Codegen Drift and Suppressed useMemo Deps (PR #210 Review Follow-Up)

## Root Cause

Two distinct symptoms, one shared failure mode: **suppression and omission scale poorly.**

In `VideoCommandBuilder.tsx`, `validUrls` was recomputed inline each render, so referencing it inside `useMemo` triggered an exhaustive-deps warning. The warning was silenced with `eslint-disable-next-line` rather than fixed, which also disabled the rule for every *other* dep in that array — future drift (a new variable added to the memo body but forgotten in the deps) would go undetected.

In `scripts/fetch-manifest.ts`, the `ManifestTemplate` interface and `manifestToTypeScript()` emitter were hand-maintained copies of `DownloadableTemplate`. When `fileSize?: string` was added to the target type, the generator was not updated, so any `fileSize` in the plugin repo's `manifest.json` would be silently dropped during prebuild.

Lint rules and type schemas only catch drift if nothing suppresses them and nothing bypasses them.

## Solution

### 1. Memoize derived values instead of suppressing exhaustive-deps

`src/components/video-templates/VideoCommandBuilder.tsx:131-134`

```diff
- const validUrls = isMultiUrl
-   ? articleUrls.map(u => u.trim()).filter(Boolean)
-   : []
+ const validUrls = useMemo(
+   () => (isMultiUrl ? articleUrls.map(u => u.trim()).filter(Boolean) : []),
+   [isMultiUrl, articleUrls]
+ )
```

Both `useMemo` blocks (`command`, `resumeCommand`) now list `validUrls` in their dep arrays and drop the `eslint-disable-next-line react-hooks/exhaustive-deps` pragma. Stable reference via memoization makes it a valid dep; removing the suppression reactivates exhaustive-deps checking for the whole array, so any future missing dep surfaces as a lint error instead of a silent staleness bug.

### 2. Keep codegen in lock-step with target TypeScript interface

`scripts/fetch-manifest.ts` — `ManifestTemplate` interface + `manifestToTypeScript()`

```diff
  interface ManifestTemplate {
    ...
    options: { ... }
+   fileSize?: string
    tags?: string[]
    ...
  }
```

```diff
  options: { ... },
+ fileSize: ${JSON.stringify(t.fileSize ?? undefined)},
  tags: ${JSON.stringify(t.tags ?? [])},
```

The emitter must mirror every field of `DownloadableTemplate` in the same order, or manifest properties get silently dropped on prebuild. Field order matches the target type so drift is visually obvious in review. Long-term fix is generating from the type directly, but explicit parity is the immediate guard.

## Prevention Strategies

### 1. Treat `eslint-disable-next-line react-hooks/exhaustive-deps` as a code smell, not a solution

When you reach for this disable, stop and ask *why* the dep can't be listed. 90% of the time it's because the value is recomputed inline each render, producing a new reference that would cause the memo to bust every render. That's a symptom, not a reason to suppress.

Red-flag pattern:

```tsx
const validUrls = urls.filter(Boolean) // new array every render
const result = useMemo(() => expensive(validUrls), [urls]) // eslint-disable-next-line
```

Refactor recipe: promote the derived value to its own `useMemo` / `useCallback` with *its* proper deps, then list the stable reference in the consuming memo. The disable should disappear. If it genuinely can't (e.g., intentional mount-only effect), leave a comment explaining the invariant — never a bare disable.

### 2. Keep codegen and its target TypeScript interface in lock-step

Any field on `DownloadableTemplate` MUST appear in three places: (a) the `ManifestTemplate` input interface in `scripts/fetch-manifest.ts`, (b) the `manifestToTypeScript()` emit block that serializes it, and (c) the consumer type. Missing (b) means upstream `manifest.json` fields are silently dropped at build time — the worst kind of bug because local dev works fine with the committed snapshot.

Mechanical prevention (future improvement, not a blocker): add a compile-time assertion like

```ts
type _EmittedKeys = 'id' | 'name' | 'fileSize' | /* ... */
type _AssertComplete = Exclude<keyof DownloadableTemplate, _EmittedKeys> extends never ? true : never
const _check: _AssertComplete = true
```

Drift becomes a TypeScript error at `npm run build`. Until then, the solution doc at `manifest-prebuild-generator-schema-drift-strips-fields.md` already documents the anti-pattern — read it before touching the manifest pipeline.

## Checklist for Future Work

- [ ] Before suppressing a lint rule, ask "what invariant is this rule protecting?" and document the answer inline if the disable stays.
- [ ] When you see `eslint-disable-next-line react-hooks/exhaustive-deps`, check for derived-inline values that should be `useMemo`'d into stable references.
- [ ] When adding a field to `DownloadableTemplate`, grep for the field name in `scripts/fetch-manifest.ts` — it must appear in both `ManifestTemplate` AND `manifestToTypeScript()`.
- [ ] When touching any codegen script, re-read the related solution docs in this directory before editing.
- [ ] Add a compile-time `Exclude<keyof T, EmittedKeys>` assertion to `fetch-manifest.ts` to make schema drift a build error.
- [ ] In PR review, flag any new `eslint-disable` directive as requiring a one-line justification comment.
- [ ] When a bug pattern has an existing solution doc and recurs, link the doc in the PR description — repeated recurrence means the doc isn't discoverable enough.

## Related Documentation

- [Manifest prebuild generator schema drift strips fields](./manifest-prebuild-generator-schema-drift-strips-fields.md) — Direct precedent for fix #2: `fetch-manifest.ts` codegen omitted fields defined on the TypeScript interface, silently stripping data. The `fileSize` miss is another instance of the same shape.
- [Template manifest sync consolidation prebuild pipeline](./template-manifest-sync-consolidation-prebuild-pipeline.md) — Original design of the manifest-to-codegen pipeline that fix #2 keeps in lock-step with `DownloadableTemplate`.
- [Video template manifest plugin mismatch audit](./video-template-manifest-plugin-mismatch-audit.md) — Prior audit of plugin-repo vs website-repo manifest drift; shipped in the same PR #210 as this follow-up.
- [VideoCommandBuilder pipeline option pill selectors](./video-command-builder-pipeline-option-pill-selectors.md) — Same component, context on the derived values and flag-merging logic now being memoized.
- [useCallback stale-closure video autosave failure](../logic-errors/use-callback-stale-closure-video-autosave-failure.md) — Sibling React-hooks lesson: silencing exhaustive-deps hides real stale-value bugs; memoization is the safer fix.

## Resources

- PR #210 — [fix(templates): add --no-review/--no-premiere toggles + fix daily-highlight B-roll](https://github.com/andreteow/a47-newsroom-platform-andre/pull/210)
- Merge commit on `main`: `62fbc6a4`
- Follow-up commit (pre-squash): `cf15bcbc refactor(templates): address PR #210 review findings`
