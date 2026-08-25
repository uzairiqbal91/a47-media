---
title: "Guarding a new server-managed column: the applied migration you must not edit, and the sibling guard's verb you must not copy"
date: 2026-07-17
category: security-issues
module: story-studio-camera-move
problem_type: security_issue
component: database
severity: medium
symptoms:
  - "PR #355 added the server-managed column `story_shots.camera_move` but shipped without extending `story_studio_block_client_writes`, even though its own plan's Phase 0 scoped that coverage in"
  - "`story_shots_update` is `FOR UPDATE USING ((auth.uid() = publisher_id))` with no column restriction and `authenticated` holds table-level UPDATE, so a signed-in user could PATCH any string into their own shot's `camera_move` over direct PostgREST, bypassing the route's `allowedCameraKeys` validation"
  - "CLAUDE.md claimed the predecessor migration `20260623_extend_story_block_client_writes.sql` was \"ready but unapplied\" — it was applied in prod, so the obvious fix (fold the new clause into it) is a silent no-op"
  - "Five reviewer personas independently proposed that no-op fix on the strength of the stale line — as did the PR's own plan, in writing; a sixth ignored the doc, probed prod, and got it right"
  - "Copying the freshest precedent's `BEFORE INSERT OR UPDATE` shape (#356, `client_workspaces`) onto `story_shots` would raise 42501 on every storyboard generation for every user — the storyboard route INSERTs shots through the user's RLS client"
root_cause: missing_validation
resolution_type: migration
related_components:
  - database
  - documentation
  - "supabase/migrations/20260716_extend_story_block_client_writes_camera_move.sql"
  - "supabase/migrations-archive/20260623_extend_story_block_client_writes.sql"
  - "src/app/api/story-studio/episodes/[id]/storyboard/route.ts"
tags:
  - server-managed-column
  - before-update-trigger
  - stale-documentation
  - migration-applied-state
  - create-or-replace
  - story-studio
  - hand-run-ddl
  - guard-probe
---

# Guarding a new server-managed column: the applied migration you must not edit, and the sibling guard's verb you must not copy

## Problem

Story Studio's camera work (PR #355, shipped as **#358** which supersedes it) made the camera a
first-class field: `decideCameraMove` picks a move from the beat's emotion, `allowedCameraKeys`
bounds what the storyboard LLM may echo back, and the route persists the survivor into a new column,
`story_shots.camera_move` (`supabase/migrations-archive/20260708_add_story_shot_camera_move.sql` —
pre-baseline, relocated there by #388 — hand-applied
to prod 2026-07-13).

That column is a **generation output**. No route lets a client set it — `patchSchema` at
`src/app/api/story-studio/shots/[id]/route.ts:13` has no `cameraMove` field. But nothing below the
route enforced that:

```sql
-- supabase/baseline/0001_public_schema.sql:8545
CREATE POLICY story_shots_update ON public.story_shots
  FOR UPDATE USING ((auth.uid() = publisher_id)) WITH CHECK ((auth.uid() = publisher_id));
```

Row-scoped, column-blind, and `authenticated` holds a table-level UPDATE grant. So the new column
landed somewhere a signed-in user could write it directly over PostgREST, skipping the
`allowedCameraKeys` contract entirely. The repo already has the mechanism for exactly this —
`story_studio_block_client_writes`, a `BEFORE UPDATE` trigger listing the server-managed columns —
and **the PR's own plan scoped the coverage in** (`docs/plans/2026-07-08-001-feat-story-studio-camera-source-of-truth-plan.md:79`:
*"extend `story_studio_block_client_writes` coverage (it's a server-managed column)"*). It shipped
without it.

**Be honest about the size of this hole.** RLS confines the write to the actor's own rows, so it is
own-row tampering, not a cross-user leak. The column's only consumer reads it through a strict
lookup:

```ts
// src/lib/ai/seedance-prompt-kit.ts:149
export function cameraPhrase(key: string): string | undefined {
  return CAMERA_VOCAB.find(m => m.key === key)?.phrase
}
```

An unrecognised string returns `undefined` and the motion board simply omits the camera line — a
forged value degrades to a no-op rather than injecting prompt text. There is no billing impact. It is
the deferred **Phase 4** (`submit-shot-render` reading `camera_move`; plan doc line 12) that would
make a forged value load-bearing. Closing it now was cheap.

