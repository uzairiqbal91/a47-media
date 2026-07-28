---
title: "A server-managed-column BEFORE UPDATE guard rejected its own FK's ON DELETE SET NULL, making chat users undeletable"
date: 2026-07-25
category: database-issues
module: workspace-chat-attribution
problem_type: database_issue
component: database
severity: high
symptoms:
  - "`DELETE FROM public.publishers WHERE id = '<uuid>'` aborts with SQLSTATE 42501 and message `started_by is server-managed`, raised from a BEFORE UPDATE trigger on a DIFFERENT table than the one being deleted from"
  - "`publishers_delete_own` RLS deliberately permits self-delete, so the DELETE is a supported capability, not an attack — it fails anyway for any user who ever started, archived, or sent a message in a workspace chat"
  - "The same DELETE succeeds as `service_role` or from a claim-less session (SQL editor, hand-run migration), so any probe run as plain SQL reports the guard as healthy"
  - "Fixing one table moves the error rather than clearing it: `sender_id is server-managed`, same 42501, same DELETE"
  - "Nothing in the ~3000-test mocked unit suite registers any of it; only the real-Postgres integration suite can see it"
root_cause: logic_error
resolution_type: migration
related_components:
  - database
  - "supabase/migrations/20260725_agent_conversations_archive.sql"
  - "supabase/migrations/20260719_agent_chat_attribution_block_writes.sql"
  - "supabase/migrations/20260725_extend_story_block_client_writes_ri_detach.sql"
tags:
  - postgres
  - before-update-trigger
  - on-delete-set-null
  - referential-action
  - server-managed-column
  - foreign-key
  - rls-policy
  - audit-attribution
---

# A `BEFORE UPDATE` guard rejected its own FK's `ON DELETE SET NULL`, making chat users undeletable

## Problem

`agent_conversations.started_by`, `agent_conversations.archived_by` and `agent_messages.sender_id` are
audit-attribution columns. Each is declared `REFERENCES publishers(id) ON DELETE SET NULL`:

```sql
-- supabase/migrations/20260719_add_agent_chat_attribution.sql:39-43
ALTER TABLE public.agent_conversations
  ADD COLUMN IF NOT EXISTS started_by uuid REFERENCES public.publishers(id) ON DELETE SET NULL;

ALTER TABLE public.agent_messages
  ADD COLUMN IF NOT EXISTS sender_id uuid REFERENCES public.publishers(id) ON DELETE SET NULL;
```

Each is also *server-managed*: a `BEFORE INSERT OR UPDATE` trigger rejects any non-`service_role` write
to them, because the table carries a FOR-ALL `workspace_owner_all` RLS policy and an owner reaching the
row through PostgREST could otherwise forge who started, archived or sent something. The original guard
tested the column with a bare NULL-aware comparison:

```sql
-- supabase/migrations/20260719_agent_chat_attribution_block_writes.sql:44-53
IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
  IF TG_OP = 'INSERT' THEN
    IF NEW.started_by IS NOT NULL THEN
      RAISE EXCEPTION 'started_by is server-managed' USING ERRCODE = '42501';
    END IF;
  ELSE
    -- NULL-aware: blocks setting AND clearing (NULL-clear is the R13 bypass).
    IF NEW.started_by IS DISTINCT FROM OLD.started_by THEN
      RAISE EXCEPTION 'started_by is server-managed' USING ERRCODE = '42501';
    END IF;
```

That `ELSE` arm is the bug. When you delete a `publishers` row, Postgres does not apply
`ON DELETE SET NULL` through some privileged side channel — it executes a genuine
`UPDATE ONLY public.agent_conversations SET started_by = NULL` against the child table. A `BEFORE UPDATE`
row trigger sees that statement like any other, and this one rejected it with `42501`.

So `DELETE FROM publishers WHERE id = <uuid>` aborted for any user who had ever started a chat, archived
a chat, or sent a message. That is not a theoretical path: `publishers_delete_own` deliberately permits
self-delete —

```sql
-- supabase/baseline/0001_public_schema.sql:8154
CREATE POLICY publishers_delete_own ON public.publishers FOR DELETE USING ((auth.uid() = id));
```

