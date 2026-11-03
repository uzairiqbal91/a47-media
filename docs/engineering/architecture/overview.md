# System Architecture

**Status:** Current system context
**Last reviewed:** August 24, 2026

This document explains boundaries that span multiple parts of the repository. Code, database schemas, and tests remain authoritative for routes, provider capabilities, model identifiers, pricing, environment variables, and implementation details.

## Product boundary

One codebase hosts two products:

| Product | Primary routes | Purpose |
|---|---|---|
| Consumer platform | `/dashboard/**` | Standalone AI Images, AI Videos, and Audio Studio with a shared media library |
| Agency operating workbench | `/mission-control`, `/w/[workspaceId]/**` | Invite-only client operations, agent workflows, automations, approvals, and publishing |

They share infrastructure but not product navigation, permissions, onboarding, or positioning.

Story Studio, Reels/Paper Explainer, and AI Avatars are retired. Remaining code and data in those domains are legacy removal scope, not supported architecture or extension points.

## System context

```text
Browsers
   |
   v
Next.js application on Vercel
   |-- Consumer dashboard
   |-- Agency Mission Control and client workspaces
   |-- API routes and scheduled endpoints
   |-- Durable Workflow DevKit agent entrypoints
   |
   +--> Supabase/Postgres: identity, product records, credits, audit state
   +--> Supabase Storage: user and generated media
   +--> OpenRouter: language, vision, and search workloads
   +--> Direct media providers: image, video, voice, and publishing adapters
```

The application is a modular monolith backed by external managed services. Domain boundaries are expressed through route groups and `src/lib/**` modules rather than independently deployed business microservices.

## Application surfaces

### Consumer platform

Consumer pages live primarily under `src/app/dashboard/`. Supported generation domains have their own API routes and modules:

- `src/app/api/ai-images/` and image-generation code under `src/lib/ai/`
- `src/app/api/ai-videos/` and the video provider/model registries under `src/lib/ai/`
- `src/app/api/ai-voice/` and voice/billing modules under `src/lib/ai/`, `src/lib/audio/`, and `src/lib/credits/`
- `src/app/api/audio-scenes/`, `src/lib/ai/audio-scene-*`, and `src/workflows/audio-scene-generation.ts` for separately billed, durable Sound Scene generation
- `src/app/api/media-library/` and the shared dashboard library

The registries and route implementations own the current provider list and generation contracts.

Audio Studio lives at `/dashboard/ai-audio`; the legacy `/dashboard/ai-voice` route redirects to explicit Voiceover mode. Sound Scene is the default only for the enabled cohort. Voiceover retains its existing API and character billing. Sound Scene uses private reference snapshots and output storage, its own atomic charge/refund identity, and a claimed durable provider submission; an indeterminate provider outcome is observed without automatic resubmission or refund. Allowlisted Music mode uses separate generation records, a claimed durable Lyria interaction, fixed one- or two-credit pricing, private MP3 output, and explicit operator reconciliation for uncertain outcomes. Media Library keeps the `voice` type and distinguishes Music, Sound Scene, and Voiceover through `audioSourceKind`.

Sound Scene requires both the server feature flag and user allowlist. Image and timing flags default off and are independently gated. When timing is enabled, the UI records 100-millisecond start/end dialogue windows and the Seed Audio adapter serializes them as `[start:end]` provider syntax; development tests do not substitute for provider acceptance.

### Agency operating workbench

Agency surfaces are deliberately access-restricted:

- `src/app/mission-control/` — staff cockpit and client onboarding
- `src/app/w/[workspaceId]/` — client workspace chat, content, library, brand, automation, and configuration surfaces
- `src/app/api/agent/` — durable agent conversation and execution endpoints
- `src/app/api/clients/`, `src/app/api/workspaces/`, and `src/app/api/w/` — workspace and client operations
- `src/app/api/content-feed/`, `src/app/api/compliance/`, and publishing adapters — review and controlled outward effects

The marketing names Pulse, Verify, Canvas, Editorial, Studio, and Press do not describe runtime modules or a required execution sequence.

