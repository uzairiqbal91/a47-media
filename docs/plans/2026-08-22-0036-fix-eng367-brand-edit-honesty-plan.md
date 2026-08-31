---
title: Brand Edit Honesty - Plan
type: fix
date: 2026-08-22
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
---

# Brand Edit Honesty - Plan

## Goal Capsule

- **Objective:** A person editing brand material for a workspace can see, on the screen where they edit, whether that edit reaches the article writer — and what has to happen first. Nobody concludes the product is broken because an unapproved edit silently changed nothing.
- **Means:** A forensic reproduction on the Daman workspace first, then section-scoped honest copy on the guideline block reusing the shipped edited-since-approval detection (KTD1–KTD5). No approval plumbing changes.
- **Authority:** Linear ENG-367; the recorded decision of 2026-08-20 (keep the approval gate; honesty on screen, not new plumbing); this plan. Line references verified at `main` @ `7c0d7663`.
- **Stop conditions:** If the U1 reproduction lands on the compliance-gate branch (the piece was written but held for human approval), stop — that is a different ticket, and none of the copy work below is the fix. If any change would require inventing an approval state on `brand_kits`, stop — that table has no approval concept by design and the settled scope forbids adding plumbing.

---

## Product Contract

### Summary

Run an evidence-grade reproduction on the Daman Markets workspace to establish which field was edited and which text the writer actually consumed, then make the Editorial Guideline section of the Brand Setup tab honest in client language: guideline changes reach the writer only after approval, the message forks by who is looking, the pending-edits state is visible to everyone, and no wording anywhere claims the immediate-effect sections wait for approval.

### Problem Frame

A Daman Markets user "updated instructions in the Brand Kit" and expected new chat sessions to follow them; nothing downstream ever read the edit. Research inverted the ticket's premise: there is no screen called "Brand Kit". The client-facing surface is the **Brand Setup** tab, where every field a non-staff user could conceivably touch (colors, watermark, video, cloned voice, brand sources) applies **immediately** and affects look and media only — while the two approval-gated artifacts (the Editorial Guideline and the voice lens) are staff-only to edit, and the guideline section **already ships** an "Edited since approval" badge and a draft banner. A second candidate exists: the Agent Config tab's **Custom Instructions** field — the only field literally named "instructions" — which chat reads live but the article pipeline never reads. The dishonesty is real, but it is in the *wording and scoping* of what exists, not in a missing feature: current strings speak internal vocabulary ("agent's brand document", "re-approve to update the agent"), overpromise obedience, say nothing about propagation, and the approve CTA renders for viewers who have no approve button.

### Requirements

**Honest copy**

- R1. The Editorial Guideline section on Brand Setup states, in plain client language, that guideline changes reach the writer only after approval — scoped so it makes no claim about the surrounding sections, whose edits apply immediately.
- R2. The copy is honest about propagation and obedience: approval affects new stories started afterwards (existing drafts keep the version they were written with), and the guideline is *given to* the writer rather than guaranteed to be obeyed.
- R3. What the viewer can do forks by actor: staff see the inline Approve / Re-approve action; non-staff are told their account manager approves changes, and are never linked to a screen that redirects them away.

**Visible state**

- R4. A guideline with edits pending re-approval shows that state to every viewer of the section; the never-approved alert stays staff-only, per the recorded ENG-316 decision.
- R5. No new approval state is invented anywhere: detection reuses the shipped version comparison and the shipped approval classifier, and `brand_kits` gains no approval concept.

**Evidence first**

- R6. The live reproduction on the Daman workspace is captured as evidence — who edited which field, and which guideline text the writer actually consumed, proven from the stored run snapshot — and lands on a named branch before any copy is written.
- R7. The new strings are pinned by a component test written in the same change, and the copy-honesty scan stays green against them.
- R8. The Custom Instructions field on Agent Config states that the chat assistant follows it immediately while finished articles follow the approved Editorial Guideline (lands only when U1 activates its branch).

### Key Decisions

