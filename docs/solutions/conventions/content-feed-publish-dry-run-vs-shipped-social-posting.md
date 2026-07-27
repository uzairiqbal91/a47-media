---
title: "Content-feed publish route is a deliberate dry run — check src/lib/social/* before calling publishing unbuilt"
date: "2026-07-24"
last_updated: "2026-07-25"
category: docs/solutions/conventions
module: "Client workspace publishing / social posting capability map"
problem_type: convention
component: development_workflow
severity: medium
applies_when:
  - auditing whether social publishing or WordPress publishing is built in this repo
  - "reading the INTERNAL dry-run comment in src/app/api/content-feed/[id]/publish/route.ts"
  - writing or reviewing a plan or ticket that claims a publish flow posts to no real account or is unbuilt
  - reconciling a Linear ticket's stated status against actually-shipped publishing code
  - scoping a publishing-related plan (destination enablement, scheduling, analytics) to avoid duplicating a shipped connector
tags:
  - social-posting
  - publish-gate
  - dry-run
  - wordpress-publish
  - capability-audit
  - content-feed
  - postforme
  - self-serve-library
related_components:
  - tooling
  - documentation
---

# Content-feed publish route is a deliberate dry run — check src/lib/social/* before calling publishing unbuilt

## Context

Twice in one day (2026-07-24), a document assessing A47's social-publishing capability got the answer wrong the same way: it treated publishing as unbuilt when most of it already ships. First, the ENG-89 Linear ticket under the ENG-35 epic carried a "still unbuilt" framing that a full-board audit had to go back and correct in its own notes. Second, a feasibility reviewer (confidence 100) caught the Problem Frame of `docs/plans/2026-07-24-001-feat-operator-platform-backlog-plan.md` overstating the same gap while reviewing the draft plan. Both misreads trace to the same cue: the one publish button visible from a client workspace — the content-feed "Publish" action — is a deliberate internal dry run that posts to no live account. Read as proof publishing itself doesn't exist, it would have sized a plan around rebuilding a stack already live, duplicating a WordPress connector that had shipped the day before (PR #426, merged 2026-07-23). The risk was concrete: scoping 7 net-new destination legs (one per social platform) when 6 already work end to end and only need unifying behind a real client-facing button.

The pattern is corroborated across prior sessions: over five days of earlier work (research-source provenance, source-verification gating, a documentation refresh), every session that actually opened the publish route files found working, previously-built surfaces — LinkedIn, X, the social funnel, WordPress — rather than stubs; the misread arises specifically from reasoning about the dry-run button in isolation without checking the adjacent real surfaces (session history).

## Guidance

**The capability map.** Three things exist, of different shapes, and it's easy to mistake one for the whole system:

- **The dry run** — `src/app/api/content-feed/[id]/publish/route.ts` — is a conscious internal gate, not a stub. Its header (lines 14–23) says why: "The real social poster lives at `/api/social/post` and is wired only into the self-serve library. Pointing this client-surface button at it means connecting each client's OWN social accounts and treating every click as an irreversible outward post — a decision to make consciously, per client, not a default." The write it performs (~line 145) is explicit: "Mark published INTERNALLY. No `content_output_posts` rows, no external post." Note the dry run is only about the *external* call: it still runs the full gate chain (workspace actor resolution, onboarding gate, source-verification gate, claim check, compliance chokepoint) and performs a real internal state transition — the ENG-90 source-verification work treated this route as one of eight real, gated publish surfaces (session history).
- **The real 6-platform stack** already exists. `src/lib/social/postforme-client.ts` is a Post for Me aggregator client whose `CreatePostParams` type already carries a `scheduled_at?: string | null` field — present in the type, never assigned anywhere. `src/app/api/social/post/route.ts` defines `VALID_PLATFORMS` as `youtube, tiktok, facebook, instagram, linkedin, x` — all six, live. Supporting routes exist too: `connect`, `callback`, `disconnect`, `webhook` under `src/app/api/social/`, plus a reconciler cron at `src/app/api/cron/poll-postforme-posts/route.ts`. Shipped via PR #196. **Since ENG-89 / PR #438 it is reachable from the client-workspace flow as well as the self-serve library.** Note the per-platform modals under `src/components/library/` (`XPostModal`, `LinkedInPostModal`, and siblings) have no importers — `UnifiedPostModal` is the live composer; do not read their existence as evidence of a wired surface.
- **Per-client WordPress publishing is real and separate.** `publishToWordPress` in `src/lib/social/wordpress/wordpress-client.ts` runs through `src/app/api/social/wordpress/publish/route.ts`. It is workspace-exclusive — it refuses content with a NULL `client_workspace_id` — and posts to the client's own site with the client's own credentials. Shipped via PR #426, merged 2026-07-23.

**What's genuinely missing** (so the correction doesn't overcorrect): scheduling (the field exists on the wire type but no caller sets it — aggregator-plumbing latent capacity, not a shipped feature), and any engagement-analytics surface.

