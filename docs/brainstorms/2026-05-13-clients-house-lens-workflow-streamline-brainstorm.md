---
date: 2026-05-13
topic: clients-house-lens-workflow-streamline
---

# Clients-Section House Lens — Workflow Streamline + Master Lens API

## Summary

Collapse the five-step Clients House Lens accordion into a three-step linear pipeline (Sample → Q&A → Master Lens) with auto-advancing transitions, auto-grown answer textareas, transcript-only interview capture, and a single click that chains Q&A-lens and Master-lens generation in the background. Replace the markdown Master Lens display with editable cards, add PDF + Markdown export, drop the metadata block in favor of a new "Additional Context & Guardrails" section, and expose a bearer-token-protected `GET /api/v1/clients/[workspaceId]/master-lens.md` endpoint so a separate internal app can pull the current definitive lens.

---

## Problem Frame

AMs running the Clients-section House Lens pipeline today work against the workflow rather than with it. Four pain points compound across a single client onboarding:

1. **Trapped on the client page.** `/dashboard/clients/[workspaceId]` has no back affordance — the only way back to the clients list is to click the Clients icon in the sidebar.
2. **Accordion friction.** Steps are gated by completion but progression requires manually clicking the next accordion header. Even when Step 1 is complete and the user is ready to continue, the wizard makes them find and click the Step 2 row.
3. **Cluttered Q&A capture.** Before "Generate Questions" runs, the six empty answer textareas already render — eating vertical space and creating false affordances. Manual mode adds a second tab no AM uses. After "Extract from Transcript", the AI-synthesized answers land inside fixed-height textareas that force internal scrolling per section.
4. **Steps the user never actually decides on.** Step 3 (Q&A Lens) exists as a UI gate even though the AM never edits its output — they generate it only to unlock Step 4. Step 4 (Master Lens) then asks them to click "Generate Master Lens" as if the choice were theirs. Step 5 (Editorial Guideline) is no longer used at all but still occupies the wizard.

Separately, a sibling internal app needs to consume the Master Lens as input to its own agent workflows. There is no API today — the lens lives only inside this app's UI.

The cost is friction across every client onboarding the team does, plus a structural block on reusing the Master Lens as input elsewhere.

---

## Actors

- A1. **A47 Staff (AM)**: Operates the Clients section; runs the sample → interview → master pipeline for each client; edits and approves the Master Lens; downloads it for client review.
- A2. **Internal Consumer App**: A separate internal A47 application (not this Next.js project) that fetches the current definitive Master Lens as `.md` to feed its own agent workflows.
- A3. **Sample-Lens Generator (AI)**: Server-side AI call that reads pasted samples and emits the Sample Lens.
- A4. **Q&A-Lens Generator (AI)**: Server-side AI call that reads the interview answers and emits the Q&A Lens (background-only after this change).
- A5. **Master-Lens Generator (AI)**: Server-side AI call that synthesizes Sample Lens + Q&A Lens into the Master Lens.

---

## Key Flows

- F1. **Sample Lens → Continue**
  - **Trigger:** A1 lands on a client workspace page with 3–10 pasted sample articles saved.
  - **Actors:** A1, A3.
  - **Steps:** (1) A1 clicks "Generate Sample Lens" on Step 1. (2) A3 runs; the rendered Sample Lens appears inline and editable. (3) A1 either edits → Save, or leaves clean → clicks Continue. (4) Step 1 collapses, Step 2 auto-opens.
  - **Outcome:** Sample Lens persisted; Step 2 is active without the AM having to click an accordion header.
  - **Covered by:** R1, R2, R3, R4, R5.

- F2. **Interview capture (transcript-only)**
  - **Trigger:** A1 enters Step 2 with no question set yet.
  - **Actors:** A1, A4 (only via the Generate House Lens button later).
  - **Steps:** (1) Step 2 shows only the question-generation control — answer textareas are hidden. (2) A1 clicks "Generate Questions"; the six-section question set appears. (3) A1 pastes the interview transcript and clicks "Extract from Transcript". (4) The six answer textareas appear with AI-extracted text, sized to fit their content (no internal scrollbars). (5) A1 optionally edits any section; Save Answer activates per section only when dirty. (6) A1 clicks "Generate House Lens".
  - **Outcome:** Interview answers persisted; the user is taken directly to Step 4 while Q&A-lens + Master-lens generation run in the background.
  - **Covered by:** R6, R7, R8, R9, R10, R11, R12.

