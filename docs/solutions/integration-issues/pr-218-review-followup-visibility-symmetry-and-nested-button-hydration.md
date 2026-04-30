---
title: "PR #218 review — visibility-predicate symmetry in schema-driven UI + nested-button hydration in click-row patterns"
date: 2026-04-30
category: integration-issues
problem_type: code_review
component:
  - src/components/video-templates/VideoCommandBuilder.tsx
  - src/components/video-templates/VoiceSelector.tsx
  - src/lib/templates/types.ts
severity: low
status: resolved
symptoms:
  - "Schema-driven flag with `showWhen` was hidden from UI but its previous value still appeared in the generated CLI command (e.g. `--video-model wan-2.7` shipped despite the flag being hidden)"
  - "React 19 hydration warning: 'In HTML, <button> cannot be a descendant of <button>. This will cause a hydration error.' on VoiceSelector rows"
  - "Vercel preview check showed FAILURE with body `Authorization required to deploy.` even though the build itself was clean"
tags:
  - code-review
  - schema-driven-ui
  - hidewhen
  - showwhen
  - manifest-driven
  - react-hydration
  - nested-button
  - accessibility
  - aria-pressed
  - keyboard-navigation
  - tooltip
  - vercel-fork-pr
related_files:
  - src/components/video-templates/VideoCommandBuilder.tsx
  - src/components/video-templates/VoiceSelector.tsx
  - src/components/video-templates/PresenterSelector.tsx
  - src/lib/templates/types.ts
  - src/lib/templates/manifest-data.ts
related_solutions:
  - docs/solutions/integration-issues/video-command-builder-dynamic-pipeline-flags-from-manifest.md
  - docs/solutions/integration-issues/schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md
  - docs/solutions/integration-issues/manifest-prebuild-generator-schema-drift-strips-fields.md
  - docs/solutions/integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md
related_prs:
  - 218
  - 212
  - 215
---

# PR #218 review — visibility-predicate symmetry + nested-button hydration

## Problem Statement

PR #218 (`feat(video-templates): hideWhen flag suppression, tooltips, VoiceSelector fix`) extended the schema-driven pipeline-flag system introduced in PR #212. While reviewing it, three patterns surfaced that are worth capturing — none blocked the merge, but all generalise beyond this single PR.

1. **Visibility-predicate symmetry.** Adding `hideWhen` to a schema-driven flag is a *predicate*, not a UI hint. Every consumer of the schema (renderer, command builder, default-state initialiser) must apply the same predicate, or the UI and the data the UI represents drift apart.
2. **Nested-button hydration.** Whenever a clickable row contains its own clickable child (a play-preview button inside a voice row, an X-to-remove inside a chip, an info-icon inside a card), the outer wrapper must NOT be a `<button>`. React 19 promotes the long-standing HTML rule to a hard hydration error.
3. **Fork-PR Vercel "FAILURE" is usually permissions, not code.** A red Vercel check on a PR from a fork is almost always `Authorization required to deploy.` — read the body before treating it as a code defect.

## Root Cause

### Pattern 1 — Visibility predicates need symmetry across all schema consumers

PR #212 introduced `showWhen` for conditional flag visibility and threaded it through both `isFlagVisible(flag)` (used by `renderFlag`) and `buildPipelineFlagParts()` (used by command emit). PR #218 added `hideWhen` as an inverse predicate. The single point of truth was `isFlagVisible`:

```ts
// src/components/video-templates/VideoCommandBuilder.tsx:121
const isFlagVisible = useCallback((flag: PipelineFlag): boolean => {
  if (flag.hideWhen && flagState[flag.hideWhen.key] === flag.hideWhen.equals) return false
  if (!flag.showWhen) return true
  return flagState[flag.showWhen.key] === flag.showWhen.equals
}, [flagState])
```

…and both consumers gate on it:

```ts
// renderer (line 242)
function renderFlag(flag: PipelineFlag) {
  if (!isFlagVisible(flag)) return null
  …
}

// command builder (line 162)
const buildPipelineFlagParts = useCallback((): string[] => {
  const parts: string[] = []
  for (const flag of pipelineFlags) {
    if (!isFlagVisible(flag)) continue   // ← same predicate as the renderer
    …
  }
}, [pipelineFlags, flagState, isFlagVisible])
```

Without the second `if (!isFlagVisible(flag)) continue`, the user would hide `--video-model` from the panel by setting `broll=none`, but the previously-selected value (e.g. `wan-2.7-t2v`) would still be in `flagState` and would still be appended to the copied command. The plugin CLI would then receive contradictory inputs (`--broll none --video-model wan-2.7-t2v`) and either error or silently ignore one of them.

The asymmetry is invisible by inspection — both code paths look fine in isolation. The bug only manifests when the user toggles the predicate. *This is exactly the gap PR #212's review documented for `showWhen`.* The reusable lesson: **flagState is a superset of "currently relevant" — every read of flagState that produces output must be filtered by the same visibility predicate as the renderer.**

