---
title: ENG-287 Attribution Investigation - Plan
type: chore
date: 2026-08-18
topic: eng287-attribution-investigation
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# ENG-287 Attribution Investigation - Plan

## Goal Capsule

- **Objective:** ENG-287's two open code questions have evidence-backed answers, and the ticket has a drafted re-scope ready for whichever way ENG-277's measurement lands — without building a fix on pre-fix evidence.
- **Means:** Read-only static code trace producing a dated analysis doc (KTD1); no product code changes.
- **Product authority:** Linear ENG-287, including its "Sequencing — read before starting" section; scope narrowed to investigation-only on 2026-08-18.
- **Stop conditions:** Any change to a file outside `docs/` is out of bounds — stop and report instead. Do not run paid model calls (including the objection probe) unless a question cannot be answered by reading code.
- **Open blockers:** None for this investigation. The eventual fix is blocked on ENG-277, which is outside this plan's scope.

---

## Product Contract

### Summary

Answer ENG-287's two "safe now" questions — is a footnote's attribution validated anywhere at write time, and could the publish gate's per-sentence outlet check run at the writer seam — in a written analysis, and draft the ticket's re-scope. Build nothing.

### Problem Frame

42% of the publish gate's objections on articles an editor would have published are wrong-outlet attributions: a claim credited to an outlet whose excerpt does not carry it. The writer now reads the right corpus (post-`7adf9f00`) yet the audited articles all predate that fix, so the ticket itself forbids building a validator until ENG-277 re-measures the refusal rate. What is safely knowable now is a code fact, not a measurement: whether any write-time attribution check exists at all.

### Requirements

- R1. The investigation answers, with code evidence: does anything validate at write time that an in-text citation marker names a source whose excerpt supports that sentence — traced from where the writer is told to emit markers to where the sources block is machine-appended?
- R2. The investigation answers: can the gate's per-sentence outlet check (the `considerSourceLabels` judgement) run at the writer seam, or is it inherently a whole-body judgement? A qualitative feasibility answer — where it would sit and what it would cost per article in model calls and latency — with no implementation.
- R3. Findings land in a dated doc under `docs/analysis/`, ending with a drafted re-scope for ENG-287: what the ticket becomes if ENG-277's rate falls, and what it becomes if it doesn't.
- R4. The report recommends who runs ENG-277 and when, noting its baseline is confounded if ENG-276's retrieval changes or any attribution fix land before it runs.
- R5. No product code changes, and no hand re-derivation of the objection list — if objection data is needed, re-run `scripts/eng278-objection-probe.ts`.

### Key Decisions

