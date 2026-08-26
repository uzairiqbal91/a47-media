# Prepared (NOT auto-applicable) SQL

Files here are **staged cutover scripts, not migrations**. They must never be
picked up by any replay tooling — CI's fresh replay and the integration
harness both apply `supabase/migrations/*.sql` wholesale, and a timestamped
copy of a file like `PREPARED_set_workspace_id_not_null.sql` would be
*applied* on every fresh build, enforcing NOT NULL constraints production has
not enforced yet.

The operator hand-runs a prepared file in the Supabase SQL Editor when its
gate is met, then renames it INTO `supabase/migrations/` under a timestamped
name with an `APPLIED TO PROD <date>` header — once applied it is a
post-baseline delta, and the replay tooling must apply it too or the test
schemas silently diverge from prod (nullable where prod enforces NOT NULL).
It moves to `supabase/migrations-archive/` only when a later baseline
recapture absorbs it.

Both ENG-421 table scripts are additionally executed against real Postgres by
`__tests__/integration/onboarding-run-tables.test.ts`, so a syntax error or a
constraint that does not do what its comment claims fails in CI rather than in
the operator's SQL Editor.

> **ENG-421 deploy order — apply all three BEFORE the code reaches production.**
> The board reads `onboarding_chain_runs` and `guideline_regen_runs` on every
> poll. A missing table makes those reads throw, which the board renders as
> `unknown` rows — honest, but `unknown` never counts as complete, so the
> receipt cannot appear and no client can go live. `decline_reason` degrades
> gracefully (the route falls back to a select without it and logs a pointer to
> this file), but the other two do not, and cannot: a board that invented a
> state for a table it could not read would be exactly the dishonesty the board
> exists to remove.

**This file is the only record of which prepared scripts have been hand-run
against prod.** Both tables below must therefore stay complete: every file in
this directory appears in the first, and every file that has left it appears
in the second. A missing row reads as "not applied", which is exactly the
ambiguity this file exists to prevent.

## Still staged — nothing here has been applied

| File | Gate |
|---|---|
| `PREPARED_set_workspace_id_not_null.sql` | `GET /api/workspaces/cutover-status` shows zero NULL `client_workspace_id` rows on every table — see `docs/WORKSPACE-MODEL.md` ("Cutover Gate") |
| `PREPARED_20260720_migrate_brand_kits_to_workspaces.sql` | #344 Stage 2. One-way DATA movement, not schema. Run by hand, once, in the order its own header sets out |
| `PREPARED_20260824_remap_freetext_jurisdictions.sql` | ENG-404 U4 step 5. Its one known case (Daman Markets → `AE-CMA`) was done on 2026-08-24; kept as a STANDING CENSUS tool — step 1 alone answers "does any regulated workspace point at a jurisdiction with no approved rulebook?" |
| `PREPARED_20260824_rulebook_AE-FSRA.sql` | ENG-404 U5, UAE / ADGM. Carries two NEEDS-LEGAL gaps, so it is not approvable as drafted |
| `PREPARED_20260825_rulebook_SA-CMA.sql` | ENG-404 U5 / KD24, Saudi Arabia · Capital Market Authority. Drafted; pending prod application AND Andre's approval |
| `PREPARED_20260825_rulebook_SA-SAMA.sql` | ENG-404 U5 / KD24, Saudi Arabia · Saudi Central Bank. Drafted; pending prod application AND Andre's approval |
| `PREPARED_20260826_onboarding_chain_runs.sql` | ENG-421 U2. The onboarding chain's run rows — the states the build board cannot derive from outcome tables (`working`, `failed`, `needs_input`). Apply before the build board (U6) ships |
| `PREPARED_20260826_guideline_regen_runs.sql` | ENG-421 U3. Rulebook-regeneration runs + `rerun_requested`, which is what collapses a burst of lens saves into one trailing rebuild. Apply with the U2 table, before Phase A reaches production |
| `PREPARED_20260826_brand_research_decline_reason.sql` | ENG-421 U11 (R17). One column on `brand_research_runs`: why a completed refresh changed nothing. Without it an idle tile and a broken one are the same row. Apply with the two tables above |

