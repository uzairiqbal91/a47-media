---
title: "Sibling documents a screen shows as peers can have opposite durability — two of four brand documents keep their history, two are overwritten in place"
date: 2026-09-09
category: architecture-decisions
module: "src/lib/ingest/store-visual-identity.ts, src/lib/clients/reonboarding.ts, src/lib/clients/reonboarding-undo.ts, src/lib/clients/lens-persistence.ts, src/lib/clients/editorial-guideline-rollback.ts, src/app/w/[workspaceId]/brand"
problem_type: architecture_pattern
component: service_object
severity: high
applies_when:
  - "a workspace surface presents several documents or panels as peers (tabs, cards, sections) on one screen"
  - "you are adding a bulk or batch operation — a picker, a rebuild, a reset, a re-ingest — that can touch any of those peer documents"
  - "a ticket or spec asserts a shared guarantee across all of them, such as 'nothing is destroyed' or 'old versions are kept and rollable-back'"
  - "one of the peers is written with a plain .update() onto a single row or JSONB column instead of an append-only version table"
  - "you are about to trust a cross-cutting promise without re-reading each peer's own persistence code"
tags:
  - "brand-kit"
  - "versioning"
  - "wholesale-write"
  - "snapshot-before-overwrite"
  - "workspace-reonboarding"
  - "false-symmetry"
  - "eng-562"
  - "eng-564"
related_components:
  - "brand_kits — one mutable row holding BOTH the Look and Sound peers"
  - "lens_versions — Voice, append-only with is_current / is_definitive"
  - "editorial_guideline_versions — Rules, append-only with a shipping rollback route"
  - "workspace_reonboardings.before_state — where the brand kit's only prior copy now lives"
---

# Sibling documents a screen shows as peers can have opposite durability — two of four brand documents keep their history, two are overwritten in place

## Context

`/w/[workspaceId]/brand` — Brand Setup — presents a client's brand as four peer documents:
Voice, Rules, Look, Sound. The peerhood is literal. One array,
`BRAND_SCREENS = ['voice', 'rules', 'look', 'sound']` (`src/lib/clients/brand-screen-param.ts:19`),
one metadata record giving each a title and lede (`BRAND_SECTION_META`,
`src/lib/clients/brand-setup-copy.ts:226-231`), one identical "Used by" chip shape for all four
(`BRAND_SECTION_USED_BY`, `src/lib/clients/brand-setup-copy.ts:210-215`), and one `SectionCard` per
entry in an undifferentiated grid. The component's own docblock states the intent: "Four cards, one
meter, no editors" (`src/components/workspace/brand/BrandSetupOverview.tsx:30`). Nothing in the
component, the copy, or the layout marks any one of the four as structurally different.

Underneath, they are not alike.

**Voice** lives in `lens_versions`. `insertLensVersion` clears every prior row's `is_current`
(`src/lib/clients/lens-persistence.ts:146-150`) and then inserts a new row with
`version_number = MAX + 1`, `is_current: true` (`src/lib/clients/lens-persistence.ts:176-187`).
Nothing is deleted. Even the in-place edit path is a new row: `saveMasterLens` hands three writes
to one Postgres function, `save_master_lens_version`, via `client.rpc(...)`
(`src/lib/clients/master-lens-saver.ts:209-216`).

**Rules** live in `editorial_guideline_versions` and additionally have a working rollback.
`rollbackToVersion` copies a prior payload *forward* into a new row, and says so:
"rolling back to a prior version produces a NEW row with `version_number = MAX + 1`. The source row
is NOT modified" (`src/lib/clients/editorial-guideline-rollback.ts:7-9`). It is wired to a real
route (`src/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/rollback/route.ts`).

**The brand kit is not versioned.** `storeVisualIdentityFromIngest` ends with an unconditional
overwrite:

```ts
await service
  .from('brand_kits')
  .update({ visual_identity: nextIdentity, updated_at: new Date().toISOString() })
  .eq('id', input.brandKitId)
```

(`src/lib/ingest/store-visual-identity.ts:112-115`.) There is no `brand_kit_versions` table — a
repo-wide grep across `supabase/` and `src/` returns nothing, and `CREATE TABLE public.brand_kits`
(`supabase/baseline/0001_public_schema.sql:1789-1800`) has no sibling versions table the way
`lens_versions` and `editorial_guideline_versions` do for their parents.

**And Sound is on that same un-versioned row.** It is easy to read this as three-safe-one-exposed;
it is two and two. Sound's settings are `brand_kits.cloned_voice_id` and `brand_kits.video_config`
— the same row, written the same way, with the same absence of history. Both write sites are plain
updates: `src/app/api/w/[workspaceId]/brand-kit/route.ts:381-391` and
`src/app/api/voices/[id]/link/route.ts:52-57`. `video_config` arrived by the same kind of
incremental migration as the Look columns (`supabase/migrations/20260718_add_brand_kit_video_config.sql`),
and `cloned_voices` (`supabase/baseline/0001_public_schema.sql:1989`) is a table of voice *clones*,
not a history of the client's choice among them.

