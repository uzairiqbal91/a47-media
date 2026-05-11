---
date: 2026-05-11
topic: editorial-guideline-pipeline
---

# Editorial Guideline pipeline — Step 5 on the Clients page

## Summary

A fifth pipeline step on the client detail page that produces a per-client editorial guideline — the document a future agent newsroom will read to write publish-ready content. AM clicks **Generate draft** after the Master Lens is Definitive → Config Seeder pre-fills ~60-70% of the structured fields → AM clicks **Generate operational questions** → conducts the interview offline → pastes the transcript → system extracts answers and proposes per-field merges → AM reviews the structured form, edits as needed, clicks **Approve**. The approved version is exposed via a read-only export endpoint for the future agent newsroom.

---

## Problem Frame

The Clients pipeline that just shipped (`docs/plans/2026-05-11-001-feat-clients-section-house-lens-pipeline-plan.md`) produces a Definitive Master House Lens — a 6-section voice profile that captures *how* a client writes. The Master Lens alone is not enough to drive autonomous publishing. The agent newsroom also needs operational rules: which beats to cover, which to skip, geographic focus, story format mix, breaking-news posture, sourcing standards, escalation rules, memory bootstrap.

The Master Lens consumed by itself would force the writer agent to invent operational defaults per story — which is exactly the variability the autonomous-publish gate cannot tolerate. The template at `docs/editorial_guidelines_template.md` and sample at `docs/editorial_guidelines_samples.md` define the canonical shape of this operational document. The Config Seeder prompt at `docs/config_seeder_prompt.md` defines how to pre-fill ~60-70% of it from inferred signals, and the operational interview framework at `docs/ops_interview_framework.md` defines the structure the AM follows to fill the rest. What's missing is the system: there is no place in the product today where the AM runs the seeder, gets a tailored question set, pastes the transcript back, or marks an editorial guideline approved. Without Step 5, an approved Master Lens has nowhere to go.

### Do-nothing baseline

What concretely breaks if v1 does NOT ship the full Step 5 pipeline and AMs keep producing editorial guidelines in Notion / Google Docs for another quarter?

- **AM workflow:** unchanged — AMs already use external docs for operational rules per the Master Lens plan's Problem Frame. No regression to staff productivity.
- **Client experience:** unchanged — the editorial guideline today is staff-facing; clients never see it.
- **Downstream agent newsroom:** this is the actual cost. The newsroom build cannot consume Notion / Google Doc content without a copy-paste step or a custom integration, and the editorial guideline shape cannot evolve in lockstep with newsroom prompt design if it lives in a separate tool. The cost is: ~1-2 weeks of integration friction when the newsroom plan begins, plus an editorial guideline that doesn't match what the newsroom queries.
- **Quality bar:** zero. The seeder + interview generator are quality conveniences for the AM; without them, AMs draft from the template directly.

The do-nothing option is viable as a 1-2 month stall (AMs use external docs while the newsroom plan is sketched). The premise of shipping Step 5 *now* is that the newsroom plan is close enough that the integration friction outweighs the deferral cost. If the newsroom plan stays speculative beyond Q3 2026, revisit this decision.

---

## Actors

- A1. **A47 Staff / AM (`is_staff = true`)** — the only user of Step 5. Runs the seeder, conducts the operational interview offline, pastes transcript, reviews and edits the structured form, marks the editorial guideline Approved.
- A2. **External Client (out-of-system)** — provides interview answers in person or on a call; never logs in. The AM is the conduit.
- A3. **Agent Newsroom (downstream, out of scope for v1)** — the future consumer that reads the Approved editorial guideline + Master Lens to produce publish-ready content.
- A4. **Config Seeder (LLM agent)** — runs once per generation request; produces a structured draft of the editorial guideline with status markers per field.
- A5. **Operational Question Generator (LLM agent, new)** — runs after seeder; produces a tailored 6-block question set for the AM's offline interview.
- A6. **Operational Transcript Extractor (LLM agent, new)** — runs after the AM pastes the transcript; produces per-field overrides keyed to the structured editorial guideline shape.

---

## Key Flows

