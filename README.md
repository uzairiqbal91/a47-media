# A47 Newsroom

A47 Newsroom contains two products that share authentication, credits, media infrastructure, storage, components, and design language.

| Product | Primary routes | Audience | Purpose |
|---|---|---|---|
| Consumer platform | `/dashboard/**` | Signed-in consumers | Standalone AI Images, AI Videos, and AI Voice tools with a shared media library |
| Agency operating workbench | `/mission-control`, `/w/[workspaceId]/**` | A47 staff and explicitly whitelisted users | Client onboarding, House Lens, agent workflows, automations, review, approval, and publishing |

These are separate products. Shared infrastructure does not imply shared navigation, permissions, onboarding, or positioning.

Story Studio, Reels/Paper Explainer, and AI Avatars are retired and unsupported. Their remaining routes, jobs, tables, and provider integrations exist only for incident containment, data preservation, security work, and safe removal.

## Start here

Read these before changing the repository:

1. [AGENTS.md](AGENTS.md) — product boundaries and repository rules.
2. [CLAUDE.md](CLAUDE.md) — safety-critical engineering invariants and gotchas.
3. [Architecture overview](docs/engineering/architecture/overview.md) — cross-cutting system architecture.
4. [Agent architecture](docs/engineering/agent-runtime/architecture.md) — the durable agency agent runtime.
5. [Documentation map](docs/README.md) — operational runbooks and Compound Engineering solutions.

Code, database schemas, and tests are authoritative when documentation disagrees with implementation.

## Stack

- Next.js 16 App Router and React 19
- TypeScript
- Supabase/Postgres
- OpenRouter and direct media-provider APIs
- Vercel Workflow DevKit for the agency agent runtime
- Vercel for the web application and scheduled jobs
- Separate video-processing workers under `worker/` and `stitch-worker/`

Provider names, model availability, prices, credit rates, environment variables, and complete route inventories change frequently. Read their registries and implementations in code instead of copying lists from this README.

## Local development

Requirements: Node.js 24 and npm.

```bash
npm install
npm run dev
```

The development server runs on port 3000. The project intentionally uses Webpack with an 8 GB Node heap for local development.

Useful commands:

```bash
npm run dev          # local Next.js server
npm run build        # production build; prebuild refreshes the plugin manifest
npm run test:run     # complete Vitest suite
npm run docs:check   # current-document catalog and link validation
npm run lint:rpc-guard
```

Environment values belong in `.env.local`; never commit secrets. Consult the code that reads an environment variable for its exact contract.

## Repository map

```text
src/app/                       Next.js pages, layouts, API routes, and cron endpoints
src/app/dashboard/             Consumer generation platform and remaining legacy routes
src/app/mission-control/       Agency staff cockpit and client onboarding
src/app/w/[workspaceId]/       Agency client workspaces
src/lib/agent/                 Agent tools, policies, routing, and runtime support
src/lib/automation/            Workspace automation engine
src/lib/clients/               Client onboarding and editorial-guideline domain
src/lib/content/               Content generation, verification, and publishing gates
src/lib/credits/               Credit charging and refund logic
src/lib/ai/                    AI clients, registries, prompts, and prompt assets
src/lib/workspace/             Workspace access resolution
supabase/                      Schema, migrations, infrastructure, and email templates
worker/                        Video-processing worker
stitch-worker/                 Multi-scene video assembly worker
remotion/                      Shared video compositions
scripts/                       Maintenance, evaluation, and verification tools
docs/operations/               Current operational procedures
docs/solutions/                Compound Engineering artifacts; plugin-managed
```

## Architectural boundaries

- Newsroom chat uses Vercel Workflow DevKit through `src/lib/agent/` and `src/workflows/`. Do not add Trigger.dev or revive the retired request-bound agent loop.
- Workspace access and side effects must use the authorization rules documented in `CLAUDE.md` and enforced by the workspace helpers and database policies.
- Publishing, source verification, compliance, credits, and refunds are fail-closed safety boundaries. Do not infer their contracts from UI behavior.
- Runtime prompts and templates live beside their owning code under `src/lib/**` or infrastructure under `supabase/**`; general documentation must not be loaded by production code.
- Mutable provider and billing facts belong in registries, constants, schemas, and tests.

## Documentation policy

- Keep root documentation limited to `README.md`, `AGENTS.md`, and `CLAUDE.md`.
- Keep supporting human documentation limited to architecture and current operational runbooks.
- Track open work in Linear, not dated repository plans.
- Use Git history for completed plans, brainstorms, reports, and superseded specifications.
- Do not reorganize or manually clean `docs/solutions/`; it is managed by the Compound Engineering plugin.
- Update a document only when a durable boundary, invariant, or operator procedure changes.

Run `npm run docs:check` after documentation changes.

## Deployment

The web application deploys to Vercel. Production deployment configuration, database migrations, provider credentials, and worker deployment are operationally sensitive; follow the relevant runbooks under `docs/operations/` and the safety rules in `CLAUDE.md`.

This repository is private and proprietary.
