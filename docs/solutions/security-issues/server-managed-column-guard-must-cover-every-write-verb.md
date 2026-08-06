---
title: "Server-managed column guard must cover every write verb: column REVOKE no-op, then UPDATE-only trigger left INSERT wide open"
date: 2026-07-16
last_updated: 2026-08-06
category: security-issues
module: client-workspaces-onboarding-gate
problem_type: security_issue
component: database
severity: critical
symptoms:
  - "PR #354's `REVOKE UPDATE (onboarding_status, onboarded_at, onboarded_by, content_language) ON public.client_workspaces FROM authenticated, anon;` is accepted by Postgres and changes nothing"
  - "`has_column_privilege` still returns true for all four onboarding-gate columns after that migration runs, because `authenticated` holds TABLE-level UPDATE, which implies every column, and a column-level REVOKE only removes column-specific grants"
  - "PR #356's fix (a `BEFORE UPDATE` trigger raising 42501 on a client write to the gate columns) is the correct mechanism but only guards one verb"
  - "AS OF 2026-07-16: `client_workspaces`' only RLS policy, `owner_all FOR ALL TO authenticated USING (created_by = auth.uid() AND archived_at IS NULL) WITH CHECK (created_by = auth.uid())`, has no `is_staff` predicate, and `authenticated` holds a table-level INSERT grant (the predicate was added 2026-07-18 by PR #375 \u2014 see the 2026-07-25 update in Prevention)"
  - "Any signed-in non-staff user can INSERT a `client_workspaces` row directly via PostgREST already `onboarding_status = 'onboarded'` with a forged `onboarded_by`/`onboarded_at` and an unvalidated `content_language`, entirely bypassing the `is_staff` check that only exists in `POST /api/workspaces` \u2014 reproduced live against the integration database (no longer reachable since PR #375; the trigger is what still blocks the forged values)"
root_cause: missing_validation
resolution_type: migration
related_components:
  - database
  - authentication
  - "supabase/migrations/20260716_client_onboarding_status_block_writes.sql"
tags:
  - postgres-grants
  - column-level-revoke
  - rls-policy
  - before-insert-trigger
  - is-staff
  - audit-forgery
  - onboarding-gate
  - server-managed-column
---

# Making a column server-managed on Supabase, and the two ways it silently fails

## Problem

The client onboarding lifecycle (#354) added four columns to `public.client_workspaces` that the
server alone is supposed to own:

- `onboarding_status` — the O6 hard gate. `'onboarded'` unlocks the workspace's Chat/Content/Automations tabs.
- `onboarded_by` / `onboarded_at` — the approval audit trail. The approve route derives the approver
  from the session server-side *precisely* so it cannot be forged.
- `content_language` — reaches the agent's system prompt verbatim. `src/lib/agent/workspace-context.ts:153-155`
  interpolates it into `Every piece you generate for this client … MUST be written in ${langName} (${contentLanguage})`.

`client_workspaces` carries exactly one RLS policy:

```sql
-- as of 2026-07-16, when this bug was live. An `is_staff(auth.uid())` predicate was added to both
-- clauses on 2026-07-18 by PR #375 — see the 2026-07-25 update in Prevention. The column guard below
-- is still required either way.
owner_all  FOR ALL  TO authenticated
  USING      (created_by = auth.uid() AND archived_at IS NULL)
  WITH CHECK (created_by = auth.uid())
```

`FOR ALL` is column-blind, and `authenticated` holds a table-level GRANT. So the four new columns
landed somewhere a signed-in user can write them directly over PostgREST — no route, no CAS, no
guideline approval. Two successive attempts to close this both shipped believing they had.

## Symptoms

There is no stack trace here. Both failures are silent and green:

- **#354**: `REVOKE UPDATE (onboarding_status, onboarded_at, onboarded_by, content_language) ON public.client_workspaces FROM authenticated, anon;`
  ran clean and appeared in the migration ledger. Afterwards,
  `has_column_privilege('authenticated', 'public.client_workspaces', 'onboarding_status', 'UPDATE')`
  still returned `true` — for all four columns, on prod.
- **#356, first draft**: the UPDATE path was genuinely closed (a faked `authenticated` JWT writing a
  gate column got `ERROR 42501 column is server-managed`), and the test suite was green. The INSERT
  path was wide open the whole time. Reproduced live against the integration database — the forged
  INSERT succeeded and returned the forged values.