## Durable agent runtime

Agency chat uses Vercel Workflow DevKit. The active implementation is split across:

- `src/lib/agent/` — tool registry, policy, routing, execution, effects, and runtime support
- `src/workflows/` — durable workflow entrypoints
- `src/app/api/agent/` — HTTP transport and task/conversation surfaces
- `src/components/workspace/` — persisted workspace chat UI

There is no Trigger.dev newsroom runtime and no supported request-bound agent loop. Side-effecting tools must retain authorization, approval, idempotency, and durable-effect protections. See the [agent architecture](../agent-runtime/architecture.md) and [critical engineering invariants](../critical-invariants.md).

## Data and authorization

Supabase supplies authentication, Postgres, Realtime, and object storage.

The principal data domains are:

- accounts, publishers, credits, and transactions;
- client workspaces, membership/access state, onboarding, and audit records;
- brand kits, brand assets, House Lens versions, and editorial guidelines;
- conversations, messages, agent tasks, durable effects, and generated content;
- media-generation records and stored assets;
- publishing connections, attempts, approvals, and status reconciliation.

Database migrations and generated types own exact table and column contracts.

Workspace access uses the shared workspace-actor resolution path. A service identity is not user authorization: API routes and agent effects must establish the human actor and re-check access at the side-effect boundary. Security-definer functions must expose only the intended service-role surface.

## Content and publishing pipeline

Agency content passes through a sequence of independently enforced seams:

```text
source acquisition
  -> source selection and grounding
  -> writing and format generation
  -> client constraint enforcement
  -> claim/compliance checks where applicable
  -> persisted review state
  -> approval and publish gates
  -> platform adapter
  -> status reconciliation
```

The browser never owns the final publish decision. Server-side code derives workspace identity, content state, approvals, source/claim status, and platform eligibility from persisted records. Failure or indeterminate state must not be converted into permission.

The detailed safety rules live in the [critical engineering invariants](../critical-invariants.md) and in code beside each gate.

## Credits and external effects

Generation is generally charged through an insert-first, deduct-before-provider pattern:

1. Create a durable generation record.
2. Reserve or deduct credits through the domain-specific database function.
3. Submit to the provider.
4. Reconcile completion through webhook or polling state.
5. Refund through the generation-type-specific path when a definitive failure qualifies.

Provider identifiers, prices, rate limits, and credit amounts are intentionally excluded from this document. Their constants, registries, database functions, and tests are the source of truth.

## Media processing

The Next.js application owns request validation, generation records, billing, provider submission, media processing, and status APIs.

Provider media must pass the repository’s network allowlists, content-security policy, storage, and reconciliation rules. Do not treat a successful HTTP status as proof of a successful provider job when the provider contract includes body-level status codes.

Reel templates (the screens, layout, pace and landscape fit every reel of a brand follows, and how they are made from one example reel) are described in [reel-templates.md](reel-templates.md).

## Runtime assets

Production prompts and templates are colocated with their owners:

- `src/lib/ai/prompt-assets/` — Markdown prompt guidance loaded by AI modules
- `supabase/email-templates/` — authentication email templates
- TypeScript prompt builders beside their schemas and consumers

General documentation under `docs/` must not become a production runtime dependency.

## Deployment and operations

- The Next.js application and scheduled endpoints deploy to Vercel.
- Supabase migrations and infrastructure files live under `supabase/`.
- Operational procedures belong with the scripts, configuration, and code that own them; safety-critical cross-cutting constraints live in the [critical engineering invariants](../critical-invariants.md).

Secrets stay in deployment environment configuration. Never copy a live secret inventory into documentation.

## Change rules

Update this document only when a cross-cutting boundary changes, such as:

- adding or separating a deployable system;
- changing the consumer/agency product boundary;
- replacing the durable agent runtime;
- changing the system-wide authorization or publishing model;
- moving ownership of runtime prompts, billing, storage, or media processing.

Do not update it for individual routes, models, prices, environment variables, or implementation checklists. Those belong in code, tests, Linear, or Git history.