**The interesting part is not the hole. It is that closing a one-clause gap hit two traps, each one
edit away, and each failing silently.** That is what this doc is for.

## Symptoms

There is no stack trace anywhere in this story. Every failure mode here is green:

- **The stale-doc trap produces a fix that looks perfect.** Adding `OR NEW.camera_move IS DISTINCT
  FROM OLD.camera_move` to `20260623_extend_story_block_client_writes.sql` reviews cleanly, diffs
  cleanly, and merges. Prod keeps the gap forever, because that file already ran.
- **The fresh-replay job reported SUCCESS in ~6s without replaying anything.** *(Gate deleted by #388 — see "CI as a backstop" below. The job is fixed; the class is not, and the job is still not a backstop for this trap.)* As of 2026-07-17, `.github/workflows/migrations-fresh-replay.yml:43-54`
  gates on migration filenames and self-skips.
- **The verb trap produces an outage, not a test failure.** A `BEFORE INSERT OR UPDATE` guard on
  `story_shots` raises `42501` on every storyboard generation for every user — and a guard test that
  only asserts "the forged write is blocked" stays green while that happens.
- **The stale claim had already propagated into a trusted learning doc.**
  [`server-managed-column-guard-must-cover-every-write-verb.md`](server-managed-column-guard-must-cover-every-write-verb.md)
  quoted it verbatim in its own Prevention section: *"CLAUDE.md already documents an analogous
  still-open gap on the precedent itself … with fix SQL written but unapplied."* One stale line in
  CLAUDE.md, and a second document asserted it as fact — which is how a wrong claim outlives its
  source. (Corrected there on 2026-07-17, in the refresh that followed this writeup. The propagation
  is the lesson; the correction is just the cleanup.)

## What Didn't Work

### 1. Trusting CLAUDE.md's applied-state claim — five reviewers, one wrong fix

CLAUDE.md carried, for weeks:

> **Trigger column gap (deferred, low priority)**: `story_studio_block_client_writes` doesn't cover
> the newer server-managed columns … Fix SQL ready but unapplied:
> `supabase/migrations/20260623_extend_story_block_client_writes.sql`.

**That line was false.** `20260623` is applied in prod. Verified three independent ways:

1. **Live catalog.** `SELECT pg_get_functiondef(oid) FROM pg_proc WHERE proname='story_studio_block_client_writes'`
   returns a body containing the `end_keyframe_*` / `motion_board_*` / `copyright_refined` /
   `narration_*` clauses that **only** `20260623` adds.
2. **The prod pg_dump baseline.** `supabase/baseline/0001_public_schema.sql` (dumped 2026-07-14 from
   PG 17.6, PR #308) shows the same clauses — and the `SET search_path TO 'public'` that `20260623`
   introduced (the original `20260612` definition omitted it).
3. **The file's body matches prod verbatim.**

Given that, folding a new clause into `20260623` is a **silent no-op**: the repo looks fixed, prod
keeps the gap, and nothing tells you. That is precisely the fix **five reviewer personas
independently proposed** — data-migration, learnings-researcher, project-standards, api-contract, and
adversarial — and PR #355's own plan-doc Phase 0 had instructed it in writing. A sixth (security)
ignored the doc, probed prod, and got it right; a seventh (reliability) repeated the stale premise but
deferred the finding rather than proposing the fix. The plan doc now carries the correction in place
(lines 82-90).

**The cost of a stale doc is not one person's confusion — it is every downstream reasoner
confidently converging on the same wrong answer.** Five independent reviews are not five independent
checks when they share a premise.

How long it sat unchallenged is the point. Across the three sessions that built the sibling guard
(#354/#356), `20260623` was read from the repo and its function body read from the committed
baseline — but **no session ever queried live Postgres to ask whether it had run. The question simply
never came up.** (session history) The line was not disbelieved and re-verified; it was *load-bearing
and invisible*, which is how it survived to mislead five reviewers weeks later.

### 2. Reasoning from the freshest precedent — would have broken prod for everyone

**Ninety minutes earlier** — the same evening — this repo merged PR #356 plus a learning doc,
[`server-managed-column-guard-must-cover-every-write-verb.md`](server-managed-column-guard-must-cover-every-write-verb.md),
establishing a `BEFORE INSERT OR UPDATE` guard on `client_workspaces`. Its headline lesson is
literally *"When you add a guard, enumerate the verbs."* It is the newest, most authoritative,
most confidently-argued document in this exact family.

**Copying its shape onto `story_shots` raises 42501 on every storyboard generation, for every user.**

The storyboard route inserts shots through the **user's RLS client**:

```ts
// src/app/api/story-studio/episodes/[id]/storyboard/route.ts:57
const supabase = await createClient()
```

```ts
// src/app/api/story-studio/episodes/[id]/storyboard/route.ts:277-294
const { data: insertedShots, error: shotError } = await supabase
  .from('story_shots')
  .insert(shots.map(s => ({
    ...
    camera_move: s.cameraMove ?? null,
```

(`createServiceClient()` appears in that file only at line 332 — *after* the insert.) On an INSERT
there is no `OLD`, so `NEW.camera_move IS DISTINCT FROM OLD.camera_move` is **unconditionally true**.
Proved with a read-only query rather than an argument:

```sql
SELECT (NULL::public.story_shots).camera_move IS DISTINCT FROM 'whip_pan';  -- → true
```

The whole `story_studio` guard family is `BEFORE UPDATE` only for exactly this reason — all three
triggers (`story_shots_protect`, `story_scenes_protect`, `story_reference_assets_protect`), as dumped
from prod in `supabase/baseline/0001_public_schema.sql` (lines 5616, 5630 and 5644):

```sql
CREATE TRIGGER story_shots_protect BEFORE UPDATE ON public.story_shots
  FOR EACH ROW EXECUTE FUNCTION public.story_studio_block_client_writes();
```

The sibling doc *already* warns against copying itself: *"re-derive its scope for **your** table —
the precedent's verb coverage is a fact about *its* threat model, not a default. Here, the story
tables have no reachable-by-strangers INSERT; on `client_workspaces`, INSERT is the *easier* door."*
This is the confirming counter-example, and the answer on `story_shots` is the **opposite** of the
precedent's.

**The shape had already travelled the other way, and that copy was wrong too.** This is the part
worth sitting with. Reading the sessions behind #354/#356 (session history):

- **#354 copied `story_studio`'s `BEFORE UPDATE`-only shape onto `client_workspaces`.** The session
  went looking for precedent deliberately and well — *"This repo already solved this exact problem
  elsewhere. Let me follow that convention instead of inventing one"* — read
  `20260623_extend_story_block_client_writes.sql`, and mirrored its verb scope. **That is how the
  INSERT hole got in.** Not carelessness: a good instinct, applied without asking whether the
  precondition transferred.
- **#356 fixed it with `BEFORE INSERT OR UPDATE`** — and that fix is what this PR's review nearly
  copied *back* onto `story_shots`.

So the same shape bounced between two tables and **was wrong in both directions**: UPDATE-only was a
security hole on `client_workspaces`; INSERT+UPDATE is an outage on `story_shots`. Neither copy was
lazy; both were reasoning from the nearest precedent instead of from the table's own INSERT path.

And the reason it kept happening is recorded too: the #356 session compared its new trigger against
`story_studio`'s shape twice and concluded it *"mirrors it faithfully"* — treating the match as
**validation**. Across all three sessions, `story_studio` appears only ever as a shape to copy, never
as an investigation target; **nobody asked why it stopped at UPDATE.** (session history) The sibling
doc says as much about itself: *"No prior session records why the `story_studio_block_client_writes`
precedent is `BEFORE UPDATE` only — the rationale simply is not written down."* That is the actual
root cause of the whole ping-pong, and it is now written down — in the `20260716` migration header,
and here.

### The axis that actually discriminates — and the one that doesn't

The obvious contrast is *identity*: "their INSERT is service-role, ours is the user's client." **That
contrast is false**, and it is worth killing explicitly because it is the first thing a reader will
reach for. Both tables are created through the **user's own RLS client**:

```ts
// src/app/api/workspaces/route.ts:44        — client_workspaces' legitimate INSERT
const supabase = await createClient()
// src/app/api/story-studio/episodes/[id]/storyboard/route.ts:57  — story_shots' legitimate INSERT
const supabase = await createClient()
```

The sibling's own migration header says so: *"it inserts with a USER-SCOPED client and explicitly sets
`onboarding_status = 'onboarding'`"* (`20260716_client_onboarding_status_block_writes.sql:114`).
Identity does not separate these cases.

**The axis is the VALUE the legitimate creation writes.** The `client_workspaces` INSERT arm that
shipped is deliberately narrow — it rejects a *forged* (non-default) value rather than blocking client
INSERTs outright (session history):

```sql
-- 20260716_client_onboarding_status_block_writes.sql:116-119
IF NEW.onboarding_status IS DISTINCT FROM 'onboarding'   -- a FIXED default the guard can name
  OR NEW.onboarded_at IS NOT NULL ...
```

That works only because the legitimate creation writes a **value the guard can predict**: the literal
default `'onboarding'`. A fixed comparison admits the real path and rejects everything else.

`story_shots` fails that precondition — not because of *who* writes, but because of *what*:
`camera_move` is a real, varying, server-decided value (`static`, `slow_push_in`, `whip_pan`…). No
fixed comparison can tell a legitimate `'static'` from a forged `'static'`. **So the narrow form
doesn't transfer either — there is nothing to compare against.**

**Copy the precondition, never the shape.** And state the precondition as a question about values:
*what does the legitimate creation write — a fixed default the guard can name, or a real one it
cannot?*

**The newest, most authoritative doc was the most dangerous input, precisely because it was fresh.**

### 3. Migration history as an applied-state proxy

`mcp__supabase__list_migrations` does **not** list hand-run DDL. This repo's `story_*` migrations are
applied by hand in the Supabase SQL Editor (project rule: never `apply_migration`), so they never land
in `supabase_migrations.schema_migrations`. The `20260708` header records the same discipline for the
column itself (lines 9-14): *"hand-run DDL never reaches `supabase_migrations.schema_migrations`, so
migration history is NOT a valid check here — only `information_schema` is."*

**Migration history is not a proxy for applied state in this repo. Only `information_schema` /
`pg_proc` is.**

### 4. CI as a backstop

**As of 2026-07-17**, `migrations-fresh-replay` could not catch any of this, because it had never run:

```yaml
# .github/workflows/migrations-fresh-replay.yml:46 — as it stood 2026-07-17; deleted by #388
legacy=$(ls supabase/migrations 2>/dev/null | grep -E '\.sql$' | grep -vE '^[0-9]{8}' || true)
if [ -n "$legacy" ]; then
  echo "::warning::fresh-replay SKIPPED — rename these legacy migrations…"
  echo "skip=true" >> "$GITHUB_OUTPUT"
```

Seven pre-existing non-timestamp-named files (`2026-02-19-brand-rag-setup.sql`, `2026-02-12-automation-execution.sql`,
`PREPARED_set_workspace_id_not_null.sql`, …) tripped that gate. Every subsequent step — including the
`REVOKE` security probe — was `if: steps.naming.outputs.skip == 'false'`, so the job reported
**SUCCESS** having done nothing. A probe that never runs cannot catch a migration that does nothing.

**Update (PR #388) — the gate is gone, and it changes less than it looks.** The pre-baseline deltas
moved to `supabase/migrations-archive/`, no dash-dated file remains in `supabase/migrations/`, and the
job now seeds `supabase/baseline/` and really applies `supabase/migrations/*.sql` in filename order
before the REVOKE probe (`.github/workflows/migrations-fresh-replay.yml:96-133`; its own header at
`:13-22` records the silent pass). **It is still not a backstop for the traps above.** It replays
migration *files* onto a fresh baseline — it asserts the files are internally valid, never that they
were applied to prod — so an edit folded into an already-applied migration replays green while prod
keeps the gap. And a job that is enabled is not a job that ran: read the step count, not the colour
(*auto memory [claude]*, `github-actions-billing-block-diagnostic`). See
[`../conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md`](../conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md).

## Solution

`supabase/migrations/20260716_extend_story_block_client_writes_camera_move.sql` — a **NEW** migration
that `CREATE OR REPLACE`s the whole function, adding exactly one clause. Applied to prod by Ken
2026-07-16.

```sql
CREATE OR REPLACE FUNCTION public.story_studio_block_client_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public          -- carried forward from 20260623; do not drop
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_TABLE_NAME = 'story_shots' THEN
      IF NEW.keyframe_url IS DISTINCT FROM OLD.keyframe_url
        ...                                        -- every pre-existing clause, unchanged
        OR NEW.copyright_refined IS DISTINCT FROM OLD.copyright_refined
        -- NEW (20260716): the emotion-decided camera move.
        OR NEW.camera_move       IS DISTINCT FROM OLD.camera_move
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSIF ...
$function$;

-- Re-assert this EVERY time. (A plain CREATE OR REPLACE does NOT re-trigger
-- ALTER DEFAULT PRIVILEGES — corrected 2026-07-25 — but a signature change is a
-- DROP + CREATE, which does, and the footer is idempotent either way.)
REVOKE EXECUTE ON FUNCTION public.story_studio_block_client_writes() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.story_studio_block_client_writes() TO service_role;
```

Four decisions carry it:

**A new file, not an edit.** And note the asymmetry that makes this the right call *regardless of who
was right about `20260623`*: `CREATE OR REPLACE` is idempotent, so a new migration converges on the
correct function body whether or not the predecessor was ever applied. Editing the predecessor is
only correct under one hypothesis. **When you are unsure whether a migration ran, pick the fix that
is correct under both hypotheses** — that argument needs no prod access to make, and it is the
generalisable lesson from Trap 1.

**`BEFORE UPDATE` only.** No trigger is created or dropped — the three existing triggers already call
the function by name, so replacing the body is the whole change and the verb scope is inherited,
correctly.

**The `REVOKE`/`GRANT` footer is re-asserted.** Not decoration: on this Supabase project
`ALTER DEFAULT PRIVILEGES` re-grants `anon`/`authenticated` at CREATE time. *(Corrected
2026-07-25: a plain `CREATE OR REPLACE` does **not** re-run that — it preserves the existing
function's ACL. The re-open cases are a fresh `CREATE` and a `DROP`+`CREATE`, which is what a
signature change is. Keep the footer regardless; it is idempotent and covers both.)*
See [`supabase-default-privileges-revoke-public-insufficient.md`](supabase-default-privileges-revoke-public-insufficient.md).

**The new body is a clause-by-clause superset of the live one.** This was checked explicitly, not
assumed — a real risk when you replace an entire function to add one clause.

The header of that migration records both traps inline, so the next person editing it hits the
reasoning before the code.

If `camera_move` ever needs to be user-editable, the codebase already has the pattern: request it via
PATCH, execute the write with the service client — exactly as `approveKeyframe` does for the
trigger-protected `keyframe_status` (`src/app/api/story-studio/shots/[id]/route.ts:22-24`, whose own
comment reads *"approval is requested via PATCH but executed with the service client (keyframe_status
is a trigger-protected column)"*).

## Why This Works

The `UPDATE`-only scope **breaks nothing**, because nothing in the codebase updates `camera_move`.
(Safe on the edit path — not a complete seal; see "What this does NOT close" below.) Verified, not
assumed — `grep -rn "camera_move" src/` returns exactly four hits:

| Site | Verb |
|---|---|
| `src/app/api/story-studio/episodes/[id]/storyboard/route.ts:291` | INSERT (the only write) |
| `src/lib/story-studio/generate-shot-motion-board.ts:47` | SELECT |
| `src/lib/story-studio/generate-shot-motion-board.ts:73` | read, via `cameraPhrase()` |
| `src/lib/ai/story-studio/prompts.ts:632` | a comment |

Plus two negative checks that matter: `patchSchema` has no `cameraMove` field, and there is **no
`.upsert()` on `story_shots` anywhere** — an upsert would take the UPDATE arm and reintroduce the
outage from a direction the grep above would not show.

The trigger sits **below** PostgREST, so the fourth door (`/rest/v1/story_shots`) gains nothing *on
the edit path* from the absence of a route. `auth.role() IS NOT NULL` remains the ops escape hatch:
hand-run SQL and migrations carry no JWT and pass.

### What this does NOT close — say it out loud

**The guard closes the EDIT vector. The CREATE vector stays open, by necessity.**

```sql
-- supabase/baseline/0001_public_schema.sql:8529 — verified live
CREATE POLICY story_shots_insert ON public.story_shots FOR INSERT
  WITH CHECK ((auth.uid() = publisher_id) AND (EXISTS (SELECT 1 FROM story_scenes sc
    WHERE sc.id = story_shots.scene_id AND sc.publisher_id = auth.uid())));
```

An authenticated user may direct-POST a shot onto a scene they own carrying **any** `camera_move`, and
an `UPDATE`-only guard never fires. This is not an oversight — it is the price of the value axis
above: the legitimate creation shares the client's identity *and* writes a real value, so no INSERT
arm can distinguish the two. **Probe #3 below demonstrates exactly this capability**; it is listed
there as "the legitimate path still works," and it is also "the forge path still works." Both readings
are true of the same fact.

The residual is tolerable only because a forged key is **inert**: the route bounds its own insert with
`allowedCameraKeys`, but a direct PostgREST insert is bounded by nothing — and `cameraPhrase()` maps
anything off-vocab to `undefined`, so the motion board just omits the camera line. **Phase 4 removes
that mercy.** When `submit-shot-render` reads `camera_move`, a forged value steers a paid render, and
this residual stops being acceptable. The fix then is not a wider trigger (it cannot be) but a `CHECK`
constraint or an enum on the column — something that constrains the *value* rather than the *verb*.

### The verification discipline — the part worth stealing

**A guard that has not been shown to fire is not known to guard anything, and a guard test that only
shows the block can be green while the product is down.** The `camera_move` guard was therefore
probed **both ways**, under a forged `authenticated` identity, inside an always-rolled-back `DO`
block:

| Probe | Result | Why it's there |
|---|---|---|
| Forged UPDATE of `camera_move` | **BLOCKED, 42501** ✓ | the guard fires |
| UPDATE of an unguarded column | still writable ✓ | it is not a blanket reject |
| **INSERT writing `camera_move` via the user client** | **SUCCEEDS** ✓ | ← **the load-bearing one**: the storyboard route's exact path. A 42501 here means every generation is broken. |

Prod verified untouched afterwards: 0 probe rows, 0 forged values, 163 shots.

Impersonation works because the trigger keys on `auth.role()`, which reads the `request.jwt.claims`
GUC — the same GUC PostgREST populates. The skeleton (reconstructed here from this session's probe;
it is not committed anywhere, and it is the single most reusable artifact in this doc):

```sql
DO $$
DECLARE v_uid uuid; v_shot uuid; v_scene uuid; v_ep uuid;
BEGIN
  SELECT publisher_id, id, scene_id, episode_id
    INTO v_uid, v_shot, v_scene, v_ep
    FROM public.story_shots LIMIT 1;

  -- Speak as that user exactly as PostgREST does. auth.role() reads this claim;
  -- SET LOCAL ROLE additionally puts RLS in force.
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- 1. the guard fires
  BEGIN
    UPDATE public.story_shots SET camera_move = 'whip_pan' WHERE id = v_shot;
    RAISE NOTICE 'FAIL: forged camera_move UPDATE was accepted';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: forged camera_move UPDATE blocked (42501)';
  END;

  -- 2. it is not a blanket reject
  BEGIN
    UPDATE public.story_shots SET video_prompt = video_prompt WHERE id = v_shot;
    RAISE NOTICE 'PASS: unguarded column still writable';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'FAIL: guard is a blanket reject';
  END;

  -- 3. THE LOAD-BEARING ONE — the storyboard route's exact path
  BEGIN
    INSERT INTO public.story_shots
      (scene_id, episode_id, publisher_id, shot_number, vin_role,
       duration_sec, image_prompt, video_prompt, camera_move, transition)
    VALUES (v_scene, v_ep, v_uid, 999, 'probe', 4, 'p', 'p', 'static', 'cut');
    RAISE NOTICE 'PASS: INSERT writing camera_move succeeds (storyboard route unbroken)';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'FAIL: INSERT blocked — every storyboard generation is broken';
  END;

  RESET ROLE;
  -- Nothing commits, by construction. Not a convention — a guarantee.
  RAISE EXCEPTION 'probe complete — rolling back by design';
END $$;
```

Post-apply, three more things were asserted rather than assumed: the new function body is a
clause-by-clause superset of the live one (no protection silently dropped); grants came back
`authenticated=f, anon=f, service_role=t` (the footer held); and all three triggers are still
`BEFORE UPDATE` with no INSERT bit.

## Prevention

**Probe prod before trusting any claim — in CLAUDE.md, in a plan, in a learning doc — about what is
applied.** In this repo `story_*` DDL is hand-run, so `supabase_migrations.schema_migrations` is
empty of it and the migration ledger is meaningless. The only authorities are `information_schema`
and `pg_proc`. CLAUDE.md carries this rule explicitly — `CLAUDE.md:72`, *"all `story_*` DDL is
manual-run (probe `pg_proc` first)"* (line 196 before the 2026-08-09 compaction) — and both migration headers
(`20260708`, `20260716`) record *how* they were verified rather than that they were applied.

**When you don't know whether a migration ran, choose the fix that is correct under both
hypotheses.** A new `CREATE OR REPLACE` migration is idempotent and converges either way. An edit to
an existing file is correct only if it never ran — and if you are wrong, nothing tells you. This is a
cheap, general move that does not require prod access.

**Doc staleness is a load-bearing failure mode, not tidiness.** One wrong clause in CLAUDE.md
produced five reviewer personas converging on the same silent no-op, and by then it had already
propagated into a sibling learning doc, which restated it as fact. Multiple independent reviews share
premises; they do not independently re-derive them — so a wrong premise does not produce one wrong
answer, it produces a consensus. Note the shape of the spread: CLAUDE.md → a learning doc → a plan's
Phase 0 → five reviewers. Each hop looked like corroboration and was actually the same claim wearing a
different hat. **When you correct a stale claim, grep for its copies** — `docs/solutions/` and
`docs/plans/` quote CLAUDE.md.

**Re-derive verb scope per table. Never copy the shape of the last guard you read.** This shape has
now been copied twice between two tables and **was wrong both times** — UPDATE-only was a security
hole on `client_workspaces` (#354), INSERT+UPDATE would have been an all-users outage on
`story_shots` (#355 review). Neither copy was lazy; both reasoned from the nearest precedent instead
of from the table. Ask the table's own question — and note it is **not** "with which client?", the
answer everyone reaches for first: both tables here create through the user's own RLS client, so
identity settles nothing. Ask instead: **who legitimately creates this row, and what value does that
creation write — a fixed default the guard can name, or a real one it cannot?** A fixed default
(`'onboarding'`) means creation can be guarded narrowly. A real value (`camera_move`) means it cannot
be guarded at all, and the create-vector becomes an accepted residual you must state rather than
discover. The failure modes are asymmetric and equally silent: copying too narrow leaves a hole (green
tests, quiet breach); copying too wide takes the product down (green guard test, quiet outage).

**When you write a guard, record *why* its verb scope is what it is — the rationale is the reusable
part, not the shape.** The `client_workspaces` INSERT gap was inherited precisely because
`story_studio`'s rationale was never written down, so three sessions read its shape and none could
see its reasoning (session history). A guard whose verb scope is unexplained is a trap armed for the
next person who admires it. Copy the *precondition*, never the shape: the sibling's narrow INSERT arm
is safe only because its table has a single staff-gated INSERT path writing the default —
`story_shots` fails that precondition, so even the narrow form doesn't transfer.

**Prove a guard in both directions before believing it.** The block AND the real path. Three
assertions, minimum: forged write → 42501; unguarded column → still writable; the legitimate
production write path → still succeeds. This generalises the sibling doc's *"keep the happy-path test
next to the guard tests"* — without the third assertion a guard test is green while generation is
broken for every user. Do it under a forged `request.jwt.claims` inside an always-rolled-back `DO`
block, with a terminal `RAISE EXCEPTION` so the rollback is structural rather than remembered.

**Known gaps left standing, stated plainly (status re-checked 2026-08-13):**

- **No committed regression test for `camera_move` — STILL OPEN.** Its guard was verified by a
  one-shot live probe, and `grep -rn camera_move __tests__/` still returns nothing. The rest of this
  bullet has closed: `__tests__/integration/rls-smoke.test.ts` now carries three `story_shots`
  describes (`:1260`, `:1496`, `:1987`), every one built on `asRole(role, userId, fn)` at
  `__tests__/integration/db.ts:51` — exactly the `set_config('request.jwt.claims', …)` +
  `SET LOCAL ROLE` + always-`ROLLBACK` dance this bullet asked for. The pattern landed;
  `camera_move` just was not the column it landed on. Until it is, a future `CREATE OR REPLACE`
  that drops the clause is caught by nothing.
- **`story_shots.motion_board_status` — CLOSED.**
  `supabase/migrations/20260720_extend_story_block_client_writes_motion_board_status.sql:74-77`
  added it (#364), keeping the family's deliberate BEFORE-UPDATE-only scope, with the both-ways
  guard test at `__tests__/integration/rls-smoke.test.ts:1496`.
- **CI is not a backstop — still true, for a different reason.** The legacy-filename gate is gone
  (PR #388) and the job really replays now; it still cannot catch an edit folded into an
  already-applied migration, because it replays files onto a fresh baseline and knows nothing about
  prod. See section 4.

## Related Issues

**Sibling learnings — the "Supabase's write surface is not what it looks like" family:**

- [`server-managed-column-guard-must-cover-every-write-verb.md`](server-managed-column-guard-must-cover-every-write-verb.md)
  — the direct precedent (#354/#356, `client_workspaces`). Read both: that one is why you must
  enumerate verbs; **this one is why you must not assume the answer is "all of them."** It carried the
  stale `20260623` claim this doc corrects; that has since been fixed there, and its Prevention
  section now records the fact that the shape was copied wrong in *both* directions.
- [`supabase-default-privileges-revoke-public-insufficient.md`](supabase-default-privileges-revoke-public-insufficient.md)
  — source of the `REVOKE … FROM PUBLIC, anon, authenticated` + `GRANT … TO service_role` footer that
  must be re-asserted on every `CREATE OR REPLACE`. *(auto memory [claude],
  `supabase-secdef-default-privileges`: assert the grant, not the policy.)*

**The trigger-not-grant pattern in this repo** — the house idiom for a server-managed column:

| Instance | Verb scope | Where |
|---|---|---|
| `prevent_self_update_is_staff` | BEFORE UPDATE | `supabase/baseline/0001_public_schema.sql:5707` (trigger; fn at :667) |
| `story_studio_block_client_writes` | **BEFORE UPDATE only** (user-client INSERT path) | `supabase/migrations-archive/20260612_create_story_studio_tables.sql` → `supabase/migrations-archive/20260623_extend_story_block_client_writes.sql` → `20260716_extend_story_block_client_writes_camera_move.sql` → `20260720_extend_story_block_client_writes_motion_board_status.sql` (#364) → `20260725_extend_story_block_client_writes_ri_detach.sql` (the `video_generation_id` FK carve-out) |
| `client_workspaces_block_client_writes` | BEFORE INSERT OR UPDATE (INSERT is the easier door) | `20260716_client_onboarding_status_block_writes.sql` |

**GitHub:**

- **#355** — added `camera_move` without the guard its own plan scoped in; review of this PR found
  both traps. Superseded by **#358**, which shipped the feature.
- **PR #356** — the `client_workspaces` guard whose `INSERT OR UPDATE` shape must *not* be copied
  here. **PR #354** — the no-op column `REVOKE` that preceded it. **Issue #357** — open; `owner_all`
  still lacks an `is_staff` predicate *(auto memory [claude],
  `client-workspaces-onboarding-gate-prod-reapply`)*.
- **#308** — the prod pg_dump baseline (`supabase/baseline/0001_public_schema.sql`) that made
  `20260623`'s applied-state checkable from the tree. Worth its weight: a committed prod dump is the
  cheapest defence against exactly the trap this doc is about.
- **Issue #315** — open; *reports* that the fresh-replay CI job and its REVOKE probe self-skip green.
  It is the standing reason none of this is CI-catchable *(auto memory [claude],
  `ci-fresh-replay-silent-pass`)*. The gate is a known-and-accepted condition, not a surprise: the
  workflow's own header has flagged it since the CI's first run.

**Deferred work this interacts with:** plan-doc Phase 4 (`submit-shot-render` reading `camera_move`,
`docs/plans/2026-07-08-001-feat-story-studio-camera-source-of-truth-plan.md:12`). Today a forged
`camera_move` degrades to an omitted camera line. Phase 4 makes it steer a paid render — **land the
guard before Phase 4, not with it.** It already is.