- A guard test that passed with the trigger **physically disabled**.

## What Didn't Work

### Act 1 — the column REVOKE that revoked nothing (#354)

```sql
REVOKE UPDATE (onboarding_status, onboarded_at, onboarded_by, content_language)
  ON public.client_workspaces FROM authenticated, anon;
```

Postgres **accepts this and revokes nothing**. `authenticated` holds *table-level* UPDATE, which
implies every column; a column-level REVOKE only removes column-*specific* grants. There is no
error, no warning, no privilege change. Applied to prod, verified after the fact: all four columns
still writable.

Making it "work" would mean dropping the table grant and re-granting UPDATE column-by-column — which
buys a **worse** trap: column grants do not extend to columns added later, so the next
`ALTER TABLE … ADD COLUMN` silently becomes un-writable by the owner UI, at some distance from this
migration. Rejected.

**The REVOKE was chosen after a safety check that asked the wrong question** (session history). The
review that produced it verified carefully that *every legitimate writer is service-role* and
concluded "the REVOKE breaks nothing." That check was about **not breaking legitimate writers** — it
never asked *"does this REVOKE actually remove a privilege the role holds?"* Both questions need
asking. A guard that breaks nothing **because it does nothing** passes the first and fails the second.

### Act 2 — the trigger that guarded one verb (#356, first draft)

Replaced with a `BEFORE UPDATE` trigger raising 42501 when the writer is a client. Right mechanism,
half the coverage — because the reasoning stopped at UPDATE.

`owner_all` is `FOR ALL`, so it covers INSERT; its `WITH CHECK` is `created_by = auth.uid()` with
**no `is_staff` predicate**; and `authenticated`'s table GRANT includes INSERT. `is_staff` lives only
in the route — `src/app/api/workspaces/route.ts:51` — and `/rest/v1/client_workspaces` does not go
through routes. So any signed-in **non-staff** user could:

```sql
INSERT INTO client_workspaces (name, slug, created_by, onboarding_status, onboarded_by)
  VALUES ('x', 'x', <own uid>, 'onboarded', <any staff uid>);
```

…producing a workspace **born already through the gate**, with forged approval attribution and an
unvalidated `content_language` heading straight for the agent's system prompt. This is *strictly more
reachable* than the UPDATE hole it was fixing: UPDATE needs a workspace you already own (staff-only
today); INSERT needs only a signup.

The migration's own header had argued the risk away — *"both insert paths are is_staff-gated."* True
of the **routes**, false of the **database**. That is the same error as #354, one level over: #354
reasoned about GRANTs and missed the POLICY; the first trigger reasoned about the POLICY on UPDATE
and missed it on INSERT.

## Solution

`supabase/migrations/20260716_client_onboarding_status_block_writes.sql` — trigger on
**`BEFORE INSERT OR UPDATE`**, branching on `TG_OP`. Abridged from lines 99-140 (the file's inline
comments are elided here; read the file for the reasoning):

```sql
CREATE OR REPLACE FUNCTION public.client_workspaces_block_client_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.onboarding_status IS DISTINCT FROM 'onboarding'
        OR NEW.onboarded_at     IS NOT NULL
        OR NEW.onboarded_by     IS NOT NULL
        OR NEW.content_language IS NOT NULL
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.onboarding_status IS DISTINCT FROM OLD.onboarding_status
        OR NEW.onboarded_at    IS DISTINCT FROM OLD.onboarded_at
        OR NEW.onboarded_by    IS DISTINCT FROM OLD.onboarded_by
        OR NEW.content_language IS DISTINCT FROM OLD.content_language
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS client_workspaces_block_client_writes_trg ON public.client_workspaces;
CREATE TRIGGER client_workspaces_block_client_writes_trg
  BEFORE INSERT OR UPDATE ON public.client_workspaces
  FOR EACH ROW EXECUTE FUNCTION public.client_workspaces_block_client_writes();
```