> **Updated 2026-07-25 (ENG-89 / PR #438).** Two items previously listed here as missing have shipped, and the "wiring gap" this doc described is closed:
>
> - **Format-aware destination enablement** — `getPostablePlatforms` derives the eligible platforms from the run's format spec and the actual generated output, and `/api/social/post` re-enforces the same matrix server-side (a crafted request for an ineligible platform gets a 422).
> - **Firing real social posts from the client-workspace flow** — `src/components/workspace/PublishDialog.tsx` now renders real per-platform buttons that post through `UnifiedPostModal` → `/api/social/post`, alongside a WordPress button that calls `/api/social/wordpress/publish`. The "intended platforms, for the record" checkboxes and the "does not post to a live social account yet" copy quoted in earlier revisions of this doc are gone.
>
> **The dry-run framing above still holds, and is the reason this doc is still worth reading.** `src/app/api/content-feed/[id]/publish/route.ts` is unchanged — line 145 still reads `// Mark published INTERNALLY. No content_output_posts rows, no external post.` What changed is that the dialog now offers real posting *alongside* that action, not that the action itself became live. "Mark as Published" still posts nothing outward.
>
> One consequence worth carrying forward: because the workspace dialog is now a real publishing surface, client content reaching it must clear an editorial approval gate. See [every publish surface must enforce the approval gate](publish-surfaces-must-all-enforce-the-approval-gate.md) — and note that enumeration found **six** platform-submitting routes, not the five a "social publishing" framing suggests.

> **Still true 2026-07-27 (ENG-185 / PR #468).** Re-verified: the route is unchanged in substance, and "Mark as Published" still posts nothing outward. One new detail worth carrying: this route is one of only **two** `assertPublishAllowed` callers that pass **no caption** (`:138`, three arguments; the other is the agent's `publish_content` at `src/lib/agent/agent-tools.ts:1275`). For a regulated graphic the chokepoint therefore validates the *stored* `infographic_image` caption rather than a request-supplied one — which is honest here precisely because a dry run ships nothing, but is the exact substitution that was a P0 on the surfaces that do ship. See [a publish gate must judge the string that actually ships](a-publish-gate-must-judge-the-string-that-actually-ships.md).

**Audit procedure.** Before writing "publishing is unbuilt" anywhere: (1) grep `src/lib/social/` and `src/app/api/social/` for what already exists — don't infer from one UI button; (2) if a dry-run route is the only thing visible from the surface in question, read its own header comments before concluding anything — this codebase's dry runs document their own reasoning; (3) score per destination leg, not as one binary "publishing" capability — WordPress, each of the 6 social platforms, and scheduling are independently real/unreal.

## Why This Matters

A planning document that gets this wrong sizes work incorrectly at the root: it would scope net-new builds for 6 platforms that need only a wiring change (client-workspace flow → existing `/api/social/post`), and it risks duplicating the WordPress connector that had just shipped. Because the mistake reproduces the same way from the same evidence (one dry-run button), it isn't self-correcting without a specific check — it recurred twice in a single day across two independent review passes (a Linear audit and a plan review), costing a manual correction each time instead of getting the map right once.

## When to Apply

- Auditing what publishing/distribution capability exists before scoping new work.
- Writing any plan, backlog, or requirements doc that touches "publishing," "social," or "distribution" — especially Problem Frame / current-state sections.
- Reviewing a claim that a capability is "verified absent," "unbuilt," or "not yet implemented" anywhere social publishing is concerned — treat it as a claim to verify against `src/lib/social/*`, not a given.
- Onboarding to the social-posting stack, or explaining to a client/stakeholder what "connect your accounts" currently does.

## Examples

**Wrong framing (ENG-89, before the self-correction):** "6-platform social publishing is still unbuilt" — treating the client-workspace dry-run button as proof the underlying capability doesn't exist.
**Corrected framing (same audit, same day):** "social NOT unbuilt — 6-platform Postforme stack live since #196; remaining = format-aware gating + fire publish from `PublishDialog`" — the gap is wiring the existing self-serve stack into the workspace flow, not building 6 new integrations. *(Historical record of that audit. Both remaining items shipped in ENG-89 / PR #438 — see the update note above.)*

**Wrong framing (draft Problem Frame, operator-platform backlog plan):** implicitly, "no real publishing path exists from a client workspace, so R1 must build 6 social destinations plus WordPress from scratch."
**Corrected framing (post-review, current doc text):** "The content-feed publish button is an internal dry run and no scheduling, engagement analytics, or client-facing surface exists; per-client WordPress publishing is the one leg that already ships for real... R1: unify the six social platforms as net-new legs with the already-shipped per-client WordPress leg behind one gated publish path, replacing the content-feed dry run." The corrected version scopes the six platforms as *legs to unify*, not *integrations to build*, and explicitly excludes WordPress from the build list.

## Related

- `docs/SOCIAL-POSTING.md` — describes the live 6-platform stack (all six via Post for Me since ENG-89; it previously documented LinkedIn as a direct integration) and the unified `/api/social/*` routes; the capability map above should stay consistent with it.
- [Every publish surface must enforce the approval gate](publish-surfaces-must-all-enforce-the-approval-gate.md) — the authorization rule that follows from the workspace dialog becoming a real publishing surface, and the full enumeration of the six surfaces.
- [Post for Me webhook Svix verification and poller fallback](../integration-issues/postforme-social-integration-webhook-svix-and-poller-fallback.md) — how posts actually settle once submitted, and the two ways the reconciler silently stopped covering rows.
- `docs/PUBLISHABILITY-MATRIX.md` — format-to-platform coverage source of truth; social-platforms-only and last audited 2026-04-17, so it predates the PR #426 WordPress leg — don't treat it as the complete destination map.
- `docs/ARCHITECTURE.md` — the "Social publishing" pipeline row (`content_output_posts` as status source of truth) and the note that the agent's `publish_content` tool is OFF by default.
- `docs/plans/2026-07-24-001-feat-operator-platform-backlog-plan.md` — the corrected plan; a positive example of per-leg scoping after the review caught the overstatement.
- `docs/solutions/integration-issues/postforme-social-integration-webhook-svix-and-poller-fallback.md` — implementation history of the PR #196 stack (webhook verification + poller fallback); a 2026-07-22 doc-refresh pass re-verified PR #196 against code while correcting that doc's stale references (session history).
- `docs/solutions/security-issues/social-media-posting-idor-cross-platform-hardening.md` — cross-platform posting hardening history; further evidence the stack is a live, invested-in surface.
- `docs/solutions/architecture-decisions/tiktok-direct-posting-vercel-after-pattern.md` and `docs/solutions/architecture-decisions/youtube-direct-posting-vercel-after-pattern.md` — the superseded direct-integration architecture; not the current model. (`docs/SOCIAL-POSTING.md` cites a `src/app/api/_deprecated-social/` holding area for these routes. That directory has **never existed** — `git log --diff-filter=A` finds no commit that added it. The real legacy routes live at `src/app/api/linkedin/*` and `src/app/api/x/*`, still deployed and callable. Corrected here 2026-07-25; the claim in `docs/SOCIAL-POSTING.md` remains.)