- **Keep the approval gate; the fix is on-screen honesty only.** (session-settled: user-directed — chosen over making edits apply immediately: that gate is what stops a stray edit silently changing a live client's voice.) Governs R1, R5.

### Scope Boundaries

**Deferred to Follow-Up Work**

- A one-line honesty note under Agent Config → Custom Instructions ("the chat assistant follows this immediately; finished articles follow the approved Editorial Guideline") — becomes active scope only on the U1 branch that lands there (U3); otherwise a cheap follow-up.
- Retiring the UI-orphaned write paths research surfaced (`guidelines`/`colors`/`templates` arms of the workspace brand-kit route; the personal `/api/brand-kit` route with no UI caller; the dead `identity.guidelines` field in the brand-doc payload).
- Rewording the staff-facing onboarding surfaces (Mission Control) — internal vocabulary is acceptable to staff; only the workspace-facing section is in scope.
- A client-visible hint on the Voice section when a newer staff lens draft exists — low stakes, clients cannot edit samples.

**Outside this fix**

- Any approval mechanism for `brand_kits` (it has none by design — every hand-editable field there applies live), lens or guideline plumbing, and the ENG-366 reading-level persistence work.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Reuse the shipped detection; build no state.** Pending edits = the existing `version > version_at_approval` comparison on the current guideline version; never-approved = the existing approval classifier (`classifyEditorialGuidelineApproval`, five states, only `never_approved` alertable). `brand_kits` needs nothing: every hand-editable field there flows live. Instantiates the settled Key Decision; cites R5.
- KTD2. **Copy is section-scoped, twice-honest, and names both surfaces.** The approval message lives inside the guideline block only. It says "new stories started after approval" (run creation pins the approved snapshot; regenerations reuse it), notes the approved guideline also steers the chat assistant — which picks up a newly approved version at its next reply — and says the guideline is "given to the writer" (a red line is honoured 4 times in 7 — promising output compliance refiles this ticket after the first miss). Cites R1, R2.
- KTD3. **Actor-forked CTA, defect-#2 pattern verbatim.** The existing `canApprove` fork in the guideline section gates the action: staff get the inline Approve / Re-approve button; non-staff get "your account manager approves changes here" with no link — Mission Control hard-redirects them, and this codebase already shipped and fixed that exact bug once. Cites R3.
- KTD4. **Severity split stays intact; the mild state's change is language, not visibility.** The edited-since-approval badge already renders for every viewer at HEAD — no gate exists on it — so this plan changes its wording to attribution-neutral client language, nothing else. Never-approved (the writer has no guideline — severe) keeps its staff-only layout banner per the recorded "operator's to act on, not the client's to worry about" decision; the badge's quiet all-viewer history is the evidence the split tolerates a client-language pending state. Cites R4.
- KTD5. **Strings live in one new copy module, and the new strings get their own pin.** The only live pin on the current strings is the R29 causal-claim scan (`__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts`, which walks all of `src/`); the banner test files pin only the never-approved banner strings this plan leaves unchanged. New strings are exported constants in a sibling module of `onboarding-copy.ts` (whose header scopes it to go-live copy), and a new `src/components/workspace/__tests__/WorkspaceBrandGuideline.test.tsx` becomes the named home for U2's scenarios — R7 means the new strings are pinned and scan-clean, not that existing pins move. Cites R7.

### High-Level Technical Design

Which edit flows where — the map the copy must tell the truth about:

```mermaid
flowchart TB
  BS[Brand Setup tab] --> IMM[Colors, watermark, video, cloned voice, brand sources]
  BS --> EG[Editorial Guideline section — staff-editable only]
  AC[Agent Config tab] --> CI[Custom Instructions]
  IMM -->|apply immediately| MEDIA[Imagery, video, voice — never article prose]
  EG -->|save bumps version, marker flips| PEND{Approved before?}
  PEND -->|yes, edits pending| BADGE[Edited-since-approval badge — old snapshot still serves]
  PEND -->|no| DRAFT[Draft banner — writer has no guideline]
  EG -->|Approve snapshots the render| RUNS[New runs pin the approved snapshot at creation]
  EG -->|approved version only, next reply after approval| CHAT[Agent chat]
  CI -->|read live, chat only — articles never read it| CHAT
```

The writer's inputs, confirmed at HEAD: the approved lens via `assembleLensText` (`src/lib/automation/pipeline.ts:310, 440, 785`; pinned per run by `src/lib/automation/orchestrator.ts:462`) plus the approved-guideline snapshot frozen into `runs.brand_context_cache` at run creation (`orchestrator.ts:540-573`). The only `brand_kits` read in the article pipeline is the cloned-voice id for narration.

---

## Implementation Units

### U1. Forensic reproduction on Daman

- **Goal:** Establish, with stored evidence, which field the user edited and which guideline text the writer actually consumed — and pick the branch the copy work follows.
- **Requirements:** R6.
- **Dependencies:** none.
- **Files:** none (read-only investigation; findings recorded on the Linear ticket).
- **Approach:**
  1. Identify the acting user: id, `is_staff`, and whether they are the workspace's `created_by` (research says `created_by` is always a staff user, so "the client edited" likely means an account-manager session — capture which).
  2. Pull the edit trail: `editorial_guideline_versions` for Daman (`version`, `version_at_approval`, `approved_at`, `approved_by_name`, and each field's `marker` plus `marker_history` timestamps), `brand_kits.updated_at`, and `client_workspaces.agent_config.customInstructions`. Per-field editor identity is not stored — "who edited which field" resolves to which fields changed, when, under whose approval.
  3. Pull post-edit generated pieces: `runs.id`, `runs.lens_version_id`, `runs.brand_context_cache`, and `runs.metadata.generation_context.editorialGuideline.{versionId, sha256}`; resolve the guideline version row named by the run's own `versionId` and compare the sha against that historical render — never against the current approved render, which any later re-approval moves. For runs created before 2026-08-11 (the sha capture landed in `58593489`), compare the frozen `runs.brand_context_cache` text directly. Record run and approval timestamps alongside.
  4. Rule out the compliance-gate confound: Daman is a Regulated workspace, so confirm the piece was published rather than held for human approval.
  5. Correlate every candidate field change (guideline versions, `agent_config`, `brand_kits.updated_at`) to the selected runs' creation times, then land on the branch set: (a) guideline edited, not re-approved → U2 as scoped; (b) Custom Instructions edited → U3; (c) an immediate-effect field edited → U2's scoping clause only, no pending-state work; (d) piece held at the compliance gate → stop and report per the Goal Capsule; (e) evidence inconclusive or no edit trail (secondhand complaint, unsaved edit) → record the null capture and proceed with U2 as scoped — the wording defect stands on the verified research at HEAD, not on the reproduction. Branches combine: when several fields were edited, every matching unit activates.
- **Execution note:** Read-only queries against production; record the capture verbatim in a Linear comment on ENG-367 before writing any copy.
- **Test scenarios:** Test expectation: none — investigation unit; its deliverable is the recorded evidence and branch decision.
- **Verification:** The Linear comment contains every item in the capture list and names the branch.

### U2. Honest, actor-forked copy on the guideline section

- **Goal:** The guideline section tells every viewer the truth about the gate in their own terms, without internal vocabulary and without overclaiming.
- **Requirements:** R1, R2, R3, R4, R7 (KTD2, KTD3, KTD4, KTD5).
- **Dependencies:** U1 (branch a or c).
- **Files:** `src/components/workspace/WorkspaceBrandGuideline.tsx`; a new copy-constants sibling of `src/lib/clients/onboarding-copy.ts`; a new `src/components/workspace/__tests__/WorkspaceBrandGuideline.test.tsx` (the named home for the scenarios below); the R29 scan `__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts` (must stay green). The never-approved banner tests (`src/lib/brand/__tests__/guideline-approval-banner.test.ts`, `src/app/w/[workspaceId]/__tests__/layout-guideline-banner.test.tsx`, `src/components/mission-control/__tests__/OnboardingFlow-guideline-banner.test.tsx`) stay untouched unless the shared copy-module reference changes — their strings are out of scope.
- **Approach:**
  1. Replace the section's approval strings with plain-language constants: what the guideline does, that changes reach the writer and the chat assistant once approved, that approval affects new stories started afterwards (chat picks a new approval up at its next reply), and that the surrounding sections apply immediately and control look and media — one always-visible scoping sentence above the badge, rendered in every state, not a banner per section (per KTD2, placement session-settled: user-directed — chosen over state-conditional rendering: the honesty should exist when nothing is pending, which is when the original confusion arose). The sentence names only the fields research verified as non-article inputs (colors, watermark, video, cloned voice, brand sources); re-verify each `brand_kits` column's readers at implementation time, and keep the wording compatible with the known exception — the legacy `guidelines` free-text column can still reach graphics wording as a last resort.
  2. Fork the CTA on the existing `canApprove` value (per KTD3): staff keep Approve / "Re-approve current edits"; non-staff see the account-manager wording with no link.
  3. Reword the edited-since-approval badge (per KTD4): attribution-neutral for everyone — recent changes to this guideline are awaiting approval; the previously approved version is still in effect — with second-person phrasing only in the staff variant. Leave the never-approved layout banner staff-only.
  4. Fork the in-block draft/never-approved paragraph the same way (per KTD3): staff keep the approve-it wording; non-staff get the account-manager pointer with no CTA verb and no link.
  5. Move every new string into the copy module and write the new component test in the same change (per KTD5); draft U3's sentence jointly so the two strings share vocabulary.
- **Patterns to follow:** the amber badge/banner pair already in `WorkspaceBrandGuideline.tsx:116-152`; the `canApprove` link-gating precedent at `:88-92`; DESIGN.md's warning palette (amber-50/700/200, `rounded-sm` badges); exported copy constants with tests, per `GuidelineNeverApprovedBanner`.
- **Test scenarios:**
  - Staff viewer, edits pending: badge shows the pending text and the Re-approve button renders.
  - Non-staff viewer, edits pending: attribution-neutral badge text, account-manager wording, no Mission Control link anywhere in the section.
  - Non-staff viewer, approved and unedited: no pending state and no approval nag — only the always-visible scoping line.
  - Never-approved guideline: the severe layout banner still renders only for staff; the in-block draft state shows for non-staff with the account-manager wording and no approve CTA.
  - Pending-state copy names both surfaces (the writer and the chat assistant), and its vocabulary matches U3's sentence.
  - Copy-honesty scan: the causal-claim test passes against the new constants; no string promises that output "will reflect" the guideline.
  - Personal-workspace / no-guideline render: the section's existing empty states are unchanged.
- **Verification:** `npx vitest run` on the pinned test files green; `npm run test:run` and `npm run build` green; preview smoke as both a staff and a non-staff viewer shows the forked wording.

### U3. Branch unit — Custom Instructions honesty (only on U1 branch b)

- **Goal:** The Agent Config field named "instructions" stops implying the article writer reads it.
- **Requirements:** R8 (KTD2).
- **Dependencies:** U1 (branch b).
- **Files:** `src/app/w/[workspaceId]/config/page.tsx`; the same copy module and scan test as U2; a config-page render test beside the page (the named home for the scenarios below).
- **Approach:** One sentence under the Custom Instructions textarea: the chat assistant follows this immediately; finished articles follow the approved Editorial Guideline instead — with the same actor-forked pointer to where that lives.
- **Test scenarios:**
  - The sentence renders under the textarea and names both truths (chat immediate, articles via approved guideline).
  - Copy-honesty scan passes with the new string.
- **Verification:** Same gates as U2, plus the config-page render test green.

---

## Verification Contract

| Gate | Command | Proves |
|---|---|---|
| New copy pins | `npx vitest run` on the new `WorkspaceBrandGuideline` test and the R29 scan | New strings pinned and scan-clean (R7) |
| Full suite | `npm run test:run` | No collateral damage |
| Build | `npm run build` | Type-checks test files; a red `main` is stop-the-line |
| Preview smoke | manual, both actor states on a preview deploy | The fork renders as designed (previews run the full agent) |

## Definition of Done

- U1's evidence (or its null result) is recorded on ENG-367 with the branch set named; every activated unit is landed and each untaken branch is noted as not applicable. On branch (d) alone, the work is complete once the evidence is recorded and the compliance-gate finding is reported as its own ticket — U2/U3 and the copy-test work are not required there.
- Every new client-facing string lives in the copy module; the four pinned tests and the honesty scan pass against them.
- No approval state was added to `brand_kits`, and no wording near the immediate-effect sections claims they wait for approval.
- Suite and build green locally (GitHub Actions is billing-blocked; local runs are the merge gate); abandoned experiments removed from the diff.

---

## System-Wide Impact

- **ENG-366 shares this root** (for voice and reading level the writer reads only the approved lens; article generation also consumes the approved-guideline snapshot pinned per run): the honest wording here must not contradict whatever persistence surface ENG-366 chooses — both tickets describe the same gate to the same audience.
- **The ENG-316 precedent holds:** the operational never-approved alarm stays staff-only; the pending-edits badge was already all-viewer, and only its language changes (KTD4).
- **Copy pinning is thinner than it looks:** only the R29 causal-claim scan actually pins strings today; the new component test becomes the first real pin on this section's copy. A sweep of the stale code comments quoting the old badge string rides in the same diff.

## Sources & Research

- Ticket ENG-367; the recorded 2026-08-20 decision (gate kept, honesty on screen).
- Repo research at `7c0d7663`: Brand Setup surface map (`src/app/w/[workspaceId]/brand/page.tsx`, retired manual editors per its own header comment), the approval split (immediate: `brand_kits` fields into imagery/video/voice; gated: guideline snapshot via `src/lib/brand/brand-identity.ts:553` and lens via `assembleLensText`), the shipped badge (`WorkspaceBrandGuideline.tsx:116-152`) and classifier (`classifyEditorialGuidelineApproval`).
- `docs/solutions/ui-bugs/master-lens-definitive-flag-reads-stale-json-payload-not-column.md` — read the server column, never a payload copy; key any optimistic state on row identity.
- CONCEPTS.md: "Edited since approval", "The approved lens", "Brand kit" (no approval step by design), "Red line" (4-in-7 obedience — why the copy says "given to", not "will follow").
- The stale-input badge (`src/components/clients/EditorialGuidelineStaleInputBadge.tsx`) and `GuidelineNeverApprovedBanner` as notice-pattern exemplars.
