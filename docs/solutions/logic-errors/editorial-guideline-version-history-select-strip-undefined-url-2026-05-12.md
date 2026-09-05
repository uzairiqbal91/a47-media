---
title: Editorial-guideline version-history GET strips `editorial_guideline_id` — every Step-5 mutation 403s with `/undefined/` in the URL
date: 2026-05-12
category: logic-errors
module: src/lib/clients/editorial-guideline-persistence.ts
problem_type: logic_error
component:
  - src/lib/clients/editorial-guideline-persistence.ts
  - src/lib/clients/use-editorial-guideline-actions.ts
  - src/app/api/clients/[workspaceId]/editorial-guideline-versions/route.ts
related_features:
  - clients-section
  - editorial-guideline
related_solutions:
  - logic-errors/publishers-table-column-mismatch-silent-failure.md
  - integration-issues/manifest-prebuild-generator-schema-drift-strips-fields.md
  - integration-issues/pr-213-review-followup-cross-user-references-and-three-way-contract-drift.md
symptoms:
  - "`POST /api/clients/[workspaceId]/editorial-guideline/undefined/generate-questions` returns 403 — note the literal string `undefined` in the path"
  - "Same `/undefined/` 403 on `extract-from-transcript`, `approve`, `rollback`, and both save endpoints — all six Step-5 mutation handlers fail simultaneously after the first action"
  - "The first action on a fresh page load works (SSR populates state via `select('*')`); the second action 403s; reload restores working state for one more action; rinse and repeat"
  - "No TypeScript error at the call sites despite `version.editorial_guideline_id` being `undefined` at runtime — the response is cast via `as EditorialGuidelineVersion[]`, hiding the missing field"
  - "The route returns 403 (not 404) because the staff session helper rejects `\"undefined\"` as a workspace-membership lookup before any business logic runs"
root_cause: wrong_api
resolution_type: code_fix
severity: high
tags:
  - typescript
  - type-cast-anti-pattern
  - select-clause-drift
  - clients-section
  - postgrest
  - silent-failure
  - editorial-guideline
  - undefined-url-interpolation
---

# Editorial-guideline version-history GET strips `editorial_guideline_id`

## Problem

Every mutation in the Clients-section Step 5 (Editorial Guideline) flow — generate operational questions, extract from transcript, save, approve, rollback — POSTs to `/api/clients/[workspaceId]/editorial-guideline/${version.editorial_guideline_id}/<action>`. After the first action triggers a `refetchEverything()`, `version.editorial_guideline_id` becomes `undefined`, the URL interpolates the literal string `undefined`, and the route's staff-session guard 403s.

The version-history GET that backs `refetchEverything()` selects every other column but **omits `editorial_guideline_id`**. A `... as EditorialGuidelineVersion[]` cast in the consuming hook hides the missing field from TypeScript.

## Symptoms

- Console error: `POST .../editorial-guideline/undefined/generate-questions 403 (Forbidden)` (and the same on `extract-from-transcript`, `approve`, `rollback`, `save`).
- All six handlers in `src/lib/clients/use-editorial-guideline-actions.ts` fail identically after any earlier action that triggers a refetch.
- The first action after a hard page-reload succeeds — because SSR's `loadCurrentEditorialGuideline` uses `select('*')`, which *does* return `editorial_guideline_id`.
- TypeScript compiler is silent: the call sites read `version.editorial_guideline_id` against a type that declares it as `string`, but at runtime the field is `undefined` because the actual fetched row never contained it.
- The 403 (not 404) is from `createStaffWorkspaceSession`'s guideline-belongs-to-workspace check failing for guideline id `"undefined"`.

## What Didn't Work

- **Hard-refreshing**: restores `editorial_guideline_id` via SSR for one action only. The next refetch strips it again.
- **Searching the route**: the route is fine — it correctly 403s when the guideline id doesn't belong to the workspace. The bug is upstream in the version-history GET.
- **Type checking**: `npx tsc --noEmit` passes cleanly because the consumer hook casts the response shape via `as EditorialGuidelineVersion[]`. TypeScript trusts the cast.
- **Looking at the database**: `editorial_guideline_versions.editorial_guideline_id` is a populated NOT-NULL FK — the column exists, the rows have values. The bug is purely in the SELECT clause that omits it.

## Solution

Add `editorial_guideline_id` to the SELECT clause, the inline row type, the response mapper, and the exported `GuidelineVersionHistoryEntry` interface in `src/lib/clients/editorial-guideline-persistence.ts`:

```ts
// SELECT — added editorial_guideline_id as the second column
.select(
  'id, editorial_guideline_id, version_number, json_payload, rendered_markdown, ' +
  'is_current, is_approved, approved_by_name, approved_at, ' +
  'version_at_approval, version, created_at, created_by',
)

// Inline row type — matches the SELECT shape exactly
const rows = (versions ?? []) as Array<{
  id: string
  editorial_guideline_id: string   // ← added
  version_number: number
  // ...
}>

// Return mapper — propagate the field
return rows.map(r => ({
  id: r.id,
  editorial_guideline_id: r.editorial_guideline_id,   // ← added
  version_number: r.version_number,
  // ...
}))

// Exported interface — declare it explicitly so future callers see it
export interface GuidelineVersionHistoryEntry {
  id: string
  // FK back to the parent `editorial_guidelines` row. Surfaced because the
  // client hook (use-editorial-guideline-actions.ts) uses it to build mutation
  // URLs after refetchEverything() refreshes the version state — without it,
  // the next "generate questions" / "extract" / "approve" / "rollback" POST
  // interpolates `undefined` into the path and gets 403'd at the route.
  editorial_guideline_id: string
  // ...
}
```

Commit: `b5aae459`.

## Why This Works

`use-editorial-guideline-actions.ts` calls `refetchEverything()` after every successful mutation. The function:

1. Calls `GET /api/clients/[workspaceId]/editorial-guideline-versions`.
2. The route delegates to `getGuidelineVersionHistory()`, which performs the SELECT.
3. The response body is cast: `(await res.json()) as { versions: EditorialGuidelineVersion[] }`.
4. `setVersion(rows.find(v => v.is_current === true))` writes the result into local state.
5. The next mutation handler reads `version.editorial_guideline_id` to build its URL.

Step 4's local state now has every field except `editorial_guideline_id`, but the TS cast in step 3 made TypeScript believe it has every field. The handler reads the undefined property, interpolates `${undefined}` (which becomes the literal string `"undefined"`) into the URL, and the server's belongs-to-workspace check 403s.

Restoring the field at the SELECT layer fixes all six downstream handlers because they all read from the same `version` state.

## Prevention

- **Never re-declare a value as the full type after something has projected it to a subset.** This is the meta-rule, and it is not specific to PostgREST. Anything that *selects* — a hand-typed SELECT clause, a zod `.object()` parse (which silently strips undeclared keys), a mapper, a code generator — makes the runtime shape a strict subset of the full type, and any later cast, or plain `NextResponse.json` inference, re-asserts the full type over it. Casting tells TypeScript "trust me, I included every column" — and when you didn't, downstream code silently dereferences `undefined`. Here the projector was the SELECT clause; in ENG-526 it was a fallback zod parse into a base schema, with no database and no cast at all, and the consumer crashed the same way (`../ui-bugs/a-fallback-parse-into-the-base-schema-strips-what-the-consumer-dereferences.md`). Prefer one of:
  - Define a query-specific response interface that matches the SELECT clause column-for-column.
  - Use `infer-shape` typing (the response type is derived from the SELECT string, e.g., via supabase-js helpers).
  - At minimum, write the SELECT and the interface side-by-side in the same file so drift is visible at PR review time.
- **Audit other handlers that build URLs from refetched state.** Any `fetch(\`...${someField}...\`)` against state that came from a non-`select('*')` query is suspect. Search for `${version.` and `${guideline.` and `${lens.` followed by a URL path segment, and verify the field's presence in the corresponding query.
- **Treat `/undefined/` in production logs as a high-priority signal.** It's almost always a missing-field-in-state bug, and almost always the same pattern: server-side query strips a field that client-side code reads. Filter for it in log alerting.
- **When the SSR and refetch code paths diverge in shape, the bug surfaces as "first action works, second action breaks."** That symptom is diagnostic. The mental model: SSR is `select('*')`, refetch is hand-rolled — any field gap between them creates a one-action grace period before the bug shows up.

## Related Issues

- [a-fallback-parse-into-the-base-schema-strips-what-the-consumer-dereferences.md](../ui-bugs/a-fallback-parse-into-the-base-schema-strips-what-the-consumer-dereferences.md) — the same defect with a different projector: a zod `.object()` strip instead of a SELECT clause, `NextResponse.json` inference instead of a cast, and a React `TypeError` instead of `/undefined/` in a URL.
- [publishers-table-column-mismatch-silent-failure.md](./publishers-table-column-mismatch-silent-failure.md) — same family: hand-rolled query returned a different column shape than the consumer expected, TS didn't catch it. Direct precedent for placing this doc in `logic-errors/`.
- [manifest-prebuild-generator-schema-drift-strips-fields.md](../integration-issues/manifest-prebuild-generator-schema-drift-strips-fields.md) — same shape at a different layer: a code generator stripped fields, downstream TS cast hid the gap. Three docs in the same pattern now (this + publishers + manifest) — strong candidate for elevation to a pattern doc on "type-cast hiding subset-query drift."
- [pr-213-review-followup-cross-user-references-and-three-way-contract-drift.md](../integration-issues/pr-213-review-followup-cross-user-references-and-three-way-contract-drift.md) — "three-way contract drift" lens (DB ↔ TS type ↔ runtime usage), same diagnostic frame.
- [schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md](../integration-issues/schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md) — adjacent: `as <Discriminated-Union-Variant>` casts hiding field renames in PR #212.