*(The guarded set has since grown to five columns: `supabase/migrations/20260720_client_workspaces_personal_flag.sql:43-73` adds an `is_personal` clause to both arms of this same function. The shape above is unchanged.)*

Three details carry the design:

**There is no `OLD` on an INSERT.** Referencing `OLD.col` in an INSERT trigger raises
`record "old" is not assigned yet`, so the INSERT arm *cannot* reuse the `IS DISTINCT FROM OLD`
comparison. It compares against the **server defaults** instead.

**Compare-to-defaults, not blanket reject.** The legitimate Add Client path
(`POST /api/workspaces`, `src/app/api/workspaces/route.ts:113-131`, the `onboarding_status: 'onboarding'` line at `:130`) inserts with a **user-scoped**
client and explicitly sets `onboarding_status: 'onboarding'`. A blanket "clients may not INSERT this
table" would break it. Comparing to defaults is a no-op for the legit insert and rejects a forged row.

**`auth.role() IS NOT NULL` is the ops escape hatch.** A hand-run SQL Editor statement or a migration
carries no JWT, so `auth.role()` is NULL and the write passes — the grandfather UPDATE and any future
ops fix are unaffected. This is not a client-reachable bypass: `auth.role()` reads the *verified* JWT
claim out of `request.jwt.claims`, which PostgREST always populates.

#356 is merged (squash `d37977eb`, an ancestor of `main`). The migration reached prod in **two
passes** — the `BEFORE UPDATE` form first, then this file as it now stands once review found the
INSERT hole. Merging did not do that: migrations here are hand-run in the Supabase SQL Editor, so
`main` and prod are independent facts. Both passes were confirmed by **querying prod's catalog
directly** (`pg_get_triggerdef`, `has_function_privilege`, `pg_constraint`) rather than by trusting
the apply's success response — which is the same discipline this whole doc argues for: pass 1's
predecessor reported success and changed nothing.

## Why This Works

A **trigger** is the only mechanism here that is both actually enforced and column-scoped:

| Mechanism | Verdict |
|---|---|
| Column REVOKE | Silently no-ops under a table-level grant. |
| Drop table grant + per-column GRANT | Works, but new columns are silently un-writable forever after. |
| Add `is_staff` to `owner_all` | The durable root-cause fix — but it is a *row*-level predicate, so it cannot distinguish `name` from `onboarding_status`, and it rewrites a pre-existing policy that also governs `name`/`slug`/`agent_config`. Deliberately deferred to its own pass with its own tests. **Shipped 2026-07-18 in PR #375** — see the 2026-07-25 update in Prevention. It closed the *reachability*, not the need for this trigger. |
| BEFORE INSERT OR UPDATE trigger | Column-scoped, verb-complete, and it fires regardless of which client speaks to Postgres. |

The trigger sits **below** PostgREST, so a route bypass gains nothing. RLS still confines everything
to the actor's own row, so this is own-row tampering defence, not a cross-tenant fix — but own-row
tampering is exactly the threat: `onboarding_status` on *your own* workspace is the O6 gate.

The pattern is borrowed from `story_studio_block_client_writes`
(`supabase/baseline/0001_public_schema.sql:1141`) — same `auth.role()` guard, same 42501, same
`SECURITY DEFINER` + pinned `search_path`. **Note the precedent is `BEFORE UPDATE` only**
(baseline:5616/5630/5644) — borrowed, not copied, because on *this* table INSERT is reachable by any
signed-in user. Sibling `prevent_self_update_is_staff` (baseline:667) is the same shape again.

## Prevention

**This is the third variant of one failure family, not an isolated mistake** (session history). Three
structurally identical REVOKE-inheritance bugs shipped in a **48-hour window**, each defeated by a
different inheritance rule, each believed applied:

