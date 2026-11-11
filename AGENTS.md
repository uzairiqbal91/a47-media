# AGENTS.md — A47 Newsroom

Cross-tool operating contract for coding agents working in this repository.

## Repository routing

This repo contains the consumer generation platform (`/dashboard/**`) and the invite-only agency workbench (`/mission-control`, `/w/[workspaceId]/**`, and the agent runtime). See [README.md](./README.md) for the product overview. Identify the product before changing navigation, permissions, onboarding, positioning, or workflows.

Marketing names such as Pulse, Verify, Canvas, Editorial, Studio, and Press are not runtime architecture. Use the actual routes, `src/lib/agent/`, `src/workflows/`, and architecture docs.

Story Studio, Reels/Paper Explainer, and AI Avatars are retired. Work there is limited to incident containment, data preservation, security, and safe removal.

Public News site work belongs in `a47news-nextjs`; RSS/intel/Trigger.dev work belongs in `a47-trigger`. Use [.claude/skills/a47-ecosystem/SKILL.md](./.claude/skills/a47-ecosystem/SKILL.md) before cross-product work. Newsroom chat in this repo uses Workflow DevKit, never Trigger.dev.

Public customer docs at `docs.a47media.com` belong in [A47-AI/a47media-docs-public](https://github.com/A47-AI/a47media-docs-public), a separate repo and deployment (typical sibling checkout: `../a47media-docs-public`). Internal engineering docs and team onboarding stay here; never publish them as customer help.

## How to communicate with Andre

Andre is non-technical and reads with ADHD. Use plain English, define technical terms on first use, lead with the next action, number multi-step work (maximum five steps), and give a concrete testable outcome. Apply the `i-have-adhd` skill when available unless Andre asks to stop ADHD mode.

## Documentation map

- Product overview, setup, and routes: [README.md](./README.md)
- Documentation lifecycle and catalog: [docs/README.md](./docs/README.md)
- System architecture: [docs/engineering/architecture/overview.md](./docs/engineering/architecture/overview.md)
- High-risk subsystem rules: [docs/engineering/critical-invariants.md](./docs/engineering/critical-invariants.md)
- Agent runtime: [docs/engineering/agent-runtime/architecture.md](./docs/engineering/agent-runtime/architecture.md)
- Past problem writeups: [`docs/solutions/`](./docs/solutions/) — documented solutions to past problems (bugs, best practices, workflow patterns), organized by category with YAML frontmatter (`module`, `tags`, `problem_type`). Relevant when implementing or debugging in documented areas; do not reorganize this plugin-managed directory
- Shared domain vocabulary: [`CONCEPTS.md`](./CONCEPTS.md) — entities, named processes, and status concepts with project-specific meaning; relevant when orienting to the codebase or discussing domain concepts

## Working policy

Code, schemas, and tests are the source of truth. Prefer existing abstractions and keep changes scoped.

Every user-facing change must update affected in-app help in this PR and public articles in a linked `a47media-docs-public` PR, or explain why each needs no update. Check features, navigation, permissions, model capabilities, prices, usage limits, and workflows. Verify instructions, button names, and affected screenshots against the intended released app; publish public guidance only once that behavior is available. Public articles are maintained in the docs repo; product facts and in-app contextual guidance remain app-owned. The former Help Center FAQ/search implementation is retired; `/dashboard/help` only redirects to the public site. The initial public export is a snapshot, not an automatic sync. Link both PRs to the same Linear issue; if the docs checkout is unavailable, record the affected articles and an explicit follow-up before handoff rather than claiming the docs are updated. Neither build may require the other checkout or its secrets.

Follow [docs/README.md](./docs/README.md) for document lifecycle. Do not move runtime prompt assets under `src/lib/ai/prompt-assets/**`. Keep completed plans, brainstorms, todos, evaluations, reports, exports, and superseded specs out of the active docs tree unless an open Linear issue still requires one as its source of truth.

Superpowers and similar workflows may commit temporary `docs/superpowers/**` artifacts on non-main branches. Remove them before a PR is ready or merged. Move durable task context to Linear and durable engineering knowledge to `docs/engineering/**` or `docs/solutions/**`.

## Always-on guardrails

Detailed subsystem rules live in [docs/engineering/critical-invariants.md](./docs/engineering/critical-invariants.md). Read the relevant section before changing database access, authorization, publishing, source handling, writing constraints, durable agent effects, media billing, or deployment boundaries.

- Workspace access is `created_by = actor OR is_staff(actor)`. Side-effecting tools reauthorize the human actor; the service identity is never user authorization.
- Publishing gates derive workspace and approval state from persisted server-owned records, never request fields.
- The writer, stored sources, and claim gate must share one source-selection result. An unreadable pasted URL never falls back to search.
- Unknown or indeterminate external effects are observed or escalated, never treated as failed, blindly retried, or automatically refunded.
- Media charges use generation-specific refund paths; their idempotency guards are table-specific.
- Any PRODUCTION migration that touches billing (credits, usage, plans, Stripe, workspace billing) needs Andre's explicit written OK first, even when it is already applied on staging. The weekly-limits switch went live on production unintended on 2026-10-07 (ENG-1139).
- Never delete, remove, or edit `POSTFORME_API_KEY` on your own. That includes `vercel env rm`, replacing the value, and an edit that drops Production and leaves the key only on Preview. On 29 Oct 2026 that edit took the live key off Production (ENG-1816). Checking that the name exists is allowed. Never print the value. Change the key only when the person explicitly asks, in that message, to change `POSTFORME_API_KEY`.
- Newsroom chat uses Workflow DevKit and the durable effect ledger. Never add Trigger.dev or a parallel request-bound agent runtime here.
- Runtime-loaded prompt assets under `src/lib/ai/prompt-assets/**` must not be deleted or relocated.
- A red `main` is a stop-the-line condition; compare failing test names rather than dismissing inherited failures.
- `CLAUDE.md` imports `@AGENTS.md` and may add Claude Code-specific rules. Keep shared instructions here, not in tool-specific duplicates.

## Skills and tracking

Use `a47-ecosystem` before cross-product work, `engineering-discipline` for non-trivial work, `devil-review` for multi-step plans, `deslop-council` after implementation, and `codebase-council` for architecture exploration.

Default Linear project: **A47 Newsroom**. See the `linear-tickets` skill (`.claude/skills/linear-tickets/SKILL.md`).

## Commands and completion

```bash
npm run dev    # :3000 — Turbopack + 8GB heap + local Workflow UI
npm run dev:webpack # Webpack fallback with the same Workflow UI
npm run build  # next build
npm run test:run
npm run docs:check
```

Run checks relevant to the change plus `git diff --check` before completion. Never include unrelated planning, progress, design, or temporary artifacts in PRs.
