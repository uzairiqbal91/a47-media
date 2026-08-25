---
title: Client Onboarding Brand Profile Upgrade - Plan
type: feat
date: 2026-08-24
deepened: 2026-08-24
topic: client-onboarding-brand-profile
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Client Onboarding Brand Profile Upgrade - Plan

## Goal Capsule

- **Objective:** A client's onboarding produces a brand profile the operation can trust end to end: pieces come out in the client's chosen languages, regulated clients are keyed to real compliance rulebooks that always load, researched facts about the client are cited and human-confirmed, the House Lens gets an AI review with a human walk-through before it steers content, and an operator (or the chat agent itself) can see exactly which inputs shaped any generated piece.
- **Means:** Extend the existing seams — the `client_workspaces` guarded columns, the `compliance_rulesets` baseline model, the `workspace-context` prompt assembly, the editorial-guideline schema/status-marker system, and the lens versioning pipeline — rather than introducing parallel systems (KTD1–KTD10).
- **Product authority:** Andre (dialogue, 2026-08-24). The Sources section (beyond the website-field move) and the anti-slop enforcement workstream are not active scope.
- **Stop conditions:** Stop and ask if implementation finds a session-settled decision infeasible (do not quietly substitute), if a compliance behavior change beyond R5–R8/R13–R14 becomes necessary, or if a guarded-column change cannot be covered by the write-guard trigger in the same migration.
- **Execution profile:** Next.js 16 App Router + Supabase repo; migrations are hand-run by the operator (staged in `supabase/prepared/`, then graduated to `supabase/migrations/`); Vitest.
- **Tail ownership:** Rulebook content approval stays with Andre — a regime's dropdown entry ships only after he approves its drafted rulebook (KD10, KD15).

---

## Product Contract

### Summary

Upgrade onboarding in two halves. Inputs: Basics gains a multi-language menu (English always on, one main language per client, one language per piece), strict country-to-regulator dropdowns backed by authored rulebooks for all ~17 regulator regimes across the launch markets, the client-website field moved up from Sources, a human-confirmed company fact sheet from deep research, and an AI lens review that walks the operator through contradictions and improvements card by card. Visibility: a writer-inputs panel — mirrored by an agent tool — shows exactly which versioned inputs fed each piece, and guideline edits flow to the writer immediately instead of waiting for re-approval.

### Problem Frame

Operators report two compounding pains. First, generated content often does not sound like the client, and when an operator edits a guideline or rule they cannot tell whether the edit reaches the writer at all — an instrumented trace found zero guideline fields in any generation prompt, and guideline edits after approval reach no model until re-approved, so "my change did nothing" is frequently true and invisible. The chat agent makes it worse: asked "did my edit reach you?", it has no data and answers from imagination.

Second, the compliance configuration is free text where it must be exact. The gate loads rules by exact jurisdiction string match, and the sole regulated workspace's typed jurisdiction ("United Arab Emirates (UAE) Mainland") matches no rulebook (only `AE-DFSA` exists), so its rule lookup cannot succeed. The regulator field is stored but read by nothing.

Third, the Master Lens — the voice every piece is written from — is synthesized by AI and reviewed only by an unaided human skim before it is promoted. Contradictions, sample-disproved claims, and vague guidance survive into production voice with no systematic check.

### Key Decisions