| When | The REVOKE | Why it did nothing |
|---|---|---|
| 2026-07-14 | `REVOKE … FROM PUBLIC` on a `SECURITY DEFINER` function | `ALTER DEFAULT PRIVILEGES` re-grants `anon`/`authenticated` at CREATE time ([sibling doc](supabase-default-privileges-revoke-public-insufficient.md)) |
| 2026-07-14 | A schema-level REVOKE from `agent_runtime_role`, in the unmerged PR #310 | The grant was held by the `PUBLIC` pseudo-role; a role-specific REVOKE does not touch it. *(Per session history — PR #310 is unmerged, so the offending statement is not in the tree; the role itself is, in `supabase/migrations/20260715_agent_runtime_schema.sql`.)* |
| 2026-07-16 | `REVOKE UPDATE (cols) … FROM authenticated` (#354) | `authenticated` holds *table-level* UPDATE, which implies every column |

Knowing the first two would **not** have caught the third — each is a different inheritance path. So
the durable rule is not "memorise the gotchas," it is: **a REVOKE is a hypothesis until a probe
confirms it.** Postgres reports success for a REVOKE that revokes nothing; there is no error to
notice, and the migration ledger looks identical either way. That is the whole failure mode. Prefer a
trigger (below) precisely because it sidesteps the entire grant-inheritance class rather than trying
to out-reason it.

**Do not reason about a Supabase table's write surface from GRANTs alone, or from routes at all.**
Three independent layers decide it: the table GRANT, the RLS policy (check every verb `FOR ALL`
implies), and any trigger. A route's `is_staff` check is not one of them — PostgREST is the fourth
door and it does not go through your routes. Before declaring a column server-managed, assert it:
`has_column_privilege(...)`, then an actual forged INSERT **and** UPDATE under a real
`authenticated` JWT.

**When you add a guard, enumerate the verbs.** The gate columns' INSERT hole existed because the fix
was scoped to the verb the bug report mentioned. `FOR ALL` in the policy is the tell.

**This trigger family has now been under-scoped at ship time on two separate features** (session
history). At the time of writing, no prior session recorded *why* the
`story_studio_block_client_writes` precedent is `BEFORE UPDATE` only — the rationale simply was not
written down, so the INSERT gap here was inherited by copying a shape without its reasoning, not by
dismissing a known risk. When you borrow this pattern, re-derive its scope for **your** table — the
precedent's verb coverage is a fact about *its* threat model, not a default. Here, the story tables
have no reachable-by-strangers INSERT; on `client_workspaces`, INSERT is the *easier* door.

> **Update (2026-07-17).** Both halves of that paragraph have since been closed, and the way they
> closed is worth more than the original claim.
>
> **The missing rationale is now written down** — in
> `supabase/migrations/20260716_extend_story_block_client_writes_camera_move.sql`'s header and at
> CLAUDE.md's trigger-gap bullet. It is stronger than "no stranger can INSERT": an INSERT arm on
> `story_shots` is not merely *unnecessary*, it is **impossible**. The storyboard route inserts shots
> through the **user's own RLS client** and writes the guarded column as it goes, so an INSERT arm
> would raise 42501 on every storyboard generation, for every user. **The shape then travelled back
> the other way**: reviewing the `camera_move` PR, five reviewer personas nearly copied *this doc's*
> `BEFORE INSERT OR UPDATE` onto `story_shots`. So the same shape has now been copied twice between
> these two tables and was wrong both times — too narrow here (a breach), too wide there (an outage).
> That is the strongest possible confirmation of this section's own rule, and the reason it now says
> *record the rationale*, not just *re-derive the scope*.
>
> Note also that identity is **not** the discriminator, tempting as it is: both tables are created
> through the owner's own RLS client (`src/app/api/workspaces/route.ts:45` and the storyboard route
> both call `createClient()`). What separates them is the **value** the legitimate creation writes —
> here a fixed default (`'onboarding'`) a guard can name, there a real server-decided value nothing
> can. That is why *this* table's narrow INSERT arm works and why no form of one transfers.
>
> **The "still-open gap" claim was already false when written.** It quoted a stale CLAUDE.md line
> saying `20260623_extend_story_block_client_writes.sql` was "ready but unapplied". It was applied —
> `end_keyframe_*`, `motion_board_*`, `copyright_refined` and `narration_*` have been covered in prod
> throughout (verified via `pg_get_functiondef`; the line was corrected on `main`). That stale line
> went on to mislead five reviewers into proposing a silent no-op — editing an already-applied
> migration. Only `motion_board_status` remains uncovered.
>
> Full account, including the probe that proves both directions:
> [`story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap.md`](story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap.md).
>
> **`motion_board_status` is no longer uncovered** either — `supabase/migrations/20260720_extend_story_block_client_writes_motion_board_status.sql:74-77` added it to
> `story_studio_block_client_writes`, keeping that family's deliberate BEFORE-UPDATE-only scope.

