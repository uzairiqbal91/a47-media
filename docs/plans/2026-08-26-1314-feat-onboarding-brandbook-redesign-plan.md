---
title: Onboarding Build Board and Brand Book - Plan
type: feat
date: 2026-08-26
topic: onboarding-brandbook-redesign
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Onboarding Build Board and Brand Book - Plan

## Goal Capsule

- **Objective:** A staff operator takes a new client from nothing to a live workspace in one sitting (excluding the interview call): a two-minute intake, a build board that shows the system assembling the brand, and a receipt page whose one click makes the rulebook and writing rules reviewed and the workspace live — after which every adjustment happens in a chaptered, PDF-exportable Brand Book, never back in onboarding.
- **Means:** Move the generation chain server-side into durable workflows, rebuild `/mission-control/onboard/[workspaceId]` as intake + build board + receipt, and rebuild `/w/[workspaceId]/brand` as the chaptered Brand Book (KTD1, KTD6, KTD7). Reuse the existing lens/guideline/research/constraints machinery; the change is sequencing, automation triggers, and surface design.
- **Product authority:** Andre (dialogue, 2026-08-26). Design bar: seamless, interactive, aesthetically pleasing, benchmarked against the Mobbin references in Sources.
- **Open blockers:** None.
- **Stop conditions:** Stop and ask if implementation finds a session-settled decision infeasible (do not substitute); if the receipt orchestration cannot be made idempotent across its three writes; or if a schema change cannot ship through the prepared-migration hand-run flow.
- **Execution profile:** Next.js 16 App Router + Supabase; Vercel Workflow DevKit for durable work; migrations staged in `supabase/prepared/` and hand-run by the operator; Vitest (two test trees, one run) + `npm run test:integration` against real Postgres.
- **Tail ownership:** Andre reviews the visual design of intake, board, receipt, and Brand Book before ship; the BytePlus/DashScope active issues are untouched by this plan.

**Product Contract preservation:** restructured and clarified per the user-confirmed 2026-08-26 planning synthesis — R19/AE6 clarified (the receipt owns go-live; generation no longer auto-promotes), KD4 narrowed and R14 extended (confirmed-marker research fields survive regeneration), R16 extended (rules re-suggest after regeneration), R8 extended (`needs_input`/`unknown`/timeout row states), R21 extended (post-live home for Basics fields), R28–R29 added, AE6b/AE8/AE9 added, F2 updated (a live-workspace lens save auto-promotes). No origin R-ID renumbered or removed.

---

## Product Contract

### Summary

Onboarding becomes a single intake screen plus a live build board that ends in a receipt page; Brand Setup becomes a chaptered Brand Book — the canonical, editable, PDF-downloadable brand document whose every edit flows into generated content.

### Problem Frame

Today's onboarding page is a long scroll of ten sections where four are numbered steps, three are standing tools most useful on day 90, and three are duplicated on a second surface. The flow demands manual clicks for work the system could do itself (generating interview questions, drafting the editorial guideline), and it shows the operator extraction detail (brand fonts, colours, logo panels) that could simply be stored. Meanwhile two surfaces both answer to the name "Brand Setup": the staff-only onboarding page and the workspace Brand tab, with no lifecycle boundary between them — live clients are deliberately linked back into "onboard". Staff scroll fatigue is real, the name is stale, and a client could never be shown either surface as-is. Underneath, the generation chain is client-side React that dies with the tab, and the workspace goes live as a side effect of lens generation rather than a reviewed decision.

### Key Decisions

- KD1. **Staff operate onboarding now; every screen is written so a client could.** (session-settled: user-directed — chosen over staff-only-forever and self-serve-now: the self-serve flip later must need no redesign.) Governs R5, R27.
- KD2. **Onboarding is one intake plus a live build board; the Brand Book is a chaptered document.** Chosen from three sketched shapes. (session-settled: user-approved — chosen over a step-at-a-time wizard and over merging the two surfaces into one assembling book: the board matches how the system actually works; the chapters answer the visual-style-placement question and make the PDF natural.) Governs R6, R21.
- KD3. **The receipt click is a recorded review, not a read gate.** The writer always reads the latest saved rulebook (unchanged from ENG-404); "Looks right — apply" records who checked and when. (session-settled: user-directed — chosen over gating the writer on confirmation: keeps content generation never-blocked and preserves the paper trail regulated clients need.) Governs R15, R16, R19.
- KD4. **A lens save always fully regenerates the rulebook; voice-prose hand-edits do not survive.** Narrowed 2026-08-26: fields carrying a confirmed status marker — research attestations in the competitors and company-facts sections — are preserved across regeneration. (session-settled: user-directed for the full-regen choice, chosen over preserving confirmed sections; user-approved for the narrowing, chosen over discarding paid research findings on every save.) Governs R14.
- KD5. **Deep research runs only on the manual Refresh.** Regeneration after a lens save uses only stored inputs. (session-settled: user-approved — chosen over research-on-every-regen: keeps lens edits fast and free.) Governs R17.
- KD6. **Writing samples stay required — three, as today.** (session-settled: user-directed — chosen over website-fallback optional samples.) Governs R1.
- KD7. **Client sign-off on the voice is recorded in the Brand Book, not onboarding.** (session-settled: user-directed — chosen over folding it into the receipt click or dropping it: sign-off happens when the client actually blesses the voice, and it is a different fact from "staff checked the AI's work".) Governs R23.
- KD8. **The Brand Book has a real Download-PDF button.** (session-settled: user-directed — chosen over treating export as only a completeness standard.) Governs R25.
- KD9. **Onboarding is done once.** After go-live, every entry point that used to lead to the onboarding page leads to the Brand Book instead. Governs R26.

### Requirements

**Intake**

- R1. A single intake screen collects everything typeable: website URL, Instagram handle, content languages (English preselected; additional languages and a main language choosable), the regulated-client checkbox with the existing jurisdiction/regulator options, and three writing samples (minimum three, each at least 100 characters — the current bar, unchanged).
- R2. Submitting the intake starts, with no further clicks: the website read (colours, fonts, logo), the Instagram mirror and visual-style learning, sample-voice generation, and interview-question writing. A website or Instagram field left blank yields a terminal `not applicable` board row for that source — never a doomed fetch — so a client without a public site or handle still reaches the receipt.
- R3. Extracted look data (colours, fonts, logo, visual style) is stored silently during onboarding — no fonts/colours/logo panels appear in the flow. It surfaces later in the Brand Book's Look chapter.
- R4. The website's logo is persisted when found. (New work: today the scraper finds the logo but drops it before storage; only colours and fonts land.)
- R5. Intake typing takes about two minutes, and every label on it reads in plain language a client could follow. Covers KD1.
- R28. Turning on the regulated flag with no approver appointed surfaces a blocking notice naming what is missing — never only a console warning. (Added at planning: the silent form of this gap produced 19 unpublishable articles for a live regulated client.)

**Build board**