— and it is step 1 of a documented DELETE + re-INSERT privilege-escalation chain that is *supposed* to
survive until it dies at the INSERT guard (`__tests__/integration/rls-smoke.test.ts:1715-1736`). The
trigger broke a supported capability.

**Blast radius.** Live for `started_by` and `sender_id` since
`supabase/migrations/20260719_agent_chat_attribution_block_writes.sql` was applied to prod (per this
session's conclusion; that file is hand-applied, so its prod arrival is not recorded in the tree). PR #445
(ENG-119, chat archive) was about to extend the identical trap to a third column, `archived_by`.

**The irony.** The plan behind PR #445 had already reasoned its way *out* of this exact failure — in the
CHECK constraint, one screen earlier in the same migration file:

```sql
-- supabase/migrations/20260725_agent_conversations_archive.sql:55-63
-- ─── The invariant, deliberately ONE-DIRECTIONAL (KTD4) ───
--
-- ENG-119 asked for "both NULL or both non-NULL". Do NOT tighten this to that biconditional: it is
-- incompatible with the `ON DELETE SET NULL` foreign key the same issue requires. Deleting a
-- publisher nulls `archived_by` on rows whose `archived_at` is still set, and a biconditional CHECK
-- would abort that DELETE — a deleted account would become undeletable because they once archived a
-- chat.
```

Same mechanism, same conclusion, correctly avoided in the constraint — then reintroduced through the
trigger in the second half of the same file. Knowing that RI actions are real statements did not transfer
from `CHECK` to `BEFORE UPDATE`, because those feel like different kinds of object.

**How it was found.** An adversarial reviewer during a `ce-code-review` of PR #445 proved it on a scratch
PG17 instance. Fixing only `agent_conversations` then moved the identical `42501` one table over — the
repo's real-Postgres suite (`npm run test:integration`) failed again with the message changed from
`started_by is server-managed` to `sender_id is server-managed`, which is how the `agent_messages` half
was discovered.

## Symptoms

- `DELETE FROM public.publishers WHERE id = '<uuid>'` fails with SQLSTATE `42501` and message
  `started_by is server-managed` — raised from a `BEFORE UPDATE` trigger on a *different* table than the
  one being deleted from.
- The same DELETE, run with no JWT (a hand-run migration or SQL editor session) or as `service_role`,
  succeeds — because the guard's outer condition
  (`auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL`) exempts both. Only a
  request-shaped session reproduces it.
- Fixing one table moves the error rather than clearing it: `sender_id is server-managed`, same `42501`,
  same DELETE.
- Nothing in the mocked unit suite registers any of this.

## What Didn't Work

### Rejected fix 1 — `REVOKE DELETE, TRUNCATE ON publishers FROM anon, authenticated` (applied to prod, then reverted)

The reasoning was sound on its face. If only `service_role` can delete a publisher, the referential
action always runs under the guard's service-role exemption, so all three columns are fixed at once and
no guard is weakened. It also rhymes with a real repo convention: on this Supabase project
`REVOKE … FROM PUBLIC` is insufficient because `ALTER DEFAULT PRIVILEGES` re-grants `anon`/`authenticated`,
so revoking table privileges *by name* is the established move for locking something down — including
`TRUNCATE`, which RLS does not police (auto memory [claude]).

It is wrong because the capability being revoked is one an explicit RLS policy grants, and the repo
actively asserts it:

```ts
// __tests__/integration/rls-smoke.test.ts:1715-1720
it('THE EXPLOIT: DELETE own row + re-INSERT with is_staff=true dies at the INSERT (42501)', async () => {
  const userId = await asAdmin((db) => seedUser(db))
  const outcome = await asRole('authenticated', userId, async (db) => {
    // Step 1 of the chain legitimately succeeds — publishers_delete_own allows it.
    const del = await db.query('DELETE FROM public.publishers WHERE id = $1', [userId])
    expect(del.rowCount).toBe(1)
```

`asRole` issues `SET LOCAL ROLE authenticated` (`__tests__/integration/db.ts:63`), so that `rowCount` of 1
depends on `authenticated` holding the `DELETE` grant. Revoking it turns a *pass* into a `42501` at the
grant, and the test that proves the escalation chain dies at the right place stops proving anything —
it now dies at step 1 for an unrelated reason. The lesson: a guard bug is not a licence to delete a
capability; the RLS policy is the specification, and a grant revoke that contradicts a policy is a
silent scope reduction rather than a fix.

**Residue to clean up.** The revoke was reverted in the database and in the function body, but the
migration's *verify* section still carries a step from it —
`supabase/migrations/20260725_agent_conversations_archive.sql:301-306` tells a future operator that
"The publishers DELETE grant is gone (the RI-abort fix above)" and to expect `DELETE`/`TRUNCATE` on
`publishers` for `service_role`/`postgres` only. That contradicts both the shipped carve-out and the
pinning test, which needs `authenticated` to *hold* `DELETE`. Left as a known follow-up rather than
silently edited here.

### Rejected fix 2 — the naive carve-out `AND NEW.<col> IS NOT NULL` (considered, never applied)

I.e. let any NULL-ing through, on the theory that clearing an audit column is harmless. It is not, and
specifically not for `started_by`, because a NULL there is *read as permission*:

```ts
// src/app/api/agent/[workspaceId]/conversations/route.ts:116
canReply: actor.via === 'owner' || conv.started_by == null || conv.started_by === user.id,
```

A client able to null `started_by` grants itself reply rights on someone else's chat — the exact R13
bypass the NULL-aware test exists to close, and which
`supabase/migrations/20260719_agent_chat_attribution_block_writes.sql:18-24` calls out by name. Any
carve-out has to be narrower than "NULL is fine".

### How it got through review in the first place

Worth recording, because it explains why this class needs a *test* rather than more review attention
(session history):

- The interaction was **never noticed**, not considered-and-dismissed. Across the sessions that designed
  and reviewed the original guard (2026-07-19), the FK's referential action is never mentioned — no trace
  of anyone raising, testing, or reasoning about it.
- The security reviewer on that design **did** scrutinise this column's NULL handling — along the other
  axis. It found that because the guard treats `started_by IS NULL` as an open thread, a staffer could
  `UPDATE started_by = NULL` and then post into someone else's chat (the R13 bypass). That review is
  precisely what motivated the NULL-aware `IS DISTINCT FROM` shape. **The deliberate hardening against one
  NULL hole is what created the FK conflict.**
- A 5-reviewer adversarial doc review and a dedicated per-PR code review both cleared the trigger — the
  latter returning "block-writes trigger correct, backfill conservative, REVOKE/GRANT footer present".
  Verification in that window was schema-existence checking (columns and triggers confirmed applied),
  not FK-interaction testing.
- `publishers_delete_own` is never mentioned in any of those sessions. The capability and the guard were
  designed in isolation, which is the whole reason the conflict was invisible.

## Solution

Admit the NULL-ing only when the OLD referent is *already gone*. That is precisely the shape of a
referential action and nothing a client can reproduce: to null the column a client would have to delete a
publisher that still exists, and then the RI action would have nulled it anyway. Shipped in PR #445 as an
extension of the existing guard functions (`supabase/migrations/20260725_agent_conversations_archive.sql`):

```sql
-- 20260725_agent_conversations_archive.sql:141-193 (agent_conversations)
DECLARE
  -- True when the OLD referent no longer exists, i.e. this UPDATE is the FK's ON DELETE SET NULL
  -- referential action rather than a client write. See the UPDATE arm below.
  is_ri_detach boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.started_by IS NOT NULL THEN
        RAISE EXCEPTION 'started_by is server-managed' USING ERRCODE = '42501';
      END IF;
      IF NEW.archived_at IS NOT NULL OR NEW.archived_by IS NOT NULL THEN
        RAISE EXCEPTION 'archived_at/archived_by are server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      is_ri_detach := NOT EXISTS (SELECT 1 FROM public.publishers p WHERE p.id = OLD.started_by);

      IF NEW.started_by IS DISTINCT FROM OLD.started_by
         AND NOT (NEW.started_by IS NULL AND OLD.started_by IS NOT NULL AND is_ri_detach) THEN
        RAISE EXCEPTION 'started_by is server-managed' USING ERRCODE = '42501';
      END IF;

      IF NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
        RAISE EXCEPTION 'archived_at is server-managed' USING ERRCODE = '42501';
      END IF;

      is_ri_detach := NOT EXISTS (SELECT 1 FROM public.publishers p WHERE p.id = OLD.archived_by);

      IF NEW.archived_by IS DISTINCT FROM OLD.archived_by
         AND NOT (NEW.archived_by IS NULL AND OLD.archived_by IS NOT NULL AND is_ri_detach) THEN
        RAISE EXCEPTION 'archived_by is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
```

Three details in the shipped version that a paraphrase loses:

1. `is_ri_detach` is **recomputed per column**, not once. Each FK has its own referent, so one shared
   boolean would let a `started_by` cascade excuse an `archived_by` forgery in the same statement.
2. `archived_at` gets **no carve-out at all** — it stays a bare `IS DISTINCT FROM`. It is a `timestamptz`
   with no foreign key, so no referential action can ever touch it; adding a carve-out there would only
   open the un-audited un-archive.
3. The identical treatment is applied to `agent_messages.sender_id`
   (`20260725_agent_conversations_archive.sql:202-227`), with the reason recorded in the file: fixing only
   `agent_conversations` "just moves the 42501 one table over — the integration suite catches exactly
   that, which is how this was found."

Both function bodies, the trigger re-binding and the grant footer are wrapped in one transaction so a
replay that dies mid-file cannot leave the table with *no* guard.

**Verified on prod** with a rolled-back `DO` block under a forged `authenticated` JWT claim set
(`set_config('request.jwt.claims', '{"sub":"<owner uuid>","role":"authenticated"}', true)` rather than a
bare `SET ROLE`, per the recipe at `20260725_agent_conversations_archive.sql:278-313`): forging a different
archiver → still `42501`; un-audited un-archive (`archived_at = NULL`) → still `42501`; an ordinary `title`
write → allowed; deleting the publisher → **succeeded**, leaving `archived_at` set with `archived_by` and
`started_by` nulled. That is exactly KTD4's intended degradation — the chat stays archived, it just loses
the names.

**Pinned by** a real-Postgres regression test:

```ts
// __tests__/integration/rls-smoke.test.ts:1400-1427
it('a publisher who STARTED and ARCHIVED a chat can still be deleted (RI action not blocked)', async () => {
  …
  const deleted = await asRole('authenticated', owner, async (db) => {
    const res = await db.query(`DELETE FROM publishers WHERE id = $1`, [owner])
    // Read the cascade back in the SAME transaction (asRole rolls back on exit), but as the
    // superuser: deleting the owner's publishers row makes `is_staff(auth.uid())` false, so
    // `workspace_owner_all` would now filter the conversation out and the read would see nothing.
    // RESET ROLE only affects visibility here — the DELETE above already ran under the guard.
    await db.query('RESET ROLE')
    …
  })
  expect(deleted.rowCount).toBe(1)
  expect(deleted.row.archived_at).not.toBeNull()
  expect(deleted.row.archived_by).toBeNull()
  expect(deleted.row.started_by).toBeNull()
})
```

The `RESET ROLE` is load-bearing and easy to mistake for sloppiness. It is not weakening the assertion:
the DELETE has already executed under `authenticated` with the guard armed. It exists because the
verification *read* would otherwise see nothing — `agent_conversations.workspace_owner_all` resolves its
workspace through `client_workspaces.owner_all`, which gates on
`created_by = auth.uid() AND is_staff(auth.uid())`, and the row that made the actor staff was just
deleted. Without `RESET ROLE` the test reports `rows[0]` undefined and reads as a broken cascade.

One more useful property: the shared `seed()` in that describe block inserts a message with
`sender_id = owner`, so this single DELETE exercises all three referential actions — both conversation
columns and the message column — across both trigger functions.

## Why This Works

The carve-out is safe because it keys off a condition the attacker cannot manufacture, not off the shape
of the write.

A referential action is distinguishable from a client write by two facts taken together: it only ever sets
the column to `NULL`, and by the time the child `UPDATE` fires the parent row is already deleted (the RI
trigger is an `AFTER DELETE` on the parent, so the delete is done). `NOT EXISTS (SELECT 1 FROM publishers
WHERE id = OLD.started_by)` tests the second fact directly. For a client to satisfy it, they would have to
delete a publisher that still exists — and the moment they do, the referential action nulls the column for
them. So the carve-out admits exactly the set of writes that were going to happen anyway, and the R13
`canReply` bypass stays closed because a *live* publisher's id can still never be cleared.

It also preserves the real reason the guard exists. The threat model is forged attribution by an owner
who can PATCH their own rows through PostgREST. Forging means writing a *different, existing* publisher
into the column — which fails the `NEW.<col> IS NULL` half of the carve-out immediately. And the guard is
still not a blanket write block: `title` and `content` remain writable, so no legitimate feature regresses.

Finally, the fix respects the RLS policy as the specification. `publishers_delete_own` says a user may
delete their own row; the FK says attribution degrades to unattributed rather than dangling; KTD4 says an
archived chat survives its archiver's departure. All three now hold simultaneously, which is what the
revoke-the-grant approach could not deliver.

## Prevention

**The design question to ask whenever you add or extend a `BEFORE UPDATE` guard.** Does any foreign key
on *this* table carry `ON DELETE SET NULL` or `ON DELETE SET DEFAULT`? If yes, the referential action **is
an UPDATE**, and your guard will see it and can abort the parent DELETE. That includes the case where the
FK and the guard are written in the same migration file minutes apart — this bug shipped in a file whose
own KTD4 comment explains the mechanism for a `CHECK` constraint.

Note the asymmetry, which is easy to get backwards: `ON DELETE CASCADE` issues a **DELETE** on the child,
not an UPDATE, so a `BEFORE UPDATE` guard never sees it (a `BEFORE DELETE` guard would). Only `SET NULL`
and `SET DEFAULT` generate the child `UPDATE`. Likewise `ON UPDATE CASCADE`/`SET NULL` generate one when
the parent *key* changes.

**Enumerate every exposed pair before declaring it fixed.** The instructive part of this bug is that
patching `agent_conversations` moved the error to `agent_messages`. Run this against the real database
(verified on the repo's replay DB, PG17):

```sql
-- FK columns whose ON DELETE action is an UPDATE, on tables that have a BEFORE UPDATE row trigger.
-- pg_constraint.confdeltype: 'n' = SET NULL, 'd' = SET DEFAULT, 'c' = CASCADE (a DELETE — not our case),
-- 'a' = NO ACTION, 'r' = RESTRICT.  pg_trigger.tgtype bits: 2 = BEFORE, 4 = INSERT, 8 = DELETE, 16 = UPDATE.
SELECT c.confrelid::regclass AS parent_table,
       c.conrelid::regclass  AS child_table,
       a.attname             AS child_column,
       CASE c.confdeltype WHEN 'n' THEN 'SET NULL' WHEN 'd' THEN 'SET DEFAULT' END AS on_delete,
       (SELECT string_agg(t.tgname, ', ')
          FROM pg_trigger t
         WHERE t.tgrelid = c.conrelid AND NOT t.tgisinternal
           AND (t.tgtype & 2) <> 0 AND (t.tgtype & 16) <> 0) AS before_update_triggers
  FROM pg_constraint c
  JOIN unnest(c.conkey) AS k(attnum) ON true
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
 WHERE c.contype = 'f'
   AND c.confdeltype IN ('n', 'd')
 ORDER BY 5 NULLS LAST, 1, 2, 3;
```

Rows with a non-NULL `before_update_triggers` are candidates; then read each trigger's body and check
whether it actually guards *that* column. Two things the query catches that a grep would not:

- The parent is not always the one you are thinking about. `client_workspaces.onboarded_by` is
  `SET NULL` → `auth.users`, not `publishers`, so an enumeration scoped to `publishers` misses it. Query by
  action type, not by parent.
- A guard trigger on the table is not itself a bug. `client_workspaces` has three `SET NULL` FKs under
  `client_workspaces_block_client_writes_trg`, but the guarded set is
  `onboarding_status / onboarded_at / onboarded_by / content_language / is_personal`
  (verified against the live function body), so `updated_by` and `am_user_id` are unguarded and safe.
  Only `onboarded_by` overlaps.

**Two live findings from running it, recorded so they are not rediscovered as mysteries:**

1. The sibling `client_workspaces` onboarding gate (auto memory [claude]) has the *same* exposure via
   `onboarded_by`, and — to its credit — already documents it at
   `supabase/migrations/20260716_client_onboarding_status_block_writes.sql:149-160`, including why it is
   harmless today (GoTrue deletes users as `supabase_auth_admin` with no JWT claims, so `auth.role()` is
   NULL and the escape hatch lets the cascade through) and what would break it ("If a self-serve 'delete
   my account' path is ever added under an authenticated session, this trigger needs a
   `pg_trigger_depth() > 0` exemption"). Not fixed here; deliberately left as-is with the note as the
   guard.
2. `story_shots.video_generation_id` is `REFERENCES ai_video_generations(id) ON DELETE SET NULL` **and**
   is in `story_studio_block_client_writes`'s guarded set (verified against the live function body) — the
   identical defect. **FIXED**: `supabase/migrations/20260725_extend_story_block_client_writes_ri_detach.sql`,
   applied to prod 2026-07-25 and verified in both directions.

   This one is worth reading as a correction of process. It was first written up here as "latent, not
   currently user-visible", on the reasoning that the app's own delete route uses the service client
   (`src/app/api/ai-videos/[id]/route.ts:250-254`) and so takes the exempt arm. That reasoning was about
   the route, not about the capability. Actually reproducing it — same rolled-back forged-claims block as
   above — returned `42501 column is server-managed` on a real own-generation DELETE, with **137
   `story_shots` rows** referencing a generation at the time. `ai_video_generations` grants `DELETE` to
   `anon` and `authenticated` and carries a `Users can delete own ai videos` policy
   (`auth.uid() = publisher_id`), so PostgREST reaches it directly, no app route involved. **"The
   application's code path avoids it" is not the same claim as "it is unreachable", and only the second
   one makes a defect latent.** Whenever the grant and the policy are both open, run the probe rather
   than reasoning from the route.

**Why a mocked test cannot catch this class, and what can.** The mechanism lives entirely inside Postgres:
a referential action synthesised by the engine, a trigger firing on it, an RLS policy deciding whether the
row is even visible to the statement. A `vi.fn()` chain over the Supabase client models none of that — it
can only replay whatever the author imagined, and the author is precisely the person who did not imagine
the RI action was an UPDATE. This repo's `npm run test:integration` is the only harness that can see it:
it drops and rebuilds a scratch database from `supabase/baseline/` plus **every** file in
`supabase/migrations/` in filename order on every run, and fails loud if Postgres is unreachable rather
than skipping (`__tests__/integration/global-setup.ts`, `vitest.integration.config.ts`). Any new guard
trigger or `SET NULL` FK should arrive with a test there, and the test must assert **both** directions —
the forged write is blocked *and* the parent DELETE still succeeds. A block-only test passes while the
cascade is broken for everyone; this bug lived behind exactly that gap.

**Know what the `auth.role() IS NOT NULL` escape does and does not cover.** All these guards open with
`IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL`. It exempts sessions with no
JWT claim — hand-run migrations, the SQL editor, backfills, GoTrue's own connections — which is why this
bug is invisible to any probe run as plain SQL, and why the `client_workspaces` instance is dormant. It
does **not** exempt anything request-shaped: PostgREST always sets `request.jwt.claims`, and a
`SECURITY DEFINER` function does not reset that GUC, so an RI action triggered inside a user request runs
with the guard armed. Two corollaries for verification: a probe with no forged claim proves nothing about
the guard, and a probe under a bare `SET ROLE authenticated` without an owning `sub` claim gets the row
filtered by RLS so the `BEFORE UPDATE` trigger never fires at all — the documented false negative
([sibling doc](supabase-before-update-guard-verification-set-role-false-negative.md), and
`__tests__/integration/db.ts:42-49`).

## Related Issues

**Read all three of these before writing or reviewing any server-managed-column guard in this repo.**
They are three axes of one rule, and each was learned by getting a different axis wrong:

| Axis | Ask | Doc |
|---|---|---|
| Which **verbs**? | Does the guard fire on every verb that can write the column — INSERT as well as UPDATE? | [server-managed-column-guard-must-cover-every-write-verb](../security-issues/server-managed-column-guard-must-cover-every-write-verb.md) |
| Which **tables**? | Has the verb scope been re-derived for *this* table from what the legitimate write carries, rather than copied from a sibling's shape? | [story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap](../security-issues/story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap.md) |
| Which **causes** of a verb? | Within the UPDATE verb, does the guard distinguish a client write from Postgres's own referential action? | this doc |

A reader who takes only the first as sufficient ships this bug: verb coverage was *correct* here, and the
guard still broke a supported capability, because coverage was measured in the wrong unit (SQL verb)
rather than the right one (cause of the write).

Extending the house-idiom table both sibling docs maintain, with the third axis added:

| Instance | Verb scope | Admits FK-cascade UPDATEs? | Where |
|---|---|---|---|
| `prevent_self_update_is_staff` — only `service_role` may flip `publishers.is_staff` | BEFORE **INSERT OR** UPDATE — extended from UPDATE-only precisely to close the DELETE + re-INSERT chain quoted above | n/a — `is_staff` is a boolean with no FK | created `supabase/baseline/0001_public_schema.sql:667` (fn) / `:5707` (trigger), extended by `supabase/migrations/20260722_publishers_privileged_columns_block_insert.sql:101-104` |
| `story_studio_block_client_writes` — server-managed `story_*` output columns | BEFORE UPDATE only — an INSERT arm would break every storyboard generation | **Yes** — `is_ri_detach` carve-out on `story_shots.video_generation_id` (`SET NULL` → `ai_video_generations`). Was a live 42501, reproduced on prod, not the "latent" this doc first called it | created in `supabase/migrations-archive/20260612_create_story_studio_tables.sql` (archived), extended by `supabase/migrations-archive/20260623_extend_story_block_client_writes.sql`, then `supabase/migrations/20260716_extend_story_block_client_writes_camera_move.sql` and `supabase/migrations/20260720_extend_story_block_client_writes_motion_board_status.sql`, fixed in `supabase/migrations/20260725_extend_story_block_client_writes_ri_detach.sql` |
| `client_workspaces_block_client_writes` — the onboarding gate columns | BEFORE INSERT OR UPDATE | **No, but documented and dormant** — `onboarded_by` is `SET NULL` → `auth.users`; GoTrue deletes as `supabase_auth_admin` with no JWT so the escape hatch admits it | `supabase/migrations/20260716_client_onboarding_status_block_writes.sql` |
| `agent_conversations_block_attribution_writes` / `agent_messages_block_attribution_writes` — chat attribution (this doc) | BEFORE INSERT OR UPDATE | **Yes** — `is_ri_detach` carve-out on `started_by`, `archived_by`, `sender_id` | `supabase/migrations/20260719_agent_chat_attribution_block_writes.sql`, fixed in `20260725_agent_conversations_archive.sql` |

Also related: [supabase-before-update-guard-verification-set-role-false-negative](supabase-before-update-guard-verification-set-role-false-negative.md)
— the probe technique these guards are verified with, and the RLS false-negative that makes a naive probe
report a working guard as broken.

Shipped in PR #445 (ENG-119), the second of the three stacked PRs in the ENG-117 workspace-chat epic. The
`story_shots.video_generation_id` instance this doc's enumeration turned up was fixed separately —
`supabase/migrations/20260725_extend_story_block_client_writes_ri_detach.sql`, applied to prod and verified
in both directions the same day.
