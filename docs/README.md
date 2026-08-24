# Documentation

Code, database schemas, and tests are the source of truth. Start with root [`AGENTS.md`](../AGENTS.md), [`CLAUDE.md`](../CLAUDE.md), and [`README.md`](../README.md).

Only two supporting collections are retained:

- [`operations/`](operations/) — procedures for deployment, validation, recovery, and reconciliation.
- [`solutions/`](solutions/) — Compound Engineering artifacts. This directory is plugin-managed historical evidence and must not be reorganized or cleaned manually.

Runtime prompts and templates live beside their owners under `src/lib/**` or `supabase/**`. Evaluation evidence lives beside its scripts under `scripts/evidence/`. Product and engineering truth belongs in code and root instructions. Completed plans, brainstorms, reports, exports, active-work narratives, and superseded specifications are intentionally absent; use Linear and Git history when reconstruction is necessary.

Run `npm run docs:check` after changing current documentation.