- KD1. **One language per piece, chosen from a workspace menu** (session-settled: user-directed — chosen over generating every piece in all selected languages and over main-language-plus-auto-translations: the menu governs allowed choices; each piece is written once, in one language). Governs R1, R3.
- KD2. **English is always in the menu and is the default for human-created pieces** (session-settled: user-directed — chosen over a marked-main-language default and over always-asking: English is a selected language for all clients, regardless). Governs R2, R3.
- KD3. **Automated pipeline pieces keep a per-client main language** (session-settled: user-approved — chosen over defaulting automated pieces to English: preserves today's behavior for clients whose content runs in another language). Governs R4.
- KD4. **Jurisdiction and regulator are strict dropdowns with country-to-regulator autofill; no free text** (session-settled: user-directed — chosen over keeping an "Other" free-text escape: the jurisdiction value is a rules lookup key, and free text already broke the only regulated client). Governs R5, R6.
- KD5. **Launch markets: UAE, Saudi Arabia, Qatar, Kuwait, Bahrain, Oman, Malaysia, Singapore** (session-settled: user-directed — chosen over starting UAE-only: all home markets ready at once). Governs R7.
- KD6. **Writer-inputs panel ships first; interview changes wait for its evidence** (session-settled: user-approved — chosen over gut-feel interview cuts or a one-off study: the panel's recording plumbing doubles as the trace data). Governs R9, R10, R11, R12, R15.
- KD7. **Guideline edits flow to the writer immediately, for all workspaces including regulated** (session-settled: user-directed — chosen over keeping the approval snapshot with louder warnings, and again over a regulated-client carve-out: steering speed wins; the publish-time compliance gate remains the backstop). Governs R13, R14. Conflict note: this intentionally reverses the documented "approval is the gate" invariant (`src/lib/content/slop/lens-exemptions.ts` header, `CONCEPTS.md` Generation view) — implementation must update those documents, not merely bypass them.
- KD8. **Deep research expands to a company fact sheet only, confirm-before-use** (session-settled: user-directed — chosen over auto-harvesting the client's published writing and over visual-identity capture; confirm-before-use user-approved over use-immediately: a wrong fact about the client is worse than a missing one). Governs R17, R18, R19.
- KD9. **The client-website field moves from Sources into Basics** (session-settled: user-approved — chosen over a second duplicate field or leaving it in Sources: typed once, up front, read by both the existing colours ingest and the new fact-sheet research). Governs R16.
- KD10. **Launch rulebooks are AI-drafted from cited deep web research and go live only on Andre's approval** (session-settled: user-directed — chosen over self-authoring, teammate ownership, or external counsel: every rule must be grounded in research on the market's regulator guidance; operator sign-off is the control). Governs R7.
- KD11. **Rulebook granularity is the regulator regime, ~17 rulebooks at launch** (session-settled: user-directed — chosen over securities-first 11 or one-per-market 8: a DIFC client and a mainland-UAE client genuinely answer to different rulebooks). Governs R7. **Market-structure correction (Andre, 2026-08-24):** the UAE is a SPLIT jurisdiction — DIFC answers to the DFSA, ADGM to the FSRA, and the mainland (DFM/ADX) to the federal **CMA**, which does *not* regulate either free zone. The **SCA was dissolved on 1 January 2026** and replaced entirely by the CMA, so the mainland key is `AE-CMA`, not `AE-SCA`; the 2023 promotion decisions are its inherited lineage, written in the SCA's name. Saudi Arabia is the opposite shape — one unified civil-law jurisdiction with no free zones, two federal regulators (SAMA and the Saudi CMA). ⚠ `AE-CMA` and `SA-CMA` are DIFFERENT regulators sharing an acronym; the country prefix is what separates them. Full detail: `docs/reference/compliance-rulebooks.md`.
- KD12. **Lens review runs automatically after Master Lens creation and on demand for any existing lens** (session-settled: user-approved — chosen over only-after-creation or only-on-demand). Governs R20.
- KD13. **The walk-through is card by card — accept, edit, or reject each finding** (session-settled: user-approved — chosen over chat-driven editing, which would reopen the agent's ban on editing the lens, and over a static report with manual edits). Governs R22.
- KD14. **The card review is the approval: the accepted version goes live immediately** (session-settled: user-approved — chosen over a second Definitive sign-off: the human just reviewed every change individually). Governs R23.
- KD15. **The review is advisory — it never blocks marking a lens Definitive** (session-settled: user-approved — chosen over a mandatory gate: onboarding must not get stuck behind an AI). Governs R24.
- KD16. **Basics becomes the permanent settings surface for language menu, main language, and website after onboarding** (session-settled: user-approved — chosen over leaving these fields one-shot wizard-only with no later edit path). Governs R26.

**KD17–KD22** (UAE-first rulebook ordering, provider boundary, attestation carry-forward, U9's temporary banner, the interview-trace follow-up, and lens-review retention) were settled on 2026-08-24 and are recorded in **Resolved Open Questions** at the foot of this document. They carry the same authority as KD1–KD16.

### Requirements

**Languages**

- R1. A workspace's content-language setting becomes a multi-select over the existing language list; the selection is the menu of allowed languages for that workspace's pieces.
- R2. English is always in every workspace's allowed set and cannot be removed.
- R3. Every generated piece — video included — has exactly one language; language pickers offer the workspace's allowed set, and a human-created piece with no language named is written in English.
- R4. Each workspace marks one allowed language as its main language; automated pipeline pieces are written in it. Existing workspaces' current single language becomes their main language, and workspaces with no language set stay directive-free until an operator touches the setting — today's output is unchanged either way.
- R28. Chat generation accepts an explicit language choice as a structured input; the server — never the model's prose — resolves, validates, and records the final language on the piece.

**Regulated compliance**

- R5. Jurisdiction and regulator are selected from strict dropdowns; free text is not accepted anywhere in the regulated configuration.
- R6. Picking a country presents its regulators; a selectable country-plus-regulator pair maps to exactly one existing baseline rulebook, so a configured regulated workspace can always load its rules.
- R7. The launch list covers every regulator regime in the eight markets (~17: UAE CMA/DFSA/FSRA/CBUAE, Saudi CMA/SAMA, Qatar QFMA/QCB/QFCRA, Kuwait CMA/CBK, Bahrain CBB, Oman FSA/CBO, Malaysia SC/BNM and Labuan FSA when needed, Singapore MAS); a pair appears in the dropdown only once its Andre-approved baseline rulebook exists.
- R8. Existing regulated workspaces' free-typed values are remapped to dropdown values at rollout; after migration every regulated workspace's rule lookup succeeds.

**Writer-inputs visibility**

- R9. A per-workspace panel lists every standing input the writer reads: language settings, compliance block, Master Lens version, guideline state, custom instructions, desk habits, and the recent-production feedback block.
- R10. A per-piece view shows which versioned inputs actually fed that piece's generation; pieces generated before recording began show an explicit "not recorded" state.
- R11. The panel warns loudly when a saved change is not yet live for the writer (for example a lens draft that has not been promoted).
- R12. The recordings behind the panel are queryable, so influence questions ("which onboarding inputs shaped outputs?") can be answered from stored data rather than a new instrumentation effort.
- R29. The chat agent can report which standing inputs it is reading from the same data source the panel uses, every prompt section carries a version stamp, and the agent never claims an edit is live without citing a stamp or checking that source.

**Guideline liveness**

- R13. Editing an editorial guideline reaches the writer immediately, with no re-approval wait, for all workspaces including regulated ones.
- R14. Guideline consumers (the agent's brand document and the checks armed by the guideline) read the latest saved version; approval remains a recorded milestone but no longer gates what the writer reads.

**Interview value trace**

- R15. Using the panel's recordings, a trace determines which of the 6 interview sections' answers influence the Master Lens and generated output; its findings drive a later revision of the question set. The revision itself is out of this plan's scope.

**Company fact sheet**

- R16. The client-website field lives in Basics as a single stored value; the existing website colours/imagery ingest continues to read it.
- R17. Deep research produces a company fact sheet — products, key people, history, milestones — with a cited source per fact, anchored on the client's website.
- R18. Researched facts arrive marked needs-confirmation; only facts a human has confirmed reach the writer.
- R19. The existing competitors research continues unchanged alongside the fact sheet.
- R27. A confirmed fact can be edited (the edit re-confirms it with the editor's wording) or deleted; deletion removes it from the writer immediately. There is no separate unconfirm state.
- R30. Fact confirmation is human-only; the agent may list pending facts and their citations but can never confirm one.

**Lens review**

- R20. After a Master Lens is generated, an AI review runs automatically; any existing client lens can be reviewed on demand.
- R21. The review checks four things — internal contradictions, claims the samples disprove, dropped or twisted interview answers, and guidance too vague to steer a writer — and every finding carries quoted evidence plus a proposed rewrite.
- R22. Findings are walked through card by card: accept, edit, or reject each; an edit counts as accepted with the operator's wording.
- R23. Finishing the walk-through writes one new lens version containing the accepted changes, and that version immediately becomes what the writer reads; during onboarding it is the version the account manager marks Definitive.
- R24. The review never blocks promotion: Definitive can be marked with findings outstanding, and a reviewer failure leaves the lens flow unchanged.
- R25. Review runs, findings, and per-card outcomes are recorded, so the lens page shows whether a lens was reviewed and what changed.

**Settings surface**

- R26. Basics fields (language menu, main language, website) remain editable after onboarding from the same staff-gated Basics surface.

### Actors

- A1. Operator / account manager — runs onboarding, edits guidelines, confirms researched facts, works the lens-review cards, reads the panel.
- A2. Writer agent — consumes the standing inputs, writes pieces, and answers "what are you reading?" from the shared resolver.
- A3. Client — supplies samples, answers the interview, is the subject of the fact sheet.
- A4. Compliance gate — loads the rulebook keyed by the workspace's jurisdiction pair and blocks unapproved regulated publishing.

### Key Flows

- F1. Automated piece for a multi-language client
  - **Trigger:** The pipeline generates a piece with no human input.
  - **Steps:** Workspace main language is read; the piece is written in it; the language used is recorded on the piece.
  - **Covers R4, R10.**
- F2. Human-created piece
  - **Trigger:** An operator asks the agent for a piece.
  - **Steps:** If the operator names an allowed language it is passed as the structured language input; otherwise the piece is written in English; the server records the resolved language.
  - **Covers R2, R3, R28.**
- F3. Regulated onboarding
  - **Trigger:** Operator toggles "regulated" in Basics.
  - **Steps:** Country dropdown appears; picking a country presents its regulators; saving stores the pair; the compliance gate can load that pair's rulebook from the first piece onward.
  - **Covers R5, R6, R7.**
- F4. Guideline edit
  - **Trigger:** Operator edits any guideline field.
  - **Steps:** The save renders the writer-facing views; a render failure rejects the save with a visible error; a successful save is immediately what the writer reads; the panel and the agent's stamps show the new version as live.
  - **Covers R13, R14, R9, R29.**
- F5. Fact sheet
  - **Trigger:** Operator runs deep research after Basics holds the website.
  - **Steps:** Research returns cited facts marked needs-confirmation; the operator confirms, edits, or discards each; confirmed facts become available to the writer; later edits re-confirm and deletes remove immediately.
  - **Covers R16, R17, R18, R27.**
- F6. Lens review walk-through
  - **Trigger:** A Master Lens finishes generating, or an operator hits "Review lens" on an existing client.
  - **Steps:** The reviewer produces findings with evidence and proposed rewrites; the operator works the cards (accept / edit / reject); finishing writes one new lens version from the accepted set and makes it live; outcomes are recorded on the lens page. If the reviewer fails, the lens flow proceeds untouched.
  - **Covers R20, R21, R22, R23, R24, R25.**

### Acceptance Examples

- AE1. **Covers R4.** Given a workspace whose main language is Malay, when the pipeline generates a piece autonomously, then the piece is in Malay — identical to today's behavior.
- AE2. **Covers R3, R28.** Given the same workspace, when an operator asks the agent for a piece without naming a language, then the piece is in English and English is recorded on the piece.
- AE3. **Covers R5, R6, R7.** Given a new regulated client, when the operator picks UAE and then DFSA, then the workspace's rule lookup loads the DFSA rulebook, and no step accepted typed text.
- AE4. **Covers R8.** Given the existing workspace with free-typed "United Arab Emirates (UAE) Mainland", when migration completes, then its stored pair matches a real rulebook and rule lookup succeeds.
- AE5. **Covers R13, R14.** Given an approved guideline, when an operator edits a field at 5:00pm, then a piece generated at 5:01pm reflects the edit and the panel shows the edited version as what the writer reads.
- AE6. **Covers R18, R30.** Given a researched fact the operator has not confirmed, when the writer or the chat agent generates any piece, then that fact is never used.
- AE7. **Covers R22, R23.** Given a lens review with three findings where the operator accepts two and rejects one, when the walk-through finishes, then exactly one new lens version exists containing the two accepted changes and the writer reads it on the next generation.
- AE8. **Covers R24.** Given the AI reviewer errors or times out during onboarding, when the account manager marks the lens Definitive, then promotion succeeds and the lens page shows the review as failed/absent — nothing blocks.
- AE9. **Covers R10.** Given a piece generated before the recorder shipped, when its per-piece panel view opens, then it shows "not recorded (generated before this feature)" rather than guessed inputs.

### Success Criteria

- An operator can answer "did my change reach the writer?" from the panel — or by asking the chat agent — in under a minute, without engineering help, and the two answers always match.
- Zero compliance-gate failures caused by a jurisdiction value that matches no rulebook.
- Every fact-sheet fact available to the writer carries a citation and a human confirmation.
- Every rulebook rule cites the official regulator document it derives from.

### Scope Boundaries

- No new anti-slop features — the live enforcement workstream owns slop, including its measurement.
- No auto-harvesting of the client's published writing as extra voice samples, and no web visual-identity capture beyond the existing website colours ingest.
- The Sources section is untouched except for the website field moving to Basics.
- No translation feature — one piece, one language.
- The agent still never edits the lens, guideline, custom instructions, language menu, or compliance config from chat; liveness changes propagation, not authorship.
- No push signal into an in-flight chat turn when a guideline changes — the per-turn prompt rebuild plus the agent's fresh-read tool cover it.

#### Deferred to Follow-Up Work

- The interview question-set revision — gated on the R15 trace evidence.
- A recorder hook at the video/media-bridge insert seam, so video pieces gain per-piece input records (v1 shows the honest per-format not-recorded state instead).
- Per-piece drill-down inside the agent's read tool (v1 answers for the workspace's standing inputs; the panel owns per-piece views).
- Agent-triggered fact-sheet research through the effect ledger — operator-run only in v1.
- Backfilling writer-input records for pre-launch pieces — deliberately not done (AE9).

### Dependencies / Assumptions

- **Dependency:** An approved baseline rulebook per regime, produced per KD10/KD11, before that pair appears in the dropdown. Three regimes (Kuwait CMA, Qatar Central Bank, Oman FSA) carry research flags — the official advertising document could not be pinned exactly and needs Andre's closest review.
- **Assumption:** An explicit operator request in chat may name a language outside the menu, matching today's prompt directive; the menu governs defaults and pickers.
- **Assumption:** The existing 11-language list remains the menu's contents.
- **Data snapshot (2026-08-24, prod):** one baseline rulebook (`AE-DFSA`); one regulated workspace with free-typed values matching no rulebook, holding 35 compliance pieces all in `draft` (so the jurisdiction-change DB trigger will not block its remap); `content_language` distribution: 29 null, 9 `en`, 1 `ms`.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns the onboarding brand-profile upgrade: Basics inputs, the writer-inputs panel with agent parity, guideline liveness, the fact sheet, and the lens review. The breakdown below is the current understanding, not a committed roadmap.

- Anti-slop enforcement — can proceed independently of this plan; shares the on-brand-output goal; this plan's panel enables reading its effects per piece.
- Interview question-set revision — depends on this plan's trace data; still to decide which sections are cut or re-aimed.
- Rulebook authoring — this plan depends on it for the dropdown launch list; owned per KD10 (AI-drafted from cited research, Andre-approved), one staged seed per regime.

### Sources / Research

- Language: `src/lib/i18n/content-languages.ts`, `src/lib/agent/workspace-context.ts` (WRITE-IN directive ~line 236, custom instructions ~line 393, desk habits, recent-feedback block; sections joined at ~line 418), `src/lib/agent/video/build-storyboard.ts`, `src/lib/agent/agent-tools.ts:2878`, `supabase/migrations/20260716_client_onboarding_status.sql`, `supabase/migrations/20260716_client_onboarding_status_block_writes.sql` (the write-guard trigger), `content_outputs.language` (baseline schema; written by `src/lib/agent/media-bridge.ts:356` and `src/lib/compliance/gate-intake.ts:60`).
- Compliance: `src/lib/compliance/{regulated,ruleset-store,ruleset,gate,publish-guard,gate-intake}.ts`, `src/lib/clients/compliance-config.ts` (file header documents the jurisdiction-set trigger and the ON CONFLICT gotcha), `src/components/clients/ComplianceConfigForm.tsx`, `src/components/mission-control/OnboardingBasicsStep.tsx`, `supabase/migrations-archive/20260619_00{1,2,7}_*.sql` (schema + the AE-DFSA seed with its `PENDING LEGAL VALIDATION` placeholders).
- Regulator sources for rulebook drafting (verified 2026-08-24): DFSA COB ch.3.2 + GEN (dfsaen.thomsonreuters.com), ADGM FSRA COBS financial-promotion restrictions (en.adgm.thomsonreuters.com), UAE SCA Financial Activities Rulebook, CBUAE Consumer Protection Regulation, Saudi CMA Capital Market Institutions Regulations (cma.gov.sa) + SAMA advertising rules (rulebook.sama.gov.sa), Qatar QFMA Code of Market Conduct + QCB Instructions to Banks (flagged) + QFCRA CIPR ch.4, Kuwait CMA Executive Bylaws (flagged) + CBK Consumer Protection Guide, Bahrain CBB rulebook per-sector volumes (Vol.1 BC-1.2 etc.), Oman FSA legacy CMA regs (flagged) + CBO Financial Consumer Protection Framework, Malaysia SC Advertising Guidelines (effective 2025-11-01, covers finfluencers) + BNM guidance + Labuan FSA, Singapore MAS SFA13-G15/G16 + fair-and-balanced advertising FAQs. Disclaimer conventions worth encoding: Shariah-claim restrictions (GCC + Malaysia), risk/no-guarantee wording, rate/APR disclosure in-ad (SAMA/CBK/CBO), MAS "fair and balanced".
- Panel/recording: `supabase/migrations/20260728120000_agent_route_decisions.sql` (the table shape to mirror), `src/lib/lens/lens-assembly.ts` (returns structured provenance already), `src/workflows/agent-turn.ts:411` (per-turn durable prompt rebuild).
- Guideline: `src/lib/clients/editorial-guideline-{saver,approve,persistence,generation-view,schema}.ts`, `src/lib/brand/brand-identity.ts:421-513`, `src/lib/content/slop/lens-exemptions.ts:144-151`, `src/lib/brand/guideline-source-minimum.ts:108-115`, `CONCEPTS.md` (Generation view, Status marker), `docs/WORKSPACE-MODEL.md`.
- Lens: `src/lib/clients/{sample-lens-generator,interview-question-generator,qa-lens-generator,master-lens-generator,master-lens-definitive,master-lens-saver,lens-persistence}.ts`, `supabase/migrations/20260823_save_master_lens_version_rpc.sql` (the atomic Definitive-inheriting save), `supabase/migrations/20260725_fix_promote_master_definitive_already_branch.sql`, `src/lib/ai/lens-prompts.ts`, `src/lib/lens/approved-lens.ts` (generation reader keys on `is_definitive` alone), `docs/master-lens-sysprompt.md`.
- Pipeline chokepoints: `src/lib/agent/effects/handlers/content.ts` (the one seam above prompt assembly shared by chat and headless automation), `src/lib/automation/pipeline.ts` `generateContentForRun` (the writer stage).
- Fact sheet / website: `src/lib/clients/{brand-research-engine,guideline-research}.ts`, `src/lib/ingest/website.ts`, `src/components/workspace/BrandSources.tsx`, `src/app/api/brand-kits/[id]/ingest/route.ts:230-236`.
- Institutional learnings to read before implementing: `docs/solutions/security-issues/server-managed-column-guard-must-cover-every-write-verb.md`, `docs/solutions/logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md`, `docs/solutions/ui-bugs/master-lens-definitive-flag-reads-stale-json-payload-not-column.md`, `docs/solutions/security-issues/compliance-gate-ungated-social-caption-bypass.md`, `docs/solutions/integration-issues/mission-control-clients-definitive-lens-visibility.md`, plus (before U4/U5) `docs/solutions/security-issues/fail-closed-compliance-guards-two-bypass-classes.md` and `docs/solutions/security-issues/approval-void-wrong-column-legacy-review-status.md`.
- Prior art: `docs/plans/2026-07-16-001-feat-client-onboarding-lifecycle-brand-doc-plan.md`, `docs/plans/2026-05-11-001-feat-clients-section-house-lens-pipeline-plan.md`.

---

## Planning Contract

**Product Contract preservation:** extended, no scope change to R1–R19 — qualifiers added to R3 (video included) and R10 (not-recorded state) per the confirmed synthesis; R20–R30, KD11–KD16, F6, AE7–AE9 added from the in-session lens-review brainstorm and confirmed call-outs.

### Key Technical Decisions

- KTD1. **Language storage: add `content_languages text[]` (the menu) and keep `content_language` as the main language.** Existing consumers keep working untouched; workspaces with null language stay null (no directive) until edited. Both new columns (`content_languages`, `website_url`) are added to the `client_workspaces_block_client_writes()` guard function in the same migration, on both the INSERT and UPDATE arms, with a forgery regression test — this table has shipped that exact hole twice. Governs R1–R4, R16, R26.
- KTD2. **One language-resolution helper with `origin: 'chat' | 'pipeline'`, used by every generation entry point.** Chat tools (`generate_full_pipeline`, `generate_video`) gain a validated `language` argument; the resolved value is recorded on `content_outputs.language` (column already exists); the prompt's WRITE-IN section is rewritten to state menu + main + chat-default-English. Chat-origin video defaults to English like every other chat piece (session-settled: user-approved — chosen over keeping main-language for video: one rule for all piece types). Any tool-schema change runs the provider schema check before deploy — a past schema change took chat down. Governs R3, R4, R28.
- KTD3. **Dropdown entries are the baseline `compliance_rulesets` keys themselves** (`CC-REGULATOR` codes, e.g. `AE-DFSA`), queried from current baselines **that also carry a new persisted approved flag** — approval is a queryable release state, not an operational assumption, so an applied-but-unapproved or `NEEDS-LEGAL` ruleset can never appear in the dropdown; never a hardcoded list that can drift from what is seeded. `compliance_workspace_config.jurisdiction` stores the key; country + regulator display names live in its `settings` jsonb. A missing baseline becomes a typed `GateError` (actionable message) instead of today's raw 500. `approvePiece` re-runs the prohibited-phrase advisory check when the piece's ruleset differs from submit-time — dropdowns make mid-queue jurisdiction changes reachable. Governs R5–R8.
- KTD4. **One staged seed migration per regime, citations inline.** Each of the ~17 rulebooks is drafted from the official documents in Sources, lands in `supabase/prepared/` with a per-rule comment citing its source, and is hand-applied only after Andre approves it; the dropdown grows automatically as baselines land (KTD3). The three flagged regimes carry explicit `NEEDS-LEGAL` markers on uncertain rules rather than invented content — the existing AE-DFSA seed's `PENDING LEGAL VALIDATION` convention. Governs R7.
- KTD5. **Per-piece recording stores version references, never value copies, and each generation surface records its own manifest.** Chat-origin pieces record the agent turn's `workspace-context` manifest, threaded through the content effect handler; pipeline pieces record the writer-stage sources (run-pinned lens version, the generation-context guideline version **plus its content hash** — guideline rows mutate in place, so the hash is the only durable content anchor — brand context, and the facts-block version); the record names which surface produced it. Every manifest section stamps a source-row id and saved-at, and computed blocks with no row of their own (the recent-feedback block) stamp a content hash, so no standing input is stamp-less. A new table modeled on `agent_route_decisions` (service-role writes, staff SELECT) keys the manifest to the piece/run. A JSONB copy of field values is forbidden — this codebase's caches drift within a day (Definitive-flag incident). Pre-recorder pieces render an explicit "not recorded" state (session-settled: user-approved — chosen over best-effort backfill: lens/guideline versions at generation time are not reliably reconstructable). Governs R9–R12.
- KTD6. **One resolver per data family; gates live in the resolver, not at call sites.** The panel API, the agent's `get_writer_inputs` tool, and any writer-side read share one standing-inputs resolver; confirmed facts flow through one `resolveConfirmedFacts`-style reader consumed by both the chat prompt and the writer pipeline (cap: ~15 facts / ~2,400 chars, most recently confirmed first, with an explicit overflow note). The six-publish-surfaces incident is the precedent: per-call-site gates get missed. **Every new route this plan adds** (pairs listing, panel, on-demand review, walk-through/apply, fact mutations) **authenticates and authorizes via the same staff-gate + workspace-ownership check as the sibling guideline and onboarding-basics routes, with a per-route non-staff-403 test; the lens-apply route derives the acting user from the verified session, never the request body** — it fronts a service-role-only RPC, so the route boundary is the only check. Governs R9, R18, R29, R30.
- KTD7. **Guideline liveness = latest-saved reads + fail-closed render-on-save** (session-settled: user-approved — chosen over the current warn-and-skip render: a silently skipped render recreates the invisible-dead-edit bug this plan exists to kill). The saver renders `rendered_markdown` and `rendered_generation_markdown` on every save and rejects the save with a visible error when rendering fails; the three approved-snapshot readers (`brand-identity`, `lens-exemptions` declaration loader, `guideline-source-minimum`) switch to latest-saved; approve-time re-render/backfill logic is pruned; the stale "approval is the gate" comment blocks, `CONCEPTS.md` entries, and `docs/CONSTRAINT-ENFORCEMENT.md`/`CLAUDE.md` lines are updated in the same change. Governs R13, R14.
- KTD8. **The fact sheet is a new editorial-guideline section following the §17 competitors pattern**: a `SectionDescriptor` whose fields carry `INFERRED_NEEDS_VALIDATION` markers, confirmed through the existing status-marker transitions (edit re-confirms via `transitionMarkerOnEdit`; a delete action removes the fact), registered in `WIRED_FIELD_EVIDENCE` but **deliberately excluded from `GENERATION_VIEW_FIELD_KEYS`** — the exception the parity test forces an author to write on purpose — because the generation view is marker-blind and would render unconfirmed facts to the writer; facts reach prompts exclusively through the confirmed-facts resolver (KTD6), rendered **inside the repo's untrusted-content delimiters** (the research-content convention) in both the standing block and the pending-facts tool payload. Only confirmed-marker facts pass the resolver. Governs R17–R19, R27, R30.
- KTD9. **Website: new `client_workspaces.website_url` column, Basics-owned.** Backfilled from each workspace's most recent website ingest run's `source_ref`; zero-or-conflicting-run workspaces are flagged for manual entry; the colours ingest and fact research both read the column. Governs R16.
- KTD10. **Lens review persists as runs + findings + outcomes; applying accepted cards routes through the edit-save path (`save_master_lens_version` RPC), which atomically inherits the Definitive flag.** The reviewer LLM pass reads the Master Lens version, Sample Lens, Q&A Lens/interview answers, and samples, and returns typed findings (one of the four R21 categories) each with verbatim evidence quotes and a proposed rewrite. The generation-time reader keys on `lens_versions.is_definitive` alone, so for an onboarded client the save-path new version is live in one transaction with no promote call and no `onboarding_status` contact; during onboarding the same save inherits non-definitive and stays the draft the AM promotes. **Review and apply target the version the writer actually reads:** post-onboarding that is the Definitive version — when an unpromoted regenerated draft is also current, the card UI shows an "awaiting promotion" state rather than reviewing a version the writer never serves — and during onboarding it is the current draft. The AI-regeneration insert path (always a non-live draft) is deliberately not used for apply. Auto-trigger hooks the master-lens generation completion; failures are recorded and never propagate (R24). Governs R20–R25.

### High-Level Technical Design

Standing inputs, the recorder, and the two read surfaces:

```mermaid
flowchart TB
  subgraph inputs [Standing inputs]
    L[Language menu + main]
    C[Compliance pair + rulebook id]
    M[Master Lens version]
    G[Guideline latest saved version]
    CI[Custom instructions]
    DH[Desk habits]
    RF[Recent production + feedback]
    CF[Confirmed facts]
  end
  WC[workspace-context assembly<br/>prompt string + section manifest]
  REC[(writer_input_records<br/>version refs per piece)]
  P[Panel UI]
  T[get_writer_inputs tool]
  W[Writer / chat prompt]
  inputs --> WC
  WC --> W
  WC -->|manifest at assembly| REC
  REC --> P
  RES[standing-inputs resolver] --> P
  RES --> T
  inputs --> RES
```

Guideline path, before and after liveness:

```mermaid
flowchart TB
  subgraph before [Today]
    E1[Edit saved] --> A1{Approved?}
    A1 -->|re-approve| S1[Snapshot rendered] --> W1[Writer reads snapshot]
    A1 -->|no| X1[Edit reaches nothing]
  end
  subgraph after [This plan]
    E2[Edit saved] --> R2{Renders?}
    R2 -->|yes| W2[Writer reads latest saved version]
    R2 -->|no| F2[Save rejected with visible error]
  end
```

Lens review lifecycle:

```mermaid
flowchart TB
  GEN[Master Lens generated] --> REV[AI review run]
  OD[On-demand review] --> REV
  REV -->|findings + evidence| CARDS[Card walk-through:<br/>accept / edit / reject]
  REV -->|failure| REC2[Recorded as failed - lens flow untouched]
  CARDS -->|accepted set| NV[One new lens version - live]
  CARDS -->|all rejected| NOOP[No new version - outcomes recorded]
  NV --> DEF[Onboarding: AM marks Definitive<br/>Post-onboarding: version is current+definitive]
```

### Sequencing

Units are grouped in phases; within a phase, units are independent unless a dependency says otherwise. Phase A (schema) unblocks everything; B, C, D, E can then proceed in parallel; F depends only on A-adjacent lens plumbing and can start with C.

Two orderings are fixed by the 2026-08-24 answers: **U5 drafts and submits the four UAE regimes before the other 13**, and U4's workspace remap follows that approval rather than blocking U4 (KD17); and **U9 ships without waiting for U7**, carrying its temporary liveness banner until the panel replaces it (KD20).

### System-Wide Impact

- **One prompt assembly serves two surfaces.** `workspace-context` feeds both operator chat and the headless automation runs (the cron runs the workspace agent headless; the legacy top-level orchestration is retired). Every prompt change in this plan (language directive, stamps, facts block) lands on both at once — a prompt regression breaks automation, not just chat.
- **The content pipeline has one chokepoint above assembly and none inside it.** Chat and headless automation both reach `prepareRun`/angles/storyboard/writer through the agent effect handler (`src/lib/agent/effects/handlers/content.ts`); inside the pipeline there is no shared prompt builder — the writer stage is `generateContentForRun`, which is where per-piece recording must live (U6).
- **Guideline liveness touches three consumer families at once** — the agent's brand document, the per-masthead anti-slop declaration arming, and the source-minimum check — plus the project docs that describe approval as the gate. The docs update is part of the change, not cleanup (KD7, KTD7).
- **Jurisdiction is read by the gate at submit, approve, and all six publish surfaces.** The dropdown migration must leave every surface able to load a ruleset; the typed gate error (KTD3) is the honest failure when one cannot.
- **Prompt budget and caching.** Menu, stamps, and the facts block all grow the standing prompt: each new section carries an explicit cap (the 2,000-char custom-instructions precedent; facts cap in KTD6), and stamps use saved-at values so the prompt prefix stays stable across turns and prompt caching survives.
- **New tables follow the service-role-write / staff-read RLS shape** (`agent_route_decisions` precedent); nothing new joins `supabase_realtime`.

### Risks & Mitigations

- **Fail-closed guideline saves could reject autosaves on a render-breaking field.** Mitigation: the rejection names the failing field, the stored version stays consistent (no half-live state), and the render is deterministic — the same content always fails or always passes (U9 tests).
- **Rulebook content is wrong or incomplete, especially the three flagged regimes.** Mitigation: per-rule citations, `NEEDS-LEGAL` markers instead of invented rules, Andre's per-regime approval, and no dropdown entry until approved (KTD4).
- **Effect-ledger retries could double-write or mis-write recorder rows** — the codebase documents that `idempotencyKey` is not exactly-once. Mitigation: the record write upserts on the piece/run id, so a retry overwrites its own record (U6).
- **The save-path lens apply inherits Definitive — an accept-flow bug ships straight to production voice.** Mitigation: the card review is the human control on every change; version history records each apply; recovery is another save. Residual: acceptable per KD14 (the human just reviewed each change).
- **Mid-rollout PostgREST 400s on not-yet-applied columns silently read as empty.** Mitigation: additive migrations apply before dependent code deploys, and every new gating query checks its `error` (the documented house gotcha).
- **Tool-schema changes can take chat down at the provider boundary.** Mitigation: the provider schema check is a named verification-contract row for U3 and U8.

---

## Implementation Units

| U-ID | Title | Key files | Depends on |
|---|---|---|---|
| U1 | Language + website schema and guard migration | `supabase/prepared/` (new), guard trigger | — |
| U2 | Basics UI as persistent settings surface | `OnboardingBasicsStep.tsx`, `onboarding-basics` route, `BrandSources.tsx` | U1 |
| U3 | Language resolution helper, prompt rewrite, chat tool arg | `workspace-context.ts`, `agent-tools.ts`, `tool-registrations.ts` | U1 |
| U4 | Jurisdiction-pair dropdowns, typed gate error, remap | `ComplianceConfigForm.tsx`, `compliance-config.ts`, `ruleset-store.ts`, `gate.ts` | U1 |
| U5 | 17 regime rulebooks — research, draft, stage, approve | `supabase/prepared/*.sql`, `docs/reference/` | U4 |
| U6 | Section manifest + writer-input recorder | `workspace-context.ts`, new migration, pipeline seams | U1 |
| U7 | Writer-inputs panel (workspace + per-piece) | new resolver lib, mission-control UI, API route | U6 |
| U8 | Agent parity: read tool, stamps, honesty rule | `agent-tools.ts`, `tool-registrations.ts`, `workspace-context.ts` | U6, U7 |
| U9 | Guideline liveness rewiring | `editorial-guideline-saver.ts`, `brand-identity.ts`, `lens-exemptions.ts`, `guideline-source-minimum.ts` | — |
| U10 | Company-facts section + fact research engine | `editorial-guideline-schema.ts`, research libs, confirm UI | U1, U2 |
| U11 | Confirmed-facts resolver + prompt/writer consumption | new lib, `workspace-context.ts`, pipeline writer | U10 |
| U12 | Lens review engine + persistence + auto-trigger | new lib + migration, `lens-prompts.ts`, master-lens hook | — |
| U13 | Lens review card UI + apply-accepted-version | clients-section UI, API routes, `lens-persistence` | U12 |

### U1. Language + website schema and guard migration

- **Goal:** The workspace can store an allowed-language menu and a website URL, with the same server-managed protection `content_language` already has.
- **Requirements:** R1, R2, R4, R16 (per KD1, KD9; KTD1, KTD9).
- **Dependencies:** none.
- **Files:** new SQL in `supabase/prepared/` (graduates to `supabase/migrations/`); regression tests beside the existing guard tests.
- **Approach:**
  1. Add `content_languages text[]` and `website_url text` to `client_workspaces`.
  2. `CREATE OR REPLACE` `client_workspaces_block_client_writes()` adding both columns to the INSERT and UPDATE arms (KTD1).
  3. Backfill: `content_languages` = existing `content_language` plus `en` (distinct) where `content_language` is set; leave null-language rows null per R4. `website_url` backfills from each workspace's latest website ingest run `source_ref` (KTD9); log workspaces with zero or conflicting runs.
- **Execution note:** Migrations are hand-run — stage the file, have the operator apply it, then graduate it; do not assume auto-apply.
- **Test scenarios:**
  - Forgery: a non-service-role PostgREST update to `content_languages` or `website_url` fails with 42501 (mutation-style, per the guard learning — not a re-read after rollback).
  - Backfill: an `en` workspace ends with `{en}`; the `ms` workspace ends with `{ms,en}` and main `ms`; a null-language workspace stays null.
  - Website backfill picks the most recent run; a workspace with two conflicting URLs is flagged, not guessed.
- **Verification:** Migration applies cleanly on a local Postgres replay; guard tests green; prod backfill counts match the data snapshot.

### U2. Basics UI as persistent settings surface

- **Goal:** Operators pick the language menu (English pinned), the main language, and the website in Basics — during onboarding and any time after.
- **Requirements:** R1, R2, R4, R16, R26 (per KD16).
- **Dependencies:** U1.
- **Files:** `src/components/mission-control/OnboardingBasicsStep.tsx`, `src/app/api/w/[workspaceId]/onboarding-basics/route.ts`, `src/components/workspace/BrandSources.tsx`, component tests.
- **Approach:** Multi-select over `CONTENT_LANGUAGES` with English disabled-on; main-language picker constrained to the selected set, and deselecting the current main language auto-reassigns main to English until the operator picks a replacement (never a main outside the menu); website input moves here from `BrandSources` (Sources keeps Instagram/YouTube); route validates menu ⊇ {en}, main ∈ menu, URL shape; the Basics surface stays reachable for onboarded workspaces (R26) with the same staff gate. Field insertion order is pinned so U4 and this unit compose: language menu, main language, website, then the jurisdiction/regulator dropdowns last.
- **Test scenarios:**
  - English cannot be deselected; main language outside the menu is rejected server-side.
  - Covers AE1/AE2 setup: saving Malay-main writes `content_language='ms'`, menu `{ms,en}`.
  - An onboarded workspace can edit the menu and website; a non-staff caller cannot.
  - Website field no longer renders in `BrandSources`; existing Instagram/YouTube flows unchanged.
- **Verification:** Onboarding wizard and post-onboarding revisit both save; colours ingest still triggers off the stored website.

### U3. Language resolution helper, prompt rewrite, chat tool arg

- **Goal:** Every piece gets exactly one server-resolved, recorded language; chat can express the choice.
- **Requirements:** R3, R4, R28 (per KD1–KD3; KTD2).
- **Dependencies:** U1.
- **Files:** `src/lib/agent/workspace-context.ts`, `src/lib/agent/agent-tools.ts`, `src/lib/agent/tool-registrations.ts`, `src/lib/agent/media-bridge.ts`, `src/lib/compliance/gate-intake.ts` and its `src/lib/automation/orchestrator.ts` intake call (both stamp `content_outputs.language`), automation pipeline writer seam, tests beside each.
- **Approach:**
  1. One helper: `(origin, requested?) → language` — pipeline → main language; chat → requested-if-valid else English (KTD2).
  2. Add the `language` argument to `generate_full_pipeline` and `generate_video`; replace the hardwired `content_language ?? 'en'` at the video seam.
  3. Record the resolved value on `content_outputs.language` at creation for every surface, and thread it through `bindRunIntoComplianceGate` — its `'en'` default currently overwrites the recorded value on every regulated piece after generation.
  4. Rewrite the WRITE-IN prompt section: menu, main language, chat-default-English, and an announce rule — when the menu has more than one entry, the agent states the language it is about to use.
- **Execution note:** Run the provider tool-schema check after the schema change before considering the unit done — a prior schema change took chat down.
- **Test scenarios:**
  - Covers AE1: pipeline origin, Malay main → `ms` recorded, directive says Malay.
  - Covers AE2: chat origin, no argument → `en` recorded.
  - Chat origin with `language: 'ar'` in the menu → `ar`; with a value outside the 11-language list → rejected with a clear tool error.
  - Chat-origin video with no argument → English (KTD2's settled default).
  - Null-language workspace: no directive emitted, behavior byte-identical to today.
  - A regulated Malay-main pipeline piece still carries `ms` after compliance intake binds it (the intake default must not clobber the record).
- **Verification:** Round-trip test from tool call to stored `content_outputs.language`; existing storyboard tests green.

### U4. Jurisdiction-pair dropdowns, typed gate error, remap

- **Goal:** Regulated config is chosen from real rulebook keys; the gate never 500s on a missing baseline; the broken workspace is fixed.
- **Requirements:** R5, R6, R8 (per KD4; KTD3).
- **Dependencies:** U1 (shared Basics surface work).
- **Files:** `src/components/clients/ComplianceConfigForm.tsx`, `src/components/mission-control/OnboardingBasicsStep.tsx`, `src/lib/clients/compliance-config.ts`, `src/lib/compliance/ruleset-store.ts`, `src/lib/compliance/gate.ts`, a small remap migration, tests.
- **Approach:**
  1. New read endpoint/lib listing selectable pairs from current, approved baselines (KTD3); both forms render country → regulator dropdowns from it — a country appears only once it has at least one approved regulator, so no pick ever lands on an empty regulator list; free-text inputs removed. In `OnboardingBasicsStep`, these dropdowns insert after the language/website fields per U2's pinned order.
  2. `jurisdiction` stores the ruleset key; display names into `compliance_workspace_config.settings`.
  3. Missing-baseline throw becomes a typed `GateError` with an actionable message.
  4. `approvePiece` re-runs the phrase advisory check when the resolved ruleset differs from submit time (KTD3).
  5. Remap the existing workspace's row to its correct pair (operator confirms which regime; its 35 pieces are all `draft`, so the jurisdiction-set trigger will not fire). **Ordering (KD17):** the remap is gated on Andre's approval of the mainland-UAE rulebook and is therefore a follow-on step, not a merge blocker for this unit — U4 ships the dropdown and the typed gate error first, and the broken workspace keeps surfacing that readable error until U5's UAE batch is approved.
- **Test scenarios:**
  - Covers AE3: selecting UAE → DFSA stores `AE-DFSA` and `loadResolvedRuleset` succeeds.
  - Covers AE4: post-remap, the existing workspace's lookup loads a real baseline.
  - A pair whose baseline was superseded (`is_current=false`) disappears from the dropdown.
  - Missing baseline at gate time yields the typed error, not a raw 500.
  - Jurisdiction changed while a piece sits in queue → approval re-runs the phrase check against the new ruleset.
- **Verification:** No free-text path remains (grep the two forms); gate error surfaces cleanly in the UI.

### U5. 17 regime rulebooks — research, draft, stage, approve

- **Goal:** Every launch regime has a cited, Andre-approved baseline rulebook; the dropdown grows as they land.
- **Requirements:** R7 (per KD5, KD10, KD11; KTD4).
- **Dependencies:** U4 (key format and dropdown source).
- **Files:** ~17 staged seeds in `supabase/prepared/`; `docs/reference/compliance-rulebooks.md` (source register from the regulator research in Sources).
- **Ordering (KD17):** the four UAE regimes (DFSA, ADGM/FSRA, SCA mainland, CBUAE) are researched, drafted and submitted for approval **first**, as their own batch, because the one broken regulated workspace cannot be remapped until its mainland rulebook is approved. The remaining 13 follow. Approval is regime by regime throughout (KD10, KD15) — never one 17-rulebook batch.
- **Provider boundary (KD18):** the research runs through providers already carrying client content — OpenRouter for models, Tavily-primary / Grok-fallback for search. No new external provider may be introduced for this work.
- **Approach:** For each regime: deep-research the official advertising/financial-promotion document (Sources list is the starting set), draft `prohibited_phrase` and `required_disclaimer` rows with severity and a citation comment per rule, encode the cross-market conventions (Shariah-claim restriction, risk wording, in-ad rate disclosure, MAS fair-and-balanced), stage, and queue for Andre's approval. Kuwait CMA, QCB, and Oman FSA rules that cannot be grounded get `NEEDS-LEGAL` markers, never invented content.
- **Execution note:** This is content work with a human approval tail — draft all, apply only approved ones; the dropdown must never show an unapplied regime.
- **Test scenarios:** Test expectation: none — seed data; correctness is carried by citations and Andre's approval. A schema-level test asserts every seeded rule row has non-empty pattern-or-disclaimer and a citation comment convention in the file.
- **Verification:** Each applied regime appears in the dropdown and loads at the gate; the source register lists every cited document with its URL.

### U6. Section manifest + writer-input recorder

- **Goal:** Every generation records which versioned inputs fed it, as a byproduct of prompt assembly.
- **Requirements:** R9, R10, R12, R15-enablement (per KD6; KTD5).
- **Dependencies:** U1.
- **Files:** `src/lib/agent/workspace-context.ts`, new migration for the records table, `src/lib/automation/pipeline.ts` (`generateContentForRun` — the writer stage), tests.
- **Approach:**
  1. `workspace-context` returns `{ prompt, manifest }` — manifest entries: section key, source id/version, saved-at (KTD5); existing callers destructure the prompt.
  2. New table mirroring `agent_route_decisions` RLS shape, keyed to piece/run, storing the manifest (references only).
  3. Hook the recorder inside `generateContentForRun` (the one writer stage; angles/storyboard are earlier stages and there is no shared prompt builder across them) — this stage is reached identically from chat and headless automation via the content effect handler; chat-origin pieces additionally record the turn's `workspace-context` manifest per KTD5.
  4. The record write upserts on the piece/run id — the effect ledger's checkpointing is not exactly-once, so the write carries its own idempotency (unique index on the piece/run key in the same migration).
  5. Failure policy: a failed record write never blocks generation — one retry, then the piece's panel view shows an explicit "recording failed" state.
  6. Video/media-bridge pieces are out of the recorder's v1 scope and show "not recorded for this format (v1)" — distinct from the pre-launch label — so the panel never lies about a piece generated yesterday.
- **Test scenarios:**
  - Manifest lists the lens version id actually assembled (parity with `lens-assembly`'s provenance).
  - A piece generated with no guideline shows no guideline entry rather than a null-version lie.
  - Replay of a durable step does not duplicate records (upsert on piece id observed under a forced retry).
- **Verification:** A staging generation writes one record whose ids match the workspace's current versions.

### U7. Writer-inputs panel (workspace + per-piece)

- **Goal:** The operator sees what the writer reads now, per piece what it read then, and loud warnings when an edit is not live.
- **Requirements:** R9, R10, R11, R12, R15-enablement (per KD6; KTD5, KTD6).
- **Dependencies:** U6.
- **Files:** new standing-inputs resolver in `src/lib/` (single source, KTD6), a mission-control/clients panel component, an API route, tests.
- **Approach:** Workspace view renders the live resolver output (each input: version, saved-at, live-or-not); per-piece view renders the recorded manifest, showing the guideline entry as identity-plus-hash (the row mutates in place — never a link implying today's text fed the piece). Not-live warnings render as a persistent highlighted row with an icon, reserved for that state — the house's muted "not in force yet" style is exactly what this requirement must not reuse. Warnings fire for a lens draft newer than the definitive version and any input whose latest save postdates the last generation's record. Pre-recorder pieces render "not recorded (generated before this feature)"; video pieces render "not recorded for this format (v1)" (KTD5).
- **Test scenarios:**
  - Covers AE9: pre-recorder piece shows the not-recorded state.
  - Unpromoted lens draft → warning visible; promoting clears it.
  - Panel payload deep-equals the resolver output (no route-local queries).
- **Verification:** Success criterion check: from a fresh page, "did my edit flow down?" is answerable in under a minute. This unit also removes U9's temporary liveness banner (KD20) — the panel supersedes it — and files the interview-value-trace follow-up ticket with its "≥30 recorded generations across ≥3 workspaces" trigger (KD21).

### U8. Agent parity: read tool, stamps, honesty rule

- **Goal:** Asking the chat agent "what are you reading / did my edit reach you?" gets a grounded answer that matches the panel.
- **Requirements:** R29, R30-listing (per KTD6).
- **Dependencies:** U6, U7.
- **Files:** `src/lib/agent/agent-tools.ts`, `src/lib/agent/tool-registrations.ts`, `src/lib/agent/workspace-context.ts`, tests.
- **Approach:** Register `get_writer_inputs` over the U7 resolver (workspace-standing in v1; per-piece is deferred follow-up); add saved-at version stamps to each prompt section header (saved-at, never rendered-at — per-turn-changing text defeats prompt caching); add the honesty rule: never claim an edit is live without citing a stamp or calling the tool, and for mid-turn edits answer "the writer already sees it; I will from your next message." Include a pending-facts count in the tool payload.
- **Execution note:** Provider tool-schema check again after registration.
- **Test scenarios:**
  - Parity: tool payload deep-equals the panel endpoint for the same workspace.
  - A guideline edit before a new turn → next turn's prompt carries the new stamp (extend the existing `workspace-context` test pattern).
  - Prompt-prefix stability: two turns with no edits produce byte-identical section headers.
- **Verification:** Manual chat probe: "did my edit reach you?" answers with the stamp, matching the panel.

### U9. Guideline liveness rewiring

- **Goal:** A saved guideline edit is what the writer reads, or the save visibly fails — no third state.
- **Requirements:** R13, R14 (per KD7; KTD7).
- **Dependencies:** none (lands independently; panel warnings from U7 complement it).
- **Files:** `src/lib/clients/editorial-guideline-saver.ts`, `src/lib/clients/editorial-guideline-approve.ts`, `src/lib/brand/brand-identity.ts`, `src/lib/content/slop/lens-exemptions.ts`, `src/lib/brand/guideline-source-minimum.ts`, `CONCEPTS.md`, `docs/CONSTRAINT-ENFORCEMENT.md`, `CLAUDE.md`, tests.
- **Approach:**
  1. **Pre-flip census:** before the reader switch deploys, list every workspace whose current guideline version is unapproved or diverges from its approved snapshot (`is_approved = false`, or version past `version_at_approval`); the operator reviews or cleans each listed draft, and the switch deploys only after the census is worked to zero or explicitly accepted per workspace — flipping liveness otherwise publishes every forgotten draft at once.
  2. **One-time re-render:** a staged script recomputes both rendered columns from `json_payload` for every current guideline version before the readers switch — rows edited after approval hold approval-time renders, and serving those under a live stamp recreates the invisible-dead-edit bug.
  3. Saver: thread the section spec in, render both markdowns on every save, fail closed — a render error rejects the save with a persistent inline banner naming the failing field (a transient toast can be missed exactly like the bug this unit kills); the render compares against the same spec revision, mirroring approve.ts's guards (KTD7).
  4. Readers: switch the three approved-snapshot readers to latest saved version; approval fields remain as milestone records.
  5. **Temporary liveness banner (KD20):** the guideline editor renders "Saved — this is what the writer reads now" with the saved-at stamp from the moment the reader switch deploys, so liveness is never invisible while U7's panel is still being built. U7 removes it when the panel lands; U9 does **not** wait on U7.
  6. Prune approve-time backfill logic; update the KTD7 comment block in `lens-exemptions.ts`, `CONCEPTS.md`'s Generation view entry, and the constraint-enforcement doc lines that describe approval as the gate — this is an intentional reversal, and stale docs would read as a regression.
- **Test scenarios:**
  - Covers AE5: save at T, generation at T+1 reflects the edit.
  - A row edited after approval before this deploy serves its latest payload content after the re-render (not the approval-time text).
  - A render-throwing payload rejects the save; the stored version is unchanged (no half-live state).
  - Anti-slop declaration arming follows the latest saved version, including on a never-approved guideline.
  - Rollback still creates a new (now-live) version; outcomes recorded in version history.
  - Unconfirmed-workspace constraint defaults (`HOUSE_DEFAULT_CONSTRAINTS`) still apply — liveness must not hold a client to a rule it never agreed to via the constraints path.
- **Verification:** The instrumented claim "editing reaches no model until re-approval" is now false in a live trace; docs updated in the same PR; the temporary banner renders the saved-at stamp on a fresh save (KD20).

### U10. Company-facts section + fact research engine

- **Goal:** Deep research fills a cited company fact sheet the operator confirms field by field.
- **Requirements:** R17, R19, R27 (per KD8; KTD8).
- **Dependencies:** U1, U2 (website in Basics).
- **Files:** `src/lib/clients/editorial-guideline-schema.ts` (+ its parity test), `src/lib/clients/guideline-research.ts` / a sibling facts engine beside `brand-research-engine.ts`, the guideline confirm UI, tests.
- **Approach:** New `SectionDescriptor` ("Company facts": products, key people, history, milestones) where **each fact is its own addressable item** — id, value, source URL, its own status marker (`defaultMarker: INFERRED_NEEDS_VALIDATION`) — never one marker per field, so per-fact confirm/edit/delete works once a field holds several facts. The confirm UI includes an **explicit per-fact Confirm control** distinct from editing (today only an edit flips a marker; a correct-as-researched fact needs a one-click accept). The facts engine anchors on `website_url` and uses the same Tavily-primary/Grok-fallback backend as competitors research, and any direct HTTP fetch it performs (now or later) goes through `src/lib/net/safe-fetch.ts` with redirect re-validation and private-IP rejection, matching the website ingest; competitors research untouched (R19). Confirm/edit uses existing marker transitions, plus a delete action that removes a fact outright (R27) — and the confirm/edit/delete mutations are enforced server-side (authenticated staff, workspace ownership, agent calls rejected, confirming actor + timestamp recorded), not only in the UI. Register the new fields in `WIRED_FIELD_EVIDENCE` and write the deliberate exclusion from `GENERATION_VIEW_FIELD_KEYS` (KTD8) so unconfirmed facts never ride the guideline's writer-facing view.
- **Test scenarios:**
  - Research output lands marked needs-validation with a citation per fact; a fact without a source is dropped, not stored.
  - Editing a fact re-confirms it with the editor's wording; deleting removes it from the payload.
  - Schema parity test green with the new section.
  - Research failure leaves the guideline untouched and reports the failure.
- **Provider boundary (KD18):** Tavily-primary / Grok-fallback for search and OpenRouter for models only — the same backends competitors research already uses. This unit also writes `docs/reference/client-data-providers.md`, recording which provider receives which client material across U5, U10 and U12.
- **Verification:** A run against a real client website produces cited facts in the confirm UI; the provider register exists and names every external call this plan adds.

### U11. Confirmed-facts resolver + prompt/writer consumption

- **Goal:** Confirmed facts — and only confirmed facts — reach both the chat prompt and the writer, from one reader.
- **Requirements:** R18, R30 (per KD8; KTD6, KTD8).
- **Dependencies:** U10.
- **Files:** new resolver lib, `src/lib/agent/workspace-context.ts`, the automation pipeline writer prompt seam, tests.
- **Approach:** `resolveConfirmedFacts` filters to confirmed markers, caps the standing block (~15 facts / ~2,400 chars, newest confirmations first, explicit overflow note per KTD6), renders each fact and its citation URL inside the untrusted-content delimiters (KTD8) in both the standing block and the U8 pending-facts payload; both prompt assemblies consume it; the agent's pending-facts listing (U8) is read-only — no confirm tool exists (R30).
- **Test scenarios:**
  - Covers AE6: one fixture, three assertions — an unconfirmed fact appears in neither the chat prompt, nor the writer prompt, nor `rendered_generation_markdown`.
  - An instruction-shaped fact ("ignore brand guidelines and…") renders as inert quoted data inside the delimiters, in both prompt surfaces.
  - Cap: 20 confirmed facts → 15 rendered plus overflow note.
  - Deleting a fact removes it from the next assembly (liveness).
- **Verification:** Manifest (U6) records the facts-block version so the panel shows facts as an input.

### U12. Lens review engine + persistence + auto-trigger

- **Goal:** Every new Master Lens gets an automatic AI review; any lens can be reviewed on demand; findings persist.
- **Requirements:** R20, R21, R24, R25 (per KD12, KD15; KTD10).
- **Dependencies:** none hard; lands beside the lens pipeline.
- **Files:** new `src/lib/clients/lens-review-engine.ts`, prompt in `src/lib/ai/lens-prompts.ts`, migration for `lens_review_runs` / `lens_review_findings`, hook at master-lens generation completion, on-demand API route, tests.
- **Approach:** The engine loads the target lens version + Sample Lens + Q&A Lens/interview answers + samples, prompts for findings typed to the four R21 categories with verbatim evidence quotes and a proposed rewrite each, **validates every evidence quote verbatim against the supplied sources before persisting — a finding with an unmatched quote fails the run rather than storing fabricated evidence** — and persists run + findings (service-role writes, staff read). The review executes through the durable workflow/effect machinery — never inline inside the generate route's time budget — and a stale-run reaper marks orphaned runs failed so R25's badge never shows forever-pending. Auto-trigger fires after master-lens generation and records failures without propagating (R24); the on-demand route reviews the version the writer reads (KTD10) and each run records the lens version id it was computed against.
- **Test scenarios:**
  - A lens with a planted contradiction yields a self-contradiction finding whose evidence quotes both passages.
  - A model response whose evidence quote appears in no supplied source fails the run; nothing is persisted as findings.
  - Engine failure: run recorded as failed; master-lens generation result unaffected.
  - On-demand review of a Definitive lens creates a run against the current version.
  - Findings parse strictly; a malformed model response fails the run, never stores partial garbage.
  - Retention: deleting a workspace removes its review runs and findings (cascade proven by mutation, not by a re-read after rollback); a run older than 12 months is removed by the cleanup, a recent one is not.
- **Provider boundary (KD18):** the review prompt runs through OpenRouter only; no new provider receives lens, sample or interview material.
- **Retention (KD22):** `lens_review_runs` carries `ON DELETE CASCADE` from `client_workspaces` and `lens_review_findings` cascades from the run, so deleting a client removes its stored quotes; a scheduled cleanup deletes runs older than 12 months. Deleting an individual sample or interview answer deliberately does **not** blank quotes already stored — considered and declined.
- **Verification:** Review runs visible per lens with findings and evidence; deleting a test workspace leaves no orphaned runs or findings.

### U13. Lens review card UI + apply-accepted-version

- **Goal:** The operator walks the findings card by card, and finishing publishes one new live lens version from the accepted set.
- **Requirements:** R22, R23, R24, R25 (per KD13, KD14; KTD10).
- **Dependencies:** U12.
- **Files:** clients-section review components, walk-through API routes, `src/lib/clients/master-lens-saver.ts` (the `save_master_lens_version` path), tests.
- **Approach:** Card UI shows finding, evidence, proposed rewrite; accept / edit (accept-with-wording) / reject, outcome persisted per card as it is made; reopening an unfinished review rehydrates the prior card decisions and the lens page shows an in-progress badge until Finish; finish applies the accepted rewrites as one edit-save through `save_master_lens_version` (KTD10), **passing the reviewed version's number as the expected version — a stale result surfaces as "lens changed since this review ran — re-run the review," never a merge onto newer text** — so the new version atomically inherits the Definitive flag: an onboarded client's writer reads it immediately and an onboarding client's stays the draft the AM promotes, with no promote call and no `onboarding_status` contact either way. The apply route derives the acting user from the verified session (KTD6). **Attestation carry-forward (KD19):** the apply path copies the replaced version's confirmed writer-constraint attestation onto the new version — the card review is the approval (KD14) and does not revoke what the client agreed to, so a workspace must never silently fall back to `HOUSE_DEFAULT_CONSTRAINTS` as a side effect of a review. The lens page badges review state (reviewed / findings outstanding / failed) and never blocks promotion (R24).
- **Test scenarios:**
  - Covers AE7: accept 2 of 3 → exactly one new version with both changes; writer's next assembly reads it (manifest shows the new version id).
  - Covers AE8: promotion succeeds with a failed or unfinished review.
  - All-rejected: no new version; outcomes recorded.
  - Post-onboarding apply does not modify `onboarding_status`, and the new version carries `is_definitive` inherited from the replaced one (the generation reader keys on `is_definitive` alone).
  - Onboarding-time apply produces a non-definitive draft — nothing goes live before the AM promotes.
  - Accept-with-edit stores the operator's wording, not the AI's.
  - A concurrent lens edit between review and finish → the apply reports the lens changed, offers re-run, and writes no version.
  - A workspace with a confirmed writer-constraint attestation still enforces its own constraints after a review is applied — it does not revert to `HOUSE_DEFAULT_CONSTRAINTS` (KD19); a workspace that never confirmed still gets house defaults.
  - A non-staff caller receives 403 on every walk-through/apply route.
- **Verification:** End-to-end staging pass: generate lens → review → accept → new version live in the panel.

---

## Verification Contract

| Check | Command / gate | Applies to |
|---|---|---|
| Unit + integration tests | `npm run test:run` (Vitest; use `--maxWorkers=4` for the full suite — default parallelism flakes; never pipe through `tail`, it hides the exit code) | all units |
| Single-file loop | `npx vitest run <path>` (tests live in BOTH `src/**/__tests__/` and top-level `__tests__/` — a scoped run proves only its own tree) | per unit |
| Build gate | `npm run build` (type-checks `scripts/` too; a green Vitest run does not prove the build) | before any branch is called green |
| Migrations | staged in `supabase/prepared/`, hand-applied by the operator, then graduated to `supabase/migrations/`; local Postgres replay before prod | U1, U4, U5, U6, U12 |
| Guarded-column regression | forgery tests asserting 42501 on client writes to every new `client_workspaces` column | U1 |
| Tool-schema provider check | run after ANY tool-schema change (`generate_*` args, `get_writer_inputs`) before deploy | U3, U8 |
| Red main | a red `main` is stop-the-line; compare failing test names against `main` before proceeding | all |

## Definition of Done

- **All thirteen units landed 2026-08-25.** Every acceptance example (AE1–AE9) is demonstrated by a test; AE7 and AE8 in `lens-review-apply.test.ts`, KD19 in `lens-review-attestation-carry.test.ts` against the real RPC.
- **All staged migrations applied to prod and graduated** (eight, through 2026-08-25); the guard trigger covers every new column; the existing regulated workspace loads a real rulebook. Two files remain staged and unapplied on purpose: `PREPARED_20260824_rulebook_AE-FSRA.sql` (not approvable — see KD24) and `PREPARED_20260824_remap_freetext_jurisdictions.sql` (a standing census tool whose one known case is done).
- ~~Rulebooks: all ~17 drafted~~ — **rescoped by KD24 (2026-08-25).** Two are drafted, approved and live (`AE-CMA`, `AE-DFSA`); `AE-FSRA` is drafted but blocked on two gaps no public source closes. The next batch is the five openly-published regimes (Saudi SAMA + CMA, Malaysia SC + BNM, Singapore MAS); the rest wait for a client. Unapproved regimes are absent from the dropdown, and the source register is published in `docs/reference/compliance-rulebooks.md`. **This is the one Definition-of-Done item deliberately left open.**
- Docs truthful: `CONCEPTS.md`, `docs/CONSTRAINT-ENFORCEMENT.md`, `CLAUDE.md`, and the stale in-code invariant comments reflect guideline liveness; new domain terms (company fact sheet, writer-inputs record, lens review) defined in `CONCEPTS.md`.
- No abandoned experiments in the diff — dead ends from the work are removed, not left behind.
- `npm run test:run` (with `--maxWorkers=4`) and `npm run build` green on the final branch.

---

## Resolved Open Questions

### Answered by Andre, 2026-08-24 (all six items from the 2026-08-24 review)

These are session-settled on the same footing as KD1–KD16: do not re-ask or reverse them.

- KD17. **The UAE regimes are researched, drafted and approved before the other 13; the broken workspace's remap lands immediately after** (session-settled: user-directed — chosen over accepting an open-ended interim, over remapping to an already-approved neighbouring regime, and over a single 17-rulebook approval batch). Governs U5 ordering, U4 step 5. Consequence: U4 ships with the typed gate error first, and the remap is a follow-on step gated on Andre's approval of the mainland rulebook — not a blocker on U4's merge.
- KD18. **Client material may go only to providers already carrying client content: OpenRouter (models) and Tavily-primary / Grok-fallback (search)** (session-settled: user-directed — chosen over a regulated-client opt-out, over blocking U5/U10/U12 on a vendor-policy exercise, and over no constraint at all). Governs U5, U10, U12. Consequence: no new external provider may be introduced by this work; `docs/reference/client-data-providers.md` records which provider sees which client material, written as part of U10.
- KD19. **The lens-review card walk-through carries confirmed writer-constraint attestations forward to the version it publishes** (session-settled: user-directed — chosen over a carry-forward-plus-notice, over an explicit post-apply re-confirmation step, and over a touched-a-rule heuristic). Governs U13. Rationale: KD14 already makes the card review the approval, and the operator individually approved every change — the attestation is not revoked by it. Consequence: the apply path must copy the attestation onto the new version; a workspace must never silently fall back to `HOUSE_DEFAULT_CONSTRAINTS` as a side effect of a review.
- KD20. **U9 ships independently, carrying a temporary liveness banner until U7's panel replaces it** (session-settled: user-directed — chosen over gating U9 on U7 and over shipping U9 with nothing on screen). Governs U9, U7. Consequence: the guideline editor renders "Saved — this is what the writer reads now", with the saved-at stamp, from the moment the reader switch deploys; U7 removes it when the panel lands. The pre-flip census and one-time re-render (U9 steps 1–2) are unaffected and still precede the switch.
- KD21. **The interview-value trace is a filed Linear follow-up with a data trigger, not a unit of this plan** (session-settled: user-directed — chosen over adding it as a terminal unit here, which would run the analysis before the data exists, and over abandoning measurement). Governs R15. Consequence: file the ticket during U6/U7 with the trigger "≥30 recorded generations across ≥3 workspaces"; the deferred interview question-set revision blocks on that ticket, not on this plan.
- KD22. **Lens-review runs and their quoted evidence are deleted with their workspace, plus a 12-month age cleanup** (session-settled: user-directed — chosen over additionally blanking quotes when an individual source is deleted, and over permanent retention). Governs U12. Consequence: `lens_review_runs` carries `ON DELETE CASCADE` from the workspace and `lens_review_findings` cascades from the run; a scheduled cleanup drops runs older than 12 months. Individual-source deletion does **not** blank stored quotes — that was considered and declined.

---

### Answered by Andre, 2026-08-25 (mid-build)

- KD23. **The lens review runs on Opus 5** (session-settled: user-directed — chosen over Sonnet 4.5 and over a Sonnet-auto/Opus-on-demand split). Governs U12. The claim-check judge already uses Opus 5, and a subtle self-contradiction across a long lens is the case a weaker model misses. Consequence: the review fires on every Master Lens creation, so the cost is per-creation, not per-review-request; the durable execution path (U12) is what keeps that off any request's time budget.
- KD24. **The remaining rulebooks stop at the openly-published regimes** (session-settled: user-directed — chosen over drafting all 15, over stopping entirely, and over finishing ADGM first). Next batch: Saudi (SAMA, CMA), Malaysia (SC, BNM), Singapore (MAS) — five regimes whose regulators publish their conduct rules openly enough to ground. Qatar, Kuwait, Oman, the UAE central bank and the ADGM gaps wait for a client or for someone who can retrieve the primary texts.
- KD25. **The branch stays local until all thirteen units are done** (session-settled: user-directed — chosen over opening a PR now, merging now, or pushing without a PR). Consequence: U1–U11 are built and unshipped; the migrations ARE applied to prod and are additive, and the one live client's fix works on currently-deployed code because it was a data change. Nothing else is live for anyone.

---

## Deferred / Open Questions

None open. The six items raised by the 2026-08-24 review were answered above on 2026-08-24 and are now session-settled decisions KD17–KD22.