- KD1. **Investigation-only** (session-settled: user-directed — chosen over building the write-time validator now, and over folding the ENG-277 measurement into this session: the ticket gates the build on ENG-277's unrun measurement, and all audited evidence predates the `7adf9f00` fix). Governs R5.
- KD2. **The gate's strictness is not negotiable here.** `considerSourceLabels` and the wrong-outlet rule stay as-is; the current evidence is that the rule catches real defects. Ticket constraint, carried unchanged.

### Success Criteria

- Both questions have answers a re-scoped ticket can cite without re-tracing the code.
- The working tree shows zero diffs outside `docs/`.

### Scope Boundaries

- No writer-prompt changes, no gate changes, no new validation code.
- Do not touch `src/lib/ai/research-topic.ts` even for incidental cleanup — it is ENG-335/ENG-276 territory in the current parallel batch.
- Running ENG-277 itself is out: it spends real money judging live-workspace bodies, and its timing is an operator call (R4 delivers the recommendation).

### Dependencies / Assumptions

- Assumes `scripts/eng278-objection-probe.ts` still runs against production verdicts as designed (last touched 2026-08-13; not re-executed during this brainstorm). If it is run, it makes paid model calls and needs `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and an OpenRouter key in the environment.
- Linear access is not required: the Problem Frame and Requirements above restate ENG-287's substance, and KTD2 keeps the re-scope inside the analysis doc for the operator (Andre) to paste.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns the investigation slice of ENG-287, one of three tickets planned 2026-08-18 for parallel execution; the surrounding breakdown is the current understanding, not a committed roadmap.

- Can proceed independently of ENG-304 (different repo), ENG-316 (disjoint files), and in-flight ENG-334 — precisely because it changes no product code.
- Depends on ENG-277 (the post-fix refusal-rate re-measure) for any build decision; this plan only drafts that decision tree.
- Shares a measured metric with ENG-276: both an attribution fix and ENG-276's retrieval changes move the refusal rate ENG-277 measures — sequencing them is R4's deliverable. The 2026-08-09 baseline work already disproved ENG-276's thin-evidence and irrelevant-evidence causal chains (`docs/analysis/2026-08-09-eng275-live-workspace-refusal-rate.md`, `docs/analysis/2026-08-09-eng276-angle-dilution.md`); read both before drafting the re-scope.
- Still to decide, later and elsewhere: whether a write-time attribution check gets built at all.

### Sources

Verified 2026-08-18 (repo-relative):

- Writer's marker instruction and the machine-appended list: `src/lib/content/sources.ts:206` (`NO_MODEL_SOURCES_BLOCK_RULE`), `:258` (`formatSourceFootnote`), `:276` (`appendFootnoteToTextContent`); appended at `src/lib/automation/pipeline.ts:2118`; rule injected into writer prompts at `pipeline.ts:535`, `:1330`, `:1521`.
- The gate's check: `src/lib/ai/grounded-judge.ts:289` (`judgeGrounded`); `considerSourceLabels: true` set at `src/lib/content/claim-check.ts:364`.
- Probe script: `scripts/eng278-objection-probe.ts`.

---

## Planning Contract

Product Contract preservation: Product Contract unchanged.

### Key Technical Decisions

- KTD1. **Answer R1 by static trace, not by sampling generated articles.** The question is whether a check exists in code, so tracing from the three prompt-injection sites (`pipeline.ts:535`, `:1330`, `:1521`) through to the machine-appended sources block settles it with file:line evidence at zero model cost. Sampling live generations would spend money to answer a weaker version of the same question. Cites KD1's governed R5.
- KTD2. **The re-scope is drafted inside the analysis doc, not posted to Linear.** The executor session may lack Linear access; drafting the exact replacement ticket text (both branches: rate falls / rate holds) makes posting a one-paste operator action.

---

## Implementation Units

### U1. Trace the write-time footnote path

- **Goal:** A definitive, cited answer to R1 — does any code validate that a citation marker's target supports its sentence at write time?
- **Requirements:** R1.
- **Dependencies:** None.
- **Files:** read-only — `src/lib/content/sources.ts`, `src/lib/automation/pipeline.ts` (marker instruction injection at `:535`, `:1330`, `:1521`; footnote append at `:2118`), any validators they call.
- **Approach:** Follow the writer's output from generation to persistence: where in-text markers are (or aren't) parsed, whether anything maps marker n to a source and checks the excerpt, and what the append step assumes. Record each hop with file:line.
- **Test scenarios:** Test expectation: none — read-only investigation; the deliverable is U3's doc.
- **Verification:** The R1 answer names every hop from prompt to persisted body, each with a file:line citation; a reader can re-walk the trace without searching.

### U2. Assess the gate's check at the writer seam

- **Goal:** A qualitative feasibility answer to R2 — could the per-sentence outlet judgement run before publish instead of at the gate?
- **Requirements:** R2.
- **Dependencies:** U1 (its trace identifies the candidate seam).
- **Files:** read-only — `src/lib/ai/grounded-judge.ts` (`judgeGrounded` at `:289`), `src/lib/content/claim-check.ts` (`considerSourceLabels: true` at `:364`).
- **Approach:** Characterize what the check consumes (whole body vs sentence spans, the verified-set string, model + timeout budget per the judge's declared limits) and state where a writer-seam variant would sit, what it would add per article (calls, latency, cost shape), and what it could not catch that the gate does.
- **Test scenarios:** Test expectation: none — read-only investigation.
- **Verification:** The R2 answer states seam location, per-article cost shape, and the whole-body-vs-per-sentence verdict, each grounded in quoted code.

### U3. Write the analysis doc and the drafted re-scope

- **Goal:** The dated deliverable that closes this plan and arms the post-ENG-277 decision.
- **Requirements:** R3, R4, R5.
- **Dependencies:** U1, U2.
- **Files:** new `docs/analysis/<date>-eng287-attribution-investigation.md` (dated at write time).
- **Approach:**
  1. Sections: the R1 trace, the R2 feasibility verdict, then the drafted ENG-287 re-scope in both branches (KTD2) — what to build if ENG-277's refusal rate falls, what survives if it holds.
  2. Close with the R4 sequencing recommendation: run ENG-277 before ENG-276's retrieval changes or any attribution fix land, and read the two 2026-08-09 baseline analyses first (their disproof of ENG-276's causal chains changes what a falling rate would mean).
- **Test scenarios:** Test expectation: none — docs-only unit.
- **Verification:** Doc exists with all four parts; `git status --porcelain` shows changes only under `docs/`.

---

## Verification Contract

| Check | Command | Applies to | Done signal |
|---|---|---|---|
| Docs-only diff | `git status --porcelain` | U1-U3 | Every changed path starts with `docs/` |
| Citations resolve | spot-check each file:line named in the doc | U3 | Quoted code exists at the cited location |

No test suite run is required — the change set is documentation only. (If a full suite is run anyway from a worktree setup, the known repo-scan guard failure in the main checkout is environmental — see `docs/solutions/` on worktrees — and is not caused by this work.)

## Definition of Done

- U1-U3 complete; both Verification Contract checks pass.
- R1 and R2 each answered with file:line evidence; the re-scope drafted for both ENG-277 outcomes; the R4 sequencing recommendation present.
- Zero diffs outside `docs/`; no paid model calls were made, or the doc records why one was necessary.