`SG-MAS` is **blocked, not staged**: mas.gov.sg served a maintenance page on
every URL and Singapore Statutes Online 403s automated fetches, and drafting a
rulebook from secondary summaries was refused (KD24).

## Applied and graduated into `supabase/migrations/`

_ENG-404, applied to prod 2026-08-24:_

- `PREPARED_20260824_client_workspaces_languages_website.sql` → `migrations/20260824_01_client_workspaces_languages_website.sql` — language menu + website, both added to the write guard. Backfill: 9 `en`→`{en}`, 1 `ms`→`{ms,en}`, 30 null-language rows left null, 3 websites filled, 0 conflicting.
- `PREPARED_20260824_compliance_ruleset_release_state.sql` → `migrations/20260824_02_compliance_ruleset_release_state.sql` — rulebook release state. Every existing row lands unapproved, so the jurisdiction dropdown starts empty.
- `PREPARED_20260824_writer_input_records.sql` → `migrations/20260824_03_writer_input_records.sql` — writer-inputs records table; service-role writes, creator/staff read.
- `PREPARED_20260824_rulebook_AE-DFSA.sql` → `migrations/20260824_04_rulebook_AE-DFSA.sql` — DFSA rulebook v2, superseding the 2026-06-19 placeholder. **Approved 2026-08-24**; carries 2 required disclaimers.
- `PREPARED_20260824_rulebook_AE-CMA.sql` → `migrations/20260824_05_rulebook_AE-CMA.sql` — UAE MAINLAND rulebook, 15 rules; the regime the one broken regulated client answers to. **Approved 2026-08-24**, and Daman Markets remapped onto it. Partial: 0 disclaimers, three NEEDS-LEGAL notes.

_ENG-404, applied to prod 2026-08-25:_

- `migrations/20260825_lens_review_runs.sql` — U12's `lens_review_runs` + `lens_review_findings`, the one-running-per-lens unique index, and the retention window.
- `migrations/20260825_save_master_lens_carries_constraints.sql` — U13 / KD19. `save_master_lens_version` now carries ALL FIFTEEN writer-constraint columns onto the new version, not just `writer_target_article_words`. Body verified against ENG-388's recorded md5 before applying; the deployed body now hashes to `cfa9963129057f404585e4460a04e702`, grants re-verified `authenticated=f, anon=f, service_role=t`.
- `migrations/20260825_restore_daman_writer_constraints.sql` — the data repair for the bug above: Daman Markets' constraints, dropped by a lens edit on 2026-08-24 09:15 UTC, restored.
- `migrations/20260825_rulebook_MY-SC.sql` — Malaysia · Securities Commission. Applied **and approved by Andre Teow** the same day; live in the operator dropdown.
- `migrations/20260825_rulebook_MY-BNM.sql` — Malaysia · Bank Negara Malaysia. Applied **and approved by Andre Teow** the same day. 1 ruleset, 1 required disclaimer, 16 prohibited phrases.

Every rulebook file's INSERT writes `is_approved = false` even where the regime
is now approved. That is deliberate: a replay must never silently re-approve a
regime. Approval is the separate UPDATE at the foot of each file, and applying
a rulebook is not approving it (KD10, KD15).

_Earlier:_

- `PREPARED_20260720_drop_figma_template_tables.sql` → `migrations/20260720_drop_figma_template_tables.sql`, hand-run on prod 2026-07-20 after the plan-2026-07-20-003 retirement deployed.
- `PREPARED_20260721_workspace_automations.sql` (relax `automations.format_spec_id` NOT NULL for the agent-driven engine) → `migrations/20260721_workspace_automations.sql`, applied to prod 2026-07-21 during the PR #416 review.
