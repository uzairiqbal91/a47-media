---
name: a47-ecosystem
description: >-
  Routes A47 work to the correct product repo. Use before any newsroom,
  public News site, Trigger/RSS pipeline, or cross-product task — especially
  when unsure whether code belongs in newsroom, a47news-nextjs, or a47-trigger.
---

# A47 ecosystem routing

Three products, three repos. **Pick the repo first** — wrong checkout wastes hours.

## Decision table

| Task | Repo | Key paths | Notes |
|------|------|-----------|-------|
| Agency workbench, workspace chat, House Lens, supported AI video/images/voice, social publish, mission control | **a47-newsroom-platform-andre** | `src/app/`, `src/lib/agent/`, `src/lib/ai/`, `src/lib/social/` | Supabase; Vercel Workflow agent |
| Retired Story Studio, Reels/Paper Explainer, or AI Avatar incident/security/data-preservation work | **a47-newsroom-platform-andre** | Redirect routes, `src/app/api/media-library/`, retained database/storage contracts | Executable product paths are removed; preserve historical user media and do not revive these products |
| Public A47 News site, Verify/Briefing, admin, Clerk, mobile APIs | **a47news-nextjs** | `src/pages/`, `src/components/`, `src/pages/api/` | Pages Router; Neon `story` reads |
| RSS ingest, clustering, intel agents, podcast, SEO monitor, client news pipelines | **a47-trigger** | `src/trigger/`, `src/intel/` | Trigger project `proj_ntbjbrjuxjuduajhliae` |
| menafintech / southera / newsroom-agent Trigger paths | **a47-trigger** | `src/trigger/clients/`, `src/intel/…` | Same Engine project — not this newsroom App Router |

## Repo locations (typical checkout)

```
~/GitHub/a47/a47-newsroom-platform-andre   # this repo — agency newsroom
~/GitHub/a47/a47news-nextjs                # public news frontend
~/GitHub/a47/a47-trigger                   # live Trigger.dev worker
```

Open the matching folder in Cursor before editing.

## Runtime confusion (common)

| Symptom | Wrong assumption | Correct |
|---------|------------------|---------|
| "Add a Trigger task for newsroom chat" | Trigger in this repo | Chat = Workflow DevKit here; RSS/intel = **a47-trigger** |
| "News not updating on a47news.com" | Fix newsroom | Diagnose **a47-trigger** prod + nextjs consumption |
| "Deploy Trigger from newsroom" | — | Never — no `@trigger.dev` here |
| Abandoned nextjs Trigger project | Deploy `proj_goasnwppulvszlccagqb` | Abandoned — live Engine is `proj_ntbjbrjuxjuduajhliae` in a47-trigger |

## Data stores (by product)

| Store | Used by | Purpose |
|-------|---------|---------|
| Supabase (Postgres + storage) | newsroom | Workspaces, lenses, content_outputs, credits, media |
| Neon `story` | a47news-nextjs | Published public articles |
| Postgres `article` + Redis | a47-trigger | Intel / draft / publish path for News Engine |

## Linear projects

| Repo | Linear project |
|------|----------------|
| a47-newsroom-platform-andre | **A47 Newsroom** |
| a47news-nextjs | **A47 News** |
| a47-trigger | **A47 Engine** |

See the `linear-tickets` skill (`.claude/skills/linear-tickets/SKILL.md`).

## Docs to load by task type (this repo)

| Task | Doc |
|------|-----|
| Platform gotchas | [docs/engineering/critical-invariants.md](../../../docs/engineering/critical-invariants.md) |
| Documentation map | [docs/README.md](../../../docs/README.md) |
| Architecture and workspace boundaries | [docs/engineering/architecture/overview.md](../../../docs/engineering/architecture/overview.md) |
| Agent / Workflow | [docs/engineering/agent-runtime/architecture.md](../../../docs/engineering/agent-runtime/architecture.md) |
| Past incidents | [docs/solutions/](../../../docs/solutions/) |

For News Engine prod diagnosis ("news not updating"), use nextjs doc `docs/solutions/developer-experience/operating-a47-engine-trigger-pipeline.md` while working in **a47-trigger**.
