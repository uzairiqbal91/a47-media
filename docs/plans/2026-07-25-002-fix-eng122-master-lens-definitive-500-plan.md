---
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
title: 'fix(onboarding): Master Lens "Mark Definitive" 500s on re-submit'
issue: ENG-122
issue_url: https://linear.app/a47-media/issue/ENG-122/fixonboarding-master-lens-mark-definitive-500s-on-re-submit-promote
branch: andreteow01/eng-122-fixonboarding-master-lens-mark-definitive-500s-on-re-submit
created: 2026-07-25
depth: standard
---

# fix(onboarding): Master Lens "Mark Definitive" 500s on re-submit

**Linear:** [ENG-122](https://linear.app/a47-media/issue/ENG-122/fixonboarding-master-lens-mark-definitive-500s-on-re-submit-promote) (P1, Bug) · **Branch:** `andreteow01/eng-122-fixonboarding-master-lens-mark-definitive-500s-on-re-submit`

---

## Goal Capsule

During new-client onboarding, an AM checks "Mark this Master Lens as Definitive" and clicks Submit. The promotion **succeeds and persists**, but the UI shows no change — so they click Submit again and get a **500**. Only a full page refresh reveals that it worked.

Two independent defects produce that one symptom, and this plan fixes both:

1. **The 500 is a SQL bug.** `promote_master_to_definitive`'s `already_definitive` branch reads `v_target_row.updated_at` — a column `lens_versions` does not have. The branch has carried this since the function was created (2026-05-11) and only executes on a *second* promotion, which is why it went unnoticed for two months. The route already maps `already_definitive` to a graceful HTTP 200; the SQL raises before that status can be returned.
2. **The "nothing happened" is a client-state bug.** Both the Definitive badge and the step-4 unlock read server-fetched props, which don't update until the RSC refetch lands. In that window the Submit control stays clickable — which is what produces the second click in the first place.

**Done means:** re-submitting an already-Definitive version returns 200, proven against a real Postgres; the first submit gives immediate visual confirmation and advances to Editorial Guidelines; the fix is live in prod; and the dead `ClientDetailLayout` tree is gone.

---

## Problem Frame

### The failing branch

`supabase/migrations-archive/20260512_promote_master_to_definitive_require_am.sql:78` (and every earlier and later redefinition, including `supabase/baseline/0001_public_schema.sql:740`):

```sql
DECLARE
  v_target_row lens_versions%ROWTYPE;
...
  IF v_target_row.is_definitive = true THEN
    SELECT COALESCE(display_name, name) INTO v_am_name FROM publishers WHERE id = p_user_id;
    RETURN QUERY SELECT 'already_definitive'::text, p_version_id, v_target_row.updated_at, v_am_name, p_version_id;
    --                                              ^^^^^^^^^^^^^^^^^^^^^ no such column
```

`lens_versions` columns are `id, lens_id, version_number, json_payload, is_current, created_at, is_definitive, created_by, lens_type`. Postgres raises `record "v_target_row" has no field "updated_at"`.

Confirmed in prod on 2026-07-24: that exact error fired 4× at 09:29–09:30, and `promote_master_to_definitive` is the **only** function in the schema declaring `v_target_row` — verified by `grep -c "%ROWTYPE" supabase/baseline/0001_public_schema.sql` returning `1`. The log line is unambiguous, and the bug is in the *deployed* function body, not merely a stale migration file.

### Why the error reaches the browser as a 500

`src/lib/clients/master-lens-definitive.ts:62` re-throws on rpc error (deliberately — see KTD3), and the route has no try/catch, so it surfaces as an unhandled 500. `DefinitiveConfirmDialog.tsx:71` then renders `toast.error("Definitive promotion failed (500)")`.

### Why the first submit looks like a no-op

`MasterLensStep.tsx:521` — `onConfirmed` calls `setDefinitiveChecked(false)` and `onMasterUpdated()` (→ `router.refresh()`). But:

- The Definitive badge reads `isDefinitive = readIsDefinitive(displayed.jsonPayload)` (`MasterLensStep.tsx:363`) — local state that `onConfirmed` never updates.
- The Submit control renders under `{!isDefinitive && ...}` (`MasterLensStep.tsx:490`) — so it stays clickable.
- Step 4's unlock reads the server prop `masterLensDefinitiveSet` (`EditorialGuidelineStep.tsx:115`), which gates on a "Editorial guideline locked" panel.

Nothing perceptible changes until the RSC refetch completes. The user clicks again. With the SQL fixed that second click becomes a benign 200 — but the confusing window remains, so this plan closes it too.

### Bonus finding: dead code

`ClientDetailLayout` is `PipelineStepper`'s only other caller, but no route renders it — `src/app/dashboard/clients/[workspaceId]/page.tsx` is a pure redirect shim to `/mission-control/onboard/…` or `/w/…`. It is also the sole consumer of `IntakeBanner` and `ClientMetadataHeader`. Two consequences:

- **Onboarding is the only live `PipelineStepper` surface**, so auto-advance cannot misfire in another context.
- ~658 lines across 3 components + 3 test files are dead, and 5 live source files import the `LensVersionLite` type *from a dead file*.

---

## Requirements

| ID | Requirement |
|---|---|
| **R1** | Re-submitting an already-Definitive version returns HTTP 200 with `already_definitive: true`, not a 500. |
| **R2** | The fix is proven against a real Postgres — a test that fails if the migration is removed. |
| **R3** | The `CREATE OR REPLACE` must not re-open `EXECUTE` to `anon`/`authenticated` (sec-new-01 regression). |
| **R4** | The first successful submit immediately shows Definitive state and removes the Submit control. |
| **R5** | The first successful submit advances the operator to the Editorial Guideline step, unlocked. |
| **R6** | A *failed* promotion must not optimistically flip state or advance. |
| **R7** | The fix is applied and verified in production. |
| **R8** | The dead `ClientDetailLayout` tree is removed and `LensVersionLite` rehomed, with no live import left pointing at a deleted module. |

### Acceptance Examples

- **AE1** — Promote version V (not definitive) → `status='ok'`. Promote V again → `status='already_definitive'`, `definitive_at IS NULL`, no exception.
- **AE2** — After the migration applies, `has_function_privilege('authenticated', 'promote_master_to_definitive(uuid,uuid,uuid)', 'EXECUTE')` is `false`; `service_role` is `true`.
- **AE3** — Operator checks the box, clicks Submit once → Definitive badge appears, checkbox+Submit disappear, view moves to Editorial Guideline with the generate CTA (not the "locked" panel).
- **AE4** — Route returns 409 (stale) → toast error, no optimistic flip, no advance, Submit still available.

---

## Key Technical Decisions

**KTD1 — `already_definitive` returns `NULL::timestamptz`, not `created_at`.** *(session-settled: user-directed — chosen over `v_target_row.created_at`: `created_at` is when the draft was written, not when it was promoted, so returning it would be quietly wrong.)* The route already hardcodes `definitive_at: null` for this case (`route.ts:103`), so no consumer changes, and NULL matches every other early-return branch in the function.

**KTD2 — The migration must re-apply the revoke footer.** This project's baseline carries `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role`, and migrations run **as** `postgres`. So `CREATE OR REPLACE` re-attaches `EXECUTE` to `anon` and `authenticated` at creation time. `promote_master_to_definitive` is named *by name* in [`docs/solutions/security-issues/supabase-default-privileges-revoke-public-insufficient.md`](../solutions/security-issues/supabase-default-privileges-revoke-public-insufficient.md) as having previously been exposed this way (fixed 2026-06-23, issue #270). Omitting the footer silently re-opens sec-new-01. `scripts/compliance/revoke-probe.sql` exists but is **not wired into CI**, so nothing would catch it — which is why AE2 is an explicit test assertion.

**KTD3 — Fix in SQL; never wrap the `.rpc()` in try/catch.** `static-guards` runs `npm run lint:rpc-guard` ("No Supabase `.rpc()` inside try/catch"), and the helper's own header documents the convention (per `docs/solutions/code-review/pr216-credit-billing-anti-pattern-rejected.md`). Catching and swallowing the error would mask the defect rather than remove it, and would trip CI.

**KTD4 — Regression test runs against real Postgres, not a mock.** *(session-settled: user-directed — chosen over a vitest mock: a mock cannot see this bug.)* The existing `__tests__/lib/clients/master-lens-definitive.test.ts:172` already asserts the `already_definitive` path and **passes today while the function is broken**, because it asserts a stubbed rpc response. Only executing the real function catches it.

**KTD5 — Leave `supabase/baseline/0001_public_schema.sql` alone.** *(session-settled: user-directed — chosen over hand-patching or re-dumping: the baseline's value is being a verified `pg_dump` of prod, and hand-editing forfeits that guarantee.)* Both `__tests__/integration/global-setup.ts` and the `migrations-fresh-replay` job build their schema as baseline-then-`supabase/migrations/*.sql`-in-filename-order, so the scratch DB self-corrects. The baseline stays a faithful snapshot and will pick the fix up on its next legitimate re-dump.

**KTD6 — Optimistic state mirrors the existing `optimisticMasterReached` pattern.** `PipelineStepper.tsx:131-134` already solves exactly this problem for the chained generation: a local boolean OR'd with the data-derived value, so the user advances before the server prop catches up. Reusing that shape keeps one idiom in the file instead of two.

**KTD7 — Migration filename must sort after `20260724_add_content_output_class.sql`.** Filename order *is* apply order in the integration harness, the fresh-replay job, and prod. `20260725_…` satisfies this.

**KTD8 — Apply to prod via Supabase MCP during the work.** *(session-settled: user-directed — chosen over a hand-run operator tail.)* Safe to apply **ahead of merge**: it is a pure function-body fix with no code dependency in either direction — the current code already handles `already_definitive`, so applying early fixes the P1 in prod immediately and independently of the UX units.

---

## High-Level Technical Design

The two defects sit on opposite sides of the network boundary and are independently fixable — which is why the SQL unit can ship to prod before the UX units are even written.

```mermaid
sequenceDiagram
    participant AM as Operator
    participant D as DefinitiveConfirmDialog
    participant M as MasterLensStep
    participant P as PipelineStepper
    participant R as POST …/definitive
    participant F as promote_master_to_definitive

    Note over AM,F: FIRST submit — succeeds today, but invisibly
    AM->>D: Confirm Definitive
    D->>R: { confirmed, target_version_id }
    R->>F: rpc()
    F-->>R: status='ok'  (write PERSISTS)
    R-->>D: 200
    D->>M: onConfirmed()
    rect rgb(255, 240, 235)
        Note over M,P: U3/U4 add here — optimistic flip + advance.<br/>Today: only router.refresh(), so nothing<br/>perceptible changes and Submit stays live.
    end

    Note over AM,F: SECOND submit — the 500
    AM->>D: Confirm again
    D->>R: same payload
    R->>F: rpc()
    rect rgb(255, 235, 235)
        Note over F: already_definitive branch reads<br/>v_target_row.updated_at → RAISES.<br/>U1 fixes here.
    end
    F-->>R: exception
    R-->>D: 500 → toast.error
```

State the two optimistic flags close, and how they relate to the server props they shadow:

```mermaid
flowchart LR
    subgraph U3["U3 · MasterLensStep (local)"]
        A["displayed.jsonPayload<br/>is_definitive"] --> B{"isDefinitive"}
        B -- true --> C["badge shown<br/>Submit hidden"]
    end
    subgraph U4["U4 · PipelineStepper (local)"]
        D["optimisticDefinitiveSet"] --> E{"OR"}
        F["masterLensDefinitiveSet<br/>(server prop)"] --> E
        E --> G["EditorialGuidelineStep<br/>unlocked"]
    end
    C -.->|onConfirmed| D
    H["router.refresh()"] -.->|RSC lands, reconciles| F
```

---

## Implementation Units

### U1. Fix the `already_definitive` branch (SQL migration)

**Goal:** Stop `promote_master_to_definitive` from raising on its own idempotency path.

**Requirements:** R1, R3

**Dependencies:** none

**Files:**
- `supabase/migrations/20260725_fix_promote_master_definitive_already_branch.sql` (new)

**Approach:**

`CREATE OR REPLACE FUNCTION promote_master_to_definitive(uuid, uuid, uuid)` reproducing the **full** current body verbatim from `supabase/migrations-archive/20260512_promote_master_to_definitive_require_am.sql` — Postgres cannot patch a function body in place — with exactly one line changed:

```sql
RETURN QUERY SELECT 'already_definitive'::text, p_version_id, NULL::timestamptz, v_am_name, p_version_id;
```

Every other guard (lock/`FOR UPDATE`, `not_found`, `stale`, AM-required `no_am`, clear-prior-Definitive, set-target, `client_workspaces.lens_id` repoint, audit row) is preserved **verbatim**. Diff the new body against the archived one before committing; an accidental behavioral change here is far more dangerous than the bug being fixed.

Mandatory footer (KTD2) — not optional, and not `FROM PUBLIC` alone:

```sql
REVOKE EXECUTE ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) TO service_role;
```

Carry forward the `COMMENT ON FUNCTION` from `20260513_revoke_promote_master_definitive_from_authenticated.sql` so the security rationale isn't lost, and note in the header comment why the branch was unreachable for two months.

**Patterns to follow:** `supabase/migrations-archive/20260512_promote_master_to_definitive_require_am.sql` (structure + the "full body below is the complete definition" header convention); `supabase/migrations-archive/20260624_001_revoke_legacy_definer_grants.sql` (the exact revoke footer form).

**Test scenarios:** none in this unit — U2 owns proof. `Test expectation: none -- migration DDL; behavior is asserted in U2 against a real Postgres.`

**Verification:** File sorts after `20260724_*`. Body diffs against the archived version in exactly the one intended line plus the footer/comment. Placed in `supabase/migrations/` (post-baseline), **not** `migrations-archive/`.

---

### U2. Real-Postgres regression test

**Goal:** Prove the double-promote path returns `already_definitive` rather than raising — and that the `CREATE OR REPLACE` did not re-open the grant.

**Requirements:** R1, R2, R3

**Dependencies:** U1

**Files:**
- `__tests__/integration/promote-master-definitive.test.ts` (new)

**Approach:**

The harness (`__tests__/integration/global-setup.ts`) globs `supabase/migrations/*.sql` and applies them over the baseline automatically — no registration step — so U1's migration is picked up by construction, and the `integration` CI job runs on every PR.

Seed via `asAdmin`: a publisher, a `client_workspaces` row **with `am_user_id` set** (else the `no_am` guard short-circuits before the branch under test), a `lenses` row pointing at that workspace, and a `lens_versions` row with `lens_type='master'`, `is_current=true`, `is_definitive=false`. Follow the seeding idiom in `__tests__/integration/rls-smoke.test.ts` / `db.ts`.

Then call the function **twice in the same transaction** and assert on both.

**Execution note:** Write the test first and watch it fail against the unfixed function (comment out U1's migration or stash it) before wiring U1 in. This bug's entire history is a test that passed while the code was broken — a red-then-green observation is the only thing that proves this one has teeth.

**Patterns to follow:** `__tests__/integration/rls-smoke.test.ts` — including its habit of documenting *why a mock could not catch this* in the file header.

**Test scenarios:**
- **Covers AE1.** First `SELECT * FROM promote_master_to_definitive(lens, version, user)` returns `status='ok'` and a non-null `definitive_version_id`.
- **Covers AE1.** Second call with identical args returns `status='already_definitive'`, `definitive_version_id = version`, `definitive_at IS NULL`, and **does not raise**. Guard explicitly against `record "v_target_row" has no field "updated_at"` so a future regression names itself.
- **Covers AE2.** `has_function_privilege('authenticated', 'public.promote_master_to_definitive(uuid,uuid,uuid)', 'EXECUTE')` is `false`; same for `anon`; `service_role` is `true`. This is the assertion that catches a future `CREATE OR REPLACE` shipped without the footer.
- Third consecutive call also returns `already_definitive` — idempotency is stable, not one-shot.
- A version with `is_current=false` still returns `stale`, and a non-existent version id still returns `not_found` — confirming the verbatim body copy did not disturb the sibling guards.
- Workspace with `am_user_id IS NULL` still returns `no_am` on a non-definitive version — same reason.

**Verification:** `npm run test:integration` green. Reverting only U1's migration turns the second-call and (if the footer was the sole regression) grant assertions red.

---

### U3. Optimistic Definitive flip in `MasterLensStep`

**Goal:** The first successful submit immediately shows Definitive state and removes the Submit control, closing the double-click window.

**Requirements:** R4, R6

**Dependencies:** none (independent of U1 — but ships behind it)

**Files:**
- `src/components/clients/MasterLensStep.tsx` (modify)
- `__tests__/components/clients/MasterLensStep.test.tsx` (modify)

**Approach:**

In the `DefinitiveConfirmDialog`'s `onConfirmed` (currently `MasterLensStep.tsx:521`), update `displayed.jsonPayload.is_definitive` to `true` alongside the existing `setDefinitiveChecked(false)` and `onMasterUpdated()`. Because `isDefinitive` is derived (`readIsDefinitive(displayed.jsonPayload)`, line 363), that single write drives all three affected renders at once: the badge (line 373/388), the `MasterLensCards` `isDefinitive` prop (line 445), and the `{!isDefinitive && …}` checkbox+Submit block (line 490).

Use the exact updater shape already present in the sibling `onSaved` handler (`MasterLensStep.tsx:446-461`), which sets `is_definitive` inside `jsonPayload` the same way — so this is one idiom, not a new one.

R6 is satisfied structurally, not by a new guard: `onConfirmed` is only invoked after `res.ok` (`DefinitiveConfirmDialog.tsx:80`); the 409 and `!res.ok` paths return early. No change needed there — but the test below pins it so a future dialog refactor can't quietly break it.

**Test scenarios:**
- **Covers AE3.** After `onConfirmed` fires, the Definitive badge is present and the "Mark this Master Lens as Definitive" checkbox + Submit button are gone, without any prop change from the parent.
- **Covers AE4.** A route response of 409 (and of 500) leaves the checkbox and Submit rendered and the badge absent — the optimistic flip must not fire on failure.
- `onMasterUpdated` is still called on success, so the RSC refresh that reconciles the real server state is not lost.
- The optimistic value survives a re-render and is later superseded, not contradicted, when the parent supplies a `masterLens` prop with `is_definitive: true`.

**Verification:** In dev, one click on Submit visibly flips the badge and hides the control with no page refresh.

---

### U4. Auto-advance to the Editorial Guideline step

**Goal:** After a successful promotion, move the operator to Step 4 in an unlocked state.

**Requirements:** R5, R6

**Dependencies:** U3

**Files:**
- `src/components/clients/PipelineStepper.tsx` (modify)
- `__tests__/components/clients/PipelineStepper.test.tsx` (modify)

**Approach:**

Two coupled changes, because advancing alone would land the operator on the **"Editorial guideline locked"** panel (`EditorialGuidelineStep.tsx:115`) until the RSC refetch arrives — strictly worse than today.

1. Add `optimisticDefinitiveSet` state and pass `masterLensDefinitiveSet={props.masterLensDefinitiveSet || optimisticDefinitiveSet}` to `EditorialGuidelineStep` (line 307). This is the same shape as the existing `optimisticMasterReached` OR at line 126 (KTD6).
2. Give `MasterLensStep` a new `onDefinitivePromoted` callback that sets that flag and calls `setCurrentStepIndex(stepIndexById('guideline'))`. `MasterLensStep` invokes it from the same `onConfirmed` as U3.

Note `maxStepReached` needs **no** change: `computeMaxStepReached` already returns 3 once `masterLens` exists (documented at `PipelineStepper.tsx:95-101` — reachability deliberately keys off existence, not promotion), so Step 4 is already navigable. Only the *current* index and the *lock* state need moving.

Do **not** optimistically supply `masterLensDefinitiveAt`. It feeds only `EditorialGuidelineStaleInputBadge` (`EditorialGuidelineStep.tsx:242`), which renders inside the `version` branch — unreachable in the moment after promotion, when no guideline version exists yet. The real value arrives with the refresh. Leaving it null is correct, not a gap.

**Test scenarios:**
- **Covers AE3.** With `masterLensDefinitiveSet={false}`, firing the promotion callback advances `currentStepIndex` to the guideline step **and** renders the generate CTA rather than the "Editorial guideline locked" panel.
- **Covers AE4.** A failed promotion does not advance the step or unlock the guideline.
- The existing chained-generation advance (`handleGenerateHouseLens` → `optimisticMasterReached`) is unaffected — both flags coexist without interfering.
- Once the server prop arrives as `true`, behavior is identical whether or not the optimistic flag was set (no double-advance, no flicker back to locked).
- The operator can still click back to the Master step afterward — `maxStepReached` is unchanged and the accordion stays navigable.

**Verification:** In dev on `/mission-control/onboard/[workspaceId]`, a single Submit lands on Step 4 showing the generate CTA, with no manual refresh.

---

### U5. Apply to production and verify

**Goal:** The P1 is actually fixed for operators.

**Requirements:** R7

**Dependencies:** U1, U2 (green locally)

**Files:** none (operational)

**Approach:**

Apply U1's migration to prod via the Supabase MCP `apply_migration` (KTD8), then **probe rather than trust** — this repo has a documented history of applied-migration claims that were not true (`docs/solutions/database-issues/supabase-migration-manual-application-not-tracked-in-schema-migrations.md`, and the `story_*` "probe prod before trusting applied-claims" rule in CLAUDE.md).

Safe ahead of merge: pure function-body fix, no code dependency in either direction.

**Verification:**
1. `pg_get_functiondef` for `promote_master_to_definitive` contains `NULL::timestamptz` in the `already_definitive` branch and **no** `v_target_row.updated_at` anywhere.
2. `has_function_privilege` — `authenticated` and `anon` are `false`, `service_role` is `true` (AE2 in prod, not just in the harness). This is the check most likely to be skipped and most costly to skip.
3. Live smoke on a real onboarding workspace: promote, then re-submit → 200 with `already_definitive: true`, no 500 in logs.
4. Prod logs show no further `record "v_target_row" has no field "updated_at"`.

---

### U6. Remove the dead `ClientDetailLayout` tree

**Goal:** Delete ~658 lines of unreachable components and stop live code importing a type from a dead module.

**Requirements:** R8

**Dependencies:** none — but sequence **last**, as its own commit (see Delivery Notes).

**Files:**
- `src/lib/clients/lens-types.ts` (new — home for `LensVersionLite`)
- `src/components/clients/ClientDetailLayout.tsx` (delete)
- `src/components/clients/IntakeBanner.tsx` (delete)
- `src/components/clients/ClientMetadataHeader.tsx` (delete)
- `__tests__/components/clients/ClientDetailLayout.test.tsx` (delete)
- `__tests__/components/clients/IntakeBanner.test.tsx` (delete)
- `__tests__/components/clients/ClientMetadataHeader.test.tsx` (delete)
- `src/components/clients/{PipelineStepper,MasterLensStep,SampleStep,QaLensStep,InterviewStep}.tsx` (modify — import path only)
- `__tests__/components/clients/{PipelineStepper,InterviewStep}.test.tsx` (modify — import path only)

**Approach:**

Move `LensVersionLite` (a 4-field interface: `lensId`, `versionId`, `versionNumber`, `jsonPayload`) to `src/lib/clients/lens-types.ts`, following the existing `src/lib/clients/editorial-guideline-types.ts` precedent. Repoint the 5 source + 2 test importers. Then delete the three components and their three test files.

Deletion is justified by: no route renders `ClientDetailLayout` (`src/app/dashboard/clients/[workspaceId]/page.tsx` is a redirect shim to `/mission-control/onboard/…` or `/w/…`), and `IntakeBanner` / `ClientMetadataHeader` have no importer besides it. **Re-verify immediately before deleting** — grep for each component name across `src/` and `__tests__/`, and check for dynamic/lazy imports and string-based references, not just static ones. A stale grep is the only way this unit goes wrong.

**Test scenarios:** `Test expectation: none -- pure deletion plus import-path moves; correctness is proven by the type-check and the untouched remainder of the suite staying green.`

**Verification:** `npx tsc --noEmit` clean; `npm run test:run` green with exactly the 3 deleted files' tests gone and no other count change; `npm run build` succeeds; grep for `ClientDetailLayout`, `IntakeBanner`, `ClientMetadataHeader` returns only historical `docs/plans/**` matches (which stay — they are dated records, not live references).

---

## Verification Contract

| Gate | Command | Expectation |
|---|---|---|
| Types | `npx tsc --noEmit` | clean |
| Unit | `npm run test:run` | green; count drops only by U6's 3 deleted files |
| Integration | `npm run test:integration` | green, including the new double-promote + grant assertions |
| Static guards | `npm run lint:rpc-guard` | green (no new `.rpc()` in try/catch) |
| Fresh replay | `migrations-fresh-replay` CI job | green — U1 applies cleanly over the baseline |
| Build | `npm run build` | succeeds |
| Prod | `pg_get_functiondef` + `has_function_privilege` probes | per U5 |

**Red-then-green requirement:** U2 must be observed failing against the unfixed function before U1 lands. A regression test for this bug that was never seen red is worth very little — that is precisely how the original defect survived.

---

## Delivery Notes

One PR on `andreteow01/eng-122-fixonboarding-master-lens-mark-definitive-500s-on-re-submit`, sequenced **U1 → U2 → U5 → U3 → U4 → U6**.

U5 sits early on purpose: the SQL fix is independently deployable and stops the P1 bleeding in prod without waiting on the UX work or on review.

U6 lands as its own final commit so a reviewer can read the P1 fix without wading through a 658-line deletion — and so it can be dropped late if review gets noisy, without disturbing U1–U5.

---

## Risks

| Risk | Mitigation |
|---|---|
| **`CREATE OR REPLACE` silently re-opens `EXECUTE` to `anon`/`authenticated`** — the single most likely way this fix causes a worse problem than it solves; `revoke-probe.sql` is not in CI, so nothing catches it by default. | Mandatory footer in U1 (KTD2); asserted in U2 (AE2); re-probed against prod in U5. |
| Verbatim body copy accidentally alters another guard (`no_am`, `stale`, the audit insert). | Diff against the archived migration before committing; U2 carries explicit `stale` / `not_found` / `no_am` scenarios to catch drift. |
| U6's dead-code claim goes stale between planning and execution. | Re-grep at execution time, including dynamic/lazy and string references; type-check + build are the backstop. |
| Optimistic flip diverges from server truth if the write actually failed. | `onConfirmed` fires only after `res.ok`; pinned by failure-path tests in both U3 and U4. |
| Migration filename sorts before a dependency. | `20260725_…` sorts after `20260724_add_content_output_class.sql`; filename order is apply order in all three environments (KTD7). |

---

## Scope Boundaries

**In scope:** the `already_definitive` SQL fix + real-Postgres regression test; optimistic Definitive flip; auto-advance to Step 4; prod application and verification; removal of the dead `ClientDetailLayout` / `IntakeBanner` / `ClientMetadataHeader` tree.

**Not in scope:**

- **Latent SQL bug sweep.** Auditing the other ~40 plpgsql functions for the same *class* of defect (column references in branches no test reaches) is real work with real value, but it is a different investigation. Narrowed by one finding: `promote_master_to_definitive` is the only `%ROWTYPE` function in the schema, so this exact shape has no siblings.
- **Re-dumping or hand-patching `supabase/baseline/0001_public_schema.sql`** (KTD5).
- **ENG-40** ("Content doesn't appear until manual page refresh") — related in spirit, separate surface.
- **Wiring `scripts/compliance/revoke-probe.sql` into CI.** Surfaced by this work and worth doing; U2's AE2 assertion covers this one function in the meantime.

### Deferred to Follow-Up Work

- CI job (or extension of `static-guards`) running `revoke-probe.sql` so *every* `SECURITY DEFINER` function is protected from the `CREATE OR REPLACE` grant footgun, not just the ones someone remembered to test.

---

## Open Questions

- None blocking. Every planning-time fork was resolved before drafting: return value (KTD1), test strategy (KTD4), baseline handling (KTD5), migration delivery (KTD8), PR shape and cleanup depth (Delivery Notes, U6).

---

## Sources & Research

- [ENG-122](https://linear.app/a47-media/issue/ENG-122/fixonboarding-master-lens-mark-definitive-500s-on-re-submit-promote) — root cause, prod log evidence (2026-07-24 09:29–09:30, 4×), evidence map.
- `supabase/migrations-archive/20260512_promote_master_to_definitive_require_am.sql` — current full function body (the copy source for U1).
- `supabase/baseline/0001_public_schema.sql:714-740` — confirms the bug is in the deployed definition; the only `%ROWTYPE` function in the schema.
- `docs/solutions/security-issues/supabase-default-privileges-revoke-public-insufficient.md` — the `CREATE OR REPLACE` grant footgun; names this function explicitly (KTD2).
- `docs/solutions/security-issues/security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md` — sec-new-01, the class of exposure the footer prevents.
- `docs/solutions/database-issues/supabase-schema-baseline-postgres-integration-test-harness.md` + `supabase/baseline/README.md` — why the harness must run as `postgres`, and why it reproduces the default-privilege footgun.
- `__tests__/integration/global-setup.ts` — the baseline-then-glob-migrations invariant that makes U1 automatically exercised by U2 (KTD5, KTD7).
- `.github/workflows/integration.yml` — the `integration` job runs on every PR.
- `.github/workflows/static-guards.yml` — `lint:rpc-guard` (KTD3).
