---
title: Operator Platform Backlog - Plan
type: feat
date: 2026-07-24
topic: operator-platform-backlog
artifact_contract: ce-unified-plan/v1
artifact_readiness: requirements-only
product_contract_source: ce-brainstorm
execution: code
---

# Operator Platform Backlog - Plan

## Goal Capsule

- **Objective:** A prioritized P0/P1/P2 backlog that turns the platform into the single surface an internal operator uses to run 6–10 publisher clients at 5–10 pieces/day each — publish/scheduling spine first, then a queue-centric operator console with an AI reviewer routing what humans see, then analytics/report packs/client links, then coverage-plan autopilot.
- **Product authority:** This Product Contract. Brand/design constraints from `PRODUCT.md` and `DESIGN.md`; existing fail-closed publish gates stay authoritative and are never bypassed by anything in this plan.
- **Open blockers:** None. All outstanding questions are deferred to planning.

---

## Product Contract

### Summary

Build the operator-first platform for the publisher-service deal shape: real multi-platform publishing with scheduling from client workspaces, an AI reviewer with a per-client trust ladder that decides what needs human eyes, a per-workspace operator-approved learning loop, a cross-client operator console, engagement analytics with advertiser-facing report packs, and no-login client links for sensitive-item sign-off — organized as an unbounded prioritized backlog, not a dated roadmap.

### Problem Frame

The target client is a digital news publisher monetizing a main site (advertising plus subscriptions) and social channels (audience-as-advertiser-asset). They cannot afford a human content team, so A47 operators run their content operation as a service. The engagement is prospective — this plan designs ahead of the deal.

Today an operator servicing live clients does all four operational legs outside the platform: social publishing/scheduling, client comms and approvals, performance reporting, and content planning/tracking. The content-feed publish button is an internal dry run and no scheduling, engagement analytics, or client-facing surface exists; per-client WordPress publishing is the one leg that already ships for real (a per-workspace connector plus a gated publish route, merged 2026-07-23). The March 2026 product vision (approved) already named the same ceiling: roughly 5 clients per operator today against a 15–20:1 target, with the review loop called out as the manual, time-consuming bottleneck. Content quality is the second bottleneck: if generated output ships bad, the operator ends up reviewing everything by hand, and nothing they fix teaches the system.

### Key Decisions

- **Clients-per-operator is the tie-breaker metric.** When features compete, the one that raises how many clients one operator can run wins over cycle-time or per-piece polish. Target: 6–10 clients per operator at 5–10 pieces/day/client — the near-term milestone for this deal shape; the approved vision's 15–20:1 remains the long-term north star, and 6–10 governs this backlog's prioritization.
- **Ladder to a queue-centric console, not workspace-centric-only and not autopilot-first.** The publish/scheduling spine lands first (required by every shape), the cross-client console second, autopilot elements last as clients earn trust. Chosen over extending the per-workspace model (caps operator throughput) and over day-one autopilot (bets client relationships on unproven gate precision).
- **The AI reviewer graduates per client from review-assist to router.** It starts annotating while humans still approve everything; a client switches to router mode (pass auto-ships for non-sensitive pieces) only on measured precision, and sampled human spot-checks continue after graduation. Rubber-stamp risk is handled by calibration, not trust.
- **Failures rewrite before they escalate.** A reviewer fail triggers exactly one auto-rewrite from the critique (two total review attempts); only persistent failures reach the human queue, with critique history attached.
- **Learning is per-workspace, visible, and operator-approved.** Signals distill into proposed rules the operator approves into the client's editorial guideline / Master Lens. No silent memory, no auto-drift, no cross-workspace leakage — Brand RAG's cross-client leak is the cautionary precedent.
- **Client touch is magic links, not a portal.** No client login: shareable no-login pages for sensitive-item sign-off and report viewing. Sign-off is sensitive-items-only so the client never becomes the throughput bottleneck.
- **Operator alerting is in-app plus email digest only.** The in-app needs-attention inbox evolves from Mission Control's existing exception queue; no Slack/WhatsApp channels.
- **Both content front ends are supported.** A47-produced coverage (existing pipeline) and repurposing the client's own published articles (a new source type on the existing feed-ingest machinery), mixed per client.
- **Reviewer lenses are voice, slop, platform fit, and hook quality.** Factual accuracy stays with the existing fail-closed gates (source verification, claim check); the reviewer surfaces those verdicts rather than re-judging them. Full editorial judgment applies to text and captions; rendered media gets mechanical QA (plays, correct ratio).