- R6. After intake, the onboarding page is a live build board: each pipeline step is a row with a visible state — done, working, waiting on you, or queued — updating without a manual page refresh.
- R7. The only row that ever blocks on a human by design is the interview-transcript paste. The board holds its place across days; a returning operator lands on the board exactly as they left it.
- R8. Row states are honest about every other outcome: a failed robot row shows a retryable failure with a plain-language message; a row that needs a human correction (an incomplete extraction, an over-long document) shows `needs your input` naming the specific missing thing, not a retry button; a row whose state cannot be read shows `unknown` with a refresh, never a spinner or `queued`; a `working` row carries its start time and flips to retryable failure after a stated timeout instead of waiting for the hourly reaper. A stuck spinner is never an end state.
- R9. The sample voice is view-only in onboarding: readable, not editable. Voice editing happens on the master lens, and later in the Brand Book.

**Voice pipeline**

- R10. Interview questions generate automatically the moment the sample voice completes — no generate button. The operator can view and print them for the call.
- R11. Pasting the transcript and confirming the extraction runs straight through to a draft master lens with no further clicks between those stages — and the chain survives a closed tab.
- R12. The master lens is editable per-section (as today), and saving it triggers two things: rulebook regeneration (R14) and a lens review (R13).
- R13. A lens review runs automatically after every master lens save — advisory findings, applied per-finding as today — surfaced beside the lens on both surfaces. Rapid consecutive saves coalesce into one review, and the board says so.
- R29. During onboarding, generating the master lens does not take the workspace live — go-live is the receipt's act (R19). (Clarified at planning: today generation auto-promotes, which would open the workspace before any review.)

**Rulebook**