> **Update (2026-07-25) — the root cause this doc left standing is closed, and a third axis appeared.**
>
> **#357 is closed.** PR #375 ("fix(security): gate `client_workspaces.owner_all` on `is_staff()`")
> merged 2026-07-17 and reached prod 2026-07-18 via
> `supabase/migrations/20260718_harden_client_workspaces_owner_all_staff_gate.sql`. The live policy now
> reads (verified against prod's catalog):
>
> ```sql
> owner_all  FOR ALL  TO authenticated
>   USING      (created_by = auth.uid() AND is_staff(auth.uid()) AND archived_at IS NULL)
>   WITH CHECK (created_by = auth.uid() AND is_staff(auth.uid()))
> ```
>
> So the headline reachability above — *"INSERT needs only a signup"* — **is closed at the policy
> layer**. Everything in Problem, Symptoms and What Didn't Work is the state as of 2026-07-16 and is
> retained as the historical record, not as current fact.
>
> **What did not change, and is the reason this doc still matters:** the trigger is still what makes
> those columns server-managed. `is_staff` is a *row*-level predicate — it decides *who* may touch the
> row, never *which columns* they may touch. A staff owner passing `owner_all` can still reach their own
> workspace over PostgREST, and it is the trigger, not the policy, that stops them stamping a forged
> `onboarded_by` on it. The policy narrowed the population; the column guard is unchanged in necessity.
> Read the two as layers, and note the order they arrived in: the row-level fix was the *durable*
> answer and still needed the column guard beside it.
>
> **A third axis has since been found.** Verb coverage is necessary and not sufficient — within a single
> verb there are multiple *causes* of a write, and `IS DISTINCT FROM OLD` cannot tell them apart. On
> `agent_conversations`/`agent_messages` this exact guard shape rejected the foreign key's own
> `ON DELETE SET NULL` referential action (Postgres runs it as a real `UPDATE`), which aborted a
> `publishers` self-delete that an RLS policy deliberately permits. Verb coverage there was *correct*
> and the guard still broke a supported capability.
> [`../database-issues/before-update-guard-rejected-its-own-fk-on-delete-set-null.md`](../database-issues/before-update-guard-rejected-its-own-fk-on-delete-set-null.md)
> — **read it before writing or reviewing any guard in this family.** "Enumerate the verbs" (this doc)
> and "re-derive the scope per table" (the camera-move doc) are the first two axes; that doc is the
> third.

**Guard tests must be mutation-tested — a guard test that passes proves nothing until you have shown
it can fail.** Three traps hit in this session, all in `__tests__/integration/rls-smoke.test.ts`:

1. **A post-hoc "and the row is still locked" re-read is vacuous.** `asRole` in
   `__tests__/integration/db.ts` always `ROLLBACK`s (`:66-68`) (by design — a leaked row would make the next
   run lie), so an admin re-read afterwards returns the *seeded* value whether the trigger blocked
   the write or waved it through. That assertion passed with the trigger physically disabled. The
   real assertion is the raised 42501 itself: `expect(pgErrorCode(err)).toBe('42501')`.
2. **One test forging three columns at once means deleting any single clause from the guard leaves
   the suite green.** One forged column per test. The `it.each` at rls-smoke:1135 pins each of the
   four independently — `content_language` most of all, since its only other coverage is an UPDATE.
3. **The correct failure signature for a guard test is the exploit.** Reverting the trigger to
   `BEFORE UPDATE` made the INSERT test fail with `expected null not to be null` — i.e. *the forged
   INSERT succeeded*. That is what a load-bearing guard test looks like when it goes red. If you
   cannot make it go red that way, it is not guarding anything.

**Keep the happy-path test next to the guard tests.** rls-smoke:1157 asserts a client can still
INSERT a normal, locked workspace. Without it, the next person tightens the guard into a blanket
reject and breaks Add Client.

## Related Issues

**Sibling learnings — the "Supabase's grant surface is not what it looks like" family:**

- [`supabase-default-privileges-revoke-public-insufficient.md`](supabase-default-privileges-revoke-public-insufficient.md)
  — the same shape one object-type over: `REVOKE … FROM PUBLIC` on a `SECURITY DEFINER` function is
  defeated by `ALTER DEFAULT PRIVILEGES`. Source of the `REVOKE FROM PUBLIC, anon, authenticated` +
  `GRANT TO service_role` footer this migration applies to its own trigger function. Read both: that
  one covers **function EXECUTE**, this one covers **table column writes**.
- [`security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md`](security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md)
  — the narrower ancestor of the sec-new-01 rule ("assert the grant, not the policy").
- [`story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap.md`](story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap.md)
  — **read this one next.** The same family on `story_shots`, where the verb answer is the
  **opposite** of this doc's, and copying this doc's shape would have taken storyboard generation
  down for every user. It is the confirming counter-example to this doc's "re-derive the scope" rule,
  it corrects the stale "unapplied" claim quoted above, and it extends "a REVOKE is a hypothesis
  until a probe confirms it" to a doc's applied-state claim. Its probe-both-ways discipline (forged
  write blocked **and** the real write path still succeeding) is the generalisation of this doc's
  "keep the happy-path test next to the guard tests".
