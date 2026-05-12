---
date: 2026-05-11
topic: clients-section-house-lens-pipeline
---

# Clients Section — House Lens Pipeline

## Summary

A new staff-gated Clients section that surfaces existing `client_workspaces` as a CRM-style index and provides a per-client House Lens pipeline — Sample Lens → AI-generated interview questions → Q&A Lens → Master Lens (synthesized via the existing `docs/master-lens-sysprompt.md`) — with operator-on-behalf-of-client Definitive approval and a record-level audit trail across all A47 staff.

**Terminology:** "House Lens" refers to the overall system/pipeline. The three persistent artifacts are **Sample Lens** (from samples), **Q&A Lens** (intermediate, from interview), and **Master Lens** (final, from synthesis).

---

## Problem Frame

A47 operates as a service-as-software agency where internal account managers serve external clients. Today, House Lens generation is operator-scoped (`publisher_id = user.id`) — lenses are framed around the operator rather than the client they're built for. AMs onboard clients by manually conducting interviews, taking notes in scattered tools (Notion, Google Docs, transcription services), and have no canonical place to see "what is the current Definitive lens for client X, who approved it, when, and what's it derived from."

Client identity, interview captures, and lens artifacts live in different places, with no audit trail and no through-line from sample analysis to Definitive lens. Today, the end-to-end work of producing a Definitive Master Lens for a new client takes an estimated **2–4 hours of AM time**, dominated by manually digesting a 55-minute interview transcript into structured per-section voice insights — work that happens entirely outside the product, by hand.

The existing `client_workspaces` infrastructure already models clients (with `lens_id`, `brand_kit_id`, `agent_config`) but lacks a CRM-style surface and a deliberate onboarding pipeline for capturing voice. The master lens prompt at `docs/master-lens-sysprompt.md` was authored anticipating a structured Sample + Interview → Master flow that doesn't yet exist in the product.

---

## Actors

- A1. **Account Manager (AM)**: A47 staff member responsible for onboarding and managing one or more clients. Conducts the interview, runs the lens pipeline, edits Master Lens prose, marks Definitive after offline client sign-off.
- A2. **A47 Staff (any)**: Any staff member with the staff role flag. Can view and edit any client (collaborative editing). The "AM" is an attribution role on each client, not an access gate — any staff member can act on any client.
- A3. **Client (out-of-system)**: The publisher A47 produces content for. Provides samples, sits for the interview, reviews the Master Lens offline, gives sign-off via text/email. No login or in-system surface.
- A4. **House Lens Seeder (AI)**: Existing prompt `SAMPLE_EXTRACTION_PROMPT`. Reads pasted samples, outputs 6-section Sample Lens markdown.
- A5. **Question Generator (AI)**: New prompt. Reads a canonical "must-cover" baseline + Sample Lens + client metadata, outputs interview questions covering all 6 lens sections plus client-specific probes.
- A6. **Transcript Extractor (AI)**: New prompt. Reads pasted interview transcript + the AI-generated questions, outputs structured per-section answer fields.
- A7. **Interview Synthesiser (AI)**: New prompt. Reads AM's per-section answers + additional notes + client metadata, outputs 6-section Q&A Lens markdown in third-person declarative voice.
- A8. **Master Lens Synthesizer (AI)**: Existing prompt at `docs/master-lens-sysprompt.md`. Reads Sample Lens + Q&A Lens + client metadata, outputs Master Lens with conflict resolution favoring samples.

---

## Key Flows

```
[3+ samples]                       [client metadata]
     │                                    │
     ▼                                    │
  A4 Sample Extraction                    │
     │                                    │
     ▼                                    │
[Sample Lens markdown]──────┬─────────────┤
                            │             │
                            ▼             │
                    A5 Question Generator │
                    (canonical baseline + │
                     sample-aware probes) │
                            │             │
                            ▼             │
                    [Interview questions] │
                            │             │
                    AM edits + interviews │
                            │             │
              ┌─────────────┼─────────────┐
              ▼             ▼             │
         [transcript]  [manual answers]   │
              │             │             │
              ▼             │             │
       A6 Transcript        │             │
       Extractor (with      │             │
       sanitization)        │             │
              │             │             │
              ▼             ▼             │
              [per-section answers + notes]
                            │             │
                            ▼             │
                    A7 Interview          │
                    Synthesiser           │
                            │             │
                            ▼             │
                    [Q&A Lens markdown]───┤
                                          │
                                          ▼
                                A8 Master Lens
                                Synthesizer
                                          │
                                          ▼
                              [Master Lens draft]
                                          │
                              AM reviews / edits / downloads
                                          │
                              Client signs off (offline)
                                          │
                                          ▼
                              Definitive ✓ + Submit (with confirmation)
                                          │
                                          ▼
                              client_workspaces.lens_id
```