- F3. **Generate House Lens → Master Lens auto-runs**
  - **Trigger:** A1 clicks "Generate House Lens" at the end of Step 2.
  - **Actors:** A1, A4, A5.
  - **Steps:** (1) UI navigates to Step 4 with a single in-progress state. (2) A4 runs in the background to produce the Q&A Lens. (3) On success, A5 runs to synthesize the Master Lens. (4) On success, Step 4 renders the Master Lens as cards. (5) On failure of either generator, Step 4 shows a single retry affordance with a plain-language error.
  - **Outcome:** A1 sees the rendered Master Lens without having clicked any intermediate generation button.
  - **Covered by:** R13, R14, R15, R16, R17.

- F4. **Master Lens — edit, download, expose**
  - **Trigger:** A1 is on Step 4 with a generated Master Lens.
  - **Actors:** A1, A2.
  - **Steps:** (1) A1 reads the Master Lens cards. (2) A1 optionally edits any section inline; Save commits and re-renders that card. (3) A1 clicks Download PDF (to email the client) or Download Markdown (to save locally). (4) Independently, A2 calls `GET /api/v1/clients/[workspaceId]/master-lens.md` with its bearer token and receives the current definitive Markdown.
  - **Outcome:** A1 can deliver the Master Lens by email; A2 can consume it programmatically.
  - **Covered by:** R18, R19, R20, R21, R22, R23, R24, R25, R26.

---

## Requirements

**Navigation**

- R1. The client-detail page (`/dashboard/clients/[workspaceId]`) shows a back affordance that returns the user to the clients list (`/dashboard/clients`).

**Step 1 — Sample Lens**

- R2. The Sample Lens output is editable inline after generation (per-section text editing, not a single textarea).
- R3. When the Sample Lens has unsaved edits, a **Save** button is active and a **Continue** button is hidden or disabled.
- R4. When the Sample Lens is clean (just generated, or saved after an edit), **Continue** is the active primary action.
- R5. Clicking Continue collapses Step 1 and auto-opens Step 2 in a single transition.
- R6. The sample-article count remains MIN=3, MAX=10 (no change from today).

**Lens-from-Sample prompt quality**

- R7. The Lens-from-Sample prompt is updated so each section produces evidence-anchored bullets: every claim cites a short verbatim quote and the originating sample number. Multi-paragraph prose is replaced with this bullet+quote shape.
- R8. The Lens-from-Sample prompt instructs the model to extract a per-section observable-pattern checklist (sentence-length tendency, hook type, paragraph rhythm, signature openers, recurring phrases, formatting tics such as em dashes, all-caps, lists, FAQ blocks).
- R9. The Lens-from-Sample prompt requires a per-section "Signals & Uncertainties" subsection that separates what was observed in the samples from what could not be inferred and needs confirmation in the interview.
- R10. The Lens-from-Sample prompt captures per-section "Avoidances / anti-patterns" — words, framings, or formats consistently absent across the samples — grounded only in observed evidence (no fabrication).

**Step 2 — Interview (transcript-only)**

- R11. The Manual interview mode is removed entirely. Transcript mode is the only path.
- R12. Before "Generate Questions" runs, the six per-section answer textareas are hidden (or not yet rendered). The control to generate questions is the primary visible affordance.
- R13. After "Extract from Transcript" returns, the six answer textareas appear pre-populated with the extracted text and are visible and editable.
- R14. Each answer textarea auto-grows so its full content is visible without an internal scrollbar. (The page itself may scroll; the textarea does not.)
- R15. Each section's **Save Answer** button is inactive when the textarea matches the last-saved value and active when the textarea differs from it (per-section dirty state).
- R16. The button currently labeled "Generate House Lens by Q&A" is renamed to **Generate House Lens**.

