---
title: "U9 — Unlock Gate Moves to the Master Lens (reviewed implementation plan)"
type: implementation-plan
date: 2026-08-05
parent_plan: docs/plans/2026-08-05-001-refactor-client-voice-identity-chain-plan.md
status: ready-for-implementation
provenance: "11-agent design pass with a 3-lens adversarial review; 10 defects raised, all accepted, none rejected"
---

All claims verified against code and a read-only prod probe. Here is the synthesised plan.

---

# U9 — Implementation Plan (reviewed): unlock gate moves to the Master Lens

Plan source: `docs/plans/2026-08-05-001-refactor-client-voice-identity-chain-plan.md:572-608`. Requirements R3, R15, R17, R29, R31–R36; KTD8, KTD14; KD10, KD11, KD13, KD14.

## 0. PR split and order

| PR | Scope | Requirements | Depends on |
|---|---|---|---|
| **U9a** — *the gate move* | Approval stops unlocking; promotion starts. Shared predicate module, copy rewrite, R33 route, R32 durable signal + retry, deploy-time reconciliation. | R3, R15, R17, R29, R31, R32, R33 | U1 (merged, migration on prod) |
| **U9b** — *the completion ceremony* | R34 live/dated state, R35 client-confirmation record (+ hand-run migration), R36 three-step restructure. | R34, R35, R36 | **U9a must merge and deploy first** |

**U9a lands first, and U9b is hard-dependent on it** — not "independently mergeable". Adversarial defect #8 is correct: KD11 auto-promotion is live today (`src/app/api/clients/[workspaceId]/master-lens/generate/route.ts:156-183`) while the workspace stays `'onboarding'` until guideline approval, so U9b's `promoted_not_live` state is the *normal* steady state of every new client until U9a exists. Merging U9b first would put a red warning panel on the happy path.

