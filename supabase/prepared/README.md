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

**This file is the only record of which prepared scripts have been hand-run
against prod.** Both tables below must therefore stay complete: every file in
this directory appears in the first, and every file that has left it appears
in the second. A missing row reads as "not applied", which is exactly the
ambiguity this file exists to prevent.

## Still staged — nothing here has been applied

| File | Gate |
|---|---|
| `ROLLBACK_20261125_02_automations_server_written.sql` | ENG-2377. Run only to undo `20261125_02_automations_server_written.sql`; it reopens the hole that migration closes |
| `PREPARED_set_workspace_id_not_null.sql` | `GET /api/workspaces/cutover-status` shows zero NULL `client_workspace_id` rows on every table |
| `PREPARED_20260720_migrate_brand_kits_to_workspaces.sql` | #344 Stage 2. One-way DATA movement, not schema. Run by hand, once, in the order its own header sets out |
| `ROLLBACK_20261125_04_social_connections_server_written.sql` | ENG-2382. Run only to undo `20261125_04_social_connections_server_written.sql`; it reopens the hole that migration closes |
| `PREPARED_20260824_remap_freetext_jurisdictions.sql` | ENG-404 U4 step 5. Its one known case (Daman Markets → `AE-CMA`) was done on 2026-08-24; kept as a STANDING CENSUS tool — step 1 alone answers "does any regulated workspace point at a jurisdiction with no approved rulebook?" |
| `PREPARED_20260824_rulebook_AE-FSRA.sql` | ENG-404 U5, UAE / ADGM. Carries two NEEDS-LEGAL gaps, so it is not approvable as drafted |
| `ROLLBACK_20261125_05_pieces_and_runs_server_written.sql` | ENG-2383. Run only to undo `20261125_05_pieces_and_runs_server_written.sql`; it reopens the hole that migration closes |
| `PREPARED_20260825_rulebook_SA-CMA.sql` | ENG-404 U5 / KD24, Saudi Arabia · Capital Market Authority. Drafted; pending prod application AND Andre's approval |
| `PREPARED_20260825_rulebook_SA-SAMA.sql` | ENG-404 U5 / KD24, Saudi Arabia · Saudi Central Bank. Drafted; pending prod application AND Andre's approval |
| `ROLLBACK_20261125_01_media_rows_server_written.sql` | ENG-2374. Run only to undo `20261125_01_media_rows_server_written.sql`; it reopens the hole that migration closes |
| `ROLLBACK_20261125_03_api_keys_server_written.sql` | ENG-2368. Run only to undo `20261125_03_api_keys_server_written.sql`; it reopens the hole that migration closes |
| `ROLLBACK_20261125_06_brand_voice_drafts_per_person.sql` | ENG-2384. Run only to undo `20261125_06_brand_voice_drafts_per_person.sql`; it reopens the hole that migration closes |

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

_ENG-439, applied to prod 2026-08-29 — a live defect repair, not a feature gate:_

- `PREPARED_20260829_workspace_content_stats_rejected_count.sql` →
  `migrations/20260829_01_workspace_content_stats_rejected_count.sql` — the fifth counter column.
  `update_workspace_content_stats()` derives its target as `<status> || '_count'`, the CHECK admits
  `rejected`, and this table had only four columns — so **every rejection since the table was
  created raised 42703 inside an AFTER trigger and aborted the transaction.** Prod at apply time:
  2,064 content_outputs across four statuses, **zero rejected, zero rejection_reason, ever**.
  Backfill was a no-op by measurement and could only ever have been one. Verified end to end in a
  rolled-back transaction: pending_review_count 93 → 92, rejected_count 0 → 1, then clean.
  Staged and applied the same day, so it never sat in the table above.

_ENG-421, applied to prod 2026-08-26 — BEFORE the code that reads them:_

- `migrations/20260826_01_onboarding_chain_runs.sql` — U2's chain run rows, the two partial unique
  indexes that ARE its concurrency and idempotency guards, and the `needs_input`-must-name-the-gap
  CHECK. Verified on prod in a self-aborting DO block; zero rows left behind.
- `migrations/20260826_02_guideline_regen_runs.sql` — U3's regeneration runs + `rerun_requested`,
  the one-running-per-workspace index, and the failed-needs-a-reason CHECK. Same verification.
- `migrations/20260826_03_brand_research_decline_reason.sql` — one column on `brand_research_runs`.
  Nothing backfilled: a guess about why a historical run changed nothing would be worse than the
  gap it fills.

**The order mattered and was honoured.** The build board reads the first two tables on every poll,
and a missing table makes those reads throw — which the board renders as `unknown` rows. `unknown`
never counts as complete, so the receipt would not appear and no client could go live. Only
`decline_reason` degrades gracefully (its route falls back to a select without it); the two tables
do not, and deliberately cannot — a board that invented a state for a table it could not read would
be exactly the dishonesty the board exists to remove.

Every rulebook file's INSERT writes `is_approved = false` even where the regime
is now approved. That is deliberate: a replay must never silently re-approve a
regime. Approval is the separate UPDATE at the foot of each file, and applying
a rulebook is not approving it (KD10, KD15).

_ENG-436, applied to prod 2026-08-28 — BEFORE the code that reads it:_

- `PREPARED_20260828_client_workspaces_test_flag.sql` → `migrations/20260828_02_client_workspaces_test_flag.sql`
  — U1's `client_workspaces.is_test`, the staff-set "test client" switch. Deliberately NOT added to
  `client_workspaces_block_client_writes()` (KTD4): it is a staff display preference with no authority
  attached, and the Add Client insert writes it under a user JWT. Backfill flagged 5 rows —
  `andre-trungphan (test)`, `Daman Markets — QA Asad (test)`, `Daman markets 2 (test)`, `test xxxx`,
  `xyz-2 (test)`; `Daman Markets_Amna` correctly untouched. Proven first on a local fresh replay
  (baseline + 124 migrations + this file, REVOKE probe green), then applied and verified on prod.
- `PREPARED_20260828_extend_audit_log_for_test_flag.sql` → `migrations/20260828_03_extend_audit_log_for_test_flag.sql`
  — widens `client_workspace_audit_log.field` to admit `is_test`, so U2's switch flip leaves an audit
  row instead of being dropped by the best-effort emitter. **The union was read off the LIVE
  constraint, not copied from the previous widening migration**: prod had gained
  `guideline_gate_override` and `onboarding_source_skipped` since 20260809, and a DROP + ADD built
  from that older file would have revoked both — and then failed outright, because prod already holds
  `onboarding_source_skipped` rows. Twelve values now. Proven on the local replay (all eleven prior
  values seeded as rows first, so the ADD had to validate them) before prod.

_Earlier:_

- `PREPARED_20260720_drop_figma_template_tables.sql` → `migrations/20260720_drop_figma_template_tables.sql`, hand-run on prod 2026-07-20 after the plan-2026-07-20-003 retirement deployed.
- `PREPARED_20260721_workspace_automations.sql` (relax `automations.format_spec_id` NOT NULL for the agent-driven engine) → `migrations/20260721_workspace_automations.sql`, applied to prod 2026-07-21 during the PR #416 review.