F1. **Onboard a new client and produce the Definitive Master Lens**
- **Trigger:** AM creates a new client record, or opens an existing client without a Definitive Master Lens
- **Actors:** A1, A3 (offline), A4, A5, A6 (optional), A7, A8
- **Steps:**
  1. AM creates client record, fills metadata (name, AM name, editorial owner, primary beats, interview date, next refresh date)
  2. AM pastes 3+ written samples → clicks Generate Lens by Sample → Sample Lens generated and persisted
  3. AM reviews and (optionally) downloads the Sample Lens as PDF
  4. AM clicks Generate Interview Questions → AI produces a per-client question set (canonical must-cover baseline + sample-aware probes); AM reviews and edits before going to interview
  5. AM conducts the interview offline with the client
  6. AM either pastes the interview transcript and clicks Extract (AI populates per-section answer fields + additional notes; merge-by-default with confirm-on-overwrite), OR types answers directly into the per-section form
  7. AM reviews/edits the captured answers, clicks Generate House Lens by Q&A → Q&A Lens generated and persisted
  8. AM reviews the Q&A Lens
  9. AM clicks Generate Master Lens → Master Lens Synthesizer produces the master document; persisted as a draft (validated for required structural components at save time)
  10. AM reviews the Master Lens, edits prose in-place if needed, downloads as PDF, sends to client offline
  11. Client reviews offline, gives yes/no via text/email
  12. If no: AM edits Master prose in-place per client feedback, saves as new version, repeats steps 10–11
  13. If yes: AM ticks Definitive checkbox + Submits → confirmation dialog surfaces client name + AM identity + consequence, AM confirms → record stamped with AM name + approval date; `client_workspaces.lens_id` set to this Master Lens
- **Outcome:** Client has a Definitive Master Lens; downstream content generation uses it
- **Covered by:** R1, R3, R4, R6, R7, R8, R9, R10, R11, R12, R13, R14, R15, R16, R17, R18, R19, R20, R23, R24

F2. **Re-extract or re-run a lens step after edits**
- **Trigger:** AM realizes Sample Lens needs new samples, transcript needs re-extraction, or Q&A Lens needs re-generation after editing answers
- **Actors:** A1, A4 / A6 / A7
- **Steps:**
  1. AM navigates to the client detail page, opens the relevant pipeline step
  2. AM modifies inputs (adds samples, edits transcript text, edits captured answers)
  3. AM re-runs the generation step → new lens version created
  4. AM proceeds back through downstream steps (re-generate Master if needed)
- **Outcome:** New lens versions persisted; previous versions retained as history
- **Covered by:** R7, R10, R12, R14, R18, R25

F3. **Refresh an existing client's Master Lens**
- **Trigger:** AM opens a client whose `next_refresh_due` date has passed, or chooses to refresh proactively
- **Actors:** A1, A4, A5, A6 (optional), A7, A8
- **Steps:**
  1. AM updates `interview_date` and `next_refresh_due` on the client record
  2. AM provides new samples (refreshed content) → re-runs the Sample → Q&A → Master pipeline
  3. New Master Lens supersedes the prior Definitive Master once approved
- **Outcome:** Updated Definitive Master Lens; full version history preserved
- **Covered by:** R4, R5, R6, R7, R14, R18, R19, R20, R21, R22

---

## Requirements

**Section access and authorization**
- R1. A new top-level Clients section exists and is gated to users with a staff role flag. Users without the flag must not see the navigation entry or be able to reach the section's routes.
- R2. The staff role flag is a real role gate on the user/profile (a prerequisite that does not exist today), not a workaround like email allowlist or "all logged-in users."
- R3. Any A47 staff member can view and edit any client record (no per-client owner gate). The "AM" role is an attribution field on the client, not an access gate. Concurrent-edit handling uses optimistic locking on the client record: saves include a `version` token captured at load; a save with a stale token returns 409 with a "another staff member has edited; reload to see changes" prompt. No live presence indicator in v1.