Consequence of that ordering: the completion-banner component is created in **U9a** with the `pending` / `promoted_not_live` states (that is R32's durable signal), and **U9b adds the `live` dated state** (R34) to the same component. R32 does not straddle the two PRs.

---

## 1. Adversarial defects — disposition

| # | Defect | Disposition |
|---|---|---|
| 1 | **P1 — auto-promote's trigger becomes its own output.** `generate/route.ts:156` gates auto-promotion on `onboarding_status === 'onboarding'`; U9a's flip writes that column. First promotion flips it, so every subsequent re-generate during onboarding skips promotion. `lens-persistence.ts` clears `is_current` on the promoted row, so the workspace ends with `is_definitive=true, is_current=false` → `editorial-guideline/generate/route.ts:88-99` returns `no_definitive_master_lens` (server block) and `onboard/[workspaceId]/page.tsx:65-73` renders the guideline locked, permanently under KD13. **Both the wrong-evidence and relock lenses found this independently.** | **ACCEPTED — design changed.** The auto-promote condition must never read the column the flip writes. It becomes `!(await workspaceHasCurrentDefinitiveMasterVersion(...))`. Side benefit: `MasterLensStep.tsx:224` (refresh-recovery) and `:293-320` (Re-generate) hit the same route, so they regain auto-promotion for free. |
| 2 | **P2 — R33's brand-setup link ejects non-staff.** `mission-control/onboard/[workspaceId]/page.tsx:31-38` hard-redirects non-staff to `/dashboard`; the Brand tab empty state at `WorkspaceBrandGuideline.tsx:71-79` renders to non-staff workspace owners. | **ACCEPTED — design changed.** Render the link only when the caller is staff (surface an explicit `isStaff` from `/api/w/[workspaceId]/brand-doc`, or reuse `canApprove`); for a non-staff owner, render copy naming who can do it. Same for `w/[workspaceId]/brand/page.tsx:118-120`. |
| 3 | **P1/P2 — R34 banner unreachable on a collapsed accordion.** `wizard-accordion.tsx:49-52`: `isCompleted = index < maxStepReached && index !== currentStepIndex`; content renders only under `isActive` (`:186-205`); `selectionSummaries` renders only under `!isActive && isCompleted` (`:122-126`). With `computeInitialStepIndex → PIPELINE_STEPS.length` and `computeMaxStepReached → 0` (`PipelineStepper.tsx:106-117`, no sample lens), no step is active or completed — banner and summary both invisible. | **ACCEPTED — design changed, taking the stronger silent-noop framing.** (a) Move the completion banner **out of `MasterLensStep` into `OnboardingFlow`**, above the stepper card, rendered unconditionally from server props. (b) Clamp both branches: `if (workspaceLive && maxStepReached >= PIPELINE_STEPS.length) return PIPELINE_STEPS.length; return Math.min(maxStepReached, PIPELINE_STEPS.length - 1)`. Live prod class today: `Ken — Personal` (personal, no lens at all). |
| 4 | **P1 — re-generate re-locks the guideline (relock lens).** | **ACCEPTED — same fix as #1.** Duplicate finding, different lens; counted once. |
| 5 | **P2 — reconciliation cannot distinguish "ran, found nothing" from "never ran".** Verified on prod: `onboarding ∧ scoped-definitive-master` = **0 rows today**, so both the pre-registered expectation and the footer invariant are satisfied *before* the UPDATE. | **ACCEPTED — design changed.** The run must be self-proving: capture the candidate count before **and** after in the same session; `UPDATE … RETURNING id, name, onboarding_status, onboarded_at`; and a positive control (`select current_database()`, `select count(*) from client_workspaces` = **33** as of 2026-08-05) before accepting `UPDATE 0` as success. |
| 6 | **P2 — R32's retry is session-only and the manual control is hidden in exactly the failed state.** `MasterLensStep.tsx:568` renders the Definitive checkbox + Submit only under `{!isDefinitive && …}`, which is false when the version is Definitive but the flip failed. | **ACCEPTED — design changed.** The Retry action lives *inside* the server-derived `promoted_not_live` banner (U9a), re-POSTing `/api/clients/{ws}/master-lens/{lens}/definitive`, which lands on the RPC's `already_definitive` branch (`20260725_fix_promote_master_definitive_already_branch.sql:106-118`) and re-fires the flip. This is why the flip **must** fire on `already_definitive`. |
| 7 | **P1 — no client parses the `unlock` field.** `PipelineStepper.tsx:267-277` reads the body only on `!ok`; the two other generate call sites are in `MasterLensStep.tsx` (absent from the plan's file list); `onDefinitivePromoted` (`MasterLensStep.tsx:74, :615`) carries only a versionId. | **ACCEPTED — design changed, but at the root rather than by plumbing.** Drop the `unlockFailure` React state entirely. The load-bearing R32 signal is **server-derived** (the banner, from RSC props after the existing `router.refresh()`), plus the `ops_alerts` row. `unlock` still ships in the response body, consumed by exactly one client that already parses it (`DefinitiveConfirmDialog.tsx:86`) for its toast. No new client plumbing, nothing to forget. |
| 8 | **P2 — U9b is not inert before U9a.** | **ACCEPTED — resolved by ordering** (§0) and by placing `promoted_not_live` in U9a. |
| 9 | **P2 — R29 scan can't match the strings it exists to catch.** Verified: none of `resolve-workspace-actor.ts:183-185`, `w/[workspaceId]/actions.ts:50-53`, `MissionControlDashboard.tsx:300-303` contains the token "unlock". | **ACCEPTED — design changed.** Scan for the causal claim: `approv\w*` co-occurring with `guideline` **and** any of `unlock|onboard(ed\|ing)?|before generating\|before publishing\|goes? live`, with an explicit allowlist. **Prove non-vacuous by mutation**: restore the current sentence at `resolve-workspace-actor.ts:184` and watch it go red. |
| 10 | **P2 — `recordedByName` is not derivable from the specified query.** No FK from `lens_versions` to `publishers` for that column; no join specified. | **ACCEPTED — design changed.** Denormalise `client_confirmation_recorded_by_name text` at write time, mirroring `editorial-guideline-approve.ts:135-138`, and name it in **both** guard arms of the migration. |

**Nothing rejected.** One item carried out of scope: `src/app/api/social/post/route.ts:66,:75` keys its onboarding gate on a client-supplied body field. U9 neither fixes nor worsens it (same column, same reader) — file it separately, and do not claim "U9 covers every publish surface".

---

## 2. U9a — the gate move

### Prod facts this design is measured against (read-only probe, 2026-08-05)

- 33 workspaces total; 29 `onboarded`; 3 live `onboarding`.
- **0** workspaces are `onboarding` while holding a scoped Definitive master lens → the reconciliation is a **no-op against today's data**.
- **14** `onboarded` workspaces hold **no** scoped Definitive master lens (incl. live `Ken — Personal`, provisioned `onboarded` at `src/lib/workspace/provision-personal-workspace.ts:96`). A live re-derivation of the gate would lock all 14 out — this is why the design **moves the writer, not the reader**.
- 12 `onboarded` rows have `onboarded_at IS NULL`.
- All 8 live non-personal `onboarded` clients satisfy both the scoped predicate and the currency-filtered one today.

### Core decision

`client_workspaces.onboarding_status` stays the one fact the server gate (`resolve-workspace-actor.ts:153, :175`) and the UI reads consult. Only the **writer** changes. Because the writer only ever goes `'onboarding' → 'onboarded'`, **R31 holds by construction**.

### Files

| File | Change |
|---|---|
| `src/lib/clients/definitive-master-lens.ts` **(new)** | The predicates, spelled once (KTD8). **Two functions, two questions, both documented:** (a) `workspaceHasDefinitiveMasterLens(client, wsId)` — `lens_versions.is_definitive ∧ lens_versions.lens_type='master' ∧ lenses.lens_type='master' ∧ lenses.client_workspace_id=wsId`, **no currency filter** — the R17 **unlock** predicate (unlock is write-once; currency is irrelevant). (b) `workspaceHasCurrentDefinitiveMasterVersion(client, wsId)` — same plus `is_current=true` — the **"is there something promotable / is the guideline generatable"** predicate. Both return explicit `{ok:false,error}` and **never swallow** (contra `staff-client-list.ts:29-32`). Header states why neither is `getDefinitiveLensIds`: that one keys on `client_workspaces.lens_id`, a *pointer* that promotion *sets* (`20260725…sql:158-164`) and that U1's guard does not pin. |
| `src/lib/clients/master-lens-definitive.ts` | Add the unlock write inside `markMasterDefinitive` (`:47`) — one edit reaches all three callers (generate route `:165`, manual route `:72`, `scripts/backfill-house-lens-prompts.ts:380`). Required `unlock` field on **every** `DefinitiveResult` variant: `unlocked \| already_unlocked \| not_applicable \| skipped \| failed`. Fires on **`ok` OR `already_definitive`** (KTD14; the RPC returns early at `20260725…sql:106-118` before any workspace read — a flip written only on `ok` is unrecoverable, and defect #6's retry depends on this). Workspace is **derived from `lenses.client_workspace_id`, never from `params.workspaceId`** (which the helper currently ignores entirely) — that is AE6. CAS: `.eq('id', derived).eq('onboarding_status','onboarding')`, so the 12 unstamped grandfathered rows are never rewritten. Failure → `reportOpsAlert(kind:'workspace_unlock_failure')` + `failed`; never throws (promotion succeeded and must report as such). |
| `.../master-lens/generate/route.ts` | **Defect #1 fix**: replace `session.workspace.onboarding_status === 'onboarding'` at `:156` with `!(await workspaceHasCurrentDefinitiveMasterVersion(...))`. Keep the try/catch (a hiccup must not lose the lens) but stop swallowing: check the currently-unchecked AM-assign error at `:158-164`, return `unlock` in the 201 body, `reportOpsAlert` for any `promo.status` outside `{ok, already_definitive}`. Rewrite the `:150-155` comment block. |
| `.../master-lens/[lensId]/definitive/route.ts` | Add a lens-belongs-to-workspace 403 before `markMasterDefinitive` (`:72`) — the route reads `lensId` off the URL with only an is_staff-wide session (`:37, :50-52`). Add `unlock` to both 200 bodies. |
| `src/lib/clients/onboarding-copy.ts` **(new)** | `WORKSPACE_LOCKED_REFUSAL` (opens **"This client is still onboarding."** — three tests assert `/still onboarding/`), `UNLOCK_RULE`, `GUIDELINE_OPTIONAL`. No imports, so client components can use it. |
| `src/lib/workspace/workspace-types.ts` | `isWorkspaceUnlocked(status)`; rewrite the `:56-57` comment. |
| `src/lib/workspace/resolve-workspace-actor.ts` | `:153`/`:175` call the helper; `:183-184` uses the constant; **keep `code:'workspace_not_onboarded'`** (`:185`) — four client surfaces branch on it. Rewrite the `:161-167` doc. |
| `.../approve/route.ts` | **Delete** `markWorkspaceOnboarded` (`:26-46`) and both call sites (`:234`, `:261`). Rewrite the `:17-19` doc. Everything else byte-identical (R3/KD10). |
| `src/components/clients/WorkspaceCompletionBanner.tsx` **(new)** | Two states in U9a: `pending` (renders nothing) and `promoted_not_live` (amber, + **Retry promotion** — defect #6). Derived server-side. U9b adds `live`. |
| `src/components/mission-control/OnboardingFlow.tsx` | Render the banner above the stepper card (defect #3). Rewrite the subtitle (`:83-84`) and section-3 description (`:107-108`). Do **not** touch `23-section` (collides with U8). |
| `src/app/w/[workspaceId]/actions.ts` | `:50-53` → the shared constant. This is the **only** copy any test pins (`actions.test.ts:136`). |
| `src/lib/automation/agent-runner.ts:91`; `MissionControlDashboard.tsx:300-303`; `EditorialGuidelineStep.tsx:124-129`(name the step, never number it — it already says "Step 4" and is already wrong); `EditorialGuidelineApproveDialog.tsx:20-24` | R29 copy. |
| `src/app/w/[workspaceId]/layout.tsx:93`, `dashboard/clients/[workspaceId]/page.tsx:34`, `mission-control/page.tsx:100` | Route through `isWorkspaceUnlocked` (the execution note). Flips the UI half fail-open → fail-closed; measured safe (`NOT NULL`, `CHECK IN (…)`, two values, 33 rows). Append `?locked=master_lens` to the layout redirect so the destination can explain. |
| `ClientRoster.tsx:144`, `WorkspaceBrandGuideline.tsx:71-79`, `w/[workspaceId]/brand/page.tsx:118-120` | R33 route — **staff-gated per defect #2**. Note `ClientRoster.tsx` carries no unlock copy at all, contrary to the plan's file list. |
| `supabase/migrations/20260806_reconcile_workspace_unlock_from_definitive_master_lens.sql` **(new, hand-run)** | Marker-wrapped `══ RECONCILE ══`. Never writes `'onboarding'`. CAS on `='onboarding'`. `UPDATE … RETURNING`, before/after counts, positive control (defect #5). Runs claim-less → passes `client_workspaces_block_client_writes` via its `auth.role() IS NOT NULL` escape hatch. **No safe rollback** — re-locking is what R31 forbids. |

---

## 3. U9b — the completion ceremony

**R36.** `PIPELINE_STEPS` (`PipelineStepper.tsx:43-64`) drops the `guideline` entry → three steps. No change to `wizard-accordion.tsx`; no change to `computeMaxStepReached`'s return values (its three tests at `PipelineStepper.test.tsx:184-215` stay green). Two consequences: delete `setCurrentStepIndex(stepIndexById('guideline'))` at `:353` (it would set `-1`), and **lift the ENG-122 optimistic-Definitive latch** (`:164-187`) to `OnboardingFlow`, which now owns both consumers. `computeInitialStepIndex` clamps per defect #3. Guideline moves to an unnumbered section (KD13); de-number Deep research too (open question).

**R34.** `deriveWorkspaceCompletion({onboardingStatus, onboardedAt, onboardedByName, hasDefinitiveMaster})` — pure, server-derived in `onboard/[workspaceId]/page.tsx` so the optimistic latch structurally cannot reach it. `onboarded` → `live` regardless of lens (the 14 grandfathered/personal rows genuinely are live). `onboardedAt` null → render "Live", never "Live since —". Adds the `live` arm to U9a's banner. Replaces the proxy line at `MasterLensStep.tsx:462-471` (`amName` is the AM, not the promoter; `extracted_at` is generation time). Persistent-across-visits via `selectionSummaries`.

**R35.** Four+one columns on `lens_versions` — `client_confirmed_at`, `client_confirmed_by_name` (the **client contact**, free text), `client_confirmation_recorded_by` (uuid → `auth.users`, `ON DELETE SET NULL`), **`client_confirmation_recorded_by_name`** (denormalised per defect #10), `client_confirmation_note`. One server-stamped timestamp, labelled "recorded". Version binding is free: the row *is* the version, and `master-lens-saver.ts:218-228` already carries forward only `is_definitive`.

**The migration must `CREATE OR REPLACE` U1's guard to cover all five new columns.** `lens_versions` carries a blanket grant to `anon`/`authenticated` and `lens_versions_update_own` has a USING with **no WITH CHECK** (`20260805_lens_definitive_guard_and_uniqueness.sql:70-77`), so a new column is a forgeable column until the guard names it. INSERT arm uses `IS NOT NULL` (nullable, no default), **not** the sibling's `IS TRUE`. UPDATE arm pins both directions (writing is forgery; clearing is erasure). Reproduce the U1 body **in full** and diff it against the file before applying — `CREATE OR REPLACE` replaces the whole function. Re-assert the trigger and the `REVOKE … FROM PUBLIC, anon, authenticated` footer. Rollback order: restore the guard **first**, then drop columns.

Plus: `src/lib/clients/lens-client-confirmation.ts` (write scoped by `lenses.id = lensId ∧ client_workspace_id = workspaceId ∧ lens_type='master'` — the check the sibling definitive route lacks; read with **no `is_current` filter**, the `approved-lens.ts:86-94` rule), the POST route, `ClientConfirmationDialog.tsx` (reuse `AbortSignal.timeout(60_000)` and the submitting-dismiss guards from `DefinitiveConfirmDialog.tsx:66, :108-118`), and `src/types/database.ts:3581-3630`.

---

## 4. Human vs code

**Code (CI-verifiable, no human):** every source and test change in §2 and §3; both migration **files** authored as drafts.

**Human — U9a, in this order:**
1. Merge U9a → Vercel auto-deploys `main`. **Code deploys before the reconciliation runs.** (Run-before-deploy misses any promotion in the window; run-after misses nothing.)
2. Hand-run the reconciliation against production: `psql "$SUPABASE_DB_URL" -f supabase/migrations/20260806_reconcile_workspace_unlock_from_definitive_master_lens.sql` (aws-1 pooler:5432). **Deploy-time action, not a code step.**
3. **Verify by probing production directly — never by trusting the apply's output.** Record all four: `select current_database()`; `select count(*) from client_workspaces` (expect **33**); the candidate count **before** and **after**; the `RETURNING` rows. `0 rows changed` is only acceptable evidence when the positive control also passed (defect #5).
4. Smoke on a real onboarding client: generate a Master Lens → confirm `onboarding_status` flipped; **re-generate** → confirm it re-promotes and the guideline stays reachable (defect #1's regression path).

**Human — U9b, in this order:**
1. Hand-run `20260806_lens_version_client_confirmation.sql` against production **before** deploying U9b's code (the code writes columns that must exist).
2. **Probe prod directly**, not the apply output: columns + FK present; `pg_trigger.tgtype` still covers INSERT (`&4`) and UPDATE (`&16`); `has_function_privilege` → `f/f/t` for anon/authenticated/service_role; and **re-run U1's own probes 4 and 5 verbatim** to prove the `is_definitive` arms did not regress in the `CREATE OR REPLACE`. A transcription slip there is silent and invisible from the application side.
3. Forged-write probes in **both** null directions (§5), each paired with a reachability probe on an unguarded column of the same row — `IS DISTINCT FROM` sees no change when the same value is written, and an RLS-filtered row reports a working guard as broken.
4. Merge U9b → deploy.

---

## 5. Pre-registered verification

**Real database required** (mocks prove nothing here — this repo has a recorded case of a mocked call passing for two months while the deployed function raised every time):

| Scenario | Req | Where |
|---|---|---|
| Reconciliation: `onboarding` + scoped definitive master → unlocked | R31 | `__tests__/integration/workspace-unlock-reconciliation.test.ts` (new; extract the `══ RECONCILE ══` block **by marker**, per `20260805…sql:275-277`) |
| Definitive **qa/sample** version → still locked; definitive master on a lens scoped to **another** workspace → still locked; **unscoped** lens → still locked | AE6, R17 | same |
| Already-onboarded stamp byte-identical after the run; `onboarding` + no definitive → unchanged | R31 | same |
| Owner cannot INSERT a row carrying a confirmation; cannot set one by UPDATE; **cannot NULL an existing one** (the erasure direction is not redundant) | R35 | `__tests__/integration/lens-definitive-guard.test.ts` (extend) |
| After `CREATE OR REPLACE`, the four pre-existing `is_definitive`/`lens_type`/`lens_id` refusals still fire and the service identity's four legitimate writes still succeed | R16, R35 | same |

**Unit / component (mock is sufficient):**

| Scenario | Req |
|---|---|
| Approve route never touches `client_workspaces`; 200 body + snapshot write identical (existing gate-flip test **inverted, not deleted**) | R3, AE4 |
| Promotion unlocks; workspace derived from the **lens row** with a deliberately mismatched `params.workspaceId`; CAS eq-list is exactly `[['id',ws],['onboarding_status','onboarding']]` | R15, R17, AE6 |
| Flip fires on `already_definitive`; `not_found/stale/no_am` → `skipped`; failed update → `failed`, does not throw | KTD14, R32 |
| Manual route unlocks too; POST `/clients/<wsA>/master-lens/<lensOfWsB>/definitive` does not unlock wsA | KTD14, AE6 |
| **Re-generating during onboarding re-promotes** — after a first promotion + flip, a second generate still auto-promotes and the guideline stays generatable | **defect #1** |
| Guideline consumers unaffected (brand document, anti-slop per-masthead declaration) | R3, R21 |
| Fresh client onboards with no guideline existing | R15 |
| R29 causal-claim scan (allowlisted) **+ positive per-surface rendered-text assertions**, proven non-vacuous by mutation | R29, defect #9 |
| Server-derived `promoted_not_live` banner + working Retry survives a reload; `ops_alerts` row raised; promotion still reported as **succeeded** | R32, defect #6 |
| R33 link present for a **staff** viewer, absent (with explanatory copy) for a non-staff owner | R33, defect #2 |
| `onboarded_at`/`onboarded_by` written on unlock; re-promoting an already-onboarded workspace leaves both untouched | R15 |
| `deriveWorkspaceCompletion`: `onboarded` + no definitive → `live`; definitive + `onboarding` → `promoted_not_live`; neither → `pending`; null date → `live` with no date; optimistic window renders **neither** banner | R34 |
| `computeInitialStepIndex` at `maxStepReached=0, workspaceLive=true` → completion state **on screen** | R34, defect #3 |
| Confirmation displays, never gates (Definitive checkbox + Submit byte-identical with and without); cross-version line when `versionId` differs; superseded/unpromoted target accepted; request-supplied `confirmed_at` ignored; read never filters `is_current` | R35 |
| Three required steps all render complete; draft-master workspace does **not** land collapsed; promotion no longer advances; the latch's four clearing rules survive the lift | R36 |
| **Regression:** the three `/still onboarding/` assertions stay green unchanged (`resolve-workspace-actor.test.ts:206`, `chat-onboarding-gate.test.ts:104`, `actions.test.ts:136`); `code:'workspace_not_onboarded'` unchanged; `MasterLensStep` ENG-173 + ENG-122 blocks stay green | — |

---

## 6. Open questions — answer before implementation

1. **Does the auto-promote condition become "no current definitive master version" (defect #1's fix), or does re-generate-during-onboarding stop auto-promoting by design?** The fix restores today's behaviour; the alternative is an explicit "Promote" click after every re-generate. Needs a product answer, because it changes what an operator does.
2. **Should the manual `/definitive` route hard-403 when the path `lensId` does not belong to the path `workspaceId`?** Designed in (it mirrors `approve/route.ts:104-108`), but it is a behaviour tightening on a route the plan's file list does not name, and I cannot rule out a staff workflow relying on the current looseness.
3. **Unify the UI polarity to fail-closed?** Flips `w/[workspaceId]/layout.tsx:91-92` against its own comment. Divergence set is measured empty. The alternative is two polarities forever, and any future third lifecycle state silently unlocking in the UI what the server refuses.
4. **Does the reconciliation also backfill `onboarded_at` for the 12 already-onboarded unstamped rows?** No true promotion time exists anywhere — `promote_master_to_definitive` computes `v_now` and discards it (`20260725…sql:85,:188`). Otherwise U9b renders "Live, date unknown" for them.
5. **R35 storage: columns on `lens_versions` (designed) or a `lens_version_client_confirmations` table?** Columns win on version binding and need no new read; a table never touches U1's guard (which U1's own header calls one of only two remaining controls on the gate) and can hold more than one confirmation per version. Retrofitting later is a data migration.
6. **One confirmation timestamp or two?** Designed: server-stamped "recorded". If AMs need the client's own date, add a separate operator-supplied `client_confirmed_on date` — never make the server-stamped one writable.
7. **Delete a recorded confirmation, or overwrite only?** Ships overwrite-only.
8. **De-number the Deep research section** (`OnboardingFlow.tsx:113`) — one line past R36's literal scope, but a "4" after two unnumbered sections reads as a broken list.
9. **Merge-order collisions**: `OnboardingFlow.tsx:83-84` and `:107-108` are touched by both U9a (R29 copy) and U9b (R36 restructure); the `23-section` fragment at `:108` is a third collision with U8.
10. **Accepted state?** `lens_versions_delete_own` (DELETE, `{public}`, ownership-only) is unguarded by U1. An owner can delete the Definitive version while the workspace stays unlocked. Consistent with a write-once unlock, but it should be on the record as accepted, not discovered later.
11. **Does the Mission Control ops-alerts panel render an unrecognised `kind` (`workspace_unlock_failure`) with a usable label?** `ops_alerts.kind` has no CHECK by design, so no migration — but I did not verify the panel.
12. **Out of scope, needs its own issue:** `src/app/api/social/post/route.ts:66,:75` gates on a client-supplied `workspaceId`; the four LinkedIn/X publish surfaces have no onboarding gate at all.
