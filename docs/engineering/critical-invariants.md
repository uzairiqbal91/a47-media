# Critical Engineering Invariants

**Status:** Current cross-cutting safety reference  
**Last reviewed:** August 29, 2026

This document records engineering hazards that are difficult to infer from one implementation site. Read the relevant section before changing database access, authorization, publishing, source handling, writing constraints, durable agent effects, media billing, or deployment boundaries.

Code, database schemas, and tests remain authoritative. Do not add a rule here when the behavior is obvious from code; document it beside the implementation instead.

## Database

- Never query `brand_kits` directly. Use `resolvePersonalBrandKit` for reads and `getOrCreatePersonalBrandKitId` for writes in `src/lib/brand/personal-brand-kit.ts`; direct legacy `publisher_id` filtering breaks after workspace migration.
- Article privacy depends on the app-code filter `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')`; `news` RLS does not provide a backstop.
- Validate cursor timestamps and UUIDs before interpolation.
- Every `credits` column is shipped to browsers through Supabase Realtime; never add sensitive columns.
- The writer reads the current saved editorial guideline, not the last approved version. Approval is a recorded milestone, not a switch; never restore an `is_approved` read filter.
- A master-lens save must carry all fifteen writer-constraint columns, including `writer_constraints_confirmed_at`; otherwise ordinary edits silently reset the client to `HOUSE_DEFAULT_CONSTRAINTS`.
- Brand visuals come from `brand_kits.visual_identity`; do not guess colours or fonts. `loadResolvedVisualSystem()` is unwired and intentionally throws, so do not wire it without repairing its deleted-contract dependency.

## Authorization and publishing

- Workspace access uses one predicate: `created_by = actor OR is_staff(actor)`, resolved by `resolveWorkspaceActor()`. Side-effecting tools re-verify the actor and never act as the service identity.
- Client-section `SECURITY DEFINER` RPCs must revoke access from `authenticated` and `PUBLIC`, then grant only `service_role`.
- Every publish surface must call `blockedByApprovalGate` using server-owned `output.client_workspace_id`, never a request field.
- Read onboarding status only through `isWorkspaceUnlocked()` (fail closed); `markMasterDefinitive` is the sole writer. `publish_content` is off by default. LinkedIn OAuth is confidential-client only. Social status truth lives in `content_output_posts`.

## Source fidelity and writing constraints

- The writer and claim gate must consume the same `sv.excerpt`. Run `selectCitedSurvivors` once and use its result for both writing and `news.sources`.
- A pasted URL is the source. If unreadable, return no content; never replace it with a search fallback.
- Social-host exemptions require a reader adapter. Social-only cited sets are `factual_unverified`, never `creative`.
- `ClaimCheckResult.overridable` is true only for a completed adverse verdict, never a judge failure or skip. The server recomputes `body_hash`; the agent cannot self-acknowledge. Opus 5 claim checks need calling surfaces longer than the judge's 60-second timeout.
- Constraint enforcement runs only at the writer article seam through the whole-piece loop. Keep every shipped slop pattern detect-only; do not revive the Haiku span rewriter.
- Constraint enforcement is enabled only when both `CONSTRAINT_ENFORCEMENT_ENABLED === 'true'` and `CONSTRAINT_ENFORCEMENT_WORKSPACES` include the workspace. Both halves fail closed.
- Every decline writes a record. Preserve the explicit `declarationLoadFailed` flag. Unconfirmed workspaces receive `HOUSE_DEFAULT_CONSTRAINTS`, with both forbid flags false.
- The fidelity comparator must not fire on a sentence split produced by the loop's own repair.

## Durable agent and media

- Newsroom chat uses Vercel Workflow DevKit, never Trigger.dev. `WorkflowAgent` is the only chat runtime; do not restore a request-bound loop or runtime flag.
- Side effects go through the durable effect ledger. `indeterminate` is not `failed`: escalate it for human review and do not refund automatically.
- An `idempotencyKey` does not guarantee exactly-once execution. `registration.timeoutMs` only covers the isolated executor path.
- Agent routing reuses existing generators; do not add parallel generators or store chain-of-thought.
- New media providers require the SSRF allowlist plus CSP `media-src` and `connect-src`. New model IDs require the corresponding database constraint migration.
- Media billing deducts upfront and refunds on failure. Use the generation-specific refund RPC because each idempotency guard is table-specific.
- Kling can return HTTP 200 with a non-zero failure code. Over-limit submissions requeue with the charge held and must use `klingSubmitOptionsFromStored()`.
- Until retired media code is removed, preserve its safety invariants: manual-run `story_*` DDL, archive semantics, both-path `video_generation_id` cleanup, and generation-specific refunds.
- AI Voice billing uses `billableCharacters` and `calculateVoiceCreditCost`; `countWords` is display-only and must never determine charges.

## Build and merge safety

- Do not use `next/dynamic` with `{ ssr: false }` in Server Components.
- `/api/webhook/n8n-images` must await its response; `imageUrls` and `sourceImageUrls` are JSON arrays, and source URLs need `/public/`.
- The template manifest lives in `S-W-Leong/a47-10x-team-plugins`. An expired Vercel `GITHUB_TOKEN` breaks prebuild.
- After merging upstream, inspect `git diff HEAD~1 HEAD --stat`; never resolve the whole merge by accepting one side.
- A red `main` is a stop-the-line condition. Compare failing test names against main; ownership does not make failures safe to ignore.

## AI providers and design

- LLM, vision, and search calls route through registries and clients under `src/lib/ai/` using OpenRouter.
- The approved direct image exceptions are Seedream through BytePlus/Ark and Nano Banana Pro through Google using `GEMINI_API_KEY`. Add no third exception without an explicit decision.
- Follow existing components, typography, colour tokens, and layout conventions in code. Benchmark `a47media.com`.
