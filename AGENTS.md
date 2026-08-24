# AGENTS.md — A47 Newsroom

Guidance for Codex, Cursor, Claude Code, and other coding agents working in **a47-newsroom-platform-andre**.

## Product

Agentic newsroom for digital publishers (a47media.com): workspace chat, House Lens, multi-format generation, social publish.

**Retired product areas (August 20, 2026):** Story Studio, Reels/Paper Explainer, and AI Avatars are unsupported even though their code, routes, jobs, and tables remain. Do not extend, market, onboard, or route new feature work to them. Work in those areas is limited to incident containment, data preservation, security, and safe removal.

**Stack:** Next.js 16 App Router · React 19 · TypeScript · Supabase · OpenRouter · Vercel Workflow DevKit

## Read first

1. [CLAUDE.md](./CLAUDE.md) — critical gotchas (DB, publish gates, sources, media, credits)
2. [DESIGN.md](./DESIGN.md) — visual system when touching UI
3. [docs/TOOL-CATALOG.md](./docs/TOOL-CATALOG.md) — **start here** for chat tools (one catalog). Then [docs/AGENT-ARCHITECTURE.md](./docs/AGENT-ARCHITECTURE.md)
4. Repo pick: [.cursor/skills/a47-ecosystem/SKILL.md](./.cursor/skills/a47-ecosystem/SKILL.md) (mirrored in `.claude/skills/`)
5. [`docs/solutions/`](./docs/solutions/) — writeups of past problems (bugs, conventions, workflow patterns) by category, with YAML frontmatter (`module`, `tags`, `problem_type`); relevant when implementing or debugging in a documented area
6. [CONCEPTS.md](./CONCEPTS.md) — shared domain vocabulary; relevant when orienting to the codebase or discussing domain concepts

## Do not confuse

| Repo | Use for |
|------|---------|
| **This repo** | Agency workbench, Workflow agent, Supabase workspaces |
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
