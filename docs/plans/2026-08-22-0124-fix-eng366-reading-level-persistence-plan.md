---
title: Reading Level Persistence - Plan
type: fix
date: 2026-08-22
artifact_contract: ce-unified-plan/v1
artifact_readiness: superseded
product_contract_source: ce-plan-bootstrap
execution: code
---

# Reading Level Persistence - Plan

> ## ⛔ SUPERSEDED — this plan is not executable as written (2026-08-22)
>
> **Its own U1 falsified U2's premise.** Do not pick this up and run it.
>
> The reading-level preference **already persists** on Daman, in the client's **editorial
> guideline, §15 "Recurring operational rules"**: *"Do not use overly technical language or jargon.
> Where jargon is necessary, use one additional line to explain what it means, such that it makes
> sense to a beginner-level reader."*
>
> It reaches the article writer on **every** run. Traced end-to-end and string-verified, not
> inferred: approved guideline → `runs.brand_context_cache` → `brandContext` (`pipeline.ts:804`) →
> the free-form writer's user prompt (`:1365`). Note that `writer_diagnostics.guidelineChars` is
> **diagnostic only** and is not the delivery path — checking it alone proves the guideline was
> measured, not delivered.
>
> **So U2 (write the same rule into the lens's Tone & Style) is contra-indicated**, not merely
> unnecessary: it would create the duplicate representation this plan's own **KTD1 forbids**, beside
> a lens section that separately quotes the client saying the clinical register is *deliberate and a
> feature*. Dropped on Andre's decision, 2026-08-22. **The Definition of Done below therefore cannot
> be satisfied without doing something the plan itself rules out.**
>
> **Also wrong in this plan: KTD5's judge design.** "3 votes, order swapped" cannot split evenly
> across two orders, so one side is shown first twice out of three. Run as written it reported
> **treated 12 – control 0**; the judge actually answered "A" in **36 of 42 votes**. Rerun balanced
> (one vote per order, cross-order consistency required): 2 of 14 pairs decisive, no majority. See
> `docs/solutions/conventions/an-odd-vote-count-with-swapped-order-measures-position-not-preference.md`.
>
> ### What shipped, and where the rest went
>
> | Unit | Outcome |
> |---|---|
> | U1 reproduction | Done. Branch **(c)**; branch (b) explicitly **disproved** by this plan's own control. Evidence on ENG-366. |
> | U2 lens edit | **DROPPED** — premise falsified (above). |
> | U3 craft precedence | Shipped, PR #642. |
> | U4 runbook | Shipped, PR #642, with **"check §15 first" as Step 0** — skipping that check is what produced this ticket. |
>
> **The measurement U1 produced (corrected):** n=24 across 5 workspaces, both arms carrying operator
> direction, URLs stripped → +1.11% chars/word, +1.97% words ≥8ch, both under the 3% floor, stable
> at 0 flips on 13 leave-one-out drops. An explicit reading-level instruction reaching the writer
> produces **no measurable simplification**.
>
> **The real gap is obedience, not persistence → ENG-391.**
> Also filed: ENG-387, ENG-388, ENG-389, ENG-390 (fixed in #642).

## Goal Capsule

- **Objective:** A client's reading-level preference ("write it simply"), once set for a workspace, reaches the article writer on every subsequent run — no operator retypes it per session, and a piece explicitly requested as technical still comes out technical.
- **Means:** An instrumented three-step reproduction on Daman, then the preference persisted as approved-lens content through the existing edit flow, one explicit precedence sentence in the writer prompt, and a guarded playbook (KTD1–KTD6). Near-zero new plumbing by design.
- **Authority:** Linear ENG-366; the ticket's stated direction (persistence lives in the approved lens — never a parallel channel, per the one-shared-lens-assembly rule); this plan. Line references verified at `main` @ `7c0d7663`.
- **Stop conditions:** If any step would add a structured reading-level field or column beside the lens document, stop — that is the parallel channel the settled direction forbids. A discovered within-session regression (the instruction genuinely dropped from a run's stored intent or prompt post-ENG-343, proven by the control replay) does not stop the plan: it is filed as its own urgent regression ticket and the persistence work proceeds — the lens reaches the writer by its own path.

---

## Product Contract

### Summary

Run the ticket's three-step live test on Daman with channel snapshots and splitter-free readability measurement, then persist the preference as a default-phrased reading-level line in the lens's Tone & Style section (one staff edit; approval status is inherited), add one precedence sentence so a per-piece operator instruction beats the lens default by design rather than luck, and ship the guarded playbook that makes constraint re-confirmation and a size-budget check part of every such edit.

### Problem Frame

An operator's "write it simply" rides as free text in the `instructions` field of one `generate_full_pipeline` call. ENG-343 (shipped 2026-08-19) made that field exist at all — before it, the model invented the field and the schema silently destroyed the direction. Post-ENG-343, the direction reaches exactly one run's prompt and is stored on exactly one run's row; nothing replays it. The forgetting is structural even within a session: conversation history replays prose only, so turn 2 has already lost the structured instruction. Meanwhile, research found the persistence mechanism the ticket asks for already exists: the master lens is free-form markdown with a Tone & Style section, the writer receives the whole document verbatim on every run, and editing an already-Definitive lens inherits Definitive — one section edit, effective next run, no promotion round-trip. What is actually missing: a stated home and phrasing for the preference, a stated precedence against per-piece instructions, protection against two landmines the edit springs (constraint de-arming; size-budget overflow), and a way to measure that any of it worked.

### Requirements

**The preference and its precedence**

- R1. A workspace-level reading-level preference, once set, reaches the article writer on every subsequent run with no per-session retyping.
- R2. The preference lives as approved-lens content in the Tone & Style section, phrased as a default with observable proxies — never as an absolute rule, and never in §15 red lines.
- R3. A per-piece operator instruction wins over the lens's craft defaults by an explicit precedence statement in the writer prompt, not by prompt-order luck.

**Safety of the edit**

- R4. Setting or editing the preference must not silently de-arm the workspace's confirmed writing rules: constraint re-confirmation is a mandatory step of the flow, and its coverage is verified afterwards.
- R7. The addition is checked against the lens document size ceiling for the target workspace before the edit — an over-budget document silently erases the workspace's entire brand voice from generation.

**Evidence first and last**

- R5. The three-step reproduction runs on Daman before any change, with the four shadow persistence channels snapshotted around every step and splitter-free readability measurement; each outcome has a named branch, and a within-session regression stops the plan.
- R6. The change is verified against the literal lens text the writer consumed for a post-change run, plus a measured readability delta — never a re-derived lens assembly.

### Key Decisions

- **Persistence lives in the approved lens, not a parallel channel.** (session-settled: user-approved — the ticket's stated direction, chosen over a structured workspace setting: one shared lens assembly is the rule, and this repo already paid once for a duplicate representation of one fact.) Governs R1, R2.

### Scope Boundaries

**Deferred to Follow-Up Work**

- A repetition-notice surface (nobody today notices an operator asking "simpler" across N runs; detectable from `runs.metadata.format_intent`) — ENG-370-shaped, its own ticket.
- Letting the agent propose lens amendments from chat — currently hard-forbidden by the system prompt ("frozen from chat"); reversing that is its own product decision.
- The desk-habit distiller's treatment of craft directions (keep vs drop "write it simply") — decide from the evidence the reproduction records, not in advance.
- The client-visible-but-staff-only desk-habits panel defect, and the non-transactional lens save's stranding window — both filed as their own tickets, not absorbed here.
- A reusable readability scorer as repo tooling.

**Outside this fix**

- The editorial guideline (or §15) as the home — the schema's own split rules voice into the lens and operations into §15, and red lines are absolute, judged rules.
- Personal workspaces: no lens-editing surface exists for them at all; the persistence flow cannot differ there because it does not exist there.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **The preference is prose in the one lens document, written through the existing section-edit flow.** No structured column, no sibling field (a duplicate representation drifts the moment any writer misses it), no new write path: the Mission Control per-section edit inherits the Definitive flag (`src/lib/clients/master-lens-saver.ts:236`), so an edit to an approved lens is one save, effective at the next run's `prepareRun` pin. Instantiates the settled Key Decision; cites R1, R2.
- KTD2. **Destination and phrasing: Tone & Style, default-phrased, with observable proxies.** Follow the repo's own reading-level phrasing precedent (`src/lib/ai/lens-prompts.ts:30`): a numeric grade target plus observable proxies (short sentences, common words, named-jargon examples) plus the "first read" human test — and an explicit yield clause: applies unless a piece is requested as technical. Never §15 red lines, which render as "ABSOLUTE, NOT NEGOTIABLE" and enter the judged rule set. Cites R2.
- KTD3. **Craft precedence becomes design, not luck.** Length is today the only craft dimension with a stated precedence ("the operator's number, then the lens's, then nothing" — `src/lib/automation/pipeline.ts:1307-1333`); reading level gets the same treatment with one sentence in the operator-direction rendering: where per-piece operator direction conflicts with the lens's craft defaults, the operator direction wins for this piece. Cites R3.
- KTD4. **Every lens edit carries a mandatory constraint re-confirmation.** `saveMasterLens` carries forward only the article word band; every other confirmed writer column NULLs on the new version, silently dropping the workspace to house defaults and de-arming the ENG-317 length band, the ENG-326 structure checker, and the ENG-371 rule counter. The playbook makes re-confirmation a non-optional step, and the reproduction records `writer_constraints_confirmed_at` and confirmation coverage before and after. Cites R4.
- KTD5. **Measurement is splitter-free and triangulated.** No readability scorer exists in the repo, and words-per-sentence is broken on Daman specifically (superscript citations defeat the sentence splitter — ENG-377). The verdict instruments: mean characters per word and share of words ≥ 8 characters (both computed over `resolveArticleBody` output with superscript citation-marker glyph runs stripped first — splitter-immune, marker-clean after the strip; name which `countWords` tokenizer is used so the numbers reproduce), plus a 3-vote paired Sonnet judge ("which version reads easier for a non-specialist, A/B/neither", temperature 0, A/B order swapped across the votes). Verdict contract: both character instruments must move at least 3% relative in the same direction AND the judge must return a majority (not "neither"); any disagreement is a named outcome — inconclusive, escalate on the ticket before calling the change real. Words-per-sentence is recorded but labeled ENG-377-contaminated. Cites R5, R6.
- KTD6. **The reproduction snapshots the shadow channels and reads the one true corpus.** Four existing cross-session channels reach the agent's prompt (desk habits, learning rules, custom instructions, recent-output rejection feedback) but never the writer — any of them can make step 3 "pass" for the wrong reason, and the passive desk-habit distiller can trigger mid-repro (it naps every 4 user messages and "write it simply" sits exactly on its keep/drop line). Snapshot all four before step 1 and diff after every step. Verification recovers the writer's corpus by replaying the same deterministic assembly the pipeline ran: read the run's pinned `lens_version_id` and run `assembleLensText` over that immutable version row at the same commit — assembly is deterministic per version by design, so this is byte-for-byte the text the writer consumed. Never assemble from the *current* lens (a later edit moves it) and never hand-copy from the UI. Cites R5, R6.

### High-Level Technical Design

What persists where today — the map the fix builds on:

```mermaid
flowchart TB
  OP[Operator: write it simply] -->|instructions field, one call| FI[runs.metadata.format_intent — stored per run, never replayed]
  FI -->|OPERATOR DIRECTION block| WRITER[Article writer prompt]
  LENS[Approved lens — Tone & Style] -->|whole document, every run, via assembleLensText| WRITER
  GUIDE[Approved guideline snapshot] -->|pinned per run| WRITER
  OP -.->|desk habits, learning rules, custom instructions, rejection feedback| AGENT[Agent chat prompt only]
  AGENT -.->|only if the agent re-forwards into instructions — unenforced| FI
  LENS ===|THE FIX: one staff edit to Tone & Style, Definitive inherited| PERSIST[Preference survives every session]
```

Dashed paths never reach the writer directly — that is why the lens is the persistence home, and why the reproduction must snapshot those channels to attribute its own results.

---

## Implementation Units

### U1. Instrumented three-step reproduction on Daman

- **Goal:** Establish which half of the forgetting is real post-ENG-343, with evidence that can attribute its own results — and pick the branch.
- **Requirements:** R5 (KTD5, KTD6).
- **Dependencies:** none.
- **Files:** none (read-only investigation plus live generation on Daman; findings recorded on the Linear ticket).
- **Approach:**
  1. Snapshot before step 1 and after every step: `workspace_chat_preferences`, `workspace_learning_rules`, `agent_config.customInstructions`, recent outputs' rejection/regeneration feedback, `writer_constraints_confirmed_at` and confirmation coverage, and the current `lens_version_id`.
  2. Step 1: generate an article in a fresh session from an exact scripted request — record the verbatim prompt on the ticket; steps 2 and 3 and U2's paired re-runs reuse it literally. Record `runs.metadata.format_intent` (should be empty of reading-level text), the run and article ids, and the KTD5 baseline measurements. Note where the test pieces are visible and plan their cleanup — this is a live client workspace.
  3. Step 2 (same session): "make it simpler." Record whether the agent re-calls the pipeline with amended `instructions` (the run row stores it verbatim), and distinguish the two failure shapes: an article-id resolution failure (the schema tells the model to pass `article_id` only for a *different* article, and the turn-state rescue does not reach across turns — the most likely step-2 outcome) versus the instruction genuinely dropping from the stored intent or prompt. On an id failure, run the control: repeat the request supplying step 1's article id explicitly — branch (b) may only be declared on a run whose stored intent or prompt actually lost the instruction, never on a resolution failure.
  4. Step 3 (new session): same request. Expected: no carry — unless a shadow channel moved in the snapshots, which the diffs will show.
  5. Branches: (a) persistence-only confirmed → U2, U3, U4; (b) within-session instruction drop, proven by the control replay → file the regression as its own urgent ticket and proceed with U2–U4 (session-settled: user-directed — chosen over stop-all: the lens path does not depend on the instructions channel); (c) a shadow channel partially carries it → proceed with U2–U4 and record the interaction as evidence for the deferred distiller decision.
- **Execution note:** Step 2's most likely failure is the article-id gap, not instruction handling — misreading that as "the within-session half is broken" would wrongly stop the plan. Record which one happened.
- **Test scenarios:** Test expectation: none — investigation unit; its deliverable is the recorded evidence and branch decision on ENG-366.
- **Verification:** The Linear comment carries every snapshot, the per-run `format_intent` values, the baseline measurements, and the named branch.

### U2. The persistence edit, guarded, applied to Daman

- **Goal:** Daman's workspace carries the reading-level default in its lens, with the two landmines defused, and the change is proven to reach the writer.
- **Requirements:** R1, R2, R4, R6, R7 (KTD1, KTD2, KTD4, KTD6).
- **Dependencies:** U1 (branch a or c).
- **Files:** none written in `src/` (a lens content edit through the existing Mission Control flow — the budget check reads `src/lib/lens/lens-assembly.ts` for the cap); the playbook lands in U4.
- **Approach:**
  1. Budget check first (per R7): compute the *projected post-edit* serialized length — the current document with the proposed Tone & Style text in place — and abort unless it sits at or below `LENS_DOCUMENT_MAX_CHARS` (`src/lib/lens/lens-assembly.ts:91`) with at least a 500-character margin; record both numbers on the ticket. Compute the same for the largest live workspace so the playbook generalizes. An over-budget document throws in 4 of 6 consumers and silently erases the House Lens block in the other 2; the cap is derived (1.5× the longest live lens document), so it moves when its measurement constant refreshes.
  2. Edit Tone & Style per KTD2's phrasing (grade target + proxies + yield clause) through the Mission Control section edit; confirm the new version inherited Definitive.
  3. Re-confirm writer constraints (per KTD4) and verify: the confirmed-constraint set (the exact writer columns confirmed pre-edit) is unchanged, and `writer_constraints_confirmed_at` is non-null and *later* than the U1 snapshot — a fresh attestation, never the old timestamp.
  4. Verify one-corpus (per KTD6): re-run the *identical* scripted request from U1 step 1 in a fresh session, then a second run in that same session; for each, resolve the run's pinned `lens_version_id`, replay the assembly, and confirm the reading-level line is in the text the writer consumed; record each run's stored `format_intent`.
  5. Run the KTD5 measurements as a paired comparison — the U1 baseline body versus the post-change body from the same request — under the verdict contract.
  6. Falsification run (the Objective's other half): the same request plus an explicit per-piece instruction to write it technical for specialists; the piece must NOT move toward simpler versus the U1 baseline on the same instruments — behavioral proof of the yield clause and the U3 precedence.
- **Execution note:** This unit touches a live client's voice — do it with the U1 evidence in hand, and keep the before/after lens version ids in the ticket. Reverting means a fresh section edit restoring the prior text — no lens rollback affordance exists — and that edit re-springs both landmines: re-run the budget check and the constraint re-confirmation on the revert too.
- **Test scenarios:** Test expectation: none — content change on live data; its proof is the one-corpus capture and the measured delta, recorded on the ticket.
- **Verification:** Both post-change runs' replayed lens text contains the line; the paired KTD5 comparison meets the verdict contract; the falsification run does not move simpler; the confirmed-constraint set is unchanged with a newer timestamp; lens still Definitive; projected-size numbers recorded.

### U3. Craft-direction precedence in the writer prompt

- **Goal:** A piece requested as technical stays technical: per-piece operator direction explicitly beats the lens's craft defaults.
- **Requirements:** R3 (KTD3).
- **Dependencies:** U1 (branch a or c); independent of U2's content edit.
- **Files:** `src/lib/content/format-intent.ts` (the operator-direction rendering — covers the three block-rendering sites); `src/lib/automation/pipeline.ts` (the storyboard arm at ~:523 interpolates `storyboardIntent?.instructions` inline and never calls the block — it gets a parallel clause on its inline label); `__tests__/lib/content/format-intent.test.ts`.
- **Approach:** One sentence added to `operatorDirectionBlock`: where this direction conflicts with the lens's craft defaults (reading level, tone), this direction wins for this piece. The storyboard arm gets the same clause appended to its existing inline label, keeping the `storyboardIntent?.instructions` form so the counting test's regexes still match. Mirror the length-precedence pattern (`src/lib/automation/pipeline.ts:1307-1333`) in spirit — a stated rule at the point of conflict.
- **Patterns to follow:** `operatorDirectionBlock` (`src/lib/content/format-intent.ts:289-293`); the length precedence comment and structure.
- **Test scenarios:**
  - With `instructions` present: the rendered block contains the precedence sentence (a content assertion — the counting test's 4/4 site counts do NOT change and must stay green as-is).
  - The storyboard arm's inline label carries the parallel clause when storyboard instructions are present.
  - Without `instructions`: no precedence sentence renders anywhere.
  - The block still renders the operator's text verbatim after the addition.
- **Verification:** `npx vitest run __tests__/lib/content/format-intent.test.ts` green; full suite and build green.

### U4. The playbook

- **Goal:** The next staff member who persists a craft preference does it without springing either landmine, on any staff-managed workspace with an editable approved lens (personal workspaces have no lens-editing surface and are out of scope).
- **Requirements:** R2, R4, R7 (KTD1, KTD2, KTD4).
- **Dependencies:** U2 (the Daman execution is the playbook's worked example).
- **Files:** `docs/runbooks/persistent-craft-preferences.md` (new).
- **Approach:** Write the flow U2 executed as a short runbook: where the preference goes and its phrasing shape (KTD2), the budget check (R7), the one-edit-inherits-Definitive fact, the mandatory constraint re-confirmation (KTD4) by linking to the existing `docs/runbooks/writer-constraints-confirmation.md` for the procedure — the new document owns only the craft-preference-specific steps, the post-edit verification (Definitive still set — the save is a non-transactional three-write sequence with a known stranding window; one-corpus capture; measurement), and what NOT to do (no §15 red line, no structured field, no per-client hardcoding).
- **Test scenarios:** Test expectation: none — documentation unit; its check is the Ready-for-use read-through against the U2 execution.
- **Verification:** The runbook's steps reproduce U2's execution exactly; a reader can follow it without this plan open.

---

## Verification Contract

| Gate | Command | Proves |
|---|---|---|
| Prompt-block tests | `npx vitest run __tests__/lib/content/format-intent.test.ts` | Precedence sentence renders correctly at all pinned sites (R3) |
| Full suite | `npm run test:run` | No collateral damage |
| Build | `npm run build` | Type-checks tests; a red `main` is stop-the-line |
| Live evidence | U1/U2 records on ENG-366 | Repro branches named (R5); replayed lens text on both post-change runs (R1, R2, R6); paired delta under the verdict contract plus the falsification run (R3, R6); projected-size numbers (R7); constraint set unchanged with a newer timestamp (R4) |

## Definition of Done

- U1's evidence and branch are recorded on ENG-366; on branch (b) the regression ticket is filed and the persistence units still run.
- On branch (a)/(c): Daman's lens carries the default with constraints re-confirmed and budget checked; the precedence sentence ships with its tests; the runbook exists and matches the executed flow.
- The three side-defects research found (client-visible staff-only desk-habits panel; non-transactional lens save window; the mid-session "regenerate this piece simpler" path failing on article-id resolution) are filed as their own tickets, not silently absorbed or dropped.
- Suite and build green locally (GitHub Actions is billing-blocked; local runs are the merge gate); no stray experiments in the diff.

---

## System-Wide Impact

- **ENG-367 interplay, one caveat to carry:** a staff edit to an already-Definitive lens takes effect on new stories *immediately* (Definitive is inherited — no approval round-trip). ENG-367's shipped copy is guideline-scoped and unaffected, but its deferred Voice-section hint must say "immediately," never "after approval." The writer-reads-only-the-approved-lens wording holds: the edited version *is* the approved lens.
- **The de-arming trap is now a routine hazard:** ENG-366 makes lens edits a normal operator-request response, and every such edit NULLs the confirmed writer constraints. KTD4's mandatory re-confirmation is the guard; the WriterConstraintsCard in Mission Control is the visibility surface.
- **Ops evidence trail:** `runs.metadata -> format_intent -> instructions` is the stored, queryable record of per-run craft direction — the future repetition-notice surface (deferred) reads it.

## Sources & Research

- Ticket ENG-366; ENG-343 (#609/#610/#612 — why `instructions` reaches the writer at all; the field's own description names reading level).
- Repo research at `7c0d7663`: the instructions path (`src/lib/agent/tool-registrations.ts:110-112` → `src/lib/agent/effects/handlers/content.ts:663,733` → `src/lib/automation/orchestrator.ts:594` → `readFormatIntent` → four pipeline sites), no replay anywhere, text-only history replay (`src/lib/agent/durable/workflow-messages.ts:9-19`), lens shape and edit flow (`src/lib/clients/master-lens-parser.ts:31-38`, `master-lens-saver.ts:220-259`), the agent's "frozen from chat" prohibition (`src/lib/agent/workspace-context.ts:191`).
- `docs/solutions/conventions/a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md` — why any future agent-proposal trigger must be structural.
- `docs/solutions/conventions/a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md` — the lens budget throw and its six unevenly-guarded consumers (R7's origin).
- `docs/solutions/architecture-issues/writer-and-verifier-must-read-one-corpus.md` — KTD6's verification rule.
- `docs/solutions/ui-bugs/master-lens-definitive-flag-reads-stale-json-payload-not-column.md` — why no structured sibling field (KTD1).
- Phrasing precedent: `src/lib/ai/lens-prompts.ts:30`; the sentence-splitter defect that rules out words-per-sentence on Daman (ENG-377; `src/lib/content/slop/sentences.ts:69-96`).