- R14. The editorial guideline generates automatically after the first master lens save and fully regenerates after every subsequent save, from the lens version that was just saved. No generate button remains. Voice-prose hand-edits do not survive regeneration; fields carrying a confirmed status marker (research attestations in the competitors and company-facts sections) are carried across. Covers KD4.
- R15. The writer reads the latest saved guideline, confirmed or not (unchanged behavior). The workspace-wide "never approved" banner and its per-run ops alert are replaced: a re-confirm notice scoped to the Brand Book's Rules chapter (and the board) says "regenerated, not yet reviewed — the writer is already using it", and the ops alert fires only for a client whose guideline no human has ever reviewed. Covers KD3.
- R16. Writing rules (article length, sentence and paragraph limits, and the rest of the writer constraints) auto-suggest from the lens and are confirmed with the same one-click apply on the receipt; the confirmation is recorded with the existing attestation fields (who, when). After a regeneration, the suggestion re-runs against the new lens version so re-confirming is one click on refreshed numbers, and the notice distinguishes "unconfirmed — running on house defaults" from "confirmed against an older version".
- R17. The guideline carries one Refresh control (on both surfaces): pressing it re-reads the current lens and runs deep research in a single action. Research never runs any other way. Findings continue to land marked needs-validation, never overwriting confirmed content — and every decline (nothing new found, rate limited, provider error) writes a record so an idle tile is distinguishable from a broken one.
- R17a. Research coverage adds two passes to today's competitors + company facts: the client's own recent news and press (folded into confirmed company facts) and a competitor publishing-pattern scan — topics, formats, cadence (folded into the competitors section). Regulatory content stays excluded; the compliance rulebooks own it. (session-settled: user-approved — chosen over keeping today's coverage or adding only one pass.)

**Receipt**

- R18. When every board row is complete, the board becomes the receipt: a plain-English summary of everything A47 now knows about this client — voice, rulebook, writing rules, look, languages, company facts — readable without opening any tool.
- R19. The receipt carries two actions: "Looks right — apply", which records the review of rulebook and writing rules and takes the workspace live (the only transition that stamps `onboarded_at`/`onboarded_by` — per R29, nothing earlier does), and "Write my first piece", which lands in the workspace chat with a suggested prompt.
- R20. The "what the writer reads" status readout (which inputs are live, which saved-but-unused) remains available after onboarding in the Brand Book; during onboarding its content backs the receipt.

**Brand Book**

- R21. The workspace Brand tab becomes a chaptered Brand Book — Voice, Rules, Look, Sound & Video — under an identity header carrying the client's name, logo, languages, and regulated status. The identity header is also the post-live home of the intake's Basics fields (languages, website, regulated configuration), which stay editable there for a live client.
- R22. Voice and Rules are fully editable in the Brand Book with the same editors onboarding uses. No post-live adjustment ever requires the onboarding page.
- R23. Client sign-off on the voice is recorded in the Brand Book, beside the Voice chapter. Covers KD7.
- R24. Every Brand Book edit reaches subsequent generated content automatically, and the surface says what an edit reaches and when (extending the existing edit-honesty pattern). For the voice, this means a lens save on a live workspace goes live on save (see KTD2) — no separate promote step.
- R25. A Download-PDF button exports the whole book as a designed document mirroring the chapters. Covers KD8.
- R26. Once a workspace is live, the roster links, writing-rules nudges, and any other entry points that led to the onboarding page lead to the corresponding Brand Book chapter instead. Covers KD9.
- R27. Copy on both surfaces is client-readable throughout, extending the existing client-facing copy pattern. Covers KD1.
- R30. Every rebuilt surface meets a stated accessibility baseline for this phase: board and receipt controls are keyboard-operable, row states carry text labels (never colour alone), and scope is explicitly desktop-first — recorded so the self-serve flip (KD1) inherits a baseline, not a retrofit. Covers KD1.

### Actors

- A1. Staff operator — runs the intake, holds the interview, edits the lens, clicks the receipt confirm, maintains the Brand Book.
- A2. Client reader (future) — the audience the copy and Brand Book are designed for; receives the PDF today via staff, opens the Book directly once self-serve is switched on.
- A3. The newsroom agent/writer — consumes everything the Book holds; always reads the latest saved rulebook.

### Key Flows

- F1. **Onboard a new client.** **Trigger:** staff adds a client. **Steps:** intake (R1) → submit fires the robots (R2) → board shows progress (R6) → operator pauses for the interview call, returns, pastes transcript (R7, R11) → edits and saves the master lens (R12) → rulebook and lens review run (R13, R14) → receipt (R18) → apply records the review and takes the workspace live (R19, R29) → chat. **Outcome:** live workspace, first piece writable, everything recorded.
- F2. **Day-90 voice tweak.** **Trigger:** staff edits the lens in the Brand Book's Voice chapter. **Steps:** save → the saved version auto-promotes (R24) → full rulebook regeneration (R14) + lens review (R13) → the Rules chapter shows the re-confirm notice (R15) and the writing-rules re-suggestion (R16); the writer reads the new rulebook immediately; staff re-confirm at leisure. **Outcome:** voice and rules never drift apart; the review trail stays continuous.
- F3. **Research refresh.** **Trigger:** staff presses Refresh on the guideline (R17). **Steps:** lens re-read + deep research in one action → findings land marked needs-validation → staff confirm what holds. **Outcome:** rulebook enriched without ever auto-spending research on routine edits.
- F4. **Export the book.** **Trigger:** Download PDF (R25). **Outcome:** a designed brand-book document a client or partner agency can hold.

### Acceptance Examples

- AE1. **Covers R1.** Given an intake with two samples filled, When the operator submits, Then submission is blocked with a plain-language message naming what is missing — the three-sample bar does not bend.
- AE2. **Covers R7.** Given a board waiting on the transcript, When the operator closes the tab and returns a week later, Then the board renders exactly the state they left — completed rows done, the transcript row still waiting.
- AE3. **Covers R8.** Given the website read fails, When the board updates, Then that row shows a retryable failure in plain language while Instagram and sample-voice rows continue unaffected.
- AE4. **Covers R14, R15.** Given a guideline with voice-prose hand-edits and human-confirmed competitor facts, When the lens is saved on day 90, Then the guideline fully regenerates (hand-edits gone, confirmed facts preserved), the re-confirm notice appears, and the writer's next piece follows the freshly regenerated version.
- AE5. **Covers R17.** Given a lens save, Then deep research does not run; Given a press of Refresh, Then lens re-read and research run together.
- AE6. **Covers R16, R19, R29.** Given the receipt's apply click, Then the rulebook and writing-rules records carry the reviewer's name and timestamp, and `onboarded_at`/`onboarded_by` are stamped by this click — not by any earlier generation step.
- AE6b. **Covers R19.** Given a receipt click where one of the three writes lands and another returns stale (a regeneration finished between render and click), Then the operator sees which parts landed, and one retry completes the rest without duplicating any record.
- AE7. **Covers R4.** Given a website with a findable logo, When onboarding completes, Then the logo appears in the Brand Book's Look chapter and in the exported PDF.
- AE8. **Covers R8.** Given a board row whose state read fails, Then the row renders `unknown` with a refresh affordance — never `queued`, never a spinner.
- AE9. **Covers R8, R11.** Given a transcript extraction that fills five of the six sections, Then the master-lens row shows `needs your input` naming the missing section with an inline path to supply it — not a retry button.

### Success Criteria

- Intake typing fits in about two minutes; a full onboarding (excluding the interview call itself) fits in one sitting.
- No A47-internal jargon on any screen of either surface — the client-readability test from KD1.
- The receipt answers "what did I just set up?" without opening a single tool.
- Polish is judged against the Mobbin references in Sources; Andre reviews and accepts the look.

### Scope Boundaries

- Client accounts and the self-serve unlock — designed for, not switched on.
- Generating the first piece inside onboarding — the receipt hands off to chat instead.
- Any change to compliance rulebook content (AE-CMA, AE-DFSA, MY-BNM, MY-SC stay exactly as configured); the regulated checkbox keeps its current behavior beyond R28's notice.
- Mission Control roster redesign — only its link targets change (R26).
- Data migration of the eight existing workspaces — same underlying records; existing lenses, guidelines, and kits render in the new surfaces as-is.
- The retired surfaces (Story Studio, Reels, Avatars) — untouched.
- New agent chat tools — regenerate-guideline, run-refresh, export-PDF, and confirm-rules are human-only in this plan (staff-gated, cost-capped, or non-domain); the agent's job is to describe their state accurately (KTD10), not to press them.

#### Deferred to Follow-Up Work

- A server-rendered PDF file (headless-browser or PDF-library) if the print-dialog export proves insufficient — first-in-repo infrastructure, per KTD8.
- Realtime (websocket) board updates — polling matches every existing long-run surface; revisit only if the 8s cadence feels slow in use.
- Feeding video/voice config into the agent's prompt — the Sound & Video chapter is display-only for the agent in this plan (KTD10).

### Dependencies / Assumptions

- The website scraper already extracts colours and fonts with no vendor; the logo is found but not persisted — R4 is the only extraction gap, and it needs no DDL (the field lives inside the `visual_identity` JSONB).
- The interview → master lens chain exists but is client-side React that dies with the tab; the automation work is re-homing it, not building generators.
- The guideline generator runs 60–90 seconds and deep research runs minutes in the background — the board and Refresh treat both as long-running, never page-blocking.
- A lens review costs a dual-pass frontier-model call per coalesced save burst — accepted as the price of R13.
- All eight active workspaces are staff-owned today; nothing in this work depends on a client logging in.
- `brand_research_runs` stores sources and cost only, not findings — which is why R14's preservation works by marker-diff against the previous guideline version, not by re-merging a findings store (KTD5).
- The local-Postgres integration harness (`npm run test:integration`) is available for the carry, guard, and RPC-branch tests this plan requires.

### Outstanding Questions

**Deferred to Implementation**

- Whether the board GET route and the receipt orchestration route live under `/api/clients/[workspaceId]/...` (staff tree) or gain a shared path — follow the staff-route convention at implementation.
- Exact debounce interval for coalescing lens reviews (the `rerun_requested` mechanics fix correctness either way).
- Whether the re-confirm notice and the writing-rules notice render as one banner or two in the Rules chapter — a design call at build time.

### Sources

- Current-state seams: `src/components/mission-control/OnboardingFlow.tsx`, `src/components/clients/PipelineStepper.tsx`, `src/components/clients/InterviewStep.tsx`, `src/components/clients/MasterLensStep.tsx`, `src/app/api/clients/[workspaceId]/master-lens/[lensId]/save/route.ts`, `src/app/api/clients/[workspaceId]/editorial-guideline/generate/route.ts`, `src/app/api/clients/[workspaceId]/brand-research/route.ts`, `src/components/clients/WriterInputsPanel.tsx`, `src/components/workspace/BrandSources.tsx`, `src/lib/ingest/website.ts`, `src/lib/clients/lens-writer-constraints.ts`, `src/lib/clients/master-lens-definitive.ts`, `src/lib/clients/brand-setup-copy.ts`, `src/lib/agent/workspace-context.ts`.
- Verified facts this contract rests on: guideline generation is 100% manual today (single caller); interview questions need a manual click; the master lens auto-chains client-side only; the writer reads the latest saved guideline; the logo is extracted but not persisted; promotion to Definitive is the sole go-live flip — and today it fires inside lens generation, which R29 stops.
- Design references (Mobbin): Bloom onboarding (one-box brand intake) https://mobbin.com/flows/513f7e5e-59e0-4bc6-b853-6048338a48bb · Arcade "understanding your brand" wait state https://mobbin.com/flows/673da6dc-2ff1-4543-927b-efee0da17250 · HubSpot brand-voice generator https://mobbin.com/flows/64163e57-f2de-456b-89d8-e6ff18316f55 · Bloom brand page (identity + design language) https://mobbin.com/screens/a2dc93ff-92a0-4930-a3c2-25d7bc28474e · Canva Brand Kit https://mobbin.com/screens/886a741b-5211-4dc3-9b41-b33f3c6418dc · Mailchimp Brand Kit https://mobbin.com/screens/7b7b620b-5f21-4cbf-bbc3-9b963e71f7a3
- Institutional learnings that shaped this plan (grep before debugging): `docs/solutions/logic-errors/guard-predicate-queries-state-its-own-preceding-write-already-changed.md`, `docs/solutions/ui-bugs/master-lens-definitive-flag-reads-stale-json-payload-not-column.md`, `docs/solutions/ui-bugs/wizard-back-nav-keepalive-generation-state.md`, `docs/solutions/conventions/a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md`, `docs/solutions/security-issues/server-managed-column-guard-must-cover-every-state-transition.md`, `docs/solutions/conventions/a-correct-skip-must-record-that-it-skipped.md`, `docs/solutions/integration-issues/mission-control-clients-definitive-lens-visibility.md`, `docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md`.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **All generation chaining moves server-side into Vercel Workflow DevKit workflows.** The client-side qa→master chain (`PipelineStepper.tsx`) dies with the tab, which R7 and R11 cannot tolerate. Two workflows: the onboarding lens chain (U2) and the lens-saved pipeline (U3), each enqueued by a never-throws helper modeled on `src/lib/clients/enqueue-lens-review.ts`. `after()` stays for short work only; no self-`fetch` fire-and-forget.
- KTD2. **The lens-saved workflow owns promote → regenerate → review, in that order, against the exact version it was enqueued for.** The enqueue payload is `{workspaceId, lensId, versionId, savedByUserId}` — the saving staff member's identity from the save route's verified staff session, passed to the promotion RPC as its acting user so the audit record has a truthful author. On a live workspace it promotes the saved version first (implementing R24's edits-go-live; session-settled: user-approved — chosen over keeping a separate manual promote step). The regeneration calls `generateEditorialGuidelineDraft` directly on that version — never through the generate route's definitive-only gate, and never through `resolveApprovedLensVersion`, which would silently seed from an older lens. If promotion fails, the workflow stops loudly; it never regenerates from a version the writer is not using.
- KTD3. **Go-live is receipt-owned.** The auto-promotion inside `master-lens/generate` (the `notLiveYet` branch) is removed; `markMasterDefinitive` fires only from the receipt during onboarding. (session-settled: user-approved — chosen over letting generation open the workspace before any review.) Governs R19, R29.
- KTD4. **Coalescing and liveness live in one `guideline_regen_runs` table** modeled on `lens_review_runs`: a one-running partial unique index, a `rerun_requested` flag a blocked enqueue sets, `started_at` on every row, an hourly reaper that honours `rerun_requested` when it reaps, and a board that flips a `working` row to retryable failure after a stated timeout instead of waiting for the reaper. Governs R6, R8, R13, R14.
- KTD5. **Regeneration preserves confirmed research by marker-diff, not a findings store.** `brand_research_runs` stores no findings; the seeder overwrites research-owned sections. The regen step diffs the previous guideline version's confirmed-marker fields (the existing `mergeDeepResearchIntoGuideline` rule in `src/lib/clients/guideline-research.ts`) onto the fresh draft. (session-settled: user-approved — chosen over adding a findings column or accepting the data loss.) Governs R14.
- KTD6. **The receipt is one new orchestration route firing three existing idempotent writes — promote, then writer-constraints confirm, then guideline approve — with every version id resolved server-side at click time.** The route is staff-only (`createStaffWorkspaceSession`, matching the gate on the three routes whose writes it composes), the resolved staff user is the attributed actor for all three writes, and the orchestration calls the three verified lib helpers directly — never an internal fetch. No client-supplied version ids; no new attestation columns (the guideline approve CAS already records approver + timestamp and writes the `rendered_markdown`/`rendered_generation_markdown` snapshots that arm the per-masthead checks; the constraints POST already derives `confirmed_at` server-side). Partial success reports which writes landed; a retry completes the rest (AE6b). Governs R16, R19.
- KTD7. **The board is derived state, polled — not a new status table and not realtime.** A GET route assembles row states from existing tables (`lens_versions`, `editorial_guidelines`, `client_interviews`, ingest runs, `lens_review_runs`, `guideline_regen_runs`, and U2's `onboarding_chain_runs`), the client polls at 8s while any row is non-terminal (the `BrandSources` pattern), and adoption-on-mount gives AE2's resume. Row states: `done · working · waiting_on_you · needs_input · queued · failed · unknown · not_applicable` (the last for a source the intake legitimately left blank). The ENG-122 optimistic-Definitive latch retires with the manual promote button; promotion is reported only through the poll.
- KTD8. **PDF export is a designed print route** — `/w/[workspaceId]/brand/print` + the existing `print.css`/`AutoPrint` pattern (three precedents in `src/app/dashboard/clients/`), zero new dependencies. The repo explicitly refuses headless Chromium in production (`src/lib/ingest/website.ts` docblock); `puppeteer` in `package.json` is dev-only. (session-settled: user-approved — chosen over first-in-repo server-side PDF infrastructure, which is deferred.) Governs R25.
- KTD9. **The never-approved machinery is repurposed, not deleted.** The workspace-wide `GuidelineNeverApprovedBanner` and the per-run `reportGuidelineNeverApproved` alert would fire permanently once every save inserts an unapproved version. The banner becomes the Rules-chapter re-confirm notice (R15); the ops alert narrows to never-ever-reviewed. The existing banner copy ("this client's rules never reach the writer") is already false under ENG-404 and is corrected in the same change. Governs R15.
- KTD10. **Agent parity is context, not tools.** No new chat tools (see Scope Boundaries). `standing-writer-inputs`/`get_writer_inputs` gain the new staleness axis — "guideline regenerating / derived from an older lens" — so the agent never claims an edit is live mid-regen; the stale manual `- Colors:`/`- Guidelines:` lines in `workspace-context.ts` are removed; the Sound & Video chapter is display-only for the agent, stated in its copy. Governs R20, R21, R24.

### Assumptions

- The Workflow DevKit runtime (`npm run dev` runs `workflow web` alongside Next) behaves in preview/production as it does for the existing `lens-review` workflow; no new infrastructure is provisioned.
- The `#writer-constraints` anchor semantics survive the move: the Brand Book's Rules chapter carries the id, so the roster's three deep links keep working.
- The honesty scan (`__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts`) allowlist will need one entry for the receipt copy; the copy is written to avoid tripping it where possible.

### High-Level Technical Design

The trigger topology after this plan — what fires what, and where the human sits:

```mermaid
sequenceDiagram
  participant O as Operator
  participant S as Save route (master lens)
  participant W as lens-saved workflow
  participant G as Guideline seeder
  participant L as Lens review
  O->>S: save lens section (R12)
  S->>S: saveMasterLens (15-column carry intact)
  S->>W: enqueue {workspaceId, lensId, versionId} (never throws)
  W->>W: live workspace? promote versionId (KTD2)
  W->>G: generateEditorialGuidelineDraft(versionId)
  G->>G: marker-diff previous version -> preserve confirmed §17/§20 (KTD5)
  W->>L: enqueueLensReview (coalesced via one-running index)
  W-->>O: board/Brand Book poll shows regenerating -> done
```

Board row lifecycle (every row on the build board follows this):

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> working: workflow starts
  working --> done: success
  working --> failed: error OR started_at timeout (R8)
  working --> needs_input: permanent human-fixable (422 / incomplete_answers)
  failed --> queued: operator retries
  needs_input --> queued: operator supplies the missing thing
  queued --> unknown: state read fails
  working --> unknown: state read fails
  unknown --> queued: refresh succeeds
  done --> [*]
```

Receipt click — three existing writes, server-resolved, ordered (KTD6):

```mermaid
flowchart TB
  C[Apply click - no version ids from client] --> RES[Resolve current master version + current guideline version server-side]
  RES --> P[1. promote_master_to_definitive - flips onboarding_status, stamps onboarded_at/by]
  P --> WC[2. writer-constraints confirm - attestation on the promoted version]
  WC --> A[3. guideline approve CAS - snapshots + reviewer record]
  P -- stale/no_am --> REP[Report which landed - retry completes the rest]
  WC -- error --> REP
  A -- stale --> REP
```

---

## Implementation Units

| U-ID | Title | Key files | Depends on |
|---|---|---|---|
| U1 | Persist the website logo | `src/lib/ingest/visual-identity.ts`, `src/app/api/brand-kits/[id]/ingest/route.ts` | — |
| U2 | Server-side onboarding generation chain | `src/workflows/onboarding-lens-chain.ts` (new), sample-lens + interview + master-lens generate routes | — |
| U3 | Lens-saved workflow + regen runs table | `src/workflows/guideline-regen.ts` (new), master-lens save route, `supabase/prepared/` migration | U2 |
| U4 | Re-confirm notice + rules re-suggest + alert narrowing | `GuidelineNeverApprovedBanner` sites, `report-guideline-never-approved.ts`, constraints prefill | U3 |
| U5 | Intake screen | new intake component, `OnboardingBasicsStep`, onboarding page | — |
| U6 | Build board | new board GET route + board component, `SampleLensCards` | U2, U3, U5 |
| U7 | Receipt + go-live orchestration | new receipt route + component, `workspace-completion.ts` | U3, U6 |
| U8 | Brand Book chapters + entry-point repoint | `src/app/w/[workspaceId]/brand/page.tsx`, roster/layout/guideline links, `workspace-context.ts` | U4 |
| U9 | Brand Book print export | `src/app/w/[workspaceId]/brand/print/` (new) | U8 |
| U10 | Retirement, docs, and test migration | `PipelineStepper`, `OnboardingFlow`, stale badge, runbook | U6, U7, U8 |
| U11 | Research Refresh control + coverage passes | `brand-research` route + engine, `guideline-research.ts`, Refresh control component | U3 |

Phases: **A — pipeline automation** (U1–U4, U11), **B — onboarding surfaces** (U5–U7), **C — Brand Book and retirement** (U8–U10). Phase A is not dark: U2 removes generation auto-promotion (until U7 ships, the old manual Definitive checkbox is the interim go-live path) and U3 makes every lens save on a live workspace promote and regenerate — so U2–U4 reach production together, never piecemeal, and U4's re-confirm notice lands with the trigger it explains.

### U1. Persist the website logo

- **Goal:** The logo `extractWebsiteBrand` already finds survives into `brand_kits.visual_identity.website_signal`.
- **Requirements:** R4. Covers AE7 (the storage half).
- **Dependencies:** none.
- **Files:** `src/lib/ingest/visual-identity.ts` (zod schema gains the field), `src/app/api/brand-kits/[id]/ingest/route.ts` (`persistedWebsiteSignal` is typed `Omit<WebsiteBrandSignal, 'logoUrl'>` — remove the omission), `src/components/workspace/__tests__/BrandSources-manage.test.tsx` (the `website_signal` shape pin at ~:109 breaks and is updated), plus a schema unit test.
- **Approach:** No DDL — the field lives inside JSONB. `store-visual-identity.ts` already preserves `website_signal` opaquely across vision runs, so the vision path needs no change.
- **Test scenarios:**
  - Website with a findable logo → `website_signal.logoUrl` persisted.
  - Website without a logo → field absent, ingest still succeeds.
  - A later Instagram vision run → `website_signal` (logo included) untouched.
- **Verification:** ingest a known site in dev; the stored `visual_identity` row carries the logo URL.

### U2. Server-side onboarding generation chain

- **Goal:** Sample voice → interview questions → (transcript) → master lens runs server-side, survives a closed tab, and never auto-promotes (R29).
- **Requirements:** R10, R11, R29. Covers AE9.
- **Dependencies:** none (U3 consumes its output).
- **Files:** `src/workflows/onboarding-lens-chain.ts` (new), `supabase/prepared/` migration for `onboarding_chain_runs` (new — per-step status, failure_reason, `started_at`, one-running index, RLS mirroring `lens_review_runs`), a never-throws enqueue helper (new, modeled on `src/lib/clients/enqueue-lens-review.ts`), `src/app/api/clients/[workspaceId]/sample-lens/generate/route.ts` (on success, enqueue question generation), `src/app/api/clients/[workspaceId]/interview/extract-from-transcript/route.ts` + the extraction-confirm seam (confirming extraction enqueues qa→master), `src/app/api/clients/[workspaceId]/master-lens/generate/route.ts` (remove the `notLiveYet` auto-promotion branch — KTD3), retire the client chain in `src/components/clients/PipelineStepper.tsx:186-282`.
- **Approach:**
  1. The workflow re-reads rows by id (the `lens-review.ts` template), never passes markdown through input.
  2. Question generation keeps its own advisory-lease key; the workflow calls the same internals, not the route.
  3. Extraction returning fewer than six answers parks the chain in `needs_input` naming the section (R8) — it does not retry.
  4. Server-side idempotency on each step: re-enqueueing a completed step no-ops (the fire-once-ref learning — a mount-scoped guard is not idempotency).
  5. Each chain step writes its state to `onboarding_chain_runs` — the board cannot derive `working`/`failed`/timeout for these rows from outcome tables alone, and the lens-review runs table is the recorded precedent for exactly this gap.
- **Patterns to follow:** `src/workflows/lens-review.ts` (strict zod input, one `'use step'`), `src/lib/api/advisory-lock.ts` leases.
- **Test scenarios:**
  - Covers AE9. Extraction yields 5/6 answers → chain state `needs_input` with the section name; supplying it resumes to a draft master lens.
  - Sample lens completes → questions row exists without any UI action.
  - Enqueue the chain twice for the same interview → one master lens generation (idempotency).
  - Integration: transcript confirm → master lens draft exists with `is_definitive = false` and `onboarding_status` still `onboarding` (R29).
- **Verification:** run the chain in dev with the tab closed after transcript confirm; the master lens appears on reopen.

### U3. Lens-saved workflow + regen runs table

- **Goal:** Every master lens save triggers promote-if-live → guideline regeneration (marker-diff preserved) → coalesced lens review, durably (KTD2, KTD4, KTD5).
- **Requirements:** R12, R13, R14, R24. Covers AE4, AE5.
- **Dependencies:** U2.
- **Files:** `src/workflows/guideline-regen.ts` (new), `supabase/prepared/PREPARED_YYYYMMDD_guideline_regen_runs.sql` (new — table, one-running partial unique index, `rerun_requested`, `started_at`, `ENABLE ROW LEVEL SECURITY` with a creator-or-staff SELECT policy and no client write policies, mirroring `supabase/migrations/20260825_lens_review_runs.sql`), `src/app/api/clients/[workspaceId]/master-lens/[lensId]/save/route.ts` (enqueue after `saveMasterLens`, both body shapes funnel there), `src/app/api/cron/lens-review-maintenance/route.ts` or a sibling cron (reaper honouring `rerun_requested`), `src/lib/clients/guideline-research.ts` (marker-diff application at regen), `src/lib/agent/standing-writer-inputs.ts` + `src/lib/agent/writer-input-manifest.ts` + `src/components/clients/WriterInputsPanel.tsx` (the new staleness state — KTD10), `__tests__/integration/lens-review-attestation-carry.test.ts` (extended).
- **Approach:**
  1. Enqueue carries `{workspaceId, lensId, versionId, savedByUserId}` (KTD2); the workflow acts on exactly that version and attributes the promotion to the saving staff member.
  2. Live workspace → promote first via the existing RPC with `savedByUserId` as the acting user; failure stops the workflow loudly (ops alert), never regenerates.
  3. Regeneration calls `generateEditorialGuidelineDraft` directly; then diffs the previous guideline version's confirmed-marker fields onto the draft before insert (KTD5).
  4. Blocked enqueue (one-running index) sets `rerun_requested`; workflow end and the reaper both check it and re-run once.
  5. Read `onboarding_status` from the session snapshot taken before any write — never re-query after the save (the ENG-238 unsatisfiable-gate learning).
- **Execution note:** extend the existing real-Postgres integration test for the 15-column writer-constraint carry first — the carry lives inside `save_master_lens_version`'s SQL body, and a mocked saver cannot see a regression this unit could cause.
- **Test scenarios:**
  - Covers AE4. Integration: confirmed §17 competitor rows survive a regen; voice-prose hand-edits do not.
  - Covers AE5. A save enqueues regen + review; no `brand_research_runs` row is created.
  - Nine rapid section saves → one regen run with `rerun_requested` handled → exactly one trailing re-run; one lens review.
  - Live workspace save → the saved version is Definitive afterwards; onboarding workspace save → it is not.
  - Promotion RPC returns `stale` → workflow stops, no regeneration, ops alert written.
  - Reaper reaps a dead `running` row with `rerun_requested = true` → a fresh run starts.
  - `get_writer_inputs` during an in-flight regen reports the guideline as regenerating, not `live`.
- **Verification:** `npm run test:integration` green including the extended carry test; a dev save shows the Rules state flip regenerating → done within the poll cadence.

### U4. Re-confirm notice, rules re-suggest, and alert narrowing

- **Goal:** The never-approved machinery becomes the honest post-regen review loop (KTD9); writing rules re-suggest after every regen (R16).
- **Requirements:** R15, R16.
- **Dependencies:** U3.
- **Files:** `src/components/clients/GuidelineNeverApprovedBanner.tsx` (replaced by the re-confirm notice), `src/app/w/[workspaceId]/layout.tsx` (banner removed from workspace-wide chrome), `src/lib/ops/report-guideline-never-approved.ts` (fires only when no version was ever approved), `src/lib/brand/brand-identity.ts` (alert call site), `src/lib/clients/lens-writer-constraints.ts` (re-run `prefillFromExtraction` against the new version) and `src/lib/lens/writer-constraints.ts` (`deriveConstraintsFromLens` / `seedTargetFromSampleAverage` — the suggestion derivation lives in this module, not the clients one), copy in `src/lib/clients/brand-setup-copy.ts`.
- **Approach:** the notice distinguishes three states: never reviewed (house defaults live), regenerated-since-review (writer already on the new version), and confirmed-current. It renders in the Rules chapter and on the board — never workspace-wide.
- **Test scenarios:**
  - Post-regen, pre-review → notice says the writer is already using the new version (no "rules never reach the writer" claim).
  - A workspace with one historic approval → no `guideline_never_approved` ops alert on subsequent runs.
  - A workspace with zero approvals ever → the alert still fires once, deduplicated.
  - After regen, the constraints card shows refreshed suggested numbers; one click confirms them onto the new version.
- **Verification:** the honesty scan (`unlock-gate-moves-to-lens.test.ts`) passes with at most one new allowlist entry.

### U11. Research Refresh control + coverage passes

- **Goal:** The single Refresh — lens re-read + deep research in one action — exists on both surfaces, records every decline, and carries the two new coverage passes (KD5, R17a).
- **Requirements:** R17, R17a. Covers AE5's Refresh half and Key Flow F3.
- **Dependencies:** U3.
- **Files:** `src/app/api/clients/[workspaceId]/brand-research/route.ts` (the Refresh entry — gains the lens re-read leg and decline records), `src/lib/clients/brand-research-engine.ts` (the competitor publishing-pattern pass; its recorded competitors-only narrowing note updates in the same change), `src/lib/clients/guideline-research.ts` + the company-facts merge path (the client-news pass folding into confirmed company facts), a Refresh control component (new) mounted by U6's board and U8's Rules chapter, `src/components/clients/BrandResearchPanel.tsx` (absorbed or replaced by the control).
- **Approach:**
  1. One press = re-read the current lens and run research in a single action; research runs no other way (KD5).
  2. Every decline — nothing new found, cache hit, rate limited, provider error — writes a record, so an idle tile is distinguishable from a broken one.
  3. Scoping note: the publishing-pattern pass is net-new machinery (findings shape, queries, synthesis, merge); the client-news pass extends the existing company-facts second pass — verify the exact engine/route split at implementation, since the engine is competitors-only while the route runs the facts merge separately.
  4. Findings continue to land marked needs-validation, never overwriting confirmed content (R17).
- **Test scenarios:**
  - Covers AE5's Refresh half. Pressing Refresh runs lens re-read and research together; a run row exists.
  - A refresh that finds nothing new writes a decline record naming the reason.
  - Confirmed competitor and company-facts fields survive a refresh untouched; new findings arrive marked needs-validation.
  - Research never fires from a lens save (the AE5 negative half stays green with U3's scenarios).
- **Verification:** a dev Refresh shows the run row, the decline record on a quiet re-press, and new needs-validation findings in the Rules chapter.

### U5. Intake screen

- **Goal:** One two-minute screen collects Basics + samples and fires every robot on submit (R1–R3, R5, R28).
- **Requirements:** R1, R2, R3, R5, R28. Covers AE1.
- **Dependencies:** none (board consumes its output).
- **Files:** `src/components/mission-control/OnboardingIntake.tsx` (new), `src/components/mission-control/OnboardingBasicsStep.tsx` (fields fold in; its `handleScanWebsite` becomes a submit side-effect), `src/app/mission-control/onboard/[workspaceId]/page.tsx` (renders intake when nothing has been submitted), sample validation constants from `src/components/clients/SampleStep.tsx` (3 × 100 chars, reused verbatim — KD6), copy in `src/lib/clients/onboarding-copy.ts`.
- **Approach:** submit persists Basics (existing `onboarding-basics` route), kicks website + Instagram ingest (existing `/api/brand-kits/[id]/ingest`), saves samples, and starts sample-lens generation — then routes to the board. No fonts/colours/logo panels render (R3).
- **Test scenarios:**
  - Covers AE1. Two valid samples → blocked with the plain-language message.
  - Regulated checked, no approver configured → blocking notice names the missing approver (R28); unchecked → no notice.
  - Website and Instagram left blank → submit succeeds; those board rows render terminal `not applicable` (per R2), and no ingest fires for them.
  - Submit → ingest runs exist for website + Instagram, sample-lens generation started, zero extraction panels in the DOM.
  - Every label passes the no-jargon copy review (KD1) — assert strings come from the copy module.
- **Verification:** a fresh dev client goes intake → board in one submit.

### U6. Build board

- **Goal:** The live board renders every pipeline row honestly, resumes across days, and makes the sample lens view-only (R6–R9).
- **Requirements:** R6, R7, R8, R9, and R10's view/print half. Covers AE2, AE3, AE8.
- **Dependencies:** U2, U3, U5.
- **Files:** board GET route (new, staff-gated, derives all row states — KTD7), `src/components/mission-control/OnboardingBoard.tsx` (new), poll hook (adapt `src/components/workspace/useInFlightRunWatcher.ts` / the `BrandSources` 8s interval), `src/components/clients/SampleLensCards.tsx` (drop the Pencil + save path), delete `src/app/api/clients/[workspaceId]/sample-lens/[lensId]/save/route.ts` + `__tests__/api/clients/sample-lens/save.test.ts` (zero callers after R9).
- **Approach:**
  1. One GET returns every row's state; the client polls at 8s only while any row is non-terminal.
  2. Row states per the state diagram in High-Level Technical Design; `working` rows carry `started_at` and the board flips them to `failed` after the stated timeout (KTD4).
  3. A failed state read renders `unknown` with refresh (AE8) — the derivation never collapses "couldn't check" into `queued`.
  4. Transcript row embeds the paste + extract UI (the one `waiting_on_you` by design); `needs_input` rows embed the inline fix path (AE9's UI half).
  5. The interview-questions row renders the generated question set with a view + print affordance (R10's UI half — the operator prints them for the call).
  6. A source the intake left blank renders `not_applicable`, terminal, styled as informational rather than as a failure.
- **Patterns to follow:** `BrandSources.tsx:206-259` (poll + optimistic row), `LensReviewCard.tsx:95-131` (202-accepted holdoff). Do not build on `keepAliveStepIds` (documented dead end).
- **Test scenarios:**
  - Covers AE2. Mount with a half-done pipeline → rows render from server state, no generation re-fires.
  - Covers AE3. Website ingest failed → its row `failed` + retry; sibling rows unaffected.
  - Covers AE8. Board GET returns an error for one row's source → `unknown` + refresh, never a spinner.
  - Poll stops when all rows terminal; resumes when a retry re-opens one.
  - Sample lens renders without an edit affordance; the save route is gone (grep-level assertion).
  - Presence assertions use visibility-safe queries (the AnimatePresence learning — no bare `toBeInTheDocument` on exiting rows).
- **Verification:** dev walkthrough: close mid-pipeline, reopen next session, identical board.

### U7. Receipt + go-live orchestration

- **Goal:** The finished board becomes the receipt; one click fires promote → constraints confirm → approve, server-resolved and partial-safe (KTD6).
- **Requirements:** R16, R18, R19, R20, R29. Covers AE6, AE6b.
- **Dependencies:** U3, U6.
- **Files:** receipt orchestration route (new), `src/components/mission-control/OnboardingReceipt.tsx` (new), `src/lib/clients/workspace-completion.ts` (its four states drive receipt rendering; `WorkspaceCompletionBanner` folds in), `src/components/clients/WriterInputsPanel.tsx` (its content backs the receipt summary), copy additions + honesty-scan allowlist entry if needed.
- **Approach:**
  1. The route takes no version ids; it resolves the current master version and current guideline version at click time, then runs the three existing writes in order (KTD6).
  2. Each write's outcome is reported per-part in the board's own row-state language — promote, constraints, and approve each render as a status row (done/failed/retryable), so a partial failure reads "2 of 3 done, 1 retryable", never a single generic error. A retry is idempotent end-to-end (promote already-definitive → no-op; approve already-approved → 200; constraints re-confirm → same-version overwrite).
  3. `onboarded_at`/`onboarded_by` are stamped only here (R29) — the existing `promoted_not_live` recovery states and `WORKSPACE_UNLOCK_FAILURE_KIND` ops alerts remain the safety net.
  4. "Write my first piece" links into `/w/[workspaceId]` chat with a suggested prompt.
- **Execution note:** start with a failing integration test for the three-write orchestration contract, including the mid-click-regen race.
- **Test scenarios:**
  - Covers AE6. Integration: click → reviewer name + timestamp on constraints and approval; `onboarded_at`/`onboarded_by` stamped by this route; nothing earlier stamped them.
  - Covers AE6b. Integration: regen lands between render and click → approve returns `stale`; response names the two writes that landed; retry completes the third, no duplicate records.
  - Promotion returns `no_am` → per-part report, workspace stays `onboarding`, receipt explains in plain language.
  - `.rpc()` error handling is `{ error }`-shaped (`npm run lint:rpc-guard` clean).
  - Guard probe (real Postgres, `SET LOCAL ROLE authenticated`, reachability-paired): the receipt path writes no server-managed column directly — attribution arrives only via the three existing verified routes.
- **Verification:** fresh dev client end-to-end: intake → board → receipt → live → chat.

### U8. Brand Book chapters + entry-point repoint

- **Goal:** `/w/[workspaceId]/brand` becomes the four-chapter Brand Book with an identity header, full Voice/Rules editing, and every post-live entry point pointing at it (R21–R24, R26–R27).
- **Requirements:** R20, R21, R22, R23, R24, R26, R27. Covers KD7, KD9, and AE7's Look-chapter display half.
- **Dependencies:** U1, U4.
- **Files:** `src/app/w/[workspaceId]/brand/page.tsx` (chaptered layout), chapter components (new, re-mounting: `MasterLensCards` + save, `ClientConfirmationCard`, `LensReviewCard`, `EditorialGuidelineEditor` via `useEditorialGuidelineActions`, `WriterConstraintsCard`, `LearningRulesSection`, `BrandSources`, `VideoConfigSection`, `WatermarkSection`, `WorkspaceClonedVoices`, `OnboardingBasicsStep` in the identity header), repoint sites: `src/app/w/[workspaceId]/layout.tsx:110` (locked redirect stays → onboarding), `src/app/dashboard/clients/[workspaceId]/page.tsx:40`, `src/components/mission-control/ClientRoster.tsx:117,228,239,269`, `src/components/workspace/WorkspaceBrandGuideline.tsx:110`, `src/components/clients/AddClientDialog.tsx:112` (stays → onboarding), `docs/runbooks/writer-constraints-confirmation.md`; `src/lib/agent/workspace-context.ts` (remove the stale manual `- Colors:`/`- Guidelines:` lines — KTD10).
- **Approach:**
  1. Chapters: Voice (lens cards editable + sign-off + lens review), Rules (guideline editor + re-confirm notice + constraints card + learned rules + the "what the writer reads" readout (`WriterInputsPanel`, carrying U3's new staleness state — R20), carrying `id="writer-constraints"`), Look (visual identity + logo + BrandSources), Sound & Video (video/watermark/voices; copy states the agent displays but does not read this — KTD10). Identity header hosts the Basics fields post-live (R21). A chapter with no data yet renders its stated empty-state line, never a blank section (same rule as U9's print export).
  2. Live-row roster links and nudges target the matching chapter anchor; onboarding-status rows keep targeting onboarding.
  3. Nav change and any route allowlist/guard land in the same change (the nav-alone silent-redirect learning).
  4. Route every roster/list read through `src/lib/clients/staff-client-list.ts` — no new parallel queries.
- **Test scenarios:**
  - A live client's roster card + both constraint nudges resolve to the Rules chapter with the anchor present (no dead `#writer-constraints`).
  - A locked workspace still bounces every `/w` tab to onboarding (unchanged).
  - Voice edit + save in the Book → U3's workflow fires (integration seam assertion).
  - Non-staff owner sees the Book read-only where staff see editors (`canApprove` fork preserved).
  - Fixture keys match the brand-doc route's actual select (the fixture-shape learning).
  - Covers AE7. The persisted website logo renders in the Look chapter.
  - The "what the writer reads" readout renders for a live workspace in the Rules chapter (R20).
  - A workspace with an empty Sound & Video chapter renders its empty-state line, not a blank section.
- **Verification:** click every entry-point in dev as staff and as a non-staff owner.

### U9. Brand Book print export

- **Goal:** Download PDF produces a designed, paginated brand book via the browser print pipeline (KTD8).
- **Requirements:** R25. Covers AE7 (the render half).
- **Dependencies:** U8.
- **Files:** `src/app/w/[workspaceId]/brand/print/page.tsx` (new), print stylesheet (extend the `src/app/dashboard/clients/print.css` pattern), `src/components/clients/AutoPrint.tsx` (reused), a printable book component (chapters, cover with identity header, page-break rules).
- **Approach:** staff-or-owner gated like the tab itself; fonts registered explicitly; brand assets fetched by stored URL with failures surfaced, never swallowed (the satori learning's transferable rules). Colours/fonts come from `brand_kits.visual_identity` via the sanctioned readers — `loadResolvedVisualSystem()` stays unwired.
- **Test scenarios:**
  - Print route renders all four chapters + cover for a fully-populated workspace.
  - A workspace missing a chapter's data renders the chapter with its empty-state line, not a blank page.
  - Covers AE7. The persisted website logo appears on the cover.
- **Verification:** print-preview in dev shows clean page breaks; `?print=1` auto-opens the dialog.

### U10. Retirement, docs, and test migration

- **Goal:** The redesign leaves no dead surfaces, stale docs, or orphaned tests.
- **Requirements:** KD9; the cleanup criterion in Definition of Done.
- **Dependencies:** U6, U7, U8.
- **Files:** delete/fold: `src/app/api/clients/[workspaceId]/master-lens/[lensId]/definitive/route.ts` (the standalone promote endpoint — a reachable go-live bypass once the receipt owns promotion; its last UI caller, `WorkspaceCompletionBanner`, folds into U7), `src/components/clients/PipelineStepper.tsx` (accordion + chain), `src/components/mission-control/OnboardingFlow.tsx` (replaced), `src/components/clients/EditorialGuidelineStaleInputBadge.tsx` (superseded by U4), `WorkspaceCompletionBanner` (folded into U7), the InterviewStep/EditorialGuidelineStep generate CTAs; update: `README.md` route table, `docs/AGENT-ARCHITECTURE.md` only if the tool count changed (it must not — KTD10), `docs/runbooks/writer-constraints-confirmation.md`; migrate or delete the pinned tests inventoried in Sources-adjacent research: `__tests__/components/mission-control/OnboardingFlow.test.tsx`, `__tests__/components/clients/{PipelineStepper,SampleStep,InterviewStep,MasterLensStep,SampleLensCards,EditorialGuidelineStep,EditorialGuidelineStaleInputBadge,WorkspaceCompletionBanner.constraints-follow-up}.test.tsx`, `__tests__/components/mission-control/ClientRoster.test.tsx`, `src/app/mission-control/onboard/__tests__/guideline-approval-banner.test.tsx` (mocks eleven module paths — re-point at the new page shape), `src/app/mission-control/onboard/__tests__/definitive-badge-describes-displayed-version.test.ts` (string-matches the old page — replace with an equivalent assertion on the new receipt derivation).
- **Approach:** re-verify zero callers with a fresh grep immediately before each deletion (stale-grep is the recorded failure mode); deletions land in the same PR as their replacement so `main` never lacks a surface.
- **Test expectation:** none beyond the migrated suites — this unit is deletion, doc updates, and test repair.
- **Verification:** `npm run test:run -- --maxWorkers=4` green across both trees; `npm run build` green; `rg "mission-control/onboard"` returns only the intake/board/receipt page, the locked-redirect, AddClientDialog, and docs that describe them.

---

## Verification Contract

| Check | Command | Proves |
|---|---|---|
| Unit + component suites (both trees) | `npm run test:run -- --maxWorkers=4` | All migrated and new suites green; no tree-scoped false pass |
| One file during work | `npx vitest run <path>` | Focused iteration |
| Integration (real Postgres) | `npm run test:integration` | 15-column carry, regen marker-diff, receipt three-write contract + AE6b race, guard probes, RPC branch coverage |
| Type + build | `npm run build` | Next 16 build incl. `scripts/` type-check; prebuild manifest fetch |
| RPC error-shape lint | `npm run lint:rpc-guard` | No `.rpc()` inside try/catch on new routes |
| Honesty scan | part of `test:run` (`unlock-gate-moves-to-lens.test.ts`) | Receipt/notice copy makes no false approval-unlock claims |
| Manual smoke | dev walkthrough per U6/U7/U8 verification lines | Intake→board→receipt→live→chat end-to-end; all seven live workspaces (the eighth is mid-onboarding) render in the new Brand Book |

Migrations ship via `supabase/prepared/PREPARED_*.sql`, hand-run by the operator, then graduated into `supabase/migrations/` with the `APPLIED TO PROD` header and the README tables updated — the U2 chain-runs and U3 regen-runs tables are the only DDL in this plan.

## Definition of Done

- Every unit U1–U11 landed; no unit reported complete with failing or skipped scenarios.
- All Verification Contract rows green, including integration against real Postgres.
- A fresh client walks intake → board → receipt → live → first chat piece in one sitting (interview call excepted), with the tab-close resume proven at least once.
- All six repointed entry points resolve correctly for a live client and an onboarding client (the locked-workspace redirect and the Add-Client path stay pointed at onboarding by design); the `#writer-constraints` anchor resolves in the Rules chapter.
- The seven live production workspaces render correctly in the new Brand Book with no data migration (the eighth active workspace is still mid-onboarding and renders on the build board instead).
- Retired components, routes, and their orphaned tests are deleted — no dead-end or experimental code left in the diff.
- `docs/runbooks/writer-constraints-confirmation.md` and the README route table describe the new surfaces.
- Andre has reviewed the visual design of intake, board, receipt, and Brand Book against the Mobbin benchmark and accepted it.
