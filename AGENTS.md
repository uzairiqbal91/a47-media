# AGENTS.md — A47 Newsroom

Guidance for Codex, Cursor, Claude Code, and other coding agents working in **a47-newsroom-platform-andre**.

## Product

This repo contains **two distinct products that share one codebase and infrastructure**:

| Product | Primary routes | Audience | Purpose |
|---------|----------------|----------|---------|
| **Consumer platform** | `/dashboard/**` | Consumer-facing | A wrapper around standalone generation tools such as AI Images, AI Videos, and AI Voice, plus their shared media library. Treat it as a creative-generation product in the category of Higgsfield, not as the agency newsroom. |
| **Agency operating workbench** | `/mission-control`, `/w/[workspaceId]/**`, agent routes/runtime | A47's internal team and explicitly whitelisted users | Invite-only client operations: Mission Control, client workspaces, House Lens, agent workflows, automations, approvals, and publishing. |

Shared authentication, credits, media providers, storage, components, and design language do **not** make these one product. Establish which product a task belongs to before changing navigation, permissions, onboarding, positioning, or workflows.

**Marketing narrative is not architecture.** Pulse, Verify, Canvas, Editorial, Studio, and Press are names used to explain A47's service in marketing copy. They are not six implemented runtime agents, product modules, route groups, or a required processing sequence. Never infer platform behavior from that narrative; use the actual routes, `src/lib/agent/`, `src/workflows/`, and the architecture docs.

**Retired product areas (August 20, 2026):** Story Studio, Reels/Paper Explainer, and AI Avatars are unsupported even though their code, routes, jobs, and tables remain. Do not extend, market, onboard, or route new feature work to them. Work in those areas is limited to incident containment, data preservation, security, and safe removal.

**Stack:** Next.js 16 App Router · React 19 · TypeScript · Supabase · OpenRouter · Vercel Workflow DevKit

## Read first

1. [CLAUDE.md](./CLAUDE.md) — critical gotchas (DB, publish gates, sources, media, credits)
2. [docs/README.md](./docs/README.md) — the small supporting-document map
3. [docs/engineering/architecture/overview.md](./docs/engineering/architecture/overview.md) — current system architecture
4. [docs/engineering/agent-runtime/architecture.md](./docs/engineering/agent-runtime/architecture.md) — current agent runtime
5. Repo pick: [.claude/skills/a47-ecosystem/SKILL.md](./.claude/skills/a47-ecosystem/SKILL.md)
6. [`docs/solutions/`](./docs/solutions/) — Compound Engineering problem writeups; grep before debugging, but do not reorganize this plugin-managed directory

## Docs policy

Follow [docs/README.md](./docs/README.md) for the document lifecycle. Keep `AGENTS.md`, `CLAUDE.md`, `README.md`, `docs/engineering/**`, `docs/solutions/**`, `.claude/skills/**`, and runtime-loaded prompt assets in `src/lib/ai/prompt-assets/**`. Do not archive, delete, or relocate those prompt assets: moving them causes generation failures.

Archive material retained only for historical reference; delete obsolete material that has no record value. Do not add completed plans, brainstorms, todos, evaluations, reports, exports, or superseded specs to the active docs tree. The only exception is an artifact an open Linear issue still needs as its source of truth.

Superpowers and similar planning workflows may create temporary plans and specs under `docs/superpowers/**` on non-main working branches. These artifacts may be committed while actively used for execution, but they are branch-local workflow state, not canonical repository documentation. Remove them before a PR is marked ready or merged into `main`. Transfer durable task context to Linear and durable engineering knowledge to `docs/engineering/**` or `docs/solutions/**`.

## Do not confuse

| Repo | Use for |
|------|---------|
| **This repo** | Consumer generation platform **and** invite-only agency workbench; Workflow agent; Supabase workspaces |
| **a47news-nextjs** | Public News site (Pages Router, Neon `story`) |
| **a47-trigger** | RSS/intel Trigger.dev worker — **not** newsroom chat |

Newsroom chat runtime is **Workflow DevKit** (`src/lib/agent/`). Do not add `@trigger.dev` here or revive `agent-loop.ts`.

## Skills (Cursor + Claude)

| Skill | When |
|-------|------|
| `a47-ecosystem` | Before choosing a repo or filing cross-product work |
| `engineering-discipline` | Every non-trivial coding/research task |
| `devil-review` | Multi-step plans before implementation |
| `deslop-council` | Post-implementation AI-slop cleanup |
| `codebase-council` | Onboarding / architecture / deep explore |

Cursor rules: `.cursor/rules/`. Claude mirrors: `.claude/skills/`. File-scoped agent runtime: `.cursor/rules/agent-workflow.mdc`.

## Linear

Default project for this repo: **A47 Newsroom**. See `.cursor/rules/linear-tickets.mdc`.

## Quick commands

```bash
npm run dev    # :3000 — webpack + 8GB heap
npm run build  # prebuild fetches internal template manifest
```
## Repo specific git rules

Never include unrelated files (eg. design/plan/progress.md files or temporary artifacts) in PRs.
