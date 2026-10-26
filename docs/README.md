# Documentation

Code, database schemas, and tests are the source of truth. Root [`AGENTS.md`](../AGENTS.md) is the single cross-tool instruction source; [`CLAUDE.md`](../CLAUDE.md) only imports it for Claude Code. Start with `AGENTS.md` and [`README.md`](../README.md).

The engineering reference collections are:

- [`engineering/`](engineering/) — current system architecture, durable agent-runtime architecture, [critical engineering invariants](engineering/critical-invariants.md), and operational [runbooks](engineering/runbooks/).
- [`solutions/`](solutions/) — Compound Engineering artifacts. This directory is plugin-managed historical evidence and must not be reorganized or cleaned manually.

Public customer help lives in [A47-AI/a47media-docs-public](https://github.com/A47-AI/a47media-docs-public), with a separate site targeting `https://docs.a47media.com`; its README records deployment status. This repository retains internal engineering documentation, the private [`onboarding/`](onboarding/) team guide, and the compatibility redirect from `/dashboard/help` to the public site. Do not export internal documentation or staff screenshots to the public site. Follow the cross-repo update policy in root `AGENTS.md` and the public docs repo's deployment instructions.

Runtime prompts and templates live beside their owners under `src/lib/**` or `supabase/**`. Implementation details belong in code; the architecture documents explain cross-cutting boundaries that are difficult to recover from one source file. Completed plans, evaluations, brainstorms, reports, exports, active-work narratives, and superseded specifications are intentionally absent; use Linear and Git history when reconstruction is necessary.

Run `npm run docs:check` after changing current documentation.