- [`server-managed-column-guard-must-cover-every-state-transition.md`](server-managed-column-guard-must-cover-every-state-transition.md)
  — **the fourth axis.** This doc says cover every write VERB; the third-axis doc says a verb has
  multiple *causes*; that one says a verb has multiple *transitions*. Where the field may be empty,
  an edit can fill it, empty it, or replace one value with another, and a probe suite built only
  from the two NULL-crossing cases cannot tell a correct guard from one that polices only the NULL
  boundary — leaving in-place tampering, the worst of the three, open. Caught by mutation on
  `lens_versions_block_client_definitive_writes` (the last row of the table above), where the guard
  was correct and the *evidence* was not.

**The trigger-not-grant pattern is now the house idiom for a server-managed column, with twelve live
instances** (was three when this doc was written; nine at the 2026-07-25 recount — re-counted
2026-08-06 by enumerating guard functions across `supabase/baseline/` and `supabase/migrations/`).
This table is the canonical inventory; other docs in the family point here rather than duplicating it.

Two of the three added on 2026-08-06 are genuinely new (the lens guards, shipped 2026-08-05). The
third, `prevent_self_grant_approver`, was already live at the 2026-07-25 recount and was simply
missed — a reminder that this table is only as good as the enumeration behind it. Re-derive it by
listing the guard functions in the tree, not by adding a row for whatever you happened to touch.

**Subtract the drops.** A tree scan finds every `CREATE`, including guards a later migration removed
— `agent_tasks_block_external_run_id_writes` is created in `20260721_agent_tasks_workflow_run.sql`
and dropped, trigger and function, in `20260722180000_agent_workflow_cutover_cleanup.sql`, which
moved `external_run_id` to RPC-only management. Counting it would be worse than missing it: the
inventory's whole purpose is assurance, and a guard listed here is a guard nobody re-checks. So
enumerate against the **post-replay** state (`pg_trigger` / `pg_proc`), or subtract every
`DROP TRIGGER` / `DROP FUNCTION` in migration order — and where a column is protected by an RPC
rather than a trigger, say so, instead of leaving it absent and looking unprotected.

