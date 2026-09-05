---
title: "Master Lens Definitive badge read a JSONB payload copy the promotion never writes"
date: 2026-07-25
last_updated: 2026-07-25
category: ui-bugs
module: "src/components/clients/MasterLensStep.tsx, src/components/clients/PipelineStepper.tsx"
problem_type: ui_bug
component: frontend_stimulus
symptoms:
  - "First Submit on \"Mark this Master Lens as Definitive\" appears to do nothing: badge stays amber Draft, checkbox and Submit stay on screen"
  - "The second Submit returns HTTP 500 (prod 2026-07-24, four times in ninety seconds)"
  - "Postgres error: record \"v_target_row\" has no field \"updated_at\", SQLSTATE 42703"
  - "The Definitive badge never appears from server truth for any workspace, not only after a double-click"
root_cause: logic_error
resolution_type: code_fix
severity: high
related_components:
  - "src/lib/clients/lens-persistence.ts"
  - "src/lib/clients/master-lens-generator.ts"
  - "src/components/ui/wizard-accordion.tsx"
  - "supabase RPC promote_master_to_definitive"
tags: [master-lens, stale-client-state, json-payload-vs-column, prop-sync-effect, stepper-unmount, optimistic-update, plpgsql-runtime-field-resolution, eng-122]
---

# Master Lens Definitive badge read a JSONB payload copy the promotion never writes

