---
title: "A server-managed column guard has three transitions, not two: probes that only cross the NULL boundary cannot detect a guard that only polices it"
date: 2026-08-06
category: security-issues
module: lens-versions-client-confirmation-guard
problem_type: security_issue
component: database
severity: high
symptoms:
  - "A guard weakened by AND-ing each disjunct with `(NEW.col IS NULL OR OLD.col IS NULL)` passed all 40 pre-existing integration probes for the five R35 client-confirmation columns on `lens_versions`"
  - "The weakened guard still refused NULL -> value (forgery) and value -> NULL (erasure), so both existing probe pairs per column stayed green"
  - "value -> DIFFERENT value (in-place tampering, e.g. rewriting a recorded client contact's name to someone else's) was left unguarded and unexercised by any of the 40 probes"
  - "The tampered write leaves a record that still reads as legitimate — nothing about the row says it was altered"
  - "No error, no red test, no ops alert. The suite was green because the shipped guard was correct, not because the probes could tell the difference"
root_cause: missing_validation
resolution_type: test_fix
related_components:
  - database
  - testing_framework
  - "supabase/migrations/20260806_lens_client_confirmation_columns.sql"
  - "__tests__/integration/lens-definitive-guard.test.ts"
tags:
  - mutation-testing
  - postgres-trigger
  - server-managed-column
  - guard-coverage
  - audit-forgery
  - state-transitions
  - lens-versions
---

# A server-managed column guard has three transitions, not two

## Problem

`lens_versions` carries a blanket table grant to `anon` and `authenticated`
(`supabase/baseline/0001_public_schema.sql:9467-9468`), and its UPDATE policy has a `USING` clause
with **no `WITH CHECK`**:

```sql
-- supabase/baseline/0001_public_schema.sql:8022-8024
CREATE POLICY lens_versions_update_own ON public.lens_versions FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.lenses
  WHERE ((lenses.id = lens_versions.lens_id) AND (lenses.publisher_id = auth.uid())))));
```

The predicate is pure ownership and it is row-level, so it says nothing about *which columns* a
token-bearing owner may write. On this table, **every column is client-writable unless a trigger
names it** — the point the U1 migration's header makes at length
(`supabase/migrations/20260805_lens_definitive_guard_and_uniqueness.sql:66-78`).

R35 (U9b) adds five columns that record a client's sign-off on a Master Lens version:
`client_confirmed_at`, `client_confirmed_by_name`, `client_confirmation_recorded_by`,
`client_confirmation_recorded_by_name`, `client_confirmation_note`
(`supabase/migrations/20260806_lens_client_confirmation_columns.sql:125-140`). All five are
server-stamped attribution. An unguarded `client_confirmed_by_name` is a field any signed-in owner
can write to claim their client signed off; `client_confirmation_recorded_by` is the same forgery in
audit form. So the migration extends the existing trigger
`public.lens_versions_block_client_definitive_writes` to cover them, with an INSERT arm and an
UPDATE arm (`:206-214` and `:232-240`).

The arms were then probed against a **real Postgres**, not a mock — for the reasons the test file's
own header gives (`__tests__/integration/lens-definitive-guard.test.ts:4-22`): a mocked `.rpc()`
returns whatever the test author wrote down and cannot tell you whether a trigger fires. Every
refusal assertion is paired with a **reachability** assertion, because `SET LOCAL ROLE authenticated`
re-enables RLS and a BEFORE trigger never fires on a row RLS filtered out — so a probe forging a
write against a row it cannot see would report a *missing* guard as working. That pairing is what
`forge()` exists for (`:148-165`): it runs an unguarded write first on the same row as the same
actor, and the test asserts `attempt.reachable === 1` before it asserts the 42501.

Two transitions were covered per column — ten probes across the UPDATE arm, plus five on INSERT:

1. `NULL -> value` — forgery (`:706`)
2. `value -> NULL` — erasure (`:721`)

Plus an INSERT probe per column (`:787`) and a `service_role` counter-probe proving the legitimate
writer is unaffected (`:807-826`). **40 probes, all green.** The guard had also been mutation-tested.

**The defect: that suite cannot distinguish a correct guard from one that polices only NULL
transitions.** An adversarial reviewer weakened each disjunct of the UPDATE arm by AND-ing it with a
NULL-boundary test:

```sql
-- the weakening. Refuses both TESTED transitions. Leaves the third wide open.
NEW.client_confirmed_by_name IS DISTINCT FROM OLD.client_confirmed_by_name
  AND (NEW.client_confirmed_by_name IS NULL OR OLD.client_confirmed_by_name IS NULL)
```

Under that weakening, as an ordinary token-bearing owner over PostgREST:

```sql
UPDATE lens_versions SET client_confirmed_by_name = 'The CEO of ClientCo' WHERE id = '<own row>';
-- succeeds
```

All 40 probes stayed green.

## Symptoms

There is no error and no red test. That is the whole failure mode.

- A guard weakened so that `value -> DIFFERENT value` is permitted passes a 40-probe suite that was
  written specifically to prove those columns server-managed, against a real database, with a real
  `authenticated` role, with every refusal reachability-paired.
- The exploit it leaves open is the *worst* of the three transitions, not the least: overwriting a
  recorded client's name in place is forgery in its purest form — the altered record still reads as
  legitimate, and nothing about it says it was changed. Forgery from NULL creates a record that at
  least did not exist before; erasure to NULL leaves a visible absence. In-place tampering leaves a
  well-formed, plausible, wrong record.
- "Mutation-tested" was true and did not help. The mutations on record for this guard were wholesale
  removals — relocating an arm to dead code, deleting one outright — which any probe of any
  transition catches. None was a *partial weakening* that left one transition open, so none tested
  whether the suite could discriminate between transitions at all.

## What Didn't Work

**Two transitions felt like both directions.** The migration header says so in as many words —
"UPDATE pins BOTH directions with `IS DISTINCT FROM`. Writing a confirmation is forgery; CLEARING
one is erasure of a record someone relies on"
(`supabase/migrations/20260806_lens_client_confirmation_columns.sql:68-70`). That reasoning is
correct about the *guard* and it is what made the probe suite feel complete: write and clear read as
a symmetric pair, so a suite covering both reads as exhaustive. It is not. "Both directions" is a
claim about a boundary; the state space is not a boundary, it is a set of ordered pairs, and
`(non-null, different non-null)` sits in neither direction.

**The two probe generations covered complementary halves, and each looked complete from inside its
own framing.** U1's probes on this same trigger do include genuine `value -> different value`
tampers — retype a version (`__tests__/integration/lens-definitive-guard.test.ts:307`,
`lens_versions.lens_type`, `NOT NULL`) and move a version between lenses (`:370`,
`lens_versions.lens_id`, `NOT NULL`). For a column that always holds a value, replacement is the
only transition there is, so probing it *is* complete coverage.

The revealing case is `is_definitive`, which is **nullable** (`boolean DEFAULT false`, no `NOT NULL`
— `supabase/baseline/0001_public_schema.sql:2624`). Its probes are `false -> true` (`:173`) and
`true -> false` (`:256`). There is no `NULL -> true` and no `true -> NULL` probe for it anywhere in
the file. So U1 covered replacement and never crossed the NULL boundary; R35 crossed the NULL
boundary and never covered replacement. **Neither generation covered all three, and the two gaps are
exact complements.**

That is the more useful diagnosis, because it rules out the comfortable explanation. This was not
one careless extension inheriting a good pattern badly — both suites were written carefully, by the
same hand, days apart, and each is complete under its own implicit model of what can vary. The
non-nullable columns taught "a guarded value can be swapped"; the nullable ones taught "a guarded
value can appear or vanish". Whichever framing you arrive with, the suite you write from it looks
exhaustive, and the case it omits is not visible from inside it.

The transferable warning is therefore not "don't regress the pattern" but something stronger:
**a probe suite inherited from columns of one nullability is not a template for columns of
another** — and neither of the two natural framings, on its own, produces the full set.

**The shipped guard was right the whole time.** `IS DISTINCT FROM` already covers all three
transitions — this was never a live hole in production SQL. That is precisely why it went unnoticed:
the probes passed because the guard was correct, not because the probes could tell. A test suite
that is green for the wrong reason is indistinguishable from one that is green for the right reason
until something changes the code under it. The next person to "simplify" this arm — or to write the
next one from scratch on a different table — would have had 40 green probes telling them they were
fine.