- F1. **Draft generation**
  - **Trigger:** AM clicks "Generate draft editorial guideline" in Step 5.
  - **Actors:** A1, A4.
  - **Steps:** Step 5 unlocks once the Master Lens has a Definitive version → AM clicks button → server runs Config Seeder with (Master Lens, sample_inputs, lens-interview transcript, client metadata) → new editorial_guideline_versions row created with `is_current=true`, status markers populated per field, structured JSON + rendered markdown stored.
  - **Outcome:** Step 5 surface displays the structured form with ~60-70% of fields populated and the remainder marked `NEEDS_INTERVIEW` / `INFERRED_NEEDS_VALIDATION` / `NEEDS_TECH`.
  - **Covered by:** R1, R2, R3, R4

- F2. **Operational interview**
  - **Trigger:** AM clicks "Generate operational questions" on the current draft.
  - **Actors:** A1, A2, A5, A6.
  - **Steps:** Question Generator runs (hybrid: deterministic 6-block scaffold, AI-tailored probe content) → AM sees question set tied to `NEEDS_INTERVIEW` + `INFERRED_NEEDS_VALIDATION` fields → AM conducts ~45-min interview with client offline → AM pastes transcript into the UI → Transcript Extractor runs → merge dialog presents per-field proposed values → AM accepts / edits / rejects per field → applied to the current version.
  - **Multi-session re-entry:** F2 spans multiple sessions in practice (questions generated Day 1, interview conducted Day 3, transcript pasted Day 3+). When the AM returns mid-workflow, Step 5 shows the previously-generated question set with a "Generated on [date]" label, the transcript textarea pre-populated from the auto-saved draft, and any partial extraction state preserved. Regenerating the question set after extraction has already run is allowed but surfaces a warning: "Re-generating questions will not affect already-extracted field values. Continue?" — extracted values stay; only the question set is replaced.
  - **Outcome:** Status markers for the fields covered by the transcript flip from `NEEDS_INTERVIEW` / `INFERRED_NEEDS_VALIDATION` to "confirmed by interview"; structured form reflects new content.
  - **Covered by:** R5, R6, R7, R8, R9, R10, R11, R12

- F3. **Manual edit + Approve**
  - **Trigger:** AM reviewing the structured form decides the editorial guideline is ready.
  - **Actors:** A1.
  - **Steps:** AM edits any field inline (auto-saved with debounce) → clicks "Approve" → confirmation prompt shows approver name + timestamp → flips `is_approved=true` on the current version → version becomes the export endpoint's response shape.
  - **Outcome:** The approved version is the autonomous-publish gate the template Appendix C describes.
  - **Covered by:** R13, R14, R15, R16, R17, R18

- F4. **Refresh after input change**
  - **Trigger:** A new Master Lens version is marked Definitive, OR `client_workspaces.sample_inputs` is updated, AFTER the current editorial guideline version was created.
  - **Actors:** A1.
  - **Steps:** Step 5 surfaces an amber "Stale inputs" badge naming what changed → AM optionally clicks "Regenerate from current inputs" → new version created, prior Approved version stays current until AM re-approves the new one.
  - **Outcome:** AM can choose when to refresh; old Approved version remains the export endpoint's response until manually superseded.
  - **Covered by:** R19, R20

- F5. **Downstream consumption (future agent newsroom)**
  - **Trigger:** A future agent newsroom request needs the current Approved editorial guideline for a client.
  - **Actors:** A3.
  - **Steps:** Newsroom calls `GET /api/clients/[workspaceId]/editorial-guideline` → server returns the Approved version's structured JSON + rendered markdown.
  - **Outcome:** Downstream agent has both forms available (structured for field queries, markdown for context injection).
  - **Covered by:** R21, R22

---

## Requirements

**Draft generation**
- R1. Step 5 ("Editorial Guideline") appears in the PipelineStepper after the Master Lens step, gated on the workspace having a Master Lens version with `is_current=true AND is_definitive=true`.
- R2. AM clicks a "Generate draft editorial guideline" button in Step 5 (no auto-cascade from the Definitive flip).
- R3. The Config Seeder runs with: Definitive Master Lens markdown, `client_workspaces.sample_inputs`, the lens-onboarding interview transcript + captured answers, and client metadata. It produces a structured editorial guideline draft conforming to the 15-section + 4-appendix shape of `docs/editorial_guidelines_template.md`, with status markers (`INFERRED`, `INFERRED_NEEDS_VALIDATION`, `DEFAULT_APPLIED`, `NEEDS_INTERVIEW`, `NEEDS_TECH`) per field.
- R4. Each generation creates a new version on the editorial guideline (versioned, mirroring `lens_versions`); the AM can navigate version history and roll back.