**Step 3 — Q&A Lens (hidden from UI)**

- R17. The Q&A Lens step is removed from the visible step list. Its generation still runs server-side as an intermediate input to the Master Lens, triggered by the Generate House Lens action.

**Step 4 — Master Lens (auto-run + cards)**

- R18. Clicking Generate House Lens chains Q&A-lens generation followed by Master-lens generation in the background, with the user landing on Step 4 immediately and seeing a single in-progress state until the Master Lens is ready.
- R19. Step 4 has no manual "Generate Master Lens" button. If a Master Lens does not yet exist when Step 4 opens, generation either starts automatically or is already in flight from R18.
- R20. The Master Lens is displayed as cards / sections (the format used today on the right-hand preview panel), not as raw markdown.
- R21. The Master Lens remains editable: each section can be opened for inline editing and saved per-section. There is no separate side-by-side markdown textarea.
- R22. The Master Lens output format drops the Metadata block entirely.
- R23. The Master Lens output format adds an H2 section titled **"Additional Context & Guardrails"** placed after the six core sections and before Voice Fidelity Sample, containing bullet groups for terminology / vocabulary, words & framings to avoid, cultural & business context, and cadence & workflow notes.
- R24. The Master Lens output format retains the **Voice Fidelity Sample** section as today.
- R25. The Master Lens validator is updated to: drop the metadata-table requirement, require the new "Additional Context & Guardrails" H2 section, and continue to require Voice Fidelity Sample.

**Master Lens export**

- R26. A1 can download the current Master Lens as a PDF formatted for emailing to the client.
- R27. A1 can download the current Master Lens as a Markdown file, served with `Content-Disposition: attachment` and a stable per-client filename.

**Step 5 — Editorial Guideline (hidden + inactive)**

- R28. Step 5 (Editorial Guideline) is removed from the visible step list and is not reachable from the UI.
- R29. The Editorial Guideline components, API routes, generator, validator, audit-log writes, database tables, and migrations remain in the codebase unchanged and continue to compile. Reactivation is later done by adding the step back to the visible step list.

**Master Lens API endpoint**

- R30. A new endpoint `GET /api/v1/clients/[workspaceId]/master-lens.md` returns the workspace's current definitive Master Lens as raw Markdown (`Content-Type: text/markdown; charset=utf-8`).
- R31. The endpoint authenticates via `Authorization: Bearer <token>`, where the expected token is read from an environment variable and compared in constant time. Missing or wrong token returns 401 with no body detail. No cookie auth.
- R32. The endpoint returns 404 when no definitive Master Lens exists for the workspace; 410 (or 404 acceptable for v1) when the workspace is archived.
- R33. The endpoint returns minimal version metadata as response headers (e.g., a version identifier and a last-updated timestamp) so the consumer can detect changes without parsing the body.
- R34. The endpoint is not exposed to anonymous traffic, is not callable via cookie auth, and is registered under the `/api/v1/` namespace separate from the existing `/api/clients/...` cookie-authed routes.

---

## Acceptance Examples

- AE1. **Covers R3, R4.** Given the Sample Lens has just been generated and the user has not edited it, when they look at the Step 1 footer, **Continue** is the active button and **Save** is not shown. When they type into any section, **Save** becomes active and **Continue** is removed or disabled until they save.

- AE2. **Covers R5.** Given the user is on Step 1 with a clean Sample Lens, when they click Continue, then Step 1 collapses, Step 2 opens, and no other accordion click is required to reach the Generate Questions control.

- AE3. **Covers R12, R13.** Given the user has just entered Step 2 and no question set exists yet, when the page renders, the six answer textareas are not visible. When they click Generate Questions and the response returns, the question set appears but the answer textareas remain hidden until Extract from Transcript runs.

- AE4. **Covers R14.** Given Extract from Transcript returns a long answer for the "Topics Covered" section (e.g., 600 words), when the textarea renders, its height accommodates the full text so the user can read it without scrolling inside the textarea — only the page scrolls.

- AE5. **Covers R15.** Given an answer textarea contains its last-saved value, when the user reads it without typing, the Save Answer button for that section is inactive. When they change a single character, Save Answer becomes active. When they revert to exactly the saved value (paste back), Save Answer goes inactive again.