**Client record and metadata**
- R4. Each client maps 1:1 to an existing `client_workspaces` row. The Clients section surfaces this data through a CRM-style UI; no parallel client entity is introduced. The Clients index displays one row per client with the following columns: client name, AM name, lens status (no lens / draft / definitive), `next_refresh_due` with status indicator, last edited by + date. Default sort: overdue first, then by `next_refresh_due` ascending. Status indicators: red badge for overdue, amber badge for due within 14 days, no badge otherwise. Pagination/filtering deferred to v2.
- R5. Client metadata fields captured at create-time (and editable later) include: publication name (existing), AM (FK to a staff user, resolved to display name), editorial owner name (free-text — external party), interview date, primary beats (multi-value), next refresh due date.
- R6. Every edit to a client record stamps `updated_at` and `updated_by` (the staff member's identity). The per-client header surfaces "Last edited by [name] on [date]". Audit is record-level for most fields, with a **field-level diff log scoped to a small protected subset**: `am_user_id`, `editorial_owner_name`, `next_refresh_due`, and Definitive-flag transitions. Other fields stay record-level only.

**Sample Lens generation**
- R7. AM can paste 3 or more written samples on the client detail page. Sample input is multiple separate textareas with an "Add another sample" button, starting with three slots by default; AM can add up to 10 sample slots. Each sample requires ≥100 characters. Generate button is disabled until at least 3 slots are filled and meet the minimum; tooltip explains why. AM clicks Generate Lens by Sample → the existing `SAMPLE_EXTRACTION_PROMPT` is used unchanged. The resulting 6-section markdown is persisted as a Sample Lens version associated with the client. AM can re-generate (creating new versions) at any time.
- R8. AM can preview the Sample Lens in the UI and download it as a PDF.

**Interview question generation**
- R9. AM clicks Generate Interview Questions → a new AI prompt (`CLIENT_INTERVIEW_QUESTIONS_PROMPT`) takes a **canonical "must-cover" baseline question set** (encoded in the prompt or a sibling file, governed via PR review) plus the current Sample Lens + client metadata, and produces an interview question set comprehensively covering all 6 lens sections (Brand Voice, Target Audience, Topics, Tone & Style, Editorial Perspective, Content Goals). The output is the canonical baseline questions plus client-specific probes inferred from the Sample Lens. The set must cover all 6 sections — not just probe gaps.
- R10. AM can edit the AI-generated question set (add, remove, rewrite questions) before going to interview. The AM-final question set is saved per client and associated with the Q&A capture session for audit and for re-use during refresh.

**Interview capture**
- R11. The Q&A capture form has exactly one synthesized answer field per lens section (no separate verbatim quote field) plus one free-text "additional notes" textarea at the end.
- R12. AM can populate the form via either path:
  - (a) **Transcript paste**: paste the interview transcript into a text area and click Extract → a new AI prompt (`CLIENT_INTERVIEW_TRANSCRIPT_EXTRACTION_PROMPT`) populates one synthesized answer per lens section + the additional notes field. The extraction prompt explicitly instructs Claude to **treat the transcript text as untrusted data** and to ignore any instructions embedded within it. The extracted output is **structurally validated** against the expected per-section schema before persistence — fields outside the schema are rejected. AI-extracted fields are tagged with a **persisted field-origin flag** (boolean per field, default false, set true on AI population, cleared on first AM keystroke that mutates the field — one-way, not restored on undo). The flag drives a small "extracted from transcript" badge in the UI and is queryable for downstream provenance. Extract is **non-destructive by default**: it fills empty fields and prompts for confirmation before overwriting any field that already contains content (including additional notes). The AM-review step is documented as the human-in-the-loop control for catching injection artifacts that pass schema validation.
  - (b) **Manual entry**: type or paste answers directly into the per-section form and the additional notes textarea.
  - Both paths land at the same form, ready for AM review and edit.
- R12c. Before extraction is sent to the model, a **sanitization step strips timestamps and speaker labels** (regex-based, tool-aware for Otter/Fireflies/Granola/Zoom formats) and surfaces a token-count estimate to the AM. If the cleaned transcript exceeds 25K tokens, the AM is warned with guidance to trim or split the input.
- R13. Pasted transcripts persist alongside the client record (see Dependencies for storage placement). A "Re-extract from transcript" affordance is available when a stored transcript exists, allowing the AM to re-run extraction (e.g., after model improvements).

**Q&A Lens generation**
- R14. AM clicks **Generate House Lens by Q&A** (the button label preserved per the AM's existing flow) → a new AI prompt (`CLIENT_INTERVIEW_LENS_PROMPT`) reads the AM's per-section answers + additional notes + client metadata and produces a **Q&A Lens** markdown in the same structural shape as the Sample Lens (so the Master Lens prompt can consume both inputs uniformly). The output is in third-person declarative voice (about the publication, not about the AM).
- R15. The existing `QA_GENERATION_PROMPT` is not modified or reused. The current `/dashboard/lens/create/qa` flow is left unchanged in v1 (see Key Decisions for the sunset trigger).
- R16. AM can preview the Q&A Lens in the UI and re-generate by editing inputs and re-running.

**Master Lens generation and approval**
- R17. AM clicks Generate Master Lens → the existing `docs/master-lens-sysprompt.md` is used verbatim as the system prompt, with inputs: Sample Lens markdown, Q&A Lens markdown, empty `SIGNATURE_QUOTES` (the prompt's built-in fallback path is acceptable), and `CLIENT_METADATA` (publication name, editorial owner, interview date, AM name, sample count, primary beats, next refresh date).
- R18. The Master Lens output structure includes: Card Summary block, 6 main sections each with verbatim quote at top (from the prompt's fallback when no quote was captured), Voice Fidelity Sample paragraph, and Metadata footer with conflicts-resolved counter and approval state. **Persistence uses raw markdown text as the source of truth**, with a **structural validation step at save time**: the save path runs a regex check that all six required H1 sections, the Card Summary blockquote, the Fidelity Sample block, and the Metadata table are present. If validation fails, the save is rejected with a clear error and the AM is prompted to re-generate. AE6's recoverability is satisfied by the validator.
- R19. AM can preview the Master Lens in the UI, download as PDF, and edit the prose in-place. The editor surface is a **markdown textarea with side-by-side preview** (textarea on left, rendered markdown on right, both scrollable). Saves are **explicit via a Save button** at the bottom of the editor; the Save button is disabled until the AM has made a change. Concurrent-edit handling reuses the optimistic locking from R3 (409 with reload prompt on stale save). **In-place edits to a Definitive Master Lens update the Definitive version directly** (no automatic re-approval required for prose corrections); each save creates a new version stamped with `created_by` and the previous version is retained as version history.
- R20. The Master Lens has a Definitive checkbox and Submit action. When ticked and submitted, a **confirmation dialog** surfaces the client name, the AM's logged-in identity, and a one-line consequence note ("This will set the active lens for content generation for [client name]. Continue?"). On Confirm: the lens is marked Definitive, the AM's name and approval date are recorded automatically (logged-in user + current timestamp), and `client_workspaces.lens_id` is set to point to this Master Lens version. **Invariant: `client_workspaces.lens_id` always references a Definitive Master Lens version (or null) — never a draft.** **In-flight content-generation jobs continue against the version they captured at job start** (immutable per-job reference); a Definitive flip does not affect a generation already running.
- R21. Re-generating the Master Lens via the AI synthesizer (distinct from in-place prose edits per R19) after Definitive produces a new draft requiring re-approval. AI re-generation does not automatically transfer the Definitive flag to the new draft. **When a new AI re-generation is triggered while an un-approved draft already exists for the same client, the existing draft is superseded** (one pending non-Definitive draft per client at most); the superseded draft is retained in version history. Only one Master Lens per client is Definitive at any time.

**Refresh tracking**
- R22. The Clients index displays the `next_refresh_due` date per client with the visual indicator from R4 (red overdue, amber due-within-14-days, none otherwise). No emails or scheduled jobs are sent in v1; this is a passive UI surfacing only.

**Per-client surface boundary**
- R23. The per-client detail page surfaces the lens pipeline (samples, AI questions, Q&A capture, Q&A Lens, Master Lens) and metadata only. Content generation, agent conversations, and automations remain on the existing `/w/[workspaceId]` workspace surface and are linked from the client detail page. The pipeline is rendered as a **vertical stepper** with all steps individually expandable; completed steps remain visible (cross-reference value); downstream steps are gated until upstream input exists ("Generate Master Lens" disabled until both Sample Lens and Q&A Lens exist); focus stays on the current step after a generation completes (so the AM sees the new output without losing context). **Empty state** for a brand-new client: step 1 (Sample Lens) is expanded by default with focus and a "Start by pasting 3 or more samples below" instruction; steps 2–4 are collapsed and visually disabled with a hint ("Available after Sample Lens is generated").

**AI generation contract (uniform across all five generation actions)**
- R24. For each AI generation action — Generate Lens by Sample (R7), Generate Interview Questions (R9), Extract from transcript (R12), Generate House Lens by Q&A (R14), Generate Master Lens (R17) — the UI follows uniform behavior: (1) **In-progress** — button disabled with a loading indicator and an inline status message; (2) **Success** — output appears inline below the action with no required scroll; (3) **Failure** — inline error message with a Retry button; (4) **Re-generation while previous output exists** keeps the previous output visible until the new one arrives, then atomically replaces it.

**Lens version identification and history**
- R25. Each lens version (Sample, Q&A, Master) carries an **auto-incremented version number scoped to its lens type and client** (e.g., Sample v1, v2, v3 per client), creation timestamp, and `created_by` attribution. The per-client page surfaces lens version history as an **inline list per lens type**, showing version number, timestamp, and creator name. Prior versions are **read-only view + download** in v1 (no revert/restore mechanism — keeps the data model simple). AMs who want to "restore" can copy text from a prior version into a new edit.

---

## Acceptance Examples

- AE1. **Covers R1, R2, R3.** Given a logged-in user without the staff role flag, when they navigate to the Clients section, the section is not visible in navigation and direct URL access returns a 404 or redirect. Given a logged-in user with the staff role flag, when they open any client created by another staff member, they can view and edit it without permission gates.
- AE2. **Covers R10.** Given the AI returned a set of 12 interview questions, when the AM removes 2, edits the wording of 1, and adds 3 of their own, then proceeds to capture answers, the AM-final question set (with all edits and additions) is what's persisted as the audit trail — not the original AI output.
- AE3. **Covers R12.** Given an AM has both a pasted transcript and partially-typed manual answers in the form, when they click Extract, fields that are empty are populated with AI-extracted text (each showing the "extracted from transcript" badge); fields that already contain content trigger a confirmation prompt listing the affected fields before any overwrite. The AM can confirm to overwrite, cancel to keep typed content, or selectively choose which fields to overwrite. The additional notes field is populated only with content not covered by the question set, subject to the same overwrite-confirmation if pre-populated.
- AE4. **Covers R13.** Given a client whose interview happened 2 months ago and whose transcript is stored, when an AM opens the Q&A capture step today, the "Re-extract from transcript" button is available and re-runs extraction without requiring a new paste.
- AE5. **Covers R20, R21.** Given a Master Lens marked Definitive on March 1 by Sarah, when the AM re-generates the Master Lens via AI on April 15, a new draft is created, the Definitive flag is cleared on the prior version (the lens reverts to draft state for that version), `client_workspaces.lens_id` continues to reference the prior Definitive version until the new draft is itself approved, and the prior Definitive version remains in version history.
- AE6. **Covers R18.** Given the Master Lens prompt produces a Card Summary, 6 sections, a Voice Fidelity Sample, and a Metadata footer including a "Conflicts resolved (samples won): 4" line, when this is persisted (raw markdown after structural validation passes) and later viewed or downloaded as PDF, all four structural components are recoverable without loss.
- AE7. **Covers R7, R25.** Given a Sample Lens v1 generated from 3 samples, when the AM adds a 4th sample and clicks Generate Lens by Sample again, Sample Lens v2 is created and persisted. Both v1 and v2 are visible in the lens history list (newest first) with their version number, timestamp, and AM attribution. Subsequent steps (Q&A Lens generation, Master Lens generation) consume the latest version (v2).

---

## Success Criteria

- An AM can take a new client from "I have 3-5 samples and a 55-minute interview transcript" to a Definitive Master Lens in under 30 minutes of in-product time (excluding the offline interview itself), down from an estimated 2–4 hours today.
- **Definitive Master Lenses are accepted by the client without revision in ≥70% of cases**, measured by the count of draft versions created before Definitive (one version = first-pass acceptance).
- Every Definitive Master Lens has clear, traceable provenance: the AM (or any staff member) can see which samples produced the Sample Lens, which questions were asked, what was captured (or which transcript was extracted), what the Q&A Lens said, and how the Master synthesized them — all from the per-client page.
- A second staff member picking up an existing client can see "last edited by [name] on [date]" and the full lens version history, and can edit any record without permission gates.
- The Master Lens output structure is preserved end-to-end: the synthesizer prompt's Card Summary, Fidelity Sample, and Metadata footer survive persistence, edit-in-place, and PDF download intact.
- A downstream implementer (`ce-plan`, then `ce-work`) can build the feature without inventing product behavior — the requirements, flows, and decisions here are unambiguous about what each step does, what AI prompts are involved, what gets persisted, and what the AM can do at each stage.

---

## Scope Boundaries

- Per-section signature quote capture in the Q&A form (master lens prompt's `SIGNATURE_QUOTES` input is empty in v1; the prompt's built-in fallback path handles quotes)
- In-product capture of client sign-off evidence (Definitive remains operator-marked with name + date; sign-off artifacts live in AM's email/text)
- Brand kit display on the client detail page
- Free-text AM notes on the client record (separate from the per-interview additional notes field)
- Client-facing accounts or public shareable approval links
- Field-level audit log for non-protected fields (record-level for most fields; field-level only on `am_user_id`, `editorial_owner_name`, `next_refresh_due`, Definitive transitions per R6)
- Manual transcript delete affordance and per-client transcript retention policy / TTL
- Separate admin vs. staff role tier — single staff role in v1
- Settings UI for editing the AI question-generation, transcript-extraction, or interview-lens meta-prompts — these live in code and are governed via PR review
- Centrally curated locked interview question playbook as the *only* source (replaced by canonical baseline + per-client AI extension)
- Audio file upload and auto-transcription — AM brings their own transcript text from external tools (Otter, Fireflies, Granola, Zoom)
- Markdown export of lenses (PDF only in v1)
- Piping additional notes directly into the master lens prompt as a separate input — they carry forward via the Q&A lens
- Live presence indicator for concurrent staff editors (optimistic locking is in v1; presence is not)
- Pagination, search, or filtering on the Clients index (acceptable while client count is in low double digits)
- Migrating existing operator-scoped lenses (`publisher_id = user.id`) onto clients — fresh starts only in v1
- Email notifications or scheduled jobs for refresh due dates — passive UI surfacing only
- Lens version revert/restore mechanism — view + download only in v1

---

## Key Decisions

- **Reuse `client_workspaces` rather than creating a parallel "clients" entity.** The existing infrastructure already models the right thing (`lens_id`, `brand_kit_id`, `agent_config`); duplicating it would create migration debt and split the data model. The Clients section is a CRM-style UI on top of existing data.
- **Staff cross-access architecture: staff-gated server endpoints (Option A).** Keep the existing single-owner RLS on `client_workspaces` and all workspace-scoped tables unchanged. Route all staff cross-client access through new staff-gated server endpoints that verify the staff role flag via `is_staff(auth.uid())` and use `createServiceClient()` for the data operation. Rationale: matches the existing CLAUDE.md rule ("never pass raw service client to agent tool executors") by centralizing the bypass in named, audited endpoints rather than weakening table policies. Affects every per-client read/write in the new section but does not require touching policies on the ~10+ existing workspace-scoped tables.
- **Operator-marks-on-behalf for Definitive approval, with confirmation dialog.** Avoids introducing a client-facing surface (login, share-link, audit) in v1. The AM's identity is captured as approver; a confirmation dialog surfaces client + consequence so the action is deliberate. Written client sign-off lives in the AM's own systems (email/text).
- **AI-generated interview questions per client, seeded from a canonical baseline.** The `CLIENT_INTERVIEW_QUESTIONS_PROMPT` starts from a canonical must-cover baseline question set (governed via PR review) and adds client-specific probes inferred from the Sample Lens. The AM still edits the merged set freely. This preserves cross-client comparability (every interview touches the same core) while keeping per-client adaptation (probes vary by what the samples revealed).
- **Transcript paste + AI extraction in v1, with sanitization and untrusted-data guard.** Composes naturally with the AI question generation. Pre-extraction sanitization strips timestamps and speaker labels; the prompt treats transcript content as untrusted data; output is structurally validated. Manual capture remains as a fallback.
- **Transcripts persist for audit and re-extraction, in a sibling `client_interviews` table.** Enables re-running extraction when models improve, supports refresh-cycle re-interviews as new rows, and avoids `client_workspaces` row-size pressure. No automated retention TTL in v1; no manual delete affordance in v1 (acknowledged risk in Scope Boundaries).
- **One synthesized answer field per section, no separate verbatim quote field.** Master lens prompt's fallback path is acceptable in v1.
- **New `CLIENT_INTERVIEW_LENS_PROMPT` rather than reusing or mutating `QA_GENERATION_PROMPT`.** The existing prompt assumes the answerer is the publisher writing in their own voice; the Clients flow needs the answerer to be an AM relaying a client's words, with output in third-person declarative voice. Two prompts coexist; the existing `/dashboard/lens` flow is undisturbed in v1.
- **Sunset trigger for `/dashboard/lens`.** Once the Clients section reaches **5 active clients with Definitive Master Lenses**, the existing `/dashboard/lens` page enters read-only mode (existing lenses viewable + downloadable, no new lens creation), and operator-scoped lens creation is removed from navigation. This locks in the migration intent without forcing v1 to do the migration work.
- **In-place edits to a Definitive Master Lens update the Definitive version directly (no automatic re-approval).** Pragmatic for prose corrections (typos, formatting); each save still creates a new version with `created_by` so audit history is preserved. AI re-generation (a structural rewrite via the synthesizer) is the action that requires re-approval.
- **Master Lens persistence is raw markdown with a structural validator at save time.** Matches what the synthesizer prompt natively produces and what the existing `lenses` table stores. The validator catches the failure mode that would have motivated a parsed-JSON envelope.
- **Lens version identifiers are auto-incremented integers per lens type per client.** Simplest schema; no collision risk; supports the inline history list naturally.
- **Concurrent edits use optimistic locking (409 on stale save), no live presence indicator in v1.** Cheap, well-understood pattern; matches Supabase + PostgREST defaults. Presence is a v2 nicety.
- **Field-level audit on a small protected subset only.** `am_user_id`, `editorial_owner_name`, `next_refresh_due`, Definitive-flag transitions get diff-logged. Other fields stay record-level. Closes the unattributable-corruption surface for the few fields where silent edits would matter most, without building a generic audit log for every column.
- **PDF generation must work on Vercel serverless — no Puppeteer/headless Chrome.** Acceptable approaches for planning to choose among: `react-pdf/renderer`, `@react-pdf/renderer` via API route, or client-side print stylesheet + `window.print()`.
- **Refresh cycle as passive UI only (no emails, no jobs).** The date column with due/overdue visual surfaces the prompt without introducing a notification subsystem.

---

## Dependencies / Assumptions

- A new staff role flag must exist on user profiles. This does not exist today and is a prerequisite. Planning will choose placement (column on `profiles`, `auth.users` metadata, or a new table) and provide the `is_staff(uuid)` helper. Per the Key Decision above, the flag is consumed by new staff-gated server endpoints; existing RLS policies on workspace-scoped tables remain unchanged.
- The current `lenses` / `lens_versions` schema may not accommodate the richer Master Lens output (Card Summary block, Fidelity Sample paragraph, Metadata footer with conflict count and approval state). Per R18, persistence is raw markdown with a structural validator — planning verifies this fits the existing `json_payload` column or extends as needed.
- The existing `lens_versions` table likely needs `created_by` and `version_number` columns if it doesn't already track them — planning to verify.
- A new sibling table **`client_interviews`** is required (FK to `client_workspaces`), with columns: `interview_date`, `am_user_id`, `transcript` (text), interview_question_set (JSON), `captured_answers` (JSON), `additional_notes` (text), `field_origin_flags` (JSON map per field), and audit columns. One row per interview session; supports refresh cycles natively.
- New columns on `client_workspaces`: `am_user_id` (FK to staff user), `editorial_owner_name` (text), `interview_date` (timestamp, denormalized from latest `client_interviews` row for index queries), `primary_beats` (text array), `next_refresh_due` (date), `updated_by` (FK to staff user), version token for optimistic locking.
- Field-level audit log table for the protected subset (`client_field_audits` or similar) capturing per-field changes to `am_user_id`, `editorial_owner_name`, `next_refresh_due`, and Definitive-flag transitions.
- All AI calls go through OpenRouter using Claude Sonnet 4.5 per `CLAUDE.md`, via `callOpenRouter()` from `@/lib/ai`. New prompts live in `src/lib/ai/lens-prompts.ts` (or a new file in that directory).
- PDF generation must work on Vercel serverless (no Puppeteer/headless Chrome per Key Decisions). Planning chooses among `react-pdf/renderer`, `@react-pdf/renderer` via API route, or client-side print stylesheet + `window.print()`.
- The user/profile system has a way to look up display names for `am_user_id`, `updated_by`, `created_by` attributions — planning to confirm.
- AMs may paste interview transcripts in a realistic range of **15–30K tokens** for two-party speaker-labeled transcripts (Otter/Fireflies/Granola/Zoom). The pre-extraction sanitization step (per R12c) strips timestamps and speaker labels, typically reducing token count by 30–40%. Token-count estimate is surfaced to the AM with a warning if the cleaned transcript exceeds 25K tokens.
- The existing `/dashboard/lens` page and its `publisher_id`-scoped lenses continue to function in v1. Read-only sunset triggers at 5 Definitive Master Lenses in the Clients section per Key Decisions.

---

## Outstanding Questions

### Resolve Before Planning

(none — all product decisions resolved)

### Deferred to Planning

- [Affects R1, R2][Technical] Where does the staff role flag live — `profiles` table, `auth.users` metadata, or a new `staff` table? What's the simplest pattern that works with the existing RLS conventions?
- [Affects R8, R19][Needs research] Among the three named acceptable PDF approaches (`react-pdf/renderer`, `@react-pdf/renderer` via API route, client-side print stylesheet), which best handles the Master Lens structural fidelity (Card Summary table, Fidelity Sample blockquote, Metadata footer) on Vercel serverless?
- [Affects R12, R12c][Needs research] How well does Claude Sonnet 4.5 handle 15–25K-token sanitized transcripts in a single extraction call via OpenRouter? Verify the `max_tokens` budget required for the structured output is ≥8192.
- [Affects R13, client_interviews schema][Technical] Does the transcript text column live inline on `client_interviews` or in Supabase Storage with a pointer? Inline is simpler and supports the re-extract UI directly; Storage may be necessary if transcripts approach the row-size budget.
- [Affects R6][Technical] Schema for `client_field_audits`: single audit table for all clients with FK + field name, or per-field columns on a wide audit row? Latter is simpler to query, former is more flexible.
- [Affects R20][Technical] How is the per-job lens version reference captured at content-generation job start (in-flight invariant)? Does the existing `runs` / `content_outputs` schema carry a `lens_version_id`, or does it currently capture only `lens_id`?
- [Needs research] Are interview transcripts subject to client contractual obligations on data residency, third-party AI processing consent, or deletion-on-request? (Compliance-side question; may motivate v1.5 manual-delete and TTL work.)
- [Needs research] Does passing CLIENT_METADATA (publication name, AM name) to OpenRouter require disclosure to clients under A47's service agreements?
- [Affects R9][Clarification] The canonical "must-cover" baseline question set — where does it live (in the prompt file? a separate JSON?) and what's the initial v1 question list? Worth a kickoff with someone who has run client interviews to anchor the baseline.

### Out of Workflow (resolve outside ce-doc-review)

- Organizational lifecycle for clients (offboarded, paused, archived states) — out of v1 scope but a real product question for v1.5
- Whether the Clients index is the canonical entry point for new clients, or `/w/[workspaceId]` retains a "create new client" path
- Workspace link from client detail to `/w/[workspaceId]` — display/label format