A third consumer also exists and was correctly handled in PR #212: the lazy `useState(() => …)` initialiser populates `flagState[flag.key] = flag.default` for *all* flags regardless of visibility, so toggling `broll` back from `none` shows the previously-selected `video-model` value (not the default). That's the right behaviour for this product — preserve user intent across visibility toggles.

### Pattern 2 — Nested-button hydration in click-row UIs

`VoiceRow` was wrapped in a `<button>`, and inside it lived a separate `<button>` for the play-preview action:

```tsx
<button onClick={onSelect}>
  …
  <button onClick={(e) => { e.stopPropagation(); onPlayToggle(…) }}>
    <Volume2 />
  </button>
  …
</button>
```

HTML has always disallowed `<button>` inside `<button>` (interactive content is not a valid descendant of a button). Browsers historically tolerated it, often by silently splitting the DOM at parse time. React 19 made this a hard hydration error: the server renders the tags-as-written, the client parses to a different tree, and React throws.

The fix in PR #218:

```tsx
<div
  role="button"
  tabIndex={0}
  onClick={onSelect}
  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect() } }}
  className="…cursor-pointer…"
  aria-pressed={isSelected}
>
  …
  <button onClick={(e) => { e.stopPropagation(); onPlayToggle(…) }}>…</button>
  …
</div>
```

Five details matter, all required:

1. **`role="button"`** — preserves ARIA semantics for screen readers
2. **`tabIndex={0}`** — divs aren't focusable by default; restore keyboard tab-stop
3. **`onKeyDown` for Enter/Space** — buttons activate on Enter and Space; divs don't
4. **`cursor-pointer` class** — divs don't have a default pointer cursor; users lose the affordance otherwise
5. **`e.stopPropagation()` on the inner button's onClick** (already present) — without it, clicking the inner button bubbles to the outer onClick

Codebase audit at the time of PR #218: `PresenterSelector.tsx` uses an outer `<button>` but contains *only* Avatar / Badge / span (no nested clickables), so it's safe. The same `div role="button"` pattern is already used correctly in `AddPresenterDialog.tsx` and `wizard/TemplateAssigner.tsx`. The pattern is established — VoiceRow was the only outlier.

### Pattern 3 — Fork-PR Vercel "FAILURE" check

`gh pr checks 218` returned:

```
Vercel  fail  0  https://vercel.com/git/authorize?…  Authorization required to deploy.
```

The `targetUrl` linking to `vercel.com/git/authorize` and the body `Authorization required to deploy.` are the unambiguous fingerprint of the fork-PR Vercel block — Vercel won't deploy preview builds from forks without the team owner authorizing the contributor. This is *configuration*, not a build failure. The build would have been clean if it had run.

Don't flag this as P1 in PR review; check the message body first.

## Solution

PR #218 itself is the implementation. The reusable patterns are already in the codebase:

**For schema-driven UI predicates** — when adding a new visibility-affecting field (`hideWhen`, `disabledWhen`, `requiredWhen`, etc.):

1. Add a single `isFlag*(flag, flagState)` predicate function that reads the new field
2. Apply it inside the renderer (`if (!isFlag…) return null`)
3. Apply it inside *every* function that produces output from `flagState` (command builder, validator, copy-to-clipboard formatter, etc.)
4. Audit the lazy state initialiser separately — it usually should NOT apply the predicate (preserves user intent across toggles)

**For nested-clickable rows** — when building a row UI that has both a row-level click target and inner action buttons:

1. Outer wrapper: `<div role="button" tabIndex={0} onClick={…} onKeyDown={enter-or-space → onClick} className="cursor-pointer …">`
2. Keep inner buttons as `<button>` with `e.stopPropagation()` in their onClick
3. If the row toggles a selection state, add `aria-pressed={isSelected}`
4. If the row is one of N mutually-exclusive choices, consider `role="radio"` inside a `role="radiogroup"` parent instead — but the `role="button"` + `aria-pressed` pattern is acceptable

## Prevention

- **Code-review heuristic for schema-driven UI changes**: when a PR adds a new predicate-shaped field to a schema type (`*When`, `is*`, `*If`), grep for every reader of the relevant state object and verify each one applies the same predicate. Don't trust that "the renderer hides it" is sufficient — the *data* the renderer represents flows through other paths (command emit, persistence, analytics).
- **Lint rule candidate**: warn when a `<button>` JSX element transitively contains another `<button>` JSX element. Most occurrences are accidental wrapping.
- **Review-checklist amendment**: when a PR check is "Vercel FAILURE", read `gh pr checks <n>` body; treat `Authorization required to deploy.` as a permissions question for the PR author, not a code defect.

## Resources

- PR #218: https://github.com/andreteow/a47-newsroom-platform-andre/pull/218 (merge `baf8ae40`)
- PR #212 follow-up (`showWhen` symmetry, stale state on data switch): `docs/solutions/integration-issues/schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md`
- PR #212 origin (schema-driven flag refactor): `docs/solutions/integration-issues/video-command-builder-dynamic-pipeline-flags-from-manifest.md`
- PR #215 follow-up (fork-PR workflow): `docs/solutions/integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md`
- React 19 hydration error reference: https://react.dev/errors/418