- AE6. **Covers R17, R18, R19.** Given the user has saved all six answers in Step 2, when they click Generate House Lens, the UI transitions to Step 4 immediately and shows a single in-progress indicator. The Q&A Lens step is never visible in the step list. When generation completes, the Master Lens cards render. The user never clicked a "Generate Master Lens" button.

- AE7. **Covers R20, R21, R22, R23, R24.** Given a freshly generated Master Lens, when the user views Step 4, they see the six core section cards followed by an "Additional Context & Guardrails" card and a "Voice Fidelity Sample" card. They do not see a "Metadata" card. When they click into "Tone & Style" they can edit the section inline and save just that section.

- AE8. **Covers R28, R29.** Given Step 5 was hidden in this release, when the user navigates the Clients section, they never see an Editorial Guideline step. When a future change re-adds Step 5 to the visible step list, the existing routes, components, validators, and database state still function without code changes.

- AE9. **Covers R30, R31.** Given the internal consumer app holds the correct bearer token, when it calls `GET /api/v1/clients/<workspace-id>/master-lens.md` with `Authorization: Bearer <token>`, it receives `200 OK` with `Content-Type: text/markdown` and the current definitive Master Lens as the body. With a missing or wrong token, it receives `401`. With no token but a valid Clients-section session cookie, it still receives `401`.

- AE10. **Covers R32.** Given a workspace that has never had a Master Lens promoted to definitive, when the endpoint is called with valid auth, it returns `404`.

---

## Success Criteria

- An AM can take a new client from blank state to downloadable Master Lens PDF in a single uninterrupted flow, without ever clicking an accordion header to advance or clicking a generation button on Step 4.
- For a client with 5–10 representative samples, the generated Sample Lens contains, for each of the six sections, at least one evidence-anchored bullet with a verbatim quote + sample number, an explicit "Avoid" entry, and a "Needs confirmation in interview" entry.
- The Master Lens output passes the updated validator (six core sections + "Additional Context & Guardrails" + "Voice Fidelity Sample"; no metadata block).
- The internal consumer app can fetch the current definitive Master Lens for any client workspace via a single authenticated HTTP request and feed the returned Markdown directly into its agent workflows without per-client tweaking.
- A subsequent change can re-enable Step 5 (Editorial Guideline) by adding it back to the visible step list, with no code edits required outside that registration point.

---

## Scope Boundaries

- Editorial Guideline functionality (Step 5) — preserved in code, hidden in UI; no behavioral changes to its routes, generator, validator, or tables.
- Re-adding Manual interview mode after removal (the existence of `Manual` mode is gone in v1; reinstating it would be a future decision, not part of this).
- Changing the sample-article count range (stays MIN=3, MAX=10).
- Editing the Card Summary or Voice Fidelity Sample prompts.
- Per-consumer API keys, key rotation UI, audit logging of endpoint usage, or any management surface for tokens — v1 uses one shared bearer token from env.
- Public or anonymous access to the Master Lens endpoint.
- Webhook / push delivery of Master Lens updates — consumers poll.
- A cross-workspace endpoint that lists or fetches multiple Master Lenses in one call — v1 is single-workspace GET only.
- Replacing the underlying accordion component with a different wizard pattern — the accordion remains, with fewer steps and auto-advance behavior on Step 1.
- Changes to the staff-workspace RLS model or the `is_staff(auth.uid())` gate that already protects Clients-section tables.
- Changes to the existing `extract-from-transcript` AI call's prompt or model.

---

## Key Decisions