**Operational interview question generation**
- R5. AM clicks "Generate operational questions" on the current draft version. The Operational Question Generator runs.
- R6. The Question Generator uses a hybrid architecture: the 6-block structure from `docs/ops_interview_framework.md` is the deterministic scaffold, but probe content within each block is AI-tailored using the client's Master Lens and the draft's current state.
- R7. The Question Generator surfaces probes ONLY for fields whose status markers are `NEEDS_INTERVIEW` or `INFERRED_NEEDS_VALIDATION`. Fields marked `INFERRED` (high-confidence inference) or `DEFAULT_APPLIED` (global defaults) are pre-populated in the draft for AM review during the seeder-review step but do not generate interview probes.
- R8. The generated question set is rendered in the existing question-list UI pattern (sectioned list, scroll, edit, regenerate). Each question reads at Grade 10 reading level or below (same rule as the lens-interview generator).

**Transcript extraction + merge**
- R9. AM pastes the offline interview transcript into a textarea on Step 5. The transcript is auto-saved (debounced) so a page reload does not lose it.
- R10. AM clicks "Extract from transcript". The Operational Transcript Extractor runs with (current draft, question set, transcript) and outputs per-field overrides keyed to the structured editorial guideline shape.
- R11. Proposed overrides surface in a merge dialog (analog of the Q&A lens's `MergeOverwriteDialog`). The AM can accept, edit, or reject each proposed field-level change. "Edit" means inline editing of the proposed value within the merge dialog before clicking Accept — using a control matched to the field type (textarea for free-text, tag-chip editor for multi-string lists, number input for cadence). After Accept, the (possibly edited) value applies to the structured form.
- R12. Accepted changes apply to the current version; status markers update from `NEEDS_INTERVIEW` / `INFERRED_NEEDS_VALIDATION` to "confirmed by interview". Rejected proposals leave the prior value and status marker untouched.

**Editor surface**
- R13. The Step 5 editor renders each of the 15 sections + 4 appendices as a structured form with type-aware controls per field (multi-string list for beats, numeric inputs with units for cadence, checkbox group for breaking-news triggers, free-text for memory bootstrap, etc.).
- R14. Status markers render as visible pills (e.g., colored chip) next to each field so the AM can scan unfilled or low-confidence sections at a glance.
- R15. The AM can edit any field inline at any time, regardless of its status marker. Edits auto-save with debounce.
- R16. Editor drafts persist across page reloads and across staff sessions (the editorial guideline lives in the database, not in client-side state — mirror the just-shipped persistence pattern for sample_inputs and transcript drafts). Concurrent edits between staff users use optimistic locking with a `version` column on the editorial guideline version row — stale saves return 409 with the current version (matches the Master Lens plan's concurrency model). Last-write-wins is explicitly NOT the model.

**Versioning + approval**
- R17. Each editorial guideline version has `is_current` (the working version) and `is_approved` (the autonomous-publish gate) flags. Only one version is `is_current=true` per editorial guideline at any time. Multiple versions can have `is_approved=true` historically; only the current Approved version is exposed by the export endpoint.
- R18. Clicking Approve flips `is_approved=true` on the current version, records approver name + timestamp. Approval is soft — no machine validation that all `NEEDS_INTERVIEW` markers are resolved; AM judgment is the gate. **Confirmation states:** clicking Approve fires a confirmation dialog with the approver's name + timestamp pre-filled; Cancel closes the dialog without state change; the Approve button is disabled during the in-flight PATCH to prevent double-submit; on PATCH failure, a toast.error surfaces and the dialog reopens for retry. **Post-approval state:** the Step 5 surface replaces the Approve button with a read-only "Approved by [Name] on [date]" badge. The structured form remains editable; editing an Approved version does NOT revoke approval, but a small "Edits since approval" indicator appears on the badge until the AM clicks Approve again.

**Stale-input flag**
- R19. Step 5 displays an amber "Stale inputs" badge when the latest Master Lens Definitive version's timestamp OR the latest `client_workspaces.sample_inputs` edit timestamp is newer than the current editorial guideline version's `created_at`.
- R20. The badge names which input changed (Master Lens vs sample_inputs) and exposes a "Regenerate from current inputs" CTA. Clicking it runs F1 again, creating a new version. The previously Approved version stays current until the new version is also Approved. **Edge cases:** when both Master Lens AND sample_inputs have changed since the current version, the badge copy reads "Master Lens and sample inputs updated…"; the badge is dismissible for the session via a `useRef`-backed close button (matches the `IntakeBanner` pattern) and reappears on next page load until the underlying staleness is resolved; while regeneration is running, the badge shows a spinner state and Step 5's other CTAs are disabled; the badge disappears when the new draft version is successfully created (not when it is Approved — the AM may want to compare drafts before approving).

**Downstream export**
- R21. `GET /api/clients/[workspaceId]/editorial-guideline` returns the current Approved version's structured JSON + rendered markdown. Returns 404 when no Approved version exists.
- R22. The endpoint requires either staff auth (for AM testing) or future internal service-to-service auth (the downstream agent newsroom). Auth model is captured as a Deferred to Planning question.

**Persistence behavior**
- R23. CMS / social media credentials (§13 of the template) are explicitly out of scope. The relevant fields stay marked `NEEDS_TECH` permanently — they do not block Approve, and the AM is not asked to fill them.
- R24. Editorial guidelines are never automatically deleted. Archived versions stay in the version table indefinitely (matches `lens_versions`).

**Status marker UI**
- R25. Each of the 6 marker states (`INFERRED`, `INFERRED_NEEDS_VALIDATION`, `DEFAULT_APPLIED`, `NEEDS_INTERVIEW`, `NEEDS_TECH`, `confirmed by interview`) renders as a pill with a **text label** + a **semantic color** + an **icon** + an **aria-label** that names both the field and the marker meaning + a **tooltip on hover** with a one-sentence explanation. Color alone is never sufficient (per DESIGN.md §16). When the AM manually edits an `INFERRED` / `INFERRED_NEEDS_VALIDATION` / `DEFAULT_APPLIED` field, the marker transitions to `confirmed by AM`; manually editing a `NEEDS_INTERVIEW` field also transitions to `confirmed by AM`; `NEEDS_TECH` is permanent and is never transitioned by edits. The exact pill copy + DESIGN.md token mapping is resolved during planning.

**Long-running AI generation UX**
- R26. The Config Seeder (R3, ~30-60s) and Transcript Extractor (R10) run as user-initiated long-running operations. The AM sees: (a) a non-blocking progress indicator (progress bar or polling status message — not a button spinner that freezes the surface) during generation; (b) on success, the new content appears in Step 5 inline with a "Generated at [time]" annotation; (c) on partial success (seeder returns a draft but some sections are empty), the version is still created and the empty sections render with appropriate `NEEDS_INTERVIEW` markers; (d) on timeout / error, an error toast surfaces with a Retry CTA and no version is created. The synchronous-vs-background-job implementation choice is deferred to planning, but the AM's observable experience must match this regardless of implementation.

**Rollback semantics**
- R27. Rolling back to a prior version creates a **new version** (copy-forward of the prior version's `json_payload`) — it does NOT flip `is_current` on an existing row. This preserves the version-history lineage. The rolled-back version's `is_approved` flag does NOT transfer to the new version — the AM must explicitly re-approve. Rollback is exposed as a "Roll back to this version" CTA inside the version-history accordion (extending the existing `LensVersionHistoryList` component, which is read-only today). Clicking it fires a confirmation dialog naming the source and target version numbers. Rollback is allowed even when an Approved version exists — the new copy-forward version becomes `is_current` while the prior Approved version stays `is_approved=true` historically but no longer `is_current`.

---

## Acceptance Examples

- AE1. **Covers R1, R3.** Given a client workspace whose Master Lens has a Definitive version, when the AM opens Step 5 and clicks "Generate draft editorial guideline", a new editorial guideline version is created with ~60-70% of fields populated, including verbatim signature quotes from the lens interview transcript appearing in §2.3, and the remainder marked with appropriate status markers.

- AE2. **Covers R5, R6, R7.** Given a draft editorial guideline where the seeder left `§3.banned_beats`, `§8` (entire breaking-news section), and `§10` (entire commercial/political guardrails section) as `NEEDS_INTERVIEW`, when the AM clicks "Generate operational questions", the generated set contains probes for those fields organized into the relevant ops-framework blocks and skips Block 1 validation probes for fields the seeder already populated with high confidence. The ops-framework 6-block index (per `docs/ops_interview_framework.md`): Block 1 = Validate Config Seeder draft, Block 2 = Cadence & sourcing basics, Block 3 = Banned beats & red lines, Block 4 = Breaking news posture, Block 5 = Commercial & political guardrails, Block 6 = Escalation + wrap-up.

- AE3. **Covers R10, R11, R12.** Given a draft with `§7.stories_per_day_target = NEEDS_INTERVIEW` and `§14.escalation_reviewer_name = NEEDS_INTERVIEW`, when the AM pastes a transcript that contains "we publish 8 stories a day on a normal weekday" and "Anjali handles escalations" and clicks Extract, the merge dialog surfaces "8" as the proposed value for stories_per_day_target and "Anjali" for escalation_reviewer_name with their respective extraction context highlighted. When the AM accepts both, the structured form updates and those fields' markers flip to "confirmed by interview".

- AE4. **Covers R15, R16.** When the AM types into a structured field (e.g., adds a new beat to `§3.primary_beats`), the change is debounced and saved to the current version automatically; a page refresh shows the field preserved without manual save.

- AE5. **Covers R18.** When the AM clicks "Approve" on the current version, the system records approver name + timestamp, flips `is_approved=true`, and surfaces the new state on Step 5 with the version timestamped. The approval succeeds even if some `NEEDS_INTERVIEW` markers remain unresolved (soft gate per the Key Decisions).

- AE6. **Covers R19, R20.** Given an Approved editorial guideline created on 2026-05-15, when a new Master Lens version is marked Definitive on 2026-05-20, Step 5 shows an amber "Master Lens updated 2026-05-20 — editorial guideline may be out of date" badge with a "Regenerate from current inputs" CTA. The previously Approved version remains the export endpoint's response until the AM creates and approves a new version.

- AE7. **Covers R21.** Given a workspace with a current Approved editorial guideline, when an authorized caller makes `GET /api/clients/[workspaceId]/editorial-guideline`, the response includes `structured_json` matching the 15-section + 4-appendix shape AND `rendered_markdown` matching the format of `docs/editorial_guidelines_samples.md`. Given a workspace where no Approved version exists yet, the same request returns 404.

- AE8. **Covers R23.** Given a draft editorial guideline where §13 distribution fields are marked `NEEDS_TECH`, when the AM clicks Approve, the approval succeeds — the `NEEDS_TECH` markers are explicitly allowed to remain unresolved.

---

## Success Criteria

- An AM can move a brand-new client from Master Lens Definitive to Approved editorial guideline in one workday: ≈30 min of UI time (button clicks, transcript paste, merge review, inline edits, Approve) wrapped around the ~45-min offline interview.
- The Approved editorial guideline is consumable by a downstream agent in two forms — structured JSON for field-level queries and rendered markdown matching the template format for direct context injection — without the downstream agent having to parse or transform the output.
- Zero AM-side data loss across page reloads at any state of the workflow (draft, post-extraction, between sessions).
- The generated operational question set reads at Grade 10 or below (validated by the same standard applied to the lens-interview questions).
- A second staff user opening the same workspace sees the same draft, the same edits, and the same Approved version (shared visibility, mirroring the Clients-section staff model).

---

## Scope Boundaries

- The downstream agent newsroom that reads the editorial guideline to produce publish-ready content. Separate future plan.
- Automated refresh cycles beyond the stale-input badge — no auto-regen, no per-section staleness detection, no scheduled "time-to-refresh" reminders.
- CMS / social media credential capture (§13 of the template). Handled offline via the existing secure-vault workflow; `NEEDS_TECH` markers stay in place.
- Hard approval gate that blocks Approve until all `NEEDS_INTERVIEW` markers are resolved. Soft (AM-judgment) gate only.
- Auto-running the Config Seeder when the Master Lens is marked Definitive (cascade trigger). Manual button only.
- Two-tier approval (`ready_for_review` → `client_approved`). Single `is_approved` flag only.
- Cross-client visibility, shared editorial-guideline templates, or clone-from-other-client. Every client gets its own seeder run from scratch.
- Real-time multi-AM collaboration on the same editorial guideline (live cursor, OT, etc.). Auto-save uses optimistic locking — concurrent staff edits get a 409 with the current version (matches the Master Lens plan's concurrency model, per R16).
- Per-section regen (e.g., "re-run seeder for §3 only"). Regen is whole-document only.
- A pure markdown-editor mode toggle. Structured form is the only edit surface in v1.
- Free-form client commenting or comment-thread workflow on the editorial guideline. Out of scope.

---

## Key Decisions

- **Versioned storage mirroring `lens_versions` from the Master Lens pipeline.** Each Config Seeder run / transcript merge creates a new editorial-guideline version; manual field edits update the *current draft version in-place* (not version-per-edit) until the AM clicks Approve, at which point the version is snapshotted. The AM can roll back from version history. Rationale: matches the existing Master Lens pattern (lens_versions uses in-place edits with optimistic locking; only generation events create new version rows), lets the refresh-cycle UX (template Appendix B's "substantive operational updates trigger 24h refresh") layer on cleanly, and mirrors how staff already think about lens history. Trade-off: more storage + more API surface than singular-record alternatives.
- **AM-clicks-a-button trigger, not auto-cascade from the Definitive flip.** Rationale: symmetric with Sample / Interview / Q&A / Master button-driven flow. Some clients need a gap between lens approval and operational work (waiting on client schedules, business decisions). A background job kicked off automatically on Definitive flip introduces a recovery surface the rest of the pipeline doesn't have.
- **Question generator is hybrid: deterministic 6-block scaffold from the ops framework + AI-tailored probes.** Rationale: the framework is more rigid than the lens interview (specific blocks, specific pushback scripts, specific exit criteria), so the scaffold should be hard-coded. But probe content benefits from client-specific tailoring (entity names from the Master Lens, specific beat references) which a pure deterministic mapping can't produce.
- **Question generator scope is `NEEDS_INTERVIEW` + `INFERRED_NEEDS_VALIDATION`.** Pure `INFERRED` (high-confidence seeder pass) and `DEFAULT_APPLIED` (global defaults like the LLM-tic ban list) are not surfaced as client probes — the AM reviews those inline during seeder review.
- **Structured form per section, not markdown editor.** Rationale: type-aware controls (multi-string lists for beats, numeric inputs for cadence, etc.) prevent malformed data and give the downstream agent newsroom structured-JSON access without markdown parsing. Trade-off: significant v1 build cost per section type.
- **Soft approval gate.** Rationale: AM judgment is the gate; no machine validation that all markers are resolved. Trade-off: risk of approving incomplete guidelines that the downstream newsroom then fails on. Mitigation: the structured form makes unresolved markers visually obvious; if this becomes a real problem, a hard gate is an additive change.
- **Auto-flag stale inputs, no auto-regen.** Rationale: surfaces the issue clearly without taking action on the AM's behalf. Matches the manual-action posture of the rest of the pipeline.
- **CMS / social credentials handled offline.** Rationale: secrets management is a separate concern; surfacing `NEEDS_TECH` placeholders is enough for v1.
- **v1 includes the export endpoint but not the consumer.** Rationale: locks in the data contract so the future newsroom build can consume immediately. Trade-off: no live consumer to validate the contract against in v1; the downstream plan may surface revisions.

---

## Dependencies / Assumptions

- The Master Lens pipeline (`docs/plans/2026-05-11-001-feat-clients-section-house-lens-pipeline-plan.md`, status: completed) is shipped and produces a Definitive `lens_versions` row per workspace.
- The Config Seeder prompt at `docs/config_seeder_prompt.md` is treated as finalized for v1; planning ports it into the codebase as-is. Caveat: the seeder has never run end-to-end in this pipeline shape, so expect prompt revisions within the first 5 client onboardings based on AM feedback on the pre-fill ratio and section quality. The structured form (R13) and per-section type-aware controls should tolerate seeder shape changes (added/removed fields per section) without per-section UI rework — design the form scaffolding around the template's section list, not around the seeder's exact output shape.
- Editorial guideline content (banned beats, sponsor-sensitive entities, escalation contacts, anonymous-source policies) is cross-staff readable; the existing "any staff sees any client" model is acceptable for v1. Per-client ACLs and an AM-of-record-only access model are explicit non-goals — if client confidentiality becomes a requirement later, that's a separate plan.
- The operational interview framework at `docs/ops_interview_framework.md` is the canonical source for the 6-block question structure.
- The just-shipped persistence pattern (`client_workspaces.sample_inputs` + `client_interviews.transcript` auto-save) is the foundation for editorial guideline draft persistence.
- The existing `client_workspace_audit_log` table is the natural home for editorial-guideline audit entries (verified during planning; may extend or replace).
- Andre (`andreteow01@gmail.com`) is the only `is_staff = true` user in production; smoke testing of the multi-staff visibility requirement (per Success Criteria) requires manually promoting a second publisher to `is_staff = true`.

---

## Outstanding Questions

### Resolve Before Planning

(None — all scope-shaping decisions resolved in synthesis.)

### Deferred to Planning

- [Affects R4][Technical] Exact data model for `editorial_guidelines` + `editorial_guideline_versions` tables — column list, indexes, constraint behavior on `client_workspaces` cascade, JSON payload schema. Mirror `lenses` + `lens_versions` shape but with structured fields specific to the editorial guideline.
- [Affects R3, R5, R10][Technical] Exact prompt text for the Operational Question Generator and Operational Transcript Extractor. The Config Seeder is finalized; the other two prompts need to be authored during planning, drawing the deterministic scaffold from `ops_interview_framework.md` and the Grade-10 rule from the existing lens-interview generator.
- [Affects R3][Technical] Whether the Config Seeder runs synchronously (route returns when seeder completes — 30-60s typical) or via background job + polling (matches the AI video pattern). Synchronous is simpler for v1 unless seeder latency exceeds Vercel's `maxDuration` ceiling.
- [Affects R10][Technical] Transcript size limit — mirror `TRANSCRIPT_TOKEN_LIMIT` from the Q&A lens flow.
- [Affects R22][Technical] Auth model for the export endpoint. v1 needs staff auth for AM testing; the future agent newsroom will need either service-to-service or an internal-only host check. Pick one path during planning.
- [Affects R20][Technical] How regenerating the question set interacts with version history — does it create a new editorial guideline version, or just stash the question set on the current version's `json_payload`? Defaults probably: question-set regen does NOT create a version; only draft regen or extraction does.
- [Affects R3, R5, R10][Needs research] AI model selection for the three new prompts. Config Seeder is structured-inference work (Sonnet-tier per its operational notes). Question Generator and Transcript Extractor may run on Haiku or Sonnet depending on observed quality.
- [Affects R23][Technical] Audit log entries for editorial-guideline events — extend the existing `client_workspace_audit_log` table with new `field` values (e.g., `editorial_guideline_generated`, `editorial_guideline_approved`) or create a dedicated `editorial_guideline_audit_log` table. Default: extend the existing table.

---

## Deferred / Open Questions

### From 2026-05-11 doc-review (10 premise-level findings)

These items came out of `/ce-doc-review` and represent scope-tradeoff or premise-level decisions that need explicit user input before planning. They are NOT planning-time technical questions (those are in "Deferred to Planning" above) — they are scope/architecture questions where multiple defensible answers exist.

**1. Export endpoint (R21/R22) ships v1 without a live consumer.** Multiple reviewers (product-lens, scope-guardian, adversarial) converged: the structured-JSON contract is being locked in for a downstream agent newsroom that doesn't yet exist. Options: (a) defer R21/R22 to the downstream newsroom plan and replace with a staff-only debug view inside Step 5; (b) keep R21/R22 in v1 with explicit "subject to change" framing once the newsroom is sketched; (c) require a 1-page newsroom sketch as a precondition for this plan. Currently committed to (b) implicitly. *Cascades:* the export auth-model question (currently in "Deferred to Planning") dissolves if (a) is chosen.

**2. Structured form per section (R13) is the largest v1 cost.** 15 sections + 4 appendices with type-aware controls is bespoke per section, with uneven payoff (§1 is read-only metadata; §15 is free-text prose; appendices A-D are static boilerplate). Options: (a) ship as committed (uniform structured form everywhere); (b) tier sections — structured for §3-§14 minus §11, free-text textarea for §15 + §2.3, read-only display for §1 / §2 / appendices A-D; (c) markdown-first v1, layer on structured controls section-by-section after the first real newsroom integration informs which fields matter. *Cascades:* the 19-section IA spec and the auto-save-per-control-type question both dissolve under (c).

**3. Soft approval gate (R18) vs hard gate.** R18 ships a soft gate (AM judgment) while the Problem Frame asserts the autonomous-publish pipeline cannot tolerate the variability that soft-gating allows. Options: (a) keep soft gate as committed; (b) hard-block Approve on unresolved `NEEDS_INTERVIEW` markers for autonomous-publish-blocking fields (escalation reviewer, banned beats, breaking-news triggers, geographic focus), with `NEEDS_TECH` explicitly allowed and an "force approve with override note" escape hatch logged. The hard-gate cost is ≈ 0 lines of validation; the soft-gate failure surfaces at content-publish time, not approval time.

**4. CMS / social credentials permanently `NEEDS_TECH` (R23) contradicts the autonomous-publish premise.** The agent newsroom needs somewhere to publish. The "existing secure-vault workflow" is referenced but not verifiable in this codebase. Options: (a) keep §13 as permanent `NEEDS_TECH` and soften the autonomous framing in Problem Frame to "review-only newsroom" until credentials are integrated; (b) require §13 to carry vault-path references per platform (e.g., `vault://clients/[id]/cms-creds`) so the downstream agent can resolve them; (c) explicitly mark v1's agent newsroom as queue-only (writes drafts to an editorial review queue, never publishes).

**5. Versioning model — full history vs two-slot.** R4 commits to full `editorial_guideline_versions` table with history navigation and rollback. The actual workflow produces 1-3 versions per client per year. Options: (a) ship as committed (full versioning); (b) two-slot model — `current` draft + `last_approved`, with an audit-log-of-snapshots for history (cheaper to add later if needed); (c) singular record + audit-log entries on each generation event.

**6. Three-prompt decomposition (Config Seeder + Question Generator + Transcript Extractor).** Two reviewers asked: could Question Generator and Transcript Extractor merge into one prompt with different inputs, since they share the same field shape and operate on the same draft state? Or could Question Generator + Transcript Extractor be deferred to v1.1, with v1 using the static `ops_interview_framework.md` as the question source and manual field entry post-transcript? Options: (a) keep three separate prompts as committed; (b) merge Question Generator + Extractor into a single "ops interview helper" prompt; (c) phase to v1 (Seeder only) + v1.1 (Question Generator + Extractor) after AMs have used the seeder output with real clients.

**7. Definitive-Master-Lens gate (R1) forces serial sequencing on operational work that's mostly orthogonal to lens voice.** The 45-min ops interview content (beats, cadence, breaking news, escalation) doesn't depend on Definitive lens — only §2.3 signature quotes and §6 voice constraints do. Options: (a) keep gate as committed; (b) loosen — gate only Approve on Definitive, but allow seeder + question generator + interview + transcript paste to run as soon as Sample + Interview transcripts exist; (c) keep gate but auto-cascade the seeder draft on Definitive flip so the AM doesn't wait 60s on the next click.

### Resolved during this review

The following questions that were originally listed as "Deferred to Planning" were resolved by Apply-edits during the 2026-05-11 doc-review:

- **R15/R17 version-on-edit semantics** — resolved in Key Decisions: edits update the current draft version in-place; only generation, transcript-merge, and approve create new version rows.
- **R14 status-marker UI exact treatment** — resolved by new R25 (status-marker pill spec with text label + color + icon + aria-label + tooltip + transition rule).

These items are removed from "Deferred to Planning" above.