So the four peers split evenly: Voice and Rules each own an append-only version table, while Look
and Sound are two column-groups on one mutable `brand_kits` row. The screen shows four equals; the
schema holds two documents and one row.

**Be precise about the scope of that overwrite.** This write replaces the `visual_identity` column,
not the whole row. An earlier claim in this repo's docs that brand-kit ingest "overwrites the whole
brand kit record" was checked against the code during a prior `ce-compound-refresh` and found
overstated — `auto-populate` writes only colours and guidelines fields (session history). The
durability gap is real; the blast radius is one column at a time. Overstating it is how the finding
gets dismissed by the next person who checks.

**The asymmetry was created deliberately, in one PR, and nothing recorded it.** (session history)
The Voice/Rules versioning was not inherited — it was built during the Brand Setup redesign
(ENG-481, PR #786, 2026-09-02/03), which added the master-lens draft gate, the
`save_master_lens_version` Postgres function, and a companion migration to carry the definitive
flag across promotions. In that same PR, Look's logo, colours, fonts and reference images were left
on plain in-place writes; the only durability work there was teaching two separate asset-deletion
routes, by hand, to clean up visual-identity data — because no version table absorbs the change.
A few days later PR #789 fixed a *different* destructive wholesale write on this same table
(a stale `video_config` copy reverting a just-set voice) and chose the narrow fix — give the
contested field its own owner — rather than making the table append-only. Twice, the chosen
pattern for `brand_kits` was "avoid the collision", not "keep the history".

So by the time ENG-562 specified a "Changed direction" action offering Voice, Rules, Look and Sound
as equivalent tick boxes, and promised *"Nothing is destroyed. Old versions are kept and
rollable-back"*, that promise was true of two peers and false of the other two — and nothing on the
screen or in the schema said which was which. The feature shipped rebuilding three of them and
leaving Sound alone, so only Look had to be protected; had Sound been in scope, it needed the same
snapshot for the same reason.

## Guidance

**Do not infer a durability convention from the neighbouring tables in a UI's data model.**
That a page presents N records as peers is evidence about the *page*, not about what happens to
each record when it is replaced. Reading `lens_versions` and `editorial_guideline_versions` and
generalising to "this repo versions brand documents" is a reasonable inference — and wrong.

The tell that should override the UI-level inference is a plain `.update()` on a content-bearing
column with no corresponding `_versions` table and no `is_current` discriminator anywhere near it.
That is exactly what `store-visual-identity.ts:112-115` has, and exactly what
`lens-persistence.ts` and `editorial-guideline-rollback.ts` do not.

**Before building anything that replaces stored content — a regenerate button, a rebuild-from-source
action, a re-ingest, a reset-to-defaults — verify the durability of every artifact it touches
individually.** Do not verify one and extend the conclusion to its siblings, even siblings the UI
treats identically. A green result on two of four artifacts is not evidence about the other two.

**When you find the asymmetry, the fix is usually not to add a versions table to match.** That is
often a disproportionate migration for a field that has only ever needed "keep the last one". The
cheaper, correct fix is a point-in-time snapshot taken by the *feature that is about to destroy the
data*, not by the storage layer. `snapshotBefore` (`src/lib/clients/reonboarding.ts:138-182`) reads
the **entire** `brand_kits` row — `.select('*')`, not an enumerated column list — into
`workspace_reonboardings.before_state.look` before the re-ingest starts. The comment gives the
reason:

> The WHOLE row, not the fields this function happens to know about. `visual_identity` has grown
> four times (watermark, colour overrides, asset sources, fonts) and a snapshot that enumerates
> columns loses whichever one was added last — silently, and only discovered by someone trying to
> roll back to it.

(`src/lib/clients/reonboarding.ts:169-172`.) Selecting `*` is the generalizable move: an
enumerated-column snapshot is a second place that must be kept in sync with every future migration
onto that table, and the history here — four separate migrations adding to this one area
(`20260715_brand_kit_visual_identity.sql`, `20260723_brand_kits_watermark.sql`,
`20260731_brand_kit_fonts.sql`, `20260803_brand_kit_color_overrides.sql`) — is the argument that
such a list will drift.

**Keep the restore narrower than the snapshot.** `undoLook`
(`src/lib/clients/reonboarding-undo.ts:368-427`) does not replay the captured row wholesale. It
restores a fixed allowlist of *content* columns (`visual_identity`, `colors`, `color_overrides`,
`logo_placement`, `templates`, `guidelines`, `avatar_url`, `watermark` —
`src/lib/clients/reonboarding-undo.ts`), excluding identity and ownership columns so a
restore cannot silently re-point who owns the row. `video_config` was on the list until ENG-1332:
a direction change never writes it, and it holds the stock narrator, so restoring it could only
undo a narrator chosen afterwards.

**And be honest that the gap is bounded, not closed.** The staleness check guarding every other
part of that undo says so outright: "The brand kit has no version to compare against — it is
overwritten in place, which is why the snapshot exists at all. There is nothing here that could
tell a later re-read from this one" (`src/lib/clients/reonboarding-undo.ts:200-202`). Voice and
Rules can refuse an undo that would discard newer work. Look cannot.

## Why This Matters

**The destructive `.update()` is not a bug.** In its original context — a brand kit's *first*
ingest, onboarding a new client — there is nothing yet to destroy, and overwrite-in-place is the
correct and simplest implementation. The defect exists only in a second context nobody had built
when that function was written: re-running the same ingest against a workspace that is already
live, with real content already generated against the old palette, logo and typography.

No unit test on `storeVisualIdentityFromIngest` would catch this, because the function behaves
correctly in every case its own tests would construct. It surfaces only when a *different* feature
promises a stronger guarantee than the dependency actually gives.

That combination — a correct function whose correctness is context-dependent, reused by a caller
that assumes more than it offers — is the shape that unit tests, type checkers and review of the
new code all miss, because none of them re-examine whether an existing, working function's contract
still holds under a caller nobody had written before.

What caught it was checking the promise against the tree before shipping the feature that made the
promise: reading `store-visual-identity.ts`, `lens-persistence.ts` and
`editorial-guideline-rollback.ts` side by side and noticing that two use `.insert()` with a version
marker and one uses `.update()` with none.

## When to Apply

Apply this whenever a task is shaped like "add a rebuild / regenerate / reset / re-ingest / change
direction / start over" for any entity here — especially one presented as one of several peer
sections on a settings-style page. Brand Setup's Voice/Rules/Look/Sound is the known instance; the
same shape could recur for onboarding steps, agent config sections, or any multi-tab settings
surface.

Before writing the server action:

1. Identify every table the action will overwrite, not just the one the ticket names.
2. For each, check for a `_versions` sibling table, and whether writes are `.insert()` (with
   `is_current` / `version_number` nearby) or `.update()`.
3. Treat a plain `.update()` on a content column with no versions table as a hard stop, not a
   detail to note later. That artifact needs a snapshot-and-restore path before the destructive
   write runs, captured by the **caller** — the storage layer offers no protection of its own.
4. Snapshot with `select('*')`, not a column list, on any table whose columns have grown
   incrementally.
5. If you build a restore, keep its writable set narrower than the snapshot's read — content, never
   identity or ownership — and say plainly in any staleness check that an un-versioned artifact
   cannot detect "did someone change this since" the way a versioned one can.

## Examples

- **ENG-562 / ENG-563, PR #852** — "change a live client's direction without losing their work."
  Added `workspace_reonboardings` with `before_state jsonb NOT NULL DEFAULT '{}'::jsonb`
  (`supabase/migrations/20260909_01_reonboarding_and_content_versions.sql`) and
  `applyReonboarding` / `snapshotBefore` (`src/lib/clients/reonboarding.ts`). The migration names
  the asymmetry in its own header comment: "For voice and rules that promise is already kept by
  `lens_versions` and `editorial_guideline_versions` … The BRAND KIT is different … The snapshot
  taken here IS the old brand kit's only copy."

- **ENG-564, PR #854** — "undo a direction change, whole, in one action." Voice and Rules are undone
  by writing the captured *version* forward again through the same append-only mechanisms
  (`saveMasterLens` for voice, `rollbackToVersion` for rules) — never a delete, never a revival of
  the old row. Look is undone by writing the captured *document* back onto the one row that has
  ever existed for it, because that row is the only copy of the prior state anywhere.

Both PRs are merged and reachable from `main`. This document verifies the code paths as they stand
in the current tree; it does not re-verify runtime behavior.

## Related

- [A wholesale-written JSONB column with two writers must give the contested field its own owner](../logic-errors/a-stale-copy-of-a-wholesale-written-jsonb-column-reverts-the-field-another-control-just-set.md)
  — same table, second independent class of destructive wholesale-write bug. Different cause (two
  panels racing a stale in-session copy of `video_config`) and different fix (per-field request
  ownership, PR #789). Together they make the case that `brand_kits` is the repo's soft spot.
- [A read site is not a live caller](../conventions/a-read-site-is-not-a-live-caller.md) —
  independently traced and quoted this same write as the live, sole path for
  `brand_kits.visual_identity`.
- [Master Lens definitive flag reads stale json_payload, not column](../ui-bugs/master-lens-definitive-flag-reads-stale-json-payload-not-column.md)
  — background on `lens_versions.is_definitive`, the durable sibling this doc contrasts against.
- [Editorial guideline version history select strips undefined url](../logic-errors/editorial-guideline-version-history-select-strip-undefined-url-2026-05-12.md)
  — background on the other versioned peer's own history surface.
- `CONCEPTS.md` — the **Brand kit** and **Visual identity** entries already record, from the ingest
  angle, that the brand kit carries no approval step or confirmation marker and "cannot tell a
  human's correction from a stale inference." This doc is the durability half of the same gap.
