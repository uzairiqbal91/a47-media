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

## How to communicate with Andre

Andre is non-technical and reads with ADHD. Use plain English, define technical terms on first use, lead with the next action, number multi-step work (maximum five steps), and give a concrete testable outcome. Apply the `i-have-adhd` skill when available unless Andre asks to stop ADHD mode.

## Read first

1. [docs/README.md](./docs/README.md) — the small supporting-document map
2. [docs/engineering/architecture/overview.md](./docs/engineering/architecture/overview.md) — current system architecture
3. [docs/engineering/agent-runtime/architecture.md](./docs/engineering/agent-runtime/architecture.md) — current agent runtime
4. Repo pick: [.claude/skills/a47-ecosystem/SKILL.md](./.claude/skills/a47-ecosystem/SKILL.md)
5. [`docs/solutions/`](./docs/solutions/) — Compound Engineering problem writeups; grep before debugging, but do not reorganize this plugin-managed directory

## Docs policy

Follow [docs/README.md](./docs/README.md) for the document lifecycle. Keep `AGENTS.md`, `CLAUDE.md`, `README.md`, `docs/engineering/**`, `docs/solutions/**`, `.claude/skills/**`, and runtime-loaded prompt assets in `src/lib/ai/prompt-assets/**`. Do not archive, delete, or relocate those prompt assets: moving them causes generation failures.

Archive material retained only for historical reference; delete obsolete material that has no record value. Do not add completed plans, brainstorms, todos, evaluations, reports, exports, or superseded specs to the active docs tree. The only exception is an artifact an open Linear issue still needs as its source of truth.

Superpowers and similar planning workflows may create temporary plans and specs under `docs/superpowers/**` on non-main working branches. These artifacts may be committed while actively used for execution, but they are branch-local workflow state, not canonical repository documentation. Remove them before a PR is marked ready or merged into `main`. Transfer durable task context to Linear and durable engineering knowledge to `docs/engineering/**` or `docs/solutions/**`.

## Critical gotchas

Do not add rules here when the behavior is obvious from code. Keep only cross-cutting hazards that are difficult to infer from one implementation site.

### Database

- Never query `brand_kits` directly. Use `resolvePersonalBrandKit` for reads and `getOrCreatePersonalBrandKitId` for writes in `src/lib/brand/personal-brand-kit.ts`; direct legacy `publisher_id` filtering breaks after workspace migration.
- Article privacy depends on the app-code filter `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')`; `news` RLS does not provide a backstop.
- Validate cursor timestamps and UUIDs before interpolation.
- Every `credits` column is shipped to browsers through Supabase Realtime; never add sensitive columns.
- The writer reads the current saved editorial guideline, not the last approved version. Approval is a recorded milestone, not a switch; never restore an `is_approved` read filter.
- A master-lens save must carry all fifteen writer-constraint columns, including `writer_constraints_confirmed_at`; otherwise ordinary edits silently reset the client to `HOUSE_DEFAULT_CONSTRAINTS`.
- Brand visuals come from `brand_kits.visual_identity`; do not guess colours or fonts. `loadResolvedVisualSystem()` is unwired and intentionally throws, so do not wire it without repairing its deleted-contract dependency.

### Authorization and publishing

- Workspace access uses one predicate: `created_by = actor OR is_staff(actor)`, resolved by `resolveWorkspaceActor()`. Side-effecting tools re-verify the actor and never act as the service identity.
- Client-section `SECURITY DEFINER` RPCs must revoke access from `authenticated` and `PUBLIC`, then grant only `service_role`.
- Every publish surface must call `blockedByApprovalGate` using server-owned `output.client_workspace_id`, never a request field.
- Read onboarding status only through `isWorkspaceUnlocked()` (fail closed); `markMasterDefinitive` is the sole writer. `publish_content` is off by default. LinkedIn OAuth is confidential-client only. Social status truth lives in `content_output_posts`.

### Source fidelity and writing constraints

- The writer and claim gate must consume the same `sv.excerpt`. Run `selectCitedSurvivors` once and use its result for both writing and `news.sources`.
- A pasted URL is the source. If unreadable, return no content; never replace it with a search fallback.
- Social-host exemptions require a reader adapter. Social-only cited sets are `factual_unverified`, never `creative`.
- `ClaimCheckResult.overridable` is true only for a completed adverse verdict, never a judge failure or skip. The server recomputes `body_hash`; the agent cannot self-acknowledge. Opus 5 claim checks need calling surfaces longer than the judge's 60-second timeout.
- Constraint enforcement runs only at the writer article seam through the whole-piece loop. Keep every shipped slop pattern detect-only; do not revive the Haiku span rewriter.
- Constraint enforcement is enabled only when both `CONSTRAINT_ENFORCEMENT_ENABLED === 'true'` and `CONSTRAINT_ENFORCEMENT_WORKSPACES` include the workspace. Both halves fail closed.
- Every decline writes a record. Preserve the explicit `declarationLoadFailed` flag. Unconfirmed workspaces receive `HOUSE_DEFAULT_CONSTRAINTS`, with both forbid flags false.
- The fidelity comparator must not fire on a sentence split produced by the loop's own repair.

### Durable agent and media

- Newsroom chat uses Vercel Workflow DevKit, never Trigger.dev. `WorkflowAgent` is the only chat runtime; do not restore a request-bound loop or runtime flag.
- Side effects go through the durable effect ledger. `indeterminate` is not `failed`: escalate it for human review and do not refund automatically.
- An `idempotencyKey` does not guarantee exactly-once execution. `registration.timeoutMs` only covers the isolated executor path.
- Agent routing reuses existing generators; do not add parallel generators or store chain-of-thought.
- New media providers require the SSRF allowlist plus CSP `media-src` and `connect-src`. New model IDs require the corresponding database constraint migration.
- Media billing deducts upfront and refunds on failure. Use the generation-specific refund RPC because each idempotency guard is table-specific.
- Kling can return HTTP 200 with a non-zero failure code. Over-limit submissions requeue with the charge held and must use `klingSubmitOptionsFromStored()`.
- Until retired media code is removed, preserve its safety invariants: manual-run `story_*` DDL, archive semantics, both-path `video_generation_id` cleanup, and generation-specific refunds.
- AI Voice billing uses `billableCharacters` and `calculateVoiceCreditCost`; `countWords` is display-only and must never determine charges.

### Build and merge safety

- Do not use `next/dynamic` with `{ ssr: false }` in Server Components.
- `/api/webhook/n8n-images` must await its response; `imageUrls` and `sourceImageUrls` are JSON arrays, and source URLs need `/public/`.
- The template manifest lives in `S-W-Leong/a47-10x-team-plugins`. An expired Vercel `GITHUB_TOKEN` breaks prebuild.
- After merging upstream, inspect `git diff HEAD~1 HEAD --stat`; never resolve the whole merge by accepting one side.
- A red `main` is a stop-the-line condition. Compare failing test names against main; ownership does not make failures safe to ignore.

### AI providers and design

- LLM, vision, and search calls route through registries and clients under `src/lib/ai/` using OpenRouter.
- The approved direct image exceptions are Seedream through BytePlus/Ark and Nano Banana Pro through Google using `GEMINI_API_KEY`. Add no third exception without an explicit decision.
- Follow existing components, typography, colour tokens, and layout conventions in code. Benchmark `a47media.com`.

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