### Actors

- A1. **Operator** — A47 staff member (e.g. Shahroz) servicing multiple client workspaces; the platform's primary user.
- A2. **Client stakeholder** — the publisher's contact; no account, interacts only through magic-link pages.
- A3. **Workspace agent** — the six-agent newsroom producing multi-format content per workspace.
- A4. **AI reviewer** — judges every outbound piece across the four lenses and routes it (ship, rewrite, or human queue).

### Requirements

**Publishing and scheduling spine (P0)**

- R1. An operator publishes a piece from a client workspace to the client's real connected destinations — the six social platforms (Facebook, Instagram, YouTube, TikTok, X, LinkedIn) as net-new legs, unified with the already-shipped per-client WordPress leg behind one gated publish path — replacing the content-feed dry run, with every existing publish gate still enforced.
- R2. Each workspace connects the client's own platform accounts, and connection health (expiring or expired credentials) is visible and alertable per client.
- R3. Any piece can be scheduled per platform; a scheduled publish runs unattended through the same gates, and a refusal or failure at fire time surfaces as an exception, never silently. Publishes record per-destination state; mixed outcomes mark the piece partially published, and retries are idempotent — touching only failed or unconfirmed destinations, with destination-specific exceptions persisting until resolved.
- R4. Known coverage gaps close or become explicit: video-to-LinkedIn publishing, an audio distribution path (or a clear unsupported state), and X's 280-character truncation shown to the operator before publish.
- R5. A content calendar shows planned, scheduled, and published pieces per client and across all clients, replacing external spreadsheets.
- R29. Client platform credentials and analytics tokens are sensitive data: least-privilege scopes, encrypted at rest, never exposed to the browser, logs, notifications, or exports, and revocable per client at offboarding. Publish destination resolution is hard-bound to the originating workspace so no path — including console batch actions — can post through another client's accounts.

**AI reviewer and learning loop (R6–R7: P0 · R8–R10, R30: P1)**

