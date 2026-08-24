# Documentation map

This index identifies the small set of documents that promise current repository truth. It does not attempt to classify every historical artifact in one pass.

## Authority order

When sources disagree, use this order:

1. Executable code, database schemas, and tests
2. Repository and nearest-path agent instructions
3. Canonical documentation
4. Operational runbooks
5. Decision records
6. Historical records

## Lifecycles

| Lifecycle | Promise |
|---|---|
| `canonical` | Current product or engineering truth; update it with the behavior it describes. |
| `runbook` | A current operational procedure; verify it on the declared review schedule. |
| `decision` | An immutable explanation of why a choice was made; supersede it instead of rewriting history. |
| `record` | A point-in-time plan, experiment, report, or solution with no freshness promise. |
| `archived` | Material that no longer applies and should not guide current work. |

Files under `plans/`, `brainstorms/`, `analysis/`, `solutions/`, `reports/`, and `archive/` are historical evidence. Other documents absent from [the catalog](catalog.json) are **unclassified**: verify their claims against code before relying on them.

## Current documents

| Document | Owner | Purpose |
|---|---|---|
| [Agent instructions](../AGENTS.md) | engineering | Repository routing and agent instructions |
| [Engineering hazards](../CLAUDE.md) | engineering | Non-inferable hazards and operating constraints |
| [Repository overview](../README.md) | engineering | Setup and supported product surfaces |
| [Concepts](../CONCEPTS.md) | engineering | Shared domain vocabulary |
| [Design system](../DESIGN.md) | product-design | Visual design system |
| [Product context](../PRODUCT.md) | product | Product boundaries, audience, voice, and positioning |
| [Documentation map](README.md) | engineering | Authority and lifecycle contract |
| [Architecture](ARCHITECTURE.md) | platform | Current technical architecture |
| [Workspace model](WORKSPACE-MODEL.md) | platform | Workspace tenancy and authorization |
| [Agent architecture](AGENT-ARCHITECTURE.md) | agent-runtime | Durable agency agent architecture |
| [Source fidelity](SOURCE-FIDELITY.md) | editorial-platform | Source grounding and verification gates |
| [Constraint enforcement](CONSTRAINT-ENFORCEMENT.md) | editorial-platform | Editorial constraint enforcement |
| [AI videos](AI-VIDEOS.md) | media | Supported providers and pipeline behavior |
| [Social posting](SOCIAL-POSTING.md) | platform | Social connection and publishing architecture |
| [Agent runtime runbook](runbooks/agent-workflow-runtime.md) | agent-runtime | Runtime operations and recovery |

## Change contract

Update the affected canonical document in the same pull request when code changes a documented route, workflow, schema, permission, provider, operational procedure, or supported product boundary. If the behavior and its contract do not change, no documentation update is required.

Run `npm run docs:check` to validate the catalog and local links in canonical documents and runbooks. Invalid entries and broken local links fail; an expired `reviewBy` date warns during the initial trial.