- **Hide Step 3 from UI, keep generation in pipeline.** The Q&A Lens is still produced as a server-side intermediate input to the Master Lens, but the user no longer sees it as a step. The single Generate House Lens click is the user-visible unit of work.
- **Cards + per-section edit replace markdown textarea on Step 4.** Editing happens inline in cards, not in a side-by-side raw-markdown editor. Rationale: AMs don't think in markdown; cards mirror the right-hand preview they already trust.
- **Single shared bearer token for v1 of the Master Lens API**, env-gated and constant-time compared. Rationale: only one named consumer (a separate internal app) is on the roadmap; per-consumer tokens, rotation UI, and audit logging would add infra cost without v1 payoff. Upgrade path is additive (table-backed tokens) when a second consumer appears.
- **`/api/v1/` namespace for the new endpoint.** Rationale: separates auth contract (bearer) from the existing cookie-authed `/api/clients/...` namespace and gives a clean place to version external contracts independently.
- **Default to current definitive version, not latest draft.** Rationale: downstream agent workflows must consume a stable, staff-approved voice; serving drafts would propagate WIP edits into other systems.
- **Drop Metadata block; add "Additional Context & Guardrails" before Voice Fidelity Sample.** Rationale: the metadata table was operational metadata for the deprecated five-step pipeline; the new section captures the genuinely useful overflow (terminology, avoidances, cultural/business context, cadence) that didn't fit the six core sections and that the Sample Lens prompt upgrades now produce explicitly.
- **Per-section inline editing for Save Answer (Step 2) and Master Lens (Step 4)**, with per-section dirty-state buttons. Rationale: matches how AMs actually work — they tweak one section after re-reading it, not whole documents at once.
- **Step 5 is hidden by removing it from the visible step list, not behind a feature flag.** Rationale: there's no v1 use case for partial reactivation; later reactivation is one-line. A flag would add carrying cost for no benefit.

---

## Dependencies / Assumptions

- The existing `lens_versions` table already stores the Master Lens markdown payload in a way that allows direct retrieval for the new endpoint (`json_payload`-style storage confirmed in the existing master-lens save/definitive routes).
- The existing `is_definitive` flag on `lens_versions` is the source of truth the endpoint will key off (default response = `lens_type='master' AND is_definitive=true AND archived_at IS NULL`).
- The cards renderer used on the right-hand preview panel today is reusable for the new Step 4 read view; converting it to per-section editable is incremental, not a rewrite.
- A PDF generation library / approach (server-side HTML→PDF, React-PDF, or Puppeteer-via-fluid-compute) will be selected during planning. The PDF target is "looks reasonable when emailed to a client," not pixel-perfect typography.
- A shared bearer-token env var (e.g., `CLIENTS_MASTER_LENS_API_TOKEN`) will exist on both this app's Vercel project and the consuming internal app. Token rotation is a manual env-var swap in v1.
- The textarea auto-grow behavior can be implemented with a standard auto-resize pattern (CSS or controlled-input + measured height); no new library is required.

---

## Outstanding Questions

### Resolve Before Planning

- *(None — all product decisions resolved in dialogue.)*

### Deferred to Planning

- [Affects R26][Technical] Which PDF generation strategy fits within Vercel function constraints and the existing 300s `maxDuration` ceiling, and does it require a new dependency or can it reuse something in the codebase?
- [Affects R20, R21][Technical] Does the existing right-hand preview component support per-section inline editing, or does Step 4 need a new card-editor component?
- [Affects R18][Technical] How is the in-progress state of the chained Q&A-lens → Master-lens generation surfaced to the user — polling a status field, Realtime subscription on `lens_versions`, or streaming progress from the generate route?
- [Affects R23, R25][Technical] Should the validator treat the "Additional Context & Guardrails" subsections (terminology, avoidances, cultural/business, cadence) as required H3 subheadings or as free-form bullet groups under a single H2?
- [Affects R30, R33][Technical] Exact header names and values for the version metadata response headers, and whether the response includes an `ETag` for caching.
- [Affects R31][Needs research] Best place to read the bearer token env var in the existing config layout, and whether to put rate-limiting (e.g., Vercel-native or Upstash-backed) in front of the new route in v1.
- [Affects R14][Technical] Whether the auto-grow textarea should have an upper-bound height (e.g., to keep the page from becoming several screens tall on very long answers) and what that bound is.
- [Affects R27][Technical] Filename convention for the downloaded markdown — likely `<client-workspace-slug>-master-lens.md` but the slug source needs to be confirmed (workspace `name` slugified vs. a dedicated slug column).