- R6. Every piece headed for publish receives an AI review verdict across four lenses — brand-voice adherence against the client's guideline, AI-slop detection, platform fit, and hook quality — with a per-lens critique.
- R7. A failed review triggers exactly one auto-rewrite from the critique (two total review attempts); a piece failing the second review lands in the human queue with its critique history. Rewrite-recovered passes form their own precision class: their router-mode auto-ship gates on that class's own measured precision, and they carry a higher spot-check sampling rate than first-pass passes.
- R8. Router mode is per-client and earned: graduation precision is computed from blind operator verdicts (on the calibration sample, the operator judges before seeing the reviewer's verdict) over a minimum labeled sample. Router mode runs under a per-workspace daily auto-publish cap and an explicit false-pass ceiling with automatic demotion to review-assist when breached, with sampled spot-checks continuing after graduation and a one-click revert. Clients in review-assist run at reduced daily volume until graduation, and one operator carries at most a planning-set number of clients in calibration simultaneously.
- R9. Learning signals are captured from operator edit diffs, operator rejection reasons, client feedback arriving through magic links, and per-post performance (the client-feedback source depends on R14's magic links; the other three work without it).
- R10. Signals distill into per-workspace proposed rules the operator approves into the client's guideline; every applied rule is auditable and revertible.
- R30. Before router-mode machinery is built, the four-lens reviewer is backtested offline against a corpus of historically operator-approved and operator-rejected pieces to establish achievable per-lens precision.

**Operator console (P1)**

- R11. Mission Control's exception queue evolves into the operator home: needs-review, scheduled-today, failed publishes, client feedback, connection health, and per-client cadence status across all assigned clients in one stream, ordered by urgency — failed publishes and expiring client sign-offs first, then needs-review and client feedback, then connection health and cadence status.
- R12. Queue items support batch actions (approve, reject, reschedule) with one-click drill-down to the piece. A batch action reports per-item outcome (success or failure with reason), never a single aggregate result.
- R13. An in-app notification center plus an email digest carry the same exception classes: failed publishes and expiring sign-offs notify immediately (critical); needs-review and client feedback ride the console and daily digest; connection health and cadence status are digest-only — consistent with AE1 and AE6.
- R28. Every surface this plan introduces — console actions including batch, scheduling, client-feedback intake, learning-signal capture, and report generation — enforces the existing workspace authorization predicate (creator-or-staff) on each side-effecting call and writes an audit record naming actor, workspace, and piece.
- R31. Operator-queue actions record timestamps sufficient to compute time-per-review and auto-ship rate per client.

**Client links and comms (P1)**

- R14. A sensitive-flagged piece generates a no-login magic-link page where the client approves, rejects, or comments; verdicts flow back into the operator queue and the learning loop. Verdicts bind to an immutable content version — any change to text, caption, or rendered media after approval voids it and requires renewed sign-off, mirroring the compliance gate's approved-artifact pinning. An unanswered sign-off becomes an aging exception in the operator queue after a per-workspace response deadline; the piece stays held, and the operator may withdraw, resend, or expire it.
- R15. Per-workspace sensitivity rules decide what requires client sign-off (topics, advertiser mentions, categories), and an operator can flag any piece manually.
- R27. Magic links are per-artifact-scoped, unguessable, expiring, and revocable (auto-revoked when the piece's flag or content changes); state-changing actions are replay-protected and rate-limited, and every client verdict and comment is audited against the specific link that produced it. Possession of a link grants nothing beyond its one artifact; concrete lifetimes and token format are planning decisions.

**Analytics and reporting (P1)**

- R16. Published posts accumulate per-platform engagement metrics (views, likes, comments, shares) attached to the piece, with metric availability tracked per platform.
- R17. Audience size per platform per client is tracked over time.
- R18. Site traffic and social-referral reporting is included when the client grants site-analytics access, with a stated degraded mode (platform metrics only) when they do not.
- R19. A branded advertiser-facing report pack assembles engagement, audience growth, and site traffic per period, shareable by magic link and exportable. Unavailable or stale metrics render as explicit labeled states — never zeros, never silent omission — mirroring R18's not-connected pattern.

**Content front ends (P1)**

- R20. The platform ingests the client's own published articles (their WordPress/RSS) as repurposing source material, offering the multi-format flow when new articles appear. Ingest fetches are restricted to the client's registered site domain through the existing SSRF-guarded fetch path, and ingest-derived content is untrusted input — provenance-tracked, unable to override instructions or trigger privileged actions, and subject to the same review lenses and publish gates as A47-produced coverage.
- R21. The workspace agent reaches every operator-needed format without leaving chat — the authoritative set is text, carousel/graphic, infographic, audio, image, and video — closing today's gaps where video is absent from the full-pipeline modality and infographic is listable but not producible.

**Autopilot rung (P2)**

- R22. Each client can carry a coverage plan — cadence, format mix, platform mix, sensitivity rules — that the agent executes continuously while the operator tunes the plan and clears exceptions.
- R23. Autopilot ships with a per-client kill switch distinct from R8's revert: the kill switch returns the client to review-assist AND pauses coverage-plan production entirely (full-manual). In both revert and kill-switch cases, already-scheduled unattended posts are immediately held for operator review, and platform-side queued posts are withdrawn where the platform API allows. When R8's daily auto-publish cap is reached, auto-publishing stops for the day and remaining eligible pieces queue visibly with their next eligible slot — nothing is silently discarded.
- R24. Pieces can be marked sponsored, carrying disclosure handling and advertiser tagging through publish and into the report pack.

**Bug fixes (P0 hygiene)**

- R25. Master Lens "Mark Definitive" resubmit no longer 500s (the promote function reads a column that does not exist on resubmit — ENG-122).
- R26. Compliance retraction gains per-platform delete so retracting a piece actually removes live posts instead of recording them as still-live.

### Key Flows

```mermaid
flowchart TB
  S[Source: monitored news or client article] --> G[Agent produces multi-format piece]
  G --> RV{AI review: 4 lenses}
  RV -->|pass, non-sensitive, router mode| SCH[Schedule per plan]
  RV -->|pass, non-sensitive, review-assist| HQ
  RV -->|pass, sensitive| CL[Client magic link]
  RV -->|fail| RW[Auto-rewrite from critique, one rewrite]
  RW --> RV
  RW -->|still failing| HQ[Operator queue]
  CL -->|approve| SCH
  CL -->|reject / comment| HQ
  HQ -->|operator approves| SCH
  SCH --> PUB[Publish through existing gates]
  PUB --> MET[Metrics accrue per post]
  MET --> RPT[Report pack]
  HQ -. edits & reasons .-> LR[Proposed rules]
  CL -. feedback .-> LR
  MET -. performance .-> LR
  LR -->|operator approves| G
```

- F1. **Steady-state piece.** **Trigger:** a coverage-plan slot or an operator request. **Steps:** agent produces the piece; AI reviewer judges; pass routes to schedule (router mode) or operator approval (review-assist); publish runs through existing gates; metrics accrue. **Covers R1, R3, R6, R8, R16.**
- F2. **Sensitive piece.** **Trigger:** sensitivity rules or manual flag. **Steps:** magic-link page goes to the client; approval schedules the piece; rejection or comments return it to the operator queue and feed the learning loop. **Covers R14, R15, R9.**
- F3. **Scheduled publish failure.** **Trigger:** a gate refuses or a platform errors at fire time. **Steps:** the piece is held, an exception lands in the console, critical notification fires; the operator resolves and reschedules. **Covers R3, R11, R13.**
- F4. **Learning round-trip.** **Trigger:** an operator edits or rejects, a client comments, or performance data lands. **Steps:** signals distill into a proposed rule; the operator approves it into the client's guideline; future generation and review consume it. **Covers R9, R10.**
- F5. **Graduation.** **Trigger:** blind-verdict precision for a client clears the bar over the minimum labeled sample. **Steps:** the operator is offered router mode; enabling it auto-ships passing non-sensitive pieces under R8's daily cap and false-pass ceiling; spot-check sampling continues; R8's one-click revert steps the client back to review-assist, and R23's kill switch (autopilot rung) additionally pauses production. **Covers R8, R23.**

### Acceptance Examples

- AE1. **Covers R3, R11, R13.** Given a scheduled post whose claim check refuses at fire time, when the schedule fires, then nothing publishes, an exception with the refusal reason appears in the console, and a critical notification is sent.
- AE2. **Covers R6, R7.** Given a piece that fails the voice lens twice (original plus one rewrite), when the second review fails, then it lands in the operator queue with both critiques and never publishes on its own.
- AE3. **Covers R18, R19.** Given a client who has not granted site-analytics access, when their report pack generates, then engagement and audience sections render normally and the site-traffic section shows a not-connected state rather than empty charts.
- AE4. **Covers R14, R9.** Given a sensitive piece rejected by the client through its magic link, when the verdict lands, then the piece is blocked from publishing and the rejection reason is captured as a learning signal.
- AE5. **Covers R8, R3.** Given a router-mode client and a non-sensitive piece passing all four lenses, when review completes, then the piece schedules without any human touch and is eligible for spot-check sampling.
- AE6. **Covers R2, R3, R13.** Given an expired Instagram connection, when its next scheduled post approaches, then the Instagram post is held as a connection exception, other platforms publish normally, and the health alert appears in the console and digest.

### Success Criteria

- One operator runs 6–10 clients at 5–10 pieces/day/client with publishing, approvals, reporting, and planning all handled in-platform — presuming a majority of that operator's clients have graduated to router mode.
- Human touches per published piece fall as clients graduate — measured by auto-ship rate and time-per-review via R31's queue timestamps.
- Reviewer precision is continuously measured; router mode exists only where precision is proven.
- Client-facing quality holds as autonomy rises: client rejection rate and post-graduation spot-check failure rate stay under a stated per-client bar.
- A representative operator runs a full mixed multi-client day — planning, approvals, exceptions, reporting — from the platform without opening a parallel spreadsheet.
- Every client receives a report pack per period without manual assembly.

### Scope Boundaries

**Deferred for later**

- Full client portal with login and roles.
- Slack/WhatsApp alerting channels.
- Subscription/paywall conversion tooling on the client's site.
- Advertiser-side CRM or sponsored-deal booking (the report pack is the advertiser-facing artifact).
- Multi-operator assignment and handoff (cross-staff visibility already covers shared access).

**Outside this product's identity**

- A generic self-serve social scheduler — the operator servicing clients is the user, not the public.
- Replacing the client's CMS — their site stays theirs; the platform publishes into it.

### Dependencies / Assumptions

- Clients grant access to their own social accounts and WordPress; site-analytics access is optional and degrades gracefully.
- Per-platform metric availability through the existing posting aggregator varies and must be verified during planning; LinkedIn posts through direct OAuth, and X has no thread support.
- Reviewer and learning costs ride the existing OpenRouter stack and must keep the per-story cost envelope intact.
- Volumes (6–10 clients, 5–10 pieces/day) are targets from a prospective deal shape, not measured demand.
- Existing fail-closed gates (compliance chokepoint, source verification, claim check) remain authoritative beneath everything here.

### Outstanding Questions

**Deferred to Planning**

- Reviewer precision threshold and sampling-window size for router-mode graduation.
- Which per-platform engagement metrics the aggregator can supply versus per-platform API work.
- Default sensitivity-rule set offered at client onboarding.
- Report-pack default cadence (weekly vs monthly) and export format.
- Magic-link lifetime, revocation, and abuse posture.
- Numeric per-story cost ceiling, and whether initial review, rewrite re-reviews, and learning distillation count inside it.

### Sources / Research

- `docs/PRODUCT-VISION-Q2Q3-2026.md` — approved March 2026 vision this plan converges with: autonomy levels with daily caps and kill switch, auto-approve skeleton (`autoApproveThreshold`), 15–20:1 clients-per-operator target, client reporting and operational analytics sections (largely unbuilt).
- `docs/PUBLISHABILITY-MATRIX.md` — current format-by-platform coverage; names the video-to-LinkedIn and audio gaps and X truncation.
- `src/app/api/content-feed/[id]/publish/route.ts` — the dry-run publish and the full gate order a real publish must preserve.
- `src/lib/social/postforme-client.ts` — the aggregator client already accepts a `scheduled_at` field no caller sets.
- `src/app/api/social/wordpress/publish/route.ts` plus the per-workspace WordPress connector — the already-shipped real publish leg that R1 unifies rather than rebuilds.
- `src/lib/feed/sources.ts` and the feed-ingest cron chain — the existing ingest machinery R20 extends with a client-site source type.
- `src/lib/mission-control/exceptions.ts` — the existing cross-client exception stream the console evolves from.
- Verified absent (2026-07-24): engagement metrics anywhere in the schema, client-facing pages of any kind, client-site read-back/ingest, video modality in the agent's full pipeline. Verified present: ENG-122's nonexistent-column read in the promote function.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns the prioritized backlog and its product decisions; the breakdown below is the current understanding, not a committed roadmap. Each group is a candidate for its own implementation plan. Checkpoint: the publishing spine must prove itself with at least one live client against the 6–10-clients hypothesis before the P1/P2 groups are authorized for build, and the P1 tiers are revalidated against that client's observed workflow.

- **Publishing and scheduling spine (R1–R5, R29)** — first; every later group depends on real publishing existing.
  - Enables: operator console (exceptions need real publishes to watch), analytics (metrics need real posts), autopilot.
- **AI reviewer and learning loop (R6–R10, R30)** — can start alongside the spine; router mode only matters once auto-publishing exists.
  - Enables: autopilot; shares the sensitivity rules with client links.
- **Operator console (R11–R13, R28, R31)** — depends on the spine; evolves the existing Mission Control exception queue.
- **Client links (R14–R15, R27)** — depends on sensitivity rules; shares the magic-link mechanism with report packs.
- **Analytics and reporting (R16–R19)** — depends on the spine; report packs additionally depend on client links for sharing.
- **Content front ends (R20–R21)** — can proceed independently of everything above.
- **Autopilot rung (R22–R24)** — depends on spine, reviewer graduation, and console maturity.
- **Bug fixes (R25–R26)** — can proceed independently now.