| Instance | Verb scope | Admits FK-cascade UPDATEs? | Where |
|---|---|---|---|
| `prevent_self_update_is_staff` — only `service_role` may flip `publishers.is_staff` | BEFORE **INSERT OR** UPDATE — extended from UPDATE-only to close the DELETE + re-INSERT self-grant chain | n/a — boolean, no FK | `supabase/baseline/0001_public_schema.sql:667` (fn) / `:5707` (trigger), extended `supabase/migrations/20260722_publishers_privileged_columns_block_insert.sql` (fn `:45-69`, trigger `:101-104`) |
| `prevent_self_update_full_platform_access` — same, for `publishers.full_platform_access` | BEFORE INSERT OR UPDATE | n/a — boolean, no FK | `supabase/migrations/20260722_publishers_privileged_columns_block_insert.sql` (fn `:71-91`, trigger `:106-109`) |
| `prevent_self_grant_approver` — nobody may grant themselves the compliance approver role | BEFORE INSERT OR UPDATE | n/a — fires on a self-grant (`NEW.approver_id = auth.uid()` with `revoked_at IS NULL`), not on a value change, so a referential action cannot trip it | `supabase/baseline/0001_public_schema.sql:627` (fn) / `:5693` (trigger) |
| `story_studio_block_client_writes` — server-managed `story_*` output columns | **BEFORE UPDATE only** — an INSERT arm would break every storyboard generation (the route inserts via the user's RLS client) | **No — latent defect** via `story_shots.video_generation_id` (`SET NULL` → `ai_video_generations`); dormant only because the app's delete route uses the service client | `supabase/migrations-archive/20260612_create_story_studio_tables.sql`, extended `supabase/migrations-archive/20260623_extend_story_block_client_writes.sql`, then `supabase/migrations/20260716_extend_story_block_client_writes_camera_move.sql` and `supabase/migrations/20260720_extend_story_block_client_writes_motion_board_status.sql` |
| `client_workspaces_block_client_writes` — the onboarding gate columns + `is_personal` (this doc) | BEFORE INSERT OR UPDATE — INSERT is the easier door here, and the legitimate insert writes a fixed default a narrow arm can admit | **No, but documented and dormant** — `onboarded_by` is `SET NULL` → `auth.users`; GoTrue deletes as `supabase_auth_admin` with no JWT, so the escape hatch admits the cascade | `supabase/migrations/20260716_client_onboarding_status_block_writes.sql`, extended `supabase/migrations/20260720_client_workspaces_personal_flag.sql:43-73` |
| `agent_video_block_client_writes` — `runs.storyboard` | BEFORE UPDATE | n/a | `supabase/migrations/20260718_agent_video_block_client_writes.sql` |
| `agent_conversations_block_attribution_writes` — `started_by`, `archived_at`, `archived_by` | BEFORE INSERT OR UPDATE | **Yes** — `is_ri_detach` carve-out | `supabase/migrations/20260719_agent_chat_attribution_block_writes.sql`, extended `supabase/migrations/20260725_agent_conversations_archive.sql:134-198` |
| `agent_messages_block_attribution_writes` — `sender_id` | BEFORE INSERT OR UPDATE | **Yes** — `is_ri_detach` carve-out | same two files as above |
| `runs_block_workspace_reanchor` — `runs.client_workspace_id` / `metadata` | BEFORE UPDATE | n/a | `supabase/migrations/20260723_runs_block_workspace_reanchor.sql` |
| `content_outputs_block_sources_writes` — `sources`, `research_derived`, `content_class`, `created_at` | BEFORE INSERT OR UPDATE | n/a | `supabase/migrations/20260721_add_content_output_sources.sql`, extended `supabase/migrations/20260724_add_content_output_class.sql` |
| `lenses_block_client_gate_writes` — `lenses.lens_type`, `client_workspace_id` (the columns the unlock gate reads) | BEFORE INSERT OR UPDATE — INSERT arm is `IS NOT NULL` (both columns are nullable with no default, so a fresh row that omits them has claimed nothing) | n/a — `lenses_client_workspace_id_fkey` declares no `ON DELETE` action, so no referential action ever edits a guarded column | `supabase/migrations/20260805_lens_definitive_guard_and_uniqueness.sql` (fn `:208`, trigger `:241`) |
| `lens_versions_block_client_definitive_writes` — `is_definitive`, `lens_type`, `lens_id`, the five R35 client-confirmation columns, plus the seven U1 writer-constraint columns (`writer_max_sentence_words`, `writer_max_paragraph_sentences`, `writer_forbid_body_questions`, `writer_forbid_body_exclamations`, `writer_constraints_confirmed_at`, `writer_constraints_confirmed_by`, `writer_constraints_confirmed_by_name`) | BEFORE INSERT OR UPDATE — INSERT arm mixes tests by column type: `IS TRUE` for the boolean, `IS NOT NULL` for the nullable confirmation and writer-constraint columns (`IS TRUE` on the two nullable *booleans* would leave half of each forgeable — a client could freely write `false`); UPDATE arm is `IS DISTINCT FROM` in both directions, so NULL→value, value→NULL and value→different-value are all covered | **No, but documented and dormant** — `client_confirmation_recorded_by` and `writer_constraints_confirmed_by` are both `SET NULL` → `auth.users`; GoTrue deletes as `supabase_auth_admin` with no JWT, so the `auth.role() IS NOT NULL` escape hatch admits the cascade (same shape as the `client_workspaces` row above) | `supabase/migrations/20260805_lens_definitive_guard_and_uniqueness.sql` (fn, trigger `:202`), extended `supabase/migrations/20260806_lens_client_confirmation_columns.sql` (trigger `:254`), extended again `supabase/migrations/20260807_lens_writer_constraints_columns.sql` |

The two right-hand columns are the point of the table: **both differ per instance, and every instance
is right for its own table.** Read the row before borrowing the shape. The FK column was added
2026-07-25 after the referential-action defect (third axis, linked above) — the two "No" rows are
known-latent, not oversights.

**GitHub:**

- #354 — shipped the no-op column REVOKE.
- #356 — replaced it with the trigger; review of that PR found the INSERT gap fixed here. Merged.
- **#357 — CLOSED 2026-07-17 by PR #375.** It was the root cause left standing when this doc was
  written: `client_workspaces.owner_all` had no `is_staff` predicate, so a non-staff signup could
  create a workspace — a *locked, unforged* one, because of this trigger. The predicate landed
  2026-07-18 (`supabase/migrations/20260718_harden_client_workspaces_owner_all_staff_gate.sql`); see
  the 2026-07-25 update in Prevention for why the trigger is still required alongside it. The
  `agent_config`/`enabledTools` exposure it also tracked should be confirmed separately — closing #357
  addressed the policy predicate, not necessarily that.
- #315 — the migration fresh-replay CI job and its REVOKE probe self-skip green. Directly relevant:
  it is why a migration whose filename sorted **before** the migration creating the column its FK
  referenced was not caught by CI (fixed in #356 by renaming). A REVOKE probe that never runs cannot
  catch a REVOKE that does nothing. **Since resolved by PR #388** — the self-skipping gate was
  deleted, the probe now enforces on a baseline-seeded replay with red/green proven, and the
  migrations tree was split into live `supabase/migrations/`, `supabase/migrations-archive/`, and prepared (which is why several paths
  in this doc were re-pointed on 2026-07-25).
- #270 — revoke `authenticated` EXECUTE on legacy `SECURITY DEFINER` RPCs.

**Project rules this reinforces.** Both CLAUDE.md lines this section originally quoted have since been
rewritten, so they are paraphrased rather than quoted here (re-checked 2026-07-25):

- The Clients-section `is_staff` rule now appears as the **"Workspace authorization — ONE predicate"**
  bullet (`created_by = actor OR is_staff(actor)` via `resolveWorkspaceActor()`). `client_workspaces`
  is no longer the exception it was when this doc was written — `owner_all` carries `is_staff` directly
  since PR #375.
- The trigger-gap bullet this doc pointed at is gone from CLAUDE.md; the server-managed-column rules
  now live in this doc, the two siblings above, and the `Server-managed column` entry in `CONCEPTS.md`.

See also `docs/WORKSPACE-MODEL.md`.