**Earlier, weaker checks in the same PR had already failed the same way.** Before these probes
existed, the R35 arms were checked only by regexes over the `.sql` file. Review defeated that by
relocating either new arm to dead code after `RETURN NEW;` — every file-scanning assertion stayed
green (the test file records this at `:660-677`). A text match cannot tell a guarded column from a
commented-out one. Replacing the regexes with real-Postgres probes was the right move and was still
not sufficient, which is the shape of this whole entry: each fix was a real improvement that stopped
one class short.

## Solution

A third probe per column, covering `value -> different value`, driven off a `TAMPERED` map of
distinct non-null literals chosen per column type
(`__tests__/integration/lens-definitive-guard.test.ts:687-694`):

```ts
/** A DIFFERENT non-null literal, for the value -> value tampering probe. */
const TAMPERED: Record<string, string> = {
  client_confirmed_at: `now() + interval '1 day'`,
  client_confirmed_by_name: `'The CEO of ClientCo'`,
  client_confirmation_recorded_by: `gen_random_uuid()`,
  client_confirmation_recorded_by_name: `'Someone Else Entirely'`,
  client_confirmation_note: `'tampered note'`,
}
```

It is a second map deliberately, distinct from the `VALUE` map the forgery and INSERT probes use
(`:697-703`). The constraint that matters is not which map it differs from but that **each tamper
literal must differ from what the fixture actually seeded** (`:763-769`, its own hardcoded
`'Real Contact'` / `'Real Recorder'` / `'real note'` / `now()` / the owner's id). Seed and tamper
with the same value and the probe becomes a `value -> SAME value` write, which `IS DISTINCT FROM`
correctly permits — a no-op update is not tampering — so the probe would go red against a correct
guard. Keeping the tamper literals in their own named map is what makes that constraint checkable at
a glance instead of by cross-reading two code blocks.

The probe itself (`:752-785`) seeds a real confirmation first, then forges the overwrite:

```ts
it(`refuses an owner OVERWRITING an existing ${col} with a different value`, async () => {
  // …seed all five columns with real values via asAdmin…
  const attempt = await forge(
    f.ownerId,
    `UPDATE lens_versions SET ${col} = ${TAMPERED[col]} WHERE id = $1`,
    [f.versionId],
    `UPDATE lens_versions SET json_payload = '{"probe": 1}'::jsonb WHERE id = $1`,
    [f.versionId],
  )

  expect(attempt.reachable).toBe(1)
  expect(attempt.code).toBe('42501')
})
```

Two details in the fixture are load-bearing:

**The seed runs through `asAdmin`, and it works because of the guard's own escape hatch.** The
UPDATE arm refuses *every* non-service write to these columns, so the fixture cannot seed a
confirmation as the owner. `asAdmin` is a claim-less superuser connection, so `auth.role()` is NULL
and the guard's outer condition — `auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS
NOT NULL` (`supabase/migrations/20260806_lens_client_confirmation_columns.sql:175`) — skips the body
entirely. The ops escape hatch that keeps hand-run migrations working is what makes this probe
constructible at all.

**The reachability half is the same `json_payload` write as everywhere else**, and it still matters
here more than in the forgery probes: the seeded row has been touched by an admin connection, so
"can this actor still reach this row as `authenticated`" is a live question, not a formality. Note
also that `asRole` always `ROLLBACK`s, on success as well as failure
(`__tests__/integration/db.ts:65-70`) — so a post-hoc re-read of the row would return the seeded
value whether or not the guard fired. The raised 42501 is the assertion; there is no state to
inspect afterwards.

**Counts.** The file now holds **45 probes** (29 literal `it` blocks, four of which sit inside a
`for` loop over the five columns). The 40-probe state was the *within-review* state — the R35 block
and its tamper probes landed in the same commit, so no commit in history holds 40; the predecessor
holds 22, before any R35 probe existed. Under the exact NULL-boundary weakening above, **exactly the
5 tamper probes fail: 5 failed / 40 passed.** No other probe moves — the WRITING and CLEARING probes
still cross the boundary the weakened guard still polices, and the INSERT arm is untouched by the
mutation. (Re-run during review of this writeup: 45/45 clean, 5 failed / 40 passed under the
weakening, migration restored.)

Shipped in **PR #517** (merge commit `2f1cce06`); the probes were added by the review-fix commit on
that PR, which also records the mutation matrix in its message.

## Why This Works

A server-managed column has three transitions under UPDATE, and they are not two directions plus a
rounding error:

| Transition | What it is | Crosses NULL? | Caught by the weakened guard? |
|---|---|---|---|
| `NULL -> value` | Forgery — claim a sign-off that never happened | yes | yes |
| `value -> NULL` | Erasure — delete a record someone relies on | yes | yes |
| `value -> value'` | **Tampering — rewrite the record in place** | **no** | **no** |
| `value -> value` | No-op | no | n/a — correctly permitted |

`IS DISTINCT FROM` covers rows 1-3 and permits row 4, which is exactly right, and it is why the
shipped guard needed no change. The bug was in the *evidence*, not the SQL.

The reason the gap is invisible to a two-transition suite is structural, not a matter of diligence:
**both tested transitions are defined by the NULL boundary, so they can only ever exercise
predicates that mention NULL.** A guard that reduces to "did this write cross the NULL boundary?"
satisfies both. There is no ingenuity available inside those two cases that would separate it from a
guard that asks "did this value change at all?" — the discriminating input simply is not in the
suite. Adding a third case is not defence in depth; it is the only input that distinguishes the two
predicates.

The severity ordering is also inverted from the intuition that produced the gap. The two tested
transitions are the ones that leave visible traces — a record appearing where there was none, or
disappearing where there was one. The untested one leaves a record that is well-formed, plausible,
version-bound, and wrong. If you are going to cover only two of the three, these are the wrong two.

## Prevention

**The rule, transferably: when you write probes for a server-managed column guard, enumerate the
transitions, not the directions.** For a nullable column that is three under UPDATE (`NULL->value`,
`value->NULL`, `value->value'`) plus the INSERT arm. For a boolean or an enum with a server default,
the analogue is every ordered pair of distinct values the column can hold, not just the ones that
differ from the default. The `TAMPERED`-map shape here generalises: one literal per column for the
"set it" probe, a *different* literal per column for the "rewrite it" probe.

**When extending a guard to columns of a different nullability, re-derive the transition set — do
not copy the neighbouring probes.** The check is mechanical and takes a minute: for each column the
guard names, list the ordered pairs of distinct values it can hold, and confirm a probe exists for
each. A column that always holds a value has one transition (replacement). A nullable one has three.
Run that inventory across the *whole* guard, not just the columns you are adding — this file's own
`is_definitive` probes cover `false -> true` and `true -> false` and never touch NULL, on a column
that is nullable, so the audit finds a real remaining gap the moment you apply it.

**"Mutation-tested" is not "complete".** A mutation probe only catches the mutations you think to
try, and the ones you think to try are drawn from the same mental model that wrote the tests. Every
mutation attempted against this guard before review crossed the NULL boundary, because the tests
were about the NULL boundary, because the design rationale was written in terms of two directions.
The check that breaks the loop is to ask what the *weakest* guard is that would still pass the whole
suite, and then write it down as SQL — not to ask whether the guard you have is correct.

**These probes were already good by this repo's standards and were still incomplete.** Real
database, real `authenticated` role, refusal paired with reachability, legitimate-writer
counter-probe, and a regression probe that U1's own arms still refuse after the
`CREATE OR REPLACE` (`:828-843`). Every one of those is a lesson learned from a prior incident in
this family, and none of them addresses coverage of the state space. Rigour about *how* you assert
does not substitute for enumerating *what* you assert about.

**Keep the counter-probes when you add the third transition.** `lets service_role write the
confirmation` (`:807-826`) issues the exact UPDATE `recordClientConfirmation` issues. It is the only
thing in the suite that catches the specific over-correction of dropping the guard's outer
`auth.role()` exemption — refuse *everyone*, service identity included. That mutation passes all 20
refusal probes (15 UPDATE + 5 INSERT) while taking the feature down, because every refusal probe
asks only whether a client write is rejected and none of them asks whether the legitimate writer
still works.

Note which over-correction this is *not*. A blanket "clients may not UPDATE this table" is already
caught, twice: `forge()` runs its reachability write outside the try/catch (`:156`), so a blanket
block makes `expect(attempt.reachable).toBe(1)` fail on all 15 UPDATE probes, and the standalone
`leaves an unguarded column writable — the guard is not a blanket block` (`:205`) catches it again.
The reachability pairing is load-bearing for more than false negatives. The refusals and the
permissions are one suite.

**One incidental fact worth knowing before you write a tamper literal for an FK column.**
`client_confirmation_recorded_by` has a foreign key to `auth.users`
(`supabase/migrations/20260806_lens_client_confirmation_columns.sql:148-154`) and its tamper literal
is `gen_random_uuid()` — an id that does not exist. The probe still asserts `42501`, not `23503`,
because a `BEFORE ROW` trigger runs ahead of the referential-integrity triggers that enforce the FK.
That ordering is what lets the probe use a throwaway UUID instead of seeding a second user; if it
inverted, the probe would go red on the error code rather than silently pass.

## Related Issues

- [`server-managed-column-guard-must-cover-every-write-verb.md`](server-managed-column-guard-must-cover-every-write-verb.md)
  — **the direct sibling, and the distinction is worth holding precisely.** That doc says *cover
  every write VERB* (a `BEFORE UPDATE` trigger left INSERT wide open on `client_workspaces`). This
  one says *cover every TRANSITION within a verb*. Verb coverage was already correct here — the
  trigger is `BEFORE INSERT OR UPDATE` and the test file asserts the `tgtype` bits directly
  (`:628-656`) — and the gap was one level down, inside the UPDATE arm. That doc also carries the
  canonical inventory of this trigger family and its per-instance verb scope; both lens guards were
  added to it on 2026-08-06, and it links back here as the fourth axis.
- [`../database-issues/before-update-guard-rejected-its-own-fk-on-delete-set-null.md`](../database-issues/before-update-guard-rejected-its-own-fk-on-delete-set-null.md)
  — the third axis of the same family: within a verb there are multiple *causes* of a write, and
  `IS DISTINCT FROM OLD` cannot tell a client's UPDATE from Postgres's own `ON DELETE SET NULL`
  referential action. Read alongside this entry: that one is about a guard being too broad within a
  transition, this one about a probe suite being too narrow across transitions.
- [`../database-issues/supabase-before-update-guard-verification-set-role-false-negative.md`](../database-issues/supabase-before-update-guard-verification-set-role-false-negative.md)
  — why every refusal in `lens-definitive-guard.test.ts` is reachability-paired. The
  `forge()` helper is that doc's rule in code.
- [`story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap.md`](story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap.md)
  — the counter-example on verb scope: the same shape copied between two tables was wrong both
  times, too narrow on one and an outage on the other. Re-derive scope per table; the same applies
  to transition coverage per column type.

**Code:**

- `__tests__/integration/lens-definitive-guard.test.ts` — the probes. Header at `:4-36` for why real
  Postgres and why reachability pairing; `forge()` at `:148-165`; the R35 block at `:678-861`;
  `TAMPERED` at `:687-694`; the three UPDATE transitions at `:706`, `:721`, `:752`.
- `supabase/migrations/20260806_lens_client_confirmation_columns.sql` — the guard. INSERT arm
  (`IS NOT NULL`) at `:206-214`, UPDATE arm (`IS DISTINCT FROM`) at `:232-240`, and the header's
  account of why the two arms differ at `:61-70`. **Hand-run migration — apply BEFORE the code
  deploy** (`:1-28`), and verify by reading production's catalog rather than trusting the apply
  (`:268-289`).
- `supabase/migrations/20260805_lens_definitive_guard_and_uniqueness.sql:60-110` — U1, which
  established this guard and documents the blanket-grant / no-`WITH CHECK` exposure that makes a
  trigger the only available control on these tables.

**GitHub:** PR #517 (U9b — onboarding completion ceremony). The tamper probes landed in that PR's
review-fix commit, whose message records the full mutation matrix: guard-arm relocation fails the
positional tests, the NULL-boundary weakening fails the 5 tamper probes, each mutation restored
afterwards.
