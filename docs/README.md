# Documentation

Code, database schemas, and tests are the source of truth. Root [`AGENTS.md`](../AGENTS.md) is the single cross-tool instruction source; [`CLAUDE.md`](../CLAUDE.md) only imports it for Claude Code. Start with `AGENTS.md` and [`README.md`](../README.md).

Only two supporting collections are retained:

- [`engineering/`](engineering/) — current system architecture, durable agent-runtime architecture, [critical engineering invariants](engineering/critical-invariants.md), and operational [runbooks](engineering/runbooks/).
- [`solutions/`](solutions/) — Compound Engineering artifacts. This directory is plugin-managed historical evidence and must not be reorganized or cleaned manually.

Runtime prompts and templates live beside their owners under `src/lib/**` or `supabase/**`. Implementation details belong in code; the architecture documents explain cross-cutting boundaries that are difficult to recover from one source file. Completed plans, evaluations, brainstorms, reports, exports, active-work narratives, and superseded specifications are intentionally absent; use Linear and Git history when reconstruction is necessary.

Run `npm run docs:check` after changing current documentation.
