---
title: Schema-driven UI — stale state on data switch + warn-only validators (PR #212 review follow-up)
date: 2026-04-28
category: integration-issues
tags:
  - code-review
  - react-hooks
  - usestate-lazy-initializer
  - react-key
  - manifest-validation
  - codegen
  - discriminated-union
  - typescript
  - schema-drift
severity: medium
component:
  - src/components/video-templates/VideoCommandBuilder.tsx
  - src/components/video-templates/InternalTemplatesSection.tsx
  - scripts/fetch-manifest.ts
  - src/lib/templates/types.ts
related_features:
  - a47-internal-templates
  - template-manifest-sync
related_solutions:
  - integration-issues/video-command-builder-dynamic-pipeline-flags-from-manifest.md
  - integration-issues/video-command-builder-memoization-and-manifest-filesize-schema-drift.md
symptoms:
  - "Switching between internal templates leaves VideoCommandBuilder's flagState populated with the previous template's keys/defaults"
  - "Slider readout shows NaN.0x because flagState[key] is undefined for the new template's flags"
  - "Generated command emits `--lipsync-resolution undefined` and `--no-premiere undefined` until the user touches each control"
  - "validatePipelineFlags only console.warn'd shape violations, so a malformed manifest.json from the plugin team would ship to prod with the only signal being a buried Vercel build log line"
  - "ManifestPipelineFlag interface in fetch-manifest.ts duplicated PipelineFlag union in src/components/, with no compile-time enforcement that they stay in sync"
  - "Redundant `as PipelineFlagSelect/Slider` casts inside discriminated-union switch cases hide field renames from the type checker"
root_cause: Schema-driven UIs need safety at both ends — runtime (component instance identity must track the data identity) and build-time (validators must fail fast on shape violations, not warn). PR #212 introduced the schema-driven layer but left both gaps open.
---

# Schema-Driven UI — Stale State on Data Switch + Warn-Only Validators

## Root Cause

PR #212 refactored `VideoCommandBuilder` from hardcoded option arrays to a schema-driven renderer that reads `pipelineFlags` from the manifest and dispatches to select/slider/toggle controls. The refactor was structurally correct but left **three classes of safety gap**, each with the same shape: *the safety net existed but didn't catch anything.*

### Gap 1 — `useState(() => …)` lazy initializer + reused component instance

`VideoCommandBuilder` initialised `flagState` lazily from `pipelineFlags` at mount:

```ts
const [flagState, setFlagState] = useState<Record<string, ...>>(() => {
  const initial = {}
  for (const flag of pipelineFlags) initial[flag.key] = flag.default
  return initial
})
```

The lazy initialiser fires **once per component instance**. The parent `InternalTemplatesSection` rendered:

```tsx
{selectedTemplate && (
  <InternalTemplateSubSection template={selectedTemplate} />
)}
```

— with no `key` prop. When the user switched templates, React reconciled the same instance with new props. Props changed (`pipelineFlags` is a different array), but `flagState` retained the **previous template's keys** because the initialiser never re-ran.

User-visible failure: switching daily-highlight (4 flags) → weekly-replay (6 flags) left `flagState['lipsync-resolution']` and `flagState['no-premiere']` as `undefined`. The slider showed `NaN.0x` (`Number(undefined).toFixed(1)`), and `buildPipelineFlagParts` emitted `--lipsync-resolution undefined` into the copied command until the user manually touched each control.

### Gap 2 — Validator warned but never threw

`scripts/fetch-manifest.ts` ran `validatePipelineFlags` at prebuild and `console.warn`'d on showWhen reference errors and trailing-flag collisions. It checked **none** of the harder shape violations: missing `choices` for select, default outside `[min,max]` for slider, non-boolean default for toggle, missing `--` prefix on `flag`, unsafe `key` (e.g. `__proto__`).

Since the only signal was a warning in Vercel's build log, the plugin team could ship a typo'd `manifest.json` and the user would see a broken UI in prod with no failing build, no failing test, no error monitoring signal.

### Gap 3 — Type duplication across the script/UI boundary

`ManifestPipelineFlag` in `scripts/fetch-manifest.ts` flat-shaped all fields as optional. The website's `PipelineFlag` discriminated union lived in `src/components/video-templates/`. The script `JSON.stringify`'d straight through into the generated TS file — so any structural drift (a 4th flag type added to the website union but not to the script interface) would silently land in production.

Inside the renderer, `as PipelineFlagSelect` and `as PipelineFlagSlider` casts inside `case 'select':` / `case 'slider':` blocks were redundant (TS narrows on the discriminator) and **harmful** — they would still compile if `choices` was renamed to `options`, masking the rename and producing runtime `undefined`.

## Solution

### 1. Use `key={data.id}` to remount on data switch

`src/components/video-templates/InternalTemplatesSection.tsx:61`

```diff
- <InternalTemplateSubSection template={selectedTemplate} />
+ <InternalTemplateSubSection key={selectedTemplate.id} template={selectedTemplate} />
```

A different `key` forces React to unmount the old instance and mount a new one. The lazy `useState` initialiser fires fresh against the new template's `pipelineFlags`. URL inputs, presenter, voice, and `flagState` all reset cleanly — which is also the desired UX (cross-template state retention is rarely useful).

**Generalisable rule:** if a component reads from props *only at mount* (lazy `useState`, `useRef` initial, `useEffect([])` setup), and the parent renders it with logically distinct data, the parent must provide a `key` tied to that data's identity. Otherwise the component's internal state and the prop data fall out of sync the moment the data changes.

### 2. Promote shape validators to throw

`scripts/fetch-manifest.ts` — `validatePipelineFlags` now throws on shape violations:

```ts
const SAFE_KEY = /^[a-z][a-z0-9-]*$/

if (!SAFE_KEY.test(flag.key)) throw new Error(`${ctx}: key must match ${SAFE_KEY}`)
if (typeof flag.flag !== 'string' || !flag.flag.startsWith('--')) {
  throw new Error(`${ctx}: flag must start with "--"`)
}

if (flag.type === 'select') {
  if (!Array.isArray(flag.choices) || flag.choices.length === 0) {
    throw new Error(`${ctx}: select requires non-empty "choices"`)
  }
  const choiceValues = new Set(flag.choices.map(c => c.value))
  if (typeof flag.default !== 'string' || !choiceValues.has(flag.default)) {
    throw new Error(`${ctx}: default "${flag.default}" not in choices`)
  }
}
// ...slider min/max/step/default-in-range, toggle boolean default
```

The outer `try/catch` (lines 196-202) preserves the previously-committed `manifest-data.ts` snapshot when the build fails, so prod stays green while the plugin team gets a hard signal locally.

Soft cross-flag checks (showWhen ref existence, trailing-flag collision) remain warnings — the runtime renderer tolerates them.

**Generalisable rule:** for build-time codegen scripts, distinguish *shape violations* (throw — fail the build) from *cross-entity warnings* (warn — runtime tolerates). Warning-only validators decay into noise.

### 3. Single source of truth + drop redundant casts

Created `src/lib/templates/types.ts` with the `PipelineFlag*` discriminated union (no React deps). The website re-exports from `a47-internal-templates-types.ts` for back-compat; the build script imports directly:

```ts
// scripts/fetch-manifest.ts
import type { PipelineFlag } from '../src/lib/templates/types'
```

The duplicate `ManifestPipelineFlag` interface was deleted. Inside `renderFlag`, the redundant casts were removed:

```diff
  case 'select': {
-   const selectFlag = flag as PipelineFlagSelect
    return (
      <div ...>
-       {selectFlag.choices.map(opt => (
+       {flag.choices.map(opt => (
```

The default branch now uses `_exhaustive: never = flag` for compile-time exhaustiveness:

```ts
default: {
  const _exhaustive: never = flag
  if (process.env.NODE_ENV === 'development') {
    console.warn('Unknown pipelineFlag variant', _exhaustive)
  }
  return null
}
```

If a new variant is added to the union without a case, TypeScript fails to compile.

### 4. Other cleanups

- **Memoise the prop fallback**: `const pipelineFlags = useMemo(() => pipelineFlagsProp ?? [], [pipelineFlagsProp])` — stops a fresh `[]` reference per render from invalidating downstream `useCallback` identities.
- **Remove dead `defaultFlags` prop**: after the schema refactor, `pipelineFlags[].default` drives initial state. The old prop was destructured but never read. Removed end-to-end (component, sub-section, type, codegen emitter, snapshot).
- **Honour `minUrls` in initial `articleUrls`**: was hardcoded to 2 rows regardless of `minUrls`.

## Prevention

### When using `useState(() => …)` from props

The lazy initialiser is a **mount-time projection of props into state**. If the prop value can change for the same component instance, you have three options, in order of preference:

1. **Add `key={…}` at the parent** so the instance remounts when the data identity changes. Cheapest when the per-data-item state is independent.
2. **Sync via `useEffect`** that watches the prop and rederives state. More code, more bug surface (effects on derived state are a known footgun). Use only when state must persist across data changes.
3. **Lift state into the parent** keyed by the data id. Use when sibling components also need access.

If you find yourself writing `useState(() => derive(props))` and the parent renders this component with multiple logically distinct data values, *stop and add the `key`* — don't ship the lazy initialiser without it.

### When writing build-time codegen validators

- **Throw on shape violations**: missing required fields, type mismatches, out-of-range defaults, unsafe identifiers. The outer try/catch + committed-snapshot fallback gives you fail-fast in dev without breaking prod.
- **Warn on cross-entity issues** that the runtime tolerates: dangling references, soft collisions.
- **Don't `console.warn` what you mean to `throw`.** A warning that nobody reads is worse than no check at all — it gives a false sense of safety.

### When typing data that crosses a script/UI boundary

- **One source of truth** in a layer both sides import from (`src/lib/<domain>/types.ts`). Re-export from the legacy location for back-compat if needed.
- **Discriminated unions** for variants. If the script side flat-shapes optional fields, structural drift is inevitable.
- **No casts inside discriminator switches.** TS narrows automatically; an `as` inside `case 'foo':` only hides bugs.
- **Use `_exhaustive: never`** in the default branch so adding a new union member fails to compile until every consumer handles it.

## Test Coverage

The repo has no unit tests for `VideoCommandBuilder`, but the manifest validator is now a deterministic build-time check. A regression in throw-vs-warn behaviour can be caught by:

```bash
# Simulate malformed manifest by tweaking the test fixture
echo '{"version":"1","templates":[{"id":"x","name":"x","command":"/x","inputs":[],"options":{"pipelineFlags":[{"key":"x","flag":"x","type":"select","choices":[],"default":"x"}]},"assets":{"storagePath":"x"}}]}' > /tmp/bad.json
# Point fetch-manifest at a local file, expect non-zero exit.
```

Manual smoke test for the `key` fix:

1. `npm run dev`; open `/dashboard/templates`; expand "A47 Internal Templates".
2. Select Daily Highlight → confirm slider reads `1.0x`.
3. Select Weekly Replay → confirm slider reads `1.0x` (not `NaN.0x`) and the copied command contains no `undefined`.
4. Switch back → URL inputs are reset (intended UX).

## References

- PR #212: `feat(templates): dynamic pipeline flags schema for video command builder`
- Squash merge: `72e95508`
- Companion plugin PR: `S-W-Leong/a47-10x-team-plugins#13`
- Prior solution doc on this component: `docs/solutions/integration-issues/video-command-builder-memoization-and-manifest-filesize-schema-drift.md` (PR #210 review follow-up — same lesson, different gap)
- Original feature solution doc: `docs/solutions/integration-issues/video-command-builder-dynamic-pipeline-flags-from-manifest.md`
- Resolved review todos: `todos/374-378-pending-*-pr212-*.md`