> **Sequel (ENG-173, PR #456, merged 2026-07-25).** The duplicate this doc is about **no longer exists.** PR #442 (below) kept `json_payload.is_definitive` as a documented cache; ENG-173 deleted the key from every row and from every writer, leaving `lens_versions.is_definitive` as the only source of truth. Everything below is the incident as it happened and is preserved as such — but do not copy its Solution snippets into new code, and see the marked notes for what changed. A same-day re-measurement also showed the divergence was worse than this doc's numbers suggest.

> **2026-08-26 (U10, commit `6b0075f2`).** The UI surfaces this doc describes are gone: `MasterLensStep.tsx`, `PipelineStepper.tsx`, `WizardAccordion` (`src/components/ui/wizard-accordion.tsx`) and the standalone promote route `/api/clients/[workspaceId]/master-lens/[lensId]/definitive` were all deleted with the onboarding wizard. `promote_master_to_definitive` is now reached from the onboarding receipt and the lens-saved workflow. Every code anchor below that names one of those four is historical. The Prevention rules are not — they are about JSONB duplication, fixture shape, optimistic-state placement and plpgsql field resolution, none of which depended on the wizard.

## Problem

An account manager ticked "Mark this Master Lens as Definitive" and clicked Submit. The promotion succeeded and persisted, but the UI showed no change at all — so the AM clicked Submit a second time and got an HTTP 500. Two independent defects stacked: a plpgsql branch that referenced a column `lens_versions` does not have, and a UI that read `json_payload.is_definitive` — a stale generate-time copy — instead of the `lens_versions.is_definitive` COLUMN the promotion actually writes.

## Symptoms

- `POST /api/clients/{workspaceId}/master-lens/{lensId}/definitive` returned **500** on the *second* Submit for the same version. Recorded in the fix migration's own header: "Confirmed in prod 2026-07-24 09:29–09:30, four times in ninety seconds" (`supabase/migrations/20260725_fix_promote_master_definitive_already_branch.sql:17-19`).
- Underlying Postgres error: `record "v_target_row" has no field "updated_at"`, SQLSTATE **42703**.
- The first Submit looked like it did nothing. The badge stayed amber "Draft", the "Mark this Master Lens as Definitive" checkbox and its Submit button stayed on screen, and the step-4 Editorial Guideline panel stayed locked — even though the row was already `is_definitive = true` in the database.
- Because the Submit block never disappeared, the dead-looking UI *invited* the second click. The two defects were not independent in practice: defect 2 manufactured the input that triggered defect 1.
- The Definitive badge on the step header and inside `MasterLensCards` never appeared from server truth for any workspace — not just after a double-click.

## What Didn't Work

### The correct diagnosis was made, then lost between investigation and implementation

The investigation session (2026-07-24) that filed ENG-122 identified **both** defects correctly, including this one: it noted that `getCurrentLensVersion` selects only `'id, version_number, json_payload'` and never the `is_definitive` row column, while the promotion RPC and the onboarding gate both key off the column. (session history)

The planning session that followed then scoped the client-side work as an *optimistic `is_definitive` flip plus auto-advance* — a fix for the **symptom** (the display is stale until refresh) rather than the **cause** (the display reads a field the server never populates). The root-cause finding survived in the investigation notes but did not survive into the plan's unit of work. Nothing was concealed; the framing simply narrowed from "we read the wrong field" to "the read is late", and every later step inherited the narrower frame. (session history)

### The optimistic local write that was inert three times over

The PR's own first fix (commit `76cf12fa`, "confirm the Definitive promotion immediately instead of on refresh") tried to close the perception gap inside `MasterLensStep` by writing the flag into its own `displayed` state from the dialog's success callback:

```tsx
onConfirmed={() => {
  setDefinitiveChecked(false)
  setDisplayed(prev =>
    prev
      ? { ...prev, jsonPayload: { ...prev.jsonPayload, is_definitive: true } }
      : prev
  )
  onDefinitivePromoted?.()
  onMasterUpdated()
}}
```

The reasoning was sound — `isDefinitive` is derived, so one write drives the badge, the `MasterLensCards` prop and the Submit block at once — and it did not work, for three separate reasons, any one of which was sufficient.

**1. The component unmounts in the same tick.** The same callback also fires `onDefinitivePromoted`, and the parent's handler advances the stepper to step 4 (`src/components/clients/PipelineStepper.tsx`, `setCurrentStepIndex(stepIndexById('guideline'))`). `WizardAccordion` keeps a step mounted only when its id is listed in `keepAliveStepIds`; everything else takes the other branch, commented in-source as "Normal steps: mount/unmount on expand/collapse" and gated on `{isActive && (...)}` (`src/components/ui/wizard-accordion.tsx:186-200`). `PipelineStepper` passes no `keepAliveStepIds` at all. So the state was written into a component that was collapsing out of existence in the same render pass.

**2. Even mounted, the prop-sync effect overwrites it.** `MasterLensStep` has a pre-existing prop→state sync:

```tsx
useEffect(() => {
  setDisplayed(masterLens)
}, [masterLens])
```

The very same callback calls `onMasterUpdated()`, which is wired to `router.refresh()`. When that RSC refetch lands, a new `masterLens` object identity arrives and the effect stomps the optimistic payload.

**3. Even surviving both, there is nothing true to reconcile against.** The server can never supply the `true` the optimistic write was standing in for — see *Why This Works* below. The optimistic value was not "ahead of the server"; it was a value the server would never catch up to.

### A green test suite asserting a shape the server never emits

The same commit shipped a test named *"survives an unrelated re-render, then is superseded — not contradicted — by the server prop"*. Its final leg re-rendered with `masterLens({ isDefinitive: true })`, with the comment "And when the RSC refetch finally lands with **the real value**, it agrees."

The fixture helper it called put that flag inside the payload:

```js
function masterLens(opts = {}) {
  return {
    lensId: 'master-lens', versionId: 'master-v', versionNumber: opts.v ?? 1,
    jsonPayload: {
      master_lens_md: '# Master body',
      is_definitive: opts.isDefinitive ?? false,
      extracted_at: '2026-05-11T00:00:00Z',
    },
  }
}
```

That shape does not exist in production. The prop is built by `getCurrentLensVersion`, whose select list is `'id, version_number, json_payload'` (`src/lib/clients/lens-persistence.ts:241`) — the `is_definitive` column is never read — and the payload's copy is seeded `false` at generate time and never updated. The test was hand-built, self-consistent, and green, and it certified exactly the behaviour that was broken. **A fixture is an assertion about the server's response shape, and this one was never checked against the server.** One `SELECT` (below) would have falsified it.

### Smaller dead ends worth recording

- **"Just wrap the RPC call in try/catch at the route level"** was ruled out during planning: `npm run lint:rpc-guard` forbids `.rpc()` inside try/catch repo-wide (the catch is dead code — `.rpc()` resolves `{ error }`, it does not throw). The 500 had to be fixed in SQL. (session history)
- The first draft of the fix migration mentioned `updated_at` in a prose comment, which tripped the new integration test's strict-absence assertion on the deployed function body. The comment was reworded to spell the field out only in the header narrative. (session history)

## Solution

Two commits, both merged in **PR #442**.

### Defect 1 — the SQL no-op branch

`promote_master_to_definitive` returned the record's `updated_at` on its `already_definitive` early-return path:

```sql
-- supabase/migrations-archive/20260511_create_promote_master_to_definitive_fn.sql:88
RETURN QUERY SELECT 'already_definitive'::text, p_version_id, v_target_row.updated_at, v_am_name, p_version_id;
```

`lens_versions` has nine columns and `updated_at` is not among them: `id, lens_id, version_number, json_payload, is_current, created_at, is_definitive, created_by, lens_type`. plpgsql resolves record fields at RUN time, so `CREATE FUNCTION` accepted it, and the line survived verbatim into the later redefinition (`supabase/migrations-archive/20260512_promote_master_to_definitive_require_am.sql:77`). The branch only executes on a *second* promotion of the same version, so it stayed latent from 2026-05-11.

The fix returns NULL for that slot:

```sql
-- supabase/migrations/20260725_fix_promote_master_definitive_already_branch.sql:117
RETURN QUERY SELECT 'already_definitive'::text, p_version_id, NULL::timestamptz, v_am_name, p_version_id;
```

NULL rather than `created_at`, because `created_at` is when the *draft* was written, not when it was promoted — and the route already hardcodes `definitive_at: null` for this status, so no consumer changed (`src/app/api/clients/[workspaceId]/master-lens/[lensId]/definitive/route.ts`, which maps `already_definitive` to a graceful HTTP 200).

### Defect 2 — read the column, not the payload copy

`MasterLensStep` now takes the derived flag as a prop and **qualifies it by version**:

```tsx
// src/components/clients/MasterLensStep.tsx — as PR #442 shipped it (SUPERSEDED, see below)
const serverFlagDescribesDisplayed =
  masterLens != null && masterLens.versionId === displayed.versionId
const isDefinitive =
  (masterLensDefinitiveSet && serverFlagDescribesDisplayed) ||
  readIsDefinitive(displayed.jsonPayload)
```

PR #442 kept `readIsDefinitive` as a deliberate fallback rather than a leftover: the inline card save wrote the true column value back into local payload state via `onSaved`, sourced from the save route's `is_definitive` response field.

> **Superseded by ENG-173.** That fallback is gone. Keeping a second field with the same name meant every future reader still had a coin-flip chance of picking the wrong one — and it fails silently in both directions, which is exactly how PR #442's own UX fix shipped inert. `readIsDefinitive` no longer exists anywhere in `src/`, and the post-save value now lives in dedicated version-pinned state instead of being written back into the blob that mirrors the row:
>
> ```tsx
> // current
> const isDefinitive =
>   savedDefinitive != null && savedDefinitive.versionId === displayed.versionId
>     ? savedDefinitive.value
>     : masterLensDefinitiveSet && serverFlagDescribesDisplayed
> ```
>
> Neither source matching now means Draft — the safe direction, since it shows the Submit block rather than claiming an unapproved voice is signed off.

The optimistic window moved up to `PipelineStepper`, which does **not** unmount when the stepper advances, and is held as a **versionId latch** rather than a boolean:

```tsx
// src/components/clients/PipelineStepper.tsx
const [optimisticDefinitive, setOptimisticDefinitive] = useState<{
  promotedVersionId: string
  propVersionIdAtPromotion: string | null
} | null>(null)

const definitiveSet =
  props.masterLensDefinitiveSet ||
  (optimisticDefinitive !== null &&
    (props.masterLens == null ||
      props.masterLens.versionId === optimisticDefinitive.promotedVersionId ||
      props.masterLens.versionId === optimisticDefinitive.propVersionIdAtPromotion))
```

`onDefinitivePromoted` now carries the promoted `versionId`, because after a chained generation the parent's `masterLens` prop is still null while the step's own `displayed` already knows which version it just promoted.

## Why This Works

**The root cause is a JSONB copy of a column, where only the column is ever updated.** Four code sites, each individually reasonable, compose into a value that is false for every Definitive lens in the database:

1. `master-lens-generator.ts` seeded `is_definitive: false` into `json_payload` at generate time. *(ENG-173 removed this line; the generator no longer writes the key.)*
2. `getCurrentLensVersion` selects only `id, version_number, json_payload` (`src/lib/clients/lens-persistence.ts:241`) — the column is never fetched into the UI's prop. *(Still true — this is why the flag has to arrive as a separate prop.)*
3. The promotion RPC does `UPDATE lens_versions SET is_definitive = true` — the **column only**. Nothing rewrites the payload key.
4. The UI read `payload.is_definitive`. *(No longer — see the superseded note above.)*

Measured on production 2026-07-25, of the 21 `lens_type='master'` rows: **13 have the COLUMN true, ZERO have `json_payload->>'is_definitive'` true**, and all 21 carried the key set to `false`.

> **Two corrections from later the same day.** First, "no partial correctness" was true of *master* rows at that moment but does not generalize: re-measured across all 111 `lens_versions` rows, 63 were column-true against 55 payload-true, and the divergence ran **both** ways — including 5 rows where the payload said `true` while the column said `false`, i.e. an unapproved Draft rendering as **Definitive**. That is the more dangerous direction and it is why ENG-173 deleted the key rather than re-syncing it.
>
> Second, **this query no longer reproduces the finding.** Re-run today it still returns `21 / 13 / 0`, but the third column is now `0` because the key is *absent*, not because it is `false`. Same numbers, different reason — do not read them as confirmation that the payload copy is merely stale.

So `isDefinitive` was false for every Definitive lens, and `{!isDefinitive && (...)}` kept rendering the checkbox and Submit button on an already-promoted lens. That is what let the AM submit twice, which is what reached the broken SQL branch.

**Why the version qualification is required, and not defensive noise.** `displayed` can LEAD the props: "Re-generate Master Lens" writes the new version into local state immediately, while `masterLens` and `masterLensDefinitiveSet` still describe the *previous* version until the RSC refetch lands. Applying the old version's flag across that gap would badge a brand-new draft "Definitive" — the label that means the writer agent may publish autonomously — and simultaneously hide the Submit block the AM needs in order to actually promote it.

**Why the latch is a versionId and not a boolean.** A bare boolean is never cleared. After promote → re-generate, the new draft genuinely is not Definitive, the server prop correctly goes back to `false`, but the stale `true` would keep step 4 unlocked — and the guideline generate route then hard-fails that request anyway, because it re-checks the column server-side (`src/app/api/clients/[workspaceId]/editorial-guideline/generate/route.ts`). Comparing against the current `versionId` self-clears on exactly that transition while surviving the post-promotion refetch (same version, new object identity). Correspondingly, the latch clears only on *positive* evidence that a different version is current: a `null` `masterLens` (the window after a chained generation) and a `propVersionIdAtPromotion` echo are both lag we already know about, not supersession.

**Why the optimistic state has to live in the parent.** The window it covers is the transition from step 3 to step 4 — and step 3 unmounts on that transition. Optimistic state that lives inside the thing being torn down cannot survive the tear-down it triggers.

## Prevention

**When a JSONB payload duplicates a column, one of the two is a lie — find out which by reading the writer, not the reader.** Duplicating a scalar into a JSON blob is only safe if every writer updates both. The question to answer before trusting either copy is not "what does this field mean" but "which statement actually updates it". Grep the mutation path for `SET <field>` and for the payload key; if the update path touches one and not the other, the untouched one is stale by construction — the moment it can diverge, it *has* diverged for every row that ever took that path. Then decide explicitly: promote the column to the source of truth and treat the payload key as a cache with a documented refresh point (what PR #442 did), or drop the duplicate.

**Of those two, drop the duplicate.** PR #442 took the cache route and it did not hold — within a day the same field had to be deleted outright (ENG-173). A documented cache still leaves two fields with the same name, so every future reader has a coin-flip chance of reaching for the wrong one, and the wrong choice fails *silently* in both directions. The cache option is only defensible when the duplicate buys something the column cannot (a denormalized read the query genuinely cannot afford). Here it bought nothing: the fix for the read path was to pass the column down as a prop, which needed no payload copy at all.

**A hand-built test fixture is an assertion about the server's response shape, so check it against the real shape.** The green-against-a-fiction test here was not sloppy — it was carefully written, and its comment even claimed the value was "the real value" from the RSC refetch. What was missing was one confirming read of the query that actually produces the prop. The cheapest form is: open the function that builds the object (`getCurrentLensVersion`), read its `select(...)` list, and confirm every key your fixture sets is in it. The next cheapest is one query against a real database. When a fixture asserts a field the select list does not contain, the test is pinning imagination.

**"Does the server ever emit this?" is a one-query question — ask it before designing around the answer.** The aggregate that settles this whole bug is a single statement:

```sql
SELECT count(*) AS master_rows,
       count(*) FILTER (WHERE is_definitive) AS column_true,
       count(*) FILTER (WHERE json_payload->>'is_definitive' = 'true') AS payload_true
FROM lens_versions WHERE lens_type = 'master';
```

`21 / 13 / 0`. That result kills the optimistic-write approach outright, because it proves there is no server value to reconcile *to*. Reasoning about "the refresh will agree with us" is a hypothesis about production data; production data is queryable. Ask before you build the reconciliation.

The corollary, learned the same day: **one measurement is a snapshot, not the shape of the problem.** This aggregate was scoped to `lens_type='master'` and reported a one-directional failure. Widened to every lens row it showed divergence in both directions, and the reverse direction — payload `true`, column `false` — was the dangerous one that changed the remedy from "re-sync" to "delete". When a count is about to justify a design decision, check whether the filter you reached for is the one the decision covers.

**Optimistic state belongs on a component that outlives the transition it optimistically triggers.** If the success callback both (a) writes optimistic state and (b) causes a navigation, an accordion collapse, a step advance, a modal close, or a route change, then the component holding that state is very likely the one being unmounted. Before writing optimistic state, name the component that will still be mounted when the server truth arrives, and put the state there. In this codebase the specific trap is `WizardAccordion`: steps not listed in `keepAliveStepIds` are genuinely unmounted on collapse (`src/components/ui/wizard-accordion.tsx:186-200`), and `PipelineStepper` lists none.

**A local optimistic flag should be a latch on the identity it describes, not a boolean.** Booleans set true on success have no natural expiry, so they leak into the next state of the world — here, into a freshly re-generated draft that is legitimately not Definitive. Latch the id (version, row, request) the optimism is about, and derive the flag by comparing it to what is current. It then self-clears on exactly the transition that invalidates it, and only on positive evidence of supersession — `null` and stale echoes are lag, not proof.

**In plpgsql, a record field reference is resolved at RUN time, so a typo'd or nonexistent column compiles fine.** `CREATE FUNCTION` will not catch `v_row.no_such_column`; you get SQLSTATE 42703 the first time that line executes. Branches that only run in rare paths — no-ops, idempotent re-submissions, conflict handlers — are exactly where this hides, and it hid here for two months. Whenever a function has early-return branches that a normal happy path never reaches, exercise each one against a real Postgres. PR #442 added `__tests__/integration/promote-master-definitive.test.ts` for precisely this, asserting each sibling guard against a real database so the next redefinition of the function cannot silently change behaviour.

**A UI whose "already done" state is invisible will manufacture the double-submit that trips the idempotent path.** The 500 needed a second click; the second click needed a UI that gave no evidence of the first. When triaging a "500 on retry" report, do not stop at making the retry path return 200 — ask why a human retried at all. Fixing only the SQL here would have left every Definitive lens still rendering "Draft" plus a live Submit button.

**Carry the root cause, not just the symptom, into the plan.** The investigation named the column-vs-payload split; the plan that followed scoped an optimistic flip. When a diagnosis and a proposed fix are written in different documents, check that the fix addresses the cause the diagnosis found — a plan that treats the symptom will still read as faithful to the ticket.

## Related Issues

- [`qa-lens-step-usestate-prop-mount-capture-stale-display-2026-05-12.md`](qa-lens-step-usestate-prop-mount-capture-stale-display-2026-05-12.md) — the sibling-step precedent, which named `MasterLensStep.tsx` by file and predicted this bug class would reproduce there. The prediction landed on the right file but a different mechanism: its prescribed remedies (a `useEffect` prop-sync, or a `key` remount) are all React-lifecycle fixes, and **none of them can fix a value the query never selects**. That doc is the right starting point for the staleness pattern; this one is the case where the pattern's usual fix is inert.
- [`wizard-back-nav-keepalive-generation-state.md`](wizard-back-nav-keepalive-generation-state.md) — same `WizardAccordion` component, same unmount-races-state-update class. Its lesson is mechanism (1) above.
- [`../integration-issues/mission-control-clients-definitive-lens-visibility.md`](../integration-issues/mission-control-clients-definitive-lens-visibility.md) — same `is_definitive` flag, read server-side by a list/gate query rather than client UI state. Different root cause; useful when auditing all consumers of the flag.
- [`../security-issues/security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md`](../security-issues/security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md) — the other incident on this same RPC, a grants/privilege bug rather than a column-existence one. Also carries the corrected `CREATE OR REPLACE` ACL semantics that this PR's migration relied on.
- [`../best-practices/structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md) — the general treatment of vacuous guards. The green-against-a-fiction test above is one of its named mechanisms — the census has been extended several times since, so read it for the current set rather than a count transcribed here. ENG-173's follow-up review found two more in the very code that replaced this doc's fix.
- [A stale copy of a wholesale-written JSONB column reverts the field another control just set](../logic-errors/a-stale-copy-of-a-wholesale-written-jsonb-column-reverts-the-field-another-control-just-set.md) — the descendant, and the case this doc's rule does **not** cover. "Read the writer, not the reader" assumes a JSONB key that *duplicates* a column. There, a JSONB key and a separate column were two **different** fields coupled by a server-side mutual-exclusion rule: nothing was duplicated, so there was no duplicate to drop, and the remedy is per-field ownership at the write instead.
