# Migrations archive — pre-baseline history (read-only)

Every file here was hand-applied to production **before** the 2026-07-14
schema baseline was captured, so its effect is already inside
`supabase/baseline/0001_public_schema.sql`. These files are kept as the
historical record (headers document when and why each was applied); they are
**never replayed**.

Why they cannot be replayed — from `supabase/baseline/README.md`:

> `supabase/migrations/` holds ~130 incremental deltas and **no baseline**.
> There is no `CREATE TABLE` for `content_outputs`, `runs` or `publishers`
> anywhere in it. So you cannot build a test database by replaying the
> migrations — the first `ALTER TABLE` fails on a table that was never
> created. […] It is a snapshot of production as of 2026-07-14 and it already
> *contains* everything the ~130 historical deltas did. Replaying those
> deltas on top of it would fail.

The live tree is now split three ways:

| Path | Contents | Replayed by |
|---|---|---|
| `supabase/baseline/` | Verified pg_dump of prod (2026-07-14) + prelude | CI fresh-replay and the integration harness, first |
| `supabase/migrations/` | **Only** deltas whose effects post-date the baseline | Both, in filename order, after the baseline |
| `supabase/migrations-archive/` | This directory — pre-baseline history | Nothing |
| `supabase/prepared/` | Staged cutover SQL awaiting an operational gate | Nothing (see its README) |

Rules:

- **Never move a file back** into `supabase/migrations/` — if its effect is in
  the baseline, replaying it fails (duplicate objects, e.g. 42710) or, worse,
  silently diverges the scratch schema from prod.
- **New fixes are new migrations** in `supabase/migrations/`, never edits to a
  file here — an already-applied file is a silent no-op in prod (the
  `camera_move` trap; see CLAUDE.md).
- A migration lands here only when a **later baseline recapture** absorbs it.

Adjudication note: the split was decided per file against the baseline dump,
not by date — three files *dated* 2026-07-14 (`add_gemini_omni_flash`,
`social_connections_client_dimension`, `workspace_cost_ledger`) are archived
because their objects are verifiably inside the dump, while
`20260714_drop_document_chunks.sql` stays live because the dump still carries
the table it drops.
