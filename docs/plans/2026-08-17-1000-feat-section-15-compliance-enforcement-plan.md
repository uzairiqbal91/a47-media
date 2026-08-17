---
title: Section 15 Compliance Enforcement - Plan
type: feat
date: 2026-08-17
topic: section-15-compliance-enforcement
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Section 15 Compliance Enforcement - Plan

## Goal Capsule

**Objective.** Every generated article is checked against the client's own §15 editorial guidance before it can be published, and a piece that breaks a strict rule is repaired once, then held back from publishing until a human clears it.

**Product authority.** Andre. All framing decisions below were settled with him on 2026-08-17.

**Open blockers.** None. The review's four blocking questions were answered on 2026-08-17 and are recorded as KTD14-KTD17.

**Accepted client-visible consequences.** Two, both for Daman Markets, both shipping on the deploy that carries R19: article length drops from ~1,570 to their stated 600-800 words, and the sentence cap drops from 25 to their stated 20 — the second rewrites the prose of every article, because `enforceConstraints` edits to whatever cap is confirmed.

**Authority.** The Product Contract governs product behavior. A Key Technical Decision governs implementation mechanism within the requirements it cites. A unit overrides neither. Where research contradicts a settled decision, the contradiction is recorded on the owning decision rather than resolved silently.

**Stop conditions.** Stop and ask rather than guess when a repair would have to change a cited figure, quotation, or named entity to satisfy a rule; when the verdict column's migration has not been hand-applied to production before the deploy that writes it; or when the observed block rate on any workspace exceeds one in three in the first week.

**Execution profile.** Sequential by dependency, in three landings. U1-U5 and U9 add the check, correct the mismatched limits, and enforce nothing at publish. U6-U8 turn the verdict into a publish block and carry the risk. U10 makes the result measurable.

U5 is in the first landing because U4 writes the column U5 creates. U8 is in the second because the block it protects ships there. U9 is in the first because it depends on nothing and delivers the only client-visible outcome.

**Product Contract preservation.** Restructured, no scope removed. R1-R19, A1-A3 and F1-F3 keep their IDs. Two corrections: AE6 named the wrong enforcer (sentence length is enforced by `enforceConstraints`, a model-backed rewrite, not by the deterministic checker) and now cites U2. KTD9 resolved R2's open fork toward building an article-length check rather than only naming the gap — that is scope growth during planning, recorded here rather than absorbed silently.

## Product Contract

### Summary

Extend the existing detect-only red-line judge into an enforcing §15 compliance check on article generation. Prose rules are judged; countable rules stay on the structural path that already handles them, and any countable rule that path does not cover is named rather than silently unenforced. A strict violation gets one repair attempt, then re-judging; a piece that still violates is saved and surfaced but blocked at the publish gate until a human clears it.

### Problem Frame

§15 is where a client writes the rules they care most about — what they always do, never do, and will not cross for traffic. All four fields already reach the writer. Only one of them, `red_lines`, is checked afterwards, and that check blocks nothing.

The one measurement available says instruction alone does not work. Across seven pieces on a workspace whose red line was a deliberately unmissable literal string, the writer honoured it four times. A prompt hoist was shipped on a length correlation drawn from the first three runs; the later runs inverted it. Prompting harder produced no demonstrated effect. `src/lib/content/writer-prompt-signals.ts` records the finding: the lever is a check on the finished output.

There is a second, quieter failure the same investigation surfaced. A client's §15 can state a rule the system is simultaneously configured to break, and the two countable limits fail in opposite directions. Daman Markets' §15 says sentences stay under 20 words; their confirmed constraint says 25, and `enforceConstraints` rewrites the prose to satisfy 25 — so the platform actively produces sentences the client's own guidance forbids. Their §15 also caps articles at 800 words; their setting targets 1,570, and nothing checks article length at all, because `writer_target_article_words` is a prompt target with no enforcement behind it. A compliance check pointed at §15 today would report violations on every Daman article: some for a limit the platform chose to exceed, others for a limit nothing has ever enforced.

The cost of getting the enforcement shape wrong is known precisely. On 2026-08-16 a strict persistence gate with no repair path refused every Daman generation for five days — the writer obeyed a §15 instruction and the gate destroyed the result for obeying. Nothing in this design may discard work.

### Key Decisions

- **Countable rules never reach the judge.** (session-settled: user-directed — chosen over judging all of §15: a language model counts words unreliably and expensively, and the structural path already does it.) Governs R1, R2, R6.
- **§15 proposes a client's countable limits; the operator confirms them.** (session-settled: user-directed — chosen over warn-on-mismatch: Daman's mismatch sat live and unnoticed, so a warning nobody reads is not a control.) Governs R4, R5.
- **One repair attempt, then flag — never discard.** (session-settled: user-directed — chosen over a hard block: the identical shape caused a five-day outage the day before this was scoped.) Governs R9, R10, R11.
- **Strictness lands at publish, not at save.** (session-settled: user-directed — chosen over flag-only: a red line can otherwise still reach a client's audience, and blocking the publish costs nobody their work.) Governs R12, R13.
- **A judge outage lets pieces publish.** (session-settled: user-directed — chosen over failing closed: a bad hour at the provider must not become an outage in every client's publishing, and this repo lost a judge for 17 days without noticing.) Governs R7, R14.
- **Live on every workspace from the first deploy.** (session-settled: user-directed — chosen over measure-first: safe here precisely because no verdict discards work.) Governs R17.
- **Existing mismatched limits are corrected with this build, not after it.** (session-settled: user-directed — chosen over telling the client first: their guideline is the rule, and leaving a known-wrong number live while enforcing the rest is the inconsistency this work exists to end.) Governs R19.
- **Two §15 categories are checked; two are not.** `red_lines` and `things_we_never_do` are prohibitions a judge can rule on cleanly; `things_we_always_do` and `recurring_operational_rules` mix judgement calls with structural guidance and would generate false failures, so this work does not evaluate them at all. (session-settled: user-directed — chosen over recording an advisory verdict on them: a false failure is as costly in a report as in a block.) Governs R3, R15.

### Actors

- A1. **The operator** — clears a blocked piece, and confirms a client's countable limits at guideline approval.
- A2. **The compliance judge** — rules on prose §15 rules against the body that ships.
- A3. **The publish gate** — the single shared chokepoint every publish surface already calls.

### Requirements

**Rule routing and authority**

- R1. Each §15 rule is enforced by exactly one mechanism: countable limits by the existing structural enforcement path, prose prohibitions by the judge.
- R2. A countable §15 limit that no existing mechanism enforces is named as unenforced rather than falling silently between the judge that ignores it and a checker that does not cover it. Article length is the known instance.
- R3. Only `red_lines` and `things_we_never_do` are checked. `things_we_always_do` and `recurring_operational_rules` reach the writer as guidance and are not evaluated afterwards.
- R4. Approving an editorial guideline pre-fills the operator's writer-constraint confirmation with the countable limits stated in that client's §15 text.
- R5. A confirmed countable limit that disagrees with the client's §15 text is surfaced to the operator at approval rather than resolved silently.

**The compliance check**

- R6. Every article-format generation is judged against the strict §15 rule set, on the same body that ships.
- R7. The check never ends a run; a failure to reach a verdict costs a record, never an article.
- R8. The verdict carries four outcomes that are never collapsed into pass or fail: `not_applicable`, `judge_failed`, `compliant`, `violated`. Only `compliant` and `violated` count toward a measured rate.
- R9. A `violated` verdict triggers one repair pass naming the broken rule, followed by re-judging.
- R10. A repair that alters a verified claim is rejected and the original body is kept, carrying its original verdict.
- R11. The piece is persisted whatever the verdict; no outcome of this check discards generated work.

**Publishing**

- R12. A piece whose final verdict is `violated` is refused by the publish gate on every publish surface.
- R13. The refusal is clearable only by a human, verified against the exact body that was judged, and recorded in the audit log before the publish proceeds.
- R14. A `judge_failed` or `not_applicable` verdict never blocks publishing.

**What the operator sees**

- R15. A strict violation is reported in the chat that produced the piece, quoting the client's own rule and stating whether the repair resolved it.
- R16. Violation counts are readable per rule across pieces and workspaces, so a rule that fires constantly is identifiable as a rule problem rather than an article problem.
- R20. A piece whose verdict refuses is visible as awaiting clearance in the content feed the pieces already live in, without opening the conversation that produced it.
- R21. A single §15 rule whose block rate crosses a threshold stops blocking and becomes a loud warning, names itself as muted on the counts surface, and is re-armed only by a human.
- R22. Only A47 staff may clear a §15 block.

**Rollout**

- R17. Enforcement is live on every workspace at first deploy; a workspace with no strict §15 rules resolves `not_applicable` and is unaffected.
- R18. The check applies to newly generated pieces only.
- R19. Countable limits already confirmed against a client's §15 are corrected to match that text as part of this work, including Daman Markets' article length. The change is announced to the affected client rather than shipped silently.

### Key Flows

- F1. **A piece breaks a strict rule.**
  - **Trigger:** an article finishes generation on a workspace with strict §15 rules.
  - **Actors:** A2, A1.
  - **Steps:** the judge rules on the shipping body → verdict is `violated` → one repair pass naming the broken rule → re-judge → the piece is saved with its final verdict → the chat names the rule and the outcome.
  - **Outcome:** the piece exists and is visible whichever way the re-judge went. Covers R6, R9, R10, R11, R15.

- F2. **Someone publishes a piece that still violates.**
  - **Trigger:** a publish is attempted on a piece whose final verdict is `violated`.
  - **Actors:** A3, A1.
  - **Steps:** the gate refuses and names the rule → the operator reviews → the operator clears it against that exact body → the clearance is recorded → the publish proceeds.
  - **Outcome:** no strict violation reaches an audience without a named human accepting it. Covers R12, R13.

- F3. **A client's numbers disagree with their own guidance.**
  - **Trigger:** an operator approves an editorial guideline whose §15 states a countable limit.
  - **Actors:** A1.
  - **Steps:** the limits stated in §15 pre-fill the confirmation → a disagreement with the currently confirmed value is shown → the operator confirms one value.
  - **Outcome:** one number governs, and it is the one a human chose while looking at what the client wrote. Covers R4, R5.

### Acceptance Examples

- AE1. **Covers R3.** Given a client whose `things_we_always_do` says "always close with a question" and whose article does not, when the check runs, then that field is never read, no verdict mentions it, and the piece publishes normally.
- AE2. **Covers R7, R14.** Given the judge times out, when the check runs, then the verdict is `judge_failed`, the piece is saved, and publishing is not blocked.
- AE3. **Covers R8.** Given a workspace that states no strict §15 rules, when the check runs, then the verdict is `not_applicable` and it is excluded from any compliance rate rather than counted as a pass.
- AE4. **Covers R10, R11.** Given a repair pass that fixes the violation but drops a cited figure, when the repair is validated, then the repair is rejected, the original body is saved, and the piece carries its `violated` verdict.
- AE5. **Covers R12, R13.** Given a piece whose final verdict is `violated`, when a publish is attempted, then it is refused; and when the operator clears it after the body has since changed, then the clearance is refused as issued for a different version.
- AE6. **Covers R1, R6.** Given a client who writes a countable limit ("sentences stay under 20 words") inside a strict §15 category, when the check runs, then that line is withheld from the judge prompt and the structural enforcement path (`enforceConstraints`) governs it.

### Success Criteria

- No piece is ever discarded by this check. A single occurrence is a defect, not a tuning problem.
- Blocked pieces fall below 10% per workspace by the third week of enforcement. A rate that stays higher indicates the rules are wrong rather than the articles.
- The per-rule breakdown identifies the highest-firing rule for any workspace without reading the database by hand.
- Typical added generation time stays near 90 seconds, and the failure path does not push a generation step past its server ceiling.
- The measured compliance rate is reported over `compliant + violated` only, never counting a skip or a judge failure as a pass.
- Daman Markets' next articles land inside their stated 600-800 words and 20-word sentence cap, and the client has been told about both changes and why.
- The share of generations ending `judge_failed` stays under 2% per workspace. Fail-open is only safe while the outage is rare and visible.

### Scope Boundaries

**Deferred for later**

- Carousels, audio, video scripts, social captions, and image captions. Articles first; widen once the rate is known.
- Retroactive checking of existing content outputs.
- Any automatic downgrade from blocking to warning when a workspace's block rate is high. Named and rejected for v1; revisit if the third-week rate says it is needed.

**Outside this work**

- The `References:` / `Bibliography:` gap in the untrusted-sources gate, found on 2026-08-16. It is a live hole in a different gate and carries its own decision about widening a check that blocks client work.
- §6's `max_sentence_length`, which is deliberately withheld from generation because it contradicts the lens constraints. This work does not revive it.

### Dependencies / Assumptions

- The four §15 fields already reach generation through `src/lib/clients/editorial-guideline-generation-view.ts`. Nothing extracts `things_we_never_do` for enforcement today; that extraction is new work.
- A per-piece verdict must be readable by the publish gate. `content_outputs` carries no column that can hold it today, so this work adds one, hand-applied to production before the deploy that writes it.
- The repair pass reuses the existing article-requirements repair and its claim-preservation guard rather than introducing a second repair mechanism.
- The human-clearance mechanism reuses the claim check's existing override contract, including its body-hash binding and its rule that the audit write must land or the publish is refused.
- Countable §15 limits are assumed to be machine-readable from the client's prose with operator confirmation as the safety net. A limit stated too vaguely to read simply does not pre-fill.
- The structural path is two mechanisms, not one: `validateArticleRequirements` checks opening-summary and paragraph limits deterministically, while sentence length is enforced by `enforceConstraints`, a model-backed rewrite. Article length has no enforcer at either end.
- The generated database types are stale against production — `content_class` exists in a migration and is selected in live code but is absent from the `content_outputs` row type. Regenerating types is part of adding a column here, not an assumption that they are already correct.

### Outstanding Questions

**Deferred to Planning**

- Where the per-rule breakdown renders. The product decision that it must exist is made (R16); the surface is open. Note that no UI reads any existing generation verdict today — `red_line_check`, the anti-slop record, and the writer diagnostics are all write-only — so this is new surface either way.
- Whether the strict rule set is judged in one call or split by category. One call is assumed for the time budget; per-rule attribution must survive whichever is chosen.
- How a rule that no writer can satisfy is retired. The operator can clear each piece, but a permanently unsatisfiable rule makes that a standing tax.
- Whether an article-length check is built here or the limit stays named-but-unenforced under R2. Building it is the only way a client's stated word cap is ever honoured; not building it keeps this work's surface smaller.

### Sources / Research

- `src/lib/content/red-line-check.ts` — the existing detect-only judge, its four-outcome contract, and its stated reason for blocking nothing until the error rate is known.
- `src/lib/content/writer-prompt-signals.ts` — the 4-of-7 compliance measurement and the disproved prompt hoist.
- `src/lib/automation/pipeline.ts` — the writer article seam: constraint enforcement, the anti-slop filter, the red-line check, and the article-requirements repair loop with its claim-preservation guard.
- `src/lib/content/article-requirements.ts` — the deterministic checker and the four violation codes it enforces today.
- `src/lib/clients/lens-writer-constraints.ts` — the confirmed writer constraints, and the rule that they apply only at complete confirmation coverage.
- `src/lib/social/verify-ownership.ts` — the shared publish gate and the surfaces that call it.
- `src/lib/content/claim-check-override.ts` — the human-override contract this work reuses.
- `supabase/migrations/20260724_add_content_output_class.sql` — the convention for adding a server-managed column to `content_outputs`.

---

## Planning Contract

Reviewed 2026-08-17 by six dispatched reviewers. Three P0s and eleven P1s were folded in below; four questions they raised need product answers and are listed under Open Questions, which is why readiness stays `requirements-only`.

### Key Technical Decisions

- KTD1. **The verdict gets its own column on `content_outputs`; it is never expressed as a `review_status` value.** `blockedByApprovalGate` clears unconditionally once a piece is `approved` or `published` (`src/lib/social/verify-ownership.ts:51-63`), so a verdict carried in that field would be erased by an unrelated approval. Governs R12, R14.
- KTD2. **The publish check is a pure synchronous read of the persisted verdict, not a second judge call.** It mirrors `sourcesGateReason` (`src/lib/content/publish-sources.ts:269-276`), not `checkClaims`. No judge runs at publish, so no publish surface gains latency. Governs R12.
- KTD3. **The repair guard is new, and it borrows less than first planned.** `readerFacingProseIsPreserved` requires exact equality of reader-facing prose (`src/lib/content/article-requirements.ts:233-236`), which a rule repair can never satisfy. `furnitureRegressions` is also only partly usable: its headings, list-items and emphasis arms flag exactly the movements a reword legitimately makes, and that comparator family already refused 23 of 26 real articles on a narrower perturbation. The new comparator preserves claims, figures, quotations, named entities, links and citation markers, and does not compare headings, list items, or emphasis. Governs R10.
- KTD4. **The rule set is judged in one call carrying two labelled categories.** Per-rule attribution comes from the judge naming the rule it matched. Governs R6, R16.
- KTD5. **`extractFirstJsonObject` stays, each category gets its own wrapped prompt slot, and the token cap is re-measured.** The judge avoids the shared `parseAIResponse` because its repair layer completes a truncated verdict into a fabricated violation. The second category enters through its own `wrapUserContent` slot with its own character budget, and its tag is registered in `STRIPPED_TAG_NAMES` — an unregistered tag lets client-authored text close the wrapper and steer the judge to an empty violations array, which now reads as permission to publish rather than merely a wrong record. Governs R8.
- KTD6. **Enforcement ships behind a two-switch flag that defaults ON.** The workspace list follows the constraint-enforcement pattern, but the enable flag follows `CLAIM_CHECK_ENABLED`, not `CONSTRAINT_ENFORCEMENT_ENABLED`. That distinction is stated in the constraint switch's own source: a switch guarding an EDIT defaults off, because silence should change nothing; a switch guarding a REFUSAL defaults on, because silence must still protect. An unset variable must not silently disable this gate. The flag gates the judge, the repair and the block together — gating only the block would leave a false-flagged article still being rewritten by a model with no operator lever. Governs R17.
- KTD7. **A judge outage lets the piece publish, diverging from the claim check at the same gate.** The claim check treats an unanswered judge as not overridable by anyone; §15 takes the opposite position. The divergence is deliberate and recorded rather than inherited. It is also narrower than it first reads: during a shared provider outage, `factual` pieces are still refused by the claim check, so the fail-open protects the non-factual subset. Operator-facing outage copy must not promise that publishing is unaffected. (session-settled: user-directed — chosen over failing closed: this repo lost a judge for 17 days without noticing.) Governs R7, R14.
- KTD8. **A verdict that was `violated` does not become "unjudged" when the body changes — it becomes `stale_after_violation`, which still refuses.** Collapsing it to null created a bypass strictly cheaper than the clearance path: edit one character, save, publish, with the violating sentence intact and no audit row. Null keeps its meaning of "never judged". Governs R12, R13.
- KTD9. **Article length is enforced deterministically, on its own repair path, never through the article-requirements repair arm.** Correcting the stored number alone is insufficient — run `3d522cf0` requested 700 words and produced roughly 1,100. But routing a length violation into `validateArticleRequirements` sends it to a repair that throws when prose changes, and a 1,100-to-800 cut cannot preserve prose: the piece would be discarded, which is the one thing this plan may not do. Length violations take U3's comparator and R11's save-always disposition. Governs R2, R19.
- KTD10. **The re-judge records both verdicts, and the pre-repair verdict is never overwritten.** Judge verdicts are not deterministic at temperature 0; a piece can flip on noise alone. Keeping both makes a noise flip visible instead of laundering it into a pass. The publish gate reads the final verdict. Governs R9, R16.
- KTD11. **A refused repair stores the refused candidate, not just a reason code.** Without the rejected text, "the judge is over-firing" and "the writer is genuinely violating" stay equally consistent with everything on disk. Governs R10, R16.
- KTD12. **The judge runs after the article-requirements repair, not before it.** The existing red-line seam sits at `src/lib/automation/pipeline.ts:1613`, and the article-requirements repair rewrites the same body at `:1671-1771`. Judging at the old seam produces a verdict describing text that never shipped — and because the clearance recomputes its hash over the shipping body, every clearance would return a version mismatch and no blocked piece could ever be unblocked. The judge moves to after that repair and before the canonical Sources append. Governs R6, R13.
- KTD13. **The judged-body hash is persisted beside the verdict, and the gate honours a verdict only when it still hash-matches the current body.** `content_outputs_update_own` grants the run's own publisher a direct UPDATE over PostgREST, so patching the two edit routes cannot bind a verdict to a body — the owner can swap the text and keep a `compliant` verdict. A stored hash makes the binding a data property rather than a promise about which routes were patched, and gives the clearance the "exact body that was judged" that R13 requires. Governs R12, R13.

- KTD14. **The two unchecked §15 fields are not read by this work at all.** They reach the writer as prompt guidance and stop there. (session-settled: user-directed — chosen over recording an advisory verdict: the false-failure rate that made them advisory does not improve by putting it in a report.) Governs R3.
- KTD15. **A refusing verdict surfaces in the content feed, not only in chat.** An unattended automation run has no conversation to announce into, so chat alone leaves a blocked piece invisible until someone attempts a publish — and makes the week-three block-rate criterion measure a queue nobody works. (session-settled: user-directed — chosen over chat-only: the feed is the surface the team already scans.) Governs R20.
- KTD16. **A rule that blocks too often mutes itself, loudly.** (session-settled: user-directed — chosen over fixing the rule with the client and over an operator-driven per-rule mute.) The named risk is that a genuinely important red line the writer genuinely violates often would mute itself, so muting is contained three ways: a muted rule downgrades to a recorded warning rather than going silent, it is reported as muted on the counts surface beside its block rate, and re-arming requires a human. Governs R21.
- KTD17. **Clearance is staff-only.** Overriding a client's stated red line is a liability decision, not a routine editorial one, and `resolveWorkspaceActor`'s existing staff predicate already expresses it. (session-settled: user-directed — chosen over any authorised workspace member: a client's own user waving through a violation of their own rule is the argument this gate exists to avoid.) Governs R22.

### High-Level Technical Design

Two seams change. Neither is new machinery; both extend a path that already runs.

```mermaid
flowchart TD
    subgraph GEN["Generation — the writer article seam"]
        A["enforceConstraints<br/>(countable rules, rewrites)"] --> B["anti-slop filter"]
        B --> B2["article-requirements<br/>validate + repair"]
        B2 --> C["§15 judge<br/>strict categories only"]
        C -->|compliant / not_applicable / judge_failed| G["persist verdict<br/>+ judged-body hash"]
        C -->|violated| D["one repair pass"]
        D --> E{"fidelity guard:<br/>claims, figures,<br/>entities intact?"}
        E -->|no| F["keep original body<br/>store refused candidate"]
        E -->|yes| H["re-judge"]
        F --> G
        H --> G
        G --> I["chat notice when strict rules broke"]
    end

    subgraph PUB["Publish — seven surfaces, one shared reader"]
        J["read verdict + hash"] --> J2{"hash matches<br/>current body?"}
        J2 -->|no| M
        J2 -->|yes| K{"violated or<br/>stale_after_violation?"}
        K -->|no| L["continue to existing gates"]
        K -->|yes| M["refuse 422<br/>name the rule"]
        M --> N["human clears against<br/>this exact body"]
        N --> L
    end

    G -.->|verdict on the row| J
```

The judge sits after the article-requirements repair (KTD12) so it reads the body that ships. The publish side never calls a model.

The verdict is also a lifecycle, and three units only make sense together when it is drawn.

```mermaid
stateDiagram-v2
    [*] --> Unjudged: created before this shipped
    Unjudged --> Compliant: judge ran, no violation
    Unjudged --> Violated: violation stands after repair
    Unjudged --> JudgeFailed: judge threw or timed out
    Unjudged --> NotApplicable: no strict rules stated

    Compliant --> Unjudged: body edited
    JudgeFailed --> Unjudged: body edited
    NotApplicable --> Unjudged: body edited
    Violated --> StaleAfterViolation: body edited

    Violated --> [*]: refused
    StaleAfterViolation --> [*]: refused
    Unjudged --> [*]: publishes only if<br/>created before the migration
    Compliant --> [*]: publishes
    JudgeFailed --> [*]: publishes
    NotApplicable --> [*]: publishes
```

Two states refuse, not one. `Unjudged` publishes only for rows that predate the migration; a post-migration null is a piece that should have been judged and was not, which is a defect rather than a legacy row. Clearance is a per-request acknowledgement on the publish attempt, not a stored state — nothing persists a `cleared` verdict.

### Assumptions

- The rendered guideline puts each §15 field on one `- **Label:** value` line, with embedded newlines as continuation lines, and `red_lines` renders last. A renderer change breaks the extractor, which resolves `not_applicable` and publishes — a silent loss of enforcement indistinguishable from a workspace with no strict rules. U1 pins the shape with a fixture.
- The client's countable limits are machine-readable from their §15 prose often enough to pre-fill a confirmation. A limit too vague to parse does not pre-fill; it never guesses.
- Clearance is per-request and stateless, exactly as the claim-check override is.

### System-Wide Impact

- **Publish is not one chokepoint, and its lists disagree.** Six routes call `blockedByApprovalGate`; a different, overlapping set calls the existing compliance chokepoint under `src/lib/compliance/`. `social/wordpress/publish` is in both. `content-feed/[id]/publish` calls the compliance chokepoint but not the approval gate. And `executePublishContent` in `src/lib/agent/agent-tools.ts` is a body-publish surface that sits outside `src/app/api` entirely, so the structural coverage test's route walk cannot see it — it is the one a new gate misses while its test stays green.
- **Gate-read selects are hand-written column lists behind a double cast.** `verify-ownership.ts` returns `rest as unknown as ContentOutputDetails`, so a verdict column absent from a select arrives as `undefined`, reads as null, and publishes — with no type error and no failing test. The codebase already carries this warning on `content_class`.
- **Generation time.** The agent generation path runs through `src/app/api/internal/agent-effects/route.ts`, which declares no `maxDuration` and inherits the platform default, and already carries a 240s article-requirements repair on the same seam.
- **The judge's cost scales with the client's prose**, not with our code.

### Risks & Dependencies

- **The false-flag rate is unmeasured on prose rules.** KTD6's switch is the mitigation and it now gates the judge and the repair as well as the block, so flipping it off stops the prose rewriting too — gating only the block would have left false-flagged articles being silently edited with no operator lever.
- **Turning enforcement off is an environment change, which on Vercel takes effect on redeploy.** An earlier draft of the Definition of Done claimed it needed no deploy. It needs no code change; that is the honest claim.
- **A repair can be refused for the right reason and the wrong reason.** KTD11's stored candidate is what makes the next such failure diagnosable rather than arguable.
- **Two migrations must be hand-applied to production before the deploy that uses them:** the verdict column and its hash, and the audit-log `field` CHECK extension. A clearance whose audit write fails refuses the publish, so a missing CHECK value turns every clearance into a 500.
- **Nothing may write `approved` without a human.** That rule is pinned by an existing test; the clearance path must not become a second way to satisfy the approval gate.

---

## Implementation Units

| U-ID | Unit | Key files | Depends on |
|---|---|---|---|
| U1 | Read the strict §15 categories, filtering countable lines | `src/lib/content/writer-prompt-signals.ts` | — |
| U2 | Widen the judge to two wrapped categories | `src/lib/content/red-line-check.ts`, `src/lib/ai/prompt-safety.ts` | U1 |
| U3 | The §15 fidelity comparator | `src/lib/content/guideline-repair-fidelity.ts` | — |
| U4 | Judge after repair, repair once, always save | `src/lib/automation/pipeline.ts` | U2, U3, U5 |
| U5 | Persist verdict, judged-body hash, and per-rule record | `supabase/migrations/`, `src/types/database.ts` | — |
| U6 | Block at publish on all seven surfaces | `src/lib/content/publish-guideline-gate.ts`, seven surfaces | U5 |
| U7 | Let a human clear the block | `src/lib/content/claim-check-override.ts`, `src/lib/agent/agent-tools.ts` | U6 |
| U8 | Stale-after-violation on body change | `src/app/api/content-feed/[id]/edit-text/route.ts` | U5, U6 |
| U9 | Article length on its own repair path; correct the numbers | `src/lib/content/article-requirements.ts` | U3 |
| U10 | Per-rule counts, judge-failure rate, operator disposition | a read surface under `src/app/api/` | U5, U7 |

### U1. Read the strict §15 categories, filtering countable lines

**Goal.** Extract `things_we_never_do` alongside `red_lines`, as two labelled rule sets, with countable lines withheld.

**Requirements.** R1, R2, R3. **Depends on:** none.

**Files.** `src/lib/content/writer-prompt-signals.ts`, `src/lib/content/__tests__/writer-prompt-signals.test.ts`.

**Approach.**
1. Generalise `extractRedLines` into a labelled extractor keyed on the rendered bullet label, keeping the continuation loop that stops at the next `- **` or `#`. Add the `Things we never do` pattern.
2. Return the two categories separately, so a violation can name which list it came from.
3. Split each category into judgeable lines and countable lines. A line stating a numeric limit on words, sentences, paragraphs or length is countable: it is withheld from the judge (R1) and returned as the R2 named-unenforced list. Daman's `things_we_never_do` contains three such lines, so the first workspace enforced is one where this fires.
4. Keep `extractRedLines` exported and behaviour-identical — the writer prompt hoist still calls it.

**Test scenarios.**
- Both fields present returns two categories, each carrying only its own text.
- One field present returns one category and null for the other.
- A multi-line `things_we_never_do` stops at the `recurring_operational_rules` bullet.
- Neither field present returns null for both, so the judge resolves `not_applicable`.
- A countable line inside `red_lines` ("Do not use sentences over 20 words") is withheld from the judged set and appears in the unenforced list.
- A prose line that merely mentions a number ("never cite more than one anonymous source without corroboration") is NOT withheld — the filter keys on a stated limit on length, not on the presence of a digit.
- Existing `extractRedLines` output is unchanged for every fixture covering it today.

**Verification.** Two categories round-trip from a real rendered guideline fixture, and no countable line reaches the judged set.

### U2. Widen the judge to two wrapped categories

**Goal.** The judge rules on both strict categories in one call, names the rule each violation matched, and cannot be steered by client-authored text.

**Requirements.** R6, R8, R16. **Depends on:** U1.

**Files.** `src/lib/content/red-line-check.ts`, `src/lib/ai/prompt-safety.ts`, `src/lib/content/__tests__/red-line-check.test.ts`.

**Approach.**
1. Take both categories, each in its own `wrapUserContent` slot with its own character budget, and register the new tag in `STRIPPED_TAG_NAMES` (KTD5).
2. Tag each violation with its category so counts can group by rule and by list.
3. Re-measure the token cap against the largest §15 block a client can plausibly write, then set it with headroom. Record the measured figure in the unit before implementing against it.
4. Do not introduce `parseAIResponse`. `extractFirstJsonObject` must keep returning null on an unterminated object.
5. `not_applicable` still writes a record.

**Test scenarios.**
- Both categories violated: the verdict names both, each tagged with its category.
- Only `things_we_never_do` violated: no red-line violation is invented.
- A response truncated mid-object yields `judge_failed`, never a fabricated violation. Use a captured model response, not one composed from the prompt.
- Valid JSON followed by an English postscript parses to the JSON.
- A violation whose rule field is missing or non-string yields `judge_failed`.
- Both categories empty yields `not_applicable` with a persisted record, excluded by `isMeasuredOutcome`.
- A category whose text contains a closing wrapper tag and injected instructions still yields a violation rather than a forged empty verdict.
- Covers AE6: a countable limit written inside a strict category never appears in the judge prompt.

**Verification.** The four outcomes stay uncollapsed, the denominator stays `compliant + violated`, and the prompt is injection-resistant at both category slots.

### U3. Build the §15 repair fidelity comparator

**Goal.** Decide whether a repaired body preserved what must not change, while allowing the wording to change.

**Requirements.** R10. **Depends on:** none.

**Files.** `src/lib/content/guideline-repair-fidelity.ts`, `src/lib/content/__tests__/guideline-repair-fidelity.test.ts`.

**Approach.**
1. Compare the claims, not the prose: numeric figures with units, quoted spans, cited source URLs, citation markers, and named entities.
2. Normalise both sides identically before comparing. The documented failure here is two arms normalising the same token differently.
3. Return the specific mismatch, not a boolean. U4 stores it.
4. Do NOT compare headings, list items, or emphasis (KTD3) — a reword legitimately moves all three, and the comparator family that checks them refused 23 of 26 real articles. Keep `hasUntrustedSourcesMarker` so a repair cannot mint a Sources block.

**Execution note.** Build this test-first. Its failure mode is silent in both directions, and every downstream unit trusts its verdict.

**Test scenarios.**
- A reword removing a prohibited phrase, changing no figure or entity: passes.
- A prohibited phrase living inside a heading, reworded: passes. Same for one inside a list item, and one inside bold text.
- A dropped cited figure: refused, and the mismatch names it.
- A changed figure value with the unit kept: refused.
- A swapped named entity: refused. This arm's absence was a P0 fail-open in the prior comparator.
- An altered quoted span: refused.
- An appended Sources block: refused.
- `$1.2bn` versus `$1.2 bn` compares equal, proving both arms normalise identically.

**Verification.** A real repaired Daman article passes, and each single-token corruption of it is refused with the corruption named.

### U4. Judge after the repair, repair once, and save whatever happens

**Goal.** Wire the check into the writer seam at the point where the body is final, repair a violation once, re-judge, and persist the piece and its verdict either way.

**Requirements.** R6, R7, R9, R10, R11, R15. **Depends on:** U2, U3, U5.

**Files.** `src/lib/automation/pipeline.ts`, `src/lib/agent/effects/handlers/content.ts`, `src/app/api/internal/agent-effects/route.ts`, `src/lib/automation/__tests__/pipeline-slop-filter.test.ts`, `__tests__/lib/automation/pipeline-freeform-guards.test.ts`.

**Approach.**
1. Place the judge AFTER the article-requirements validate/repair block and before the canonical Sources append (KTD12). The existing red-line seam is too early: the repair after it rewrites the same body.
2. On `violated`, run one repair naming the broken rules, validate with U3, then re-judge. Store both verdicts (KTD10) and, on refusal, the refused candidate (KTD11).
3. Persist the judged-body hash with the verdict (KTD13).
4. Never throw. The article-requirements repair arm fails the run on a bad repair; this one keeps the original body and carries the `violated` verdict forward.
5. Post the chat notice on a strict violation using the trusted task context `settleFailedPipelineRun` already uses. Best-effort; a lost notice never undoes a saved piece.
6. Declare a `maxDuration` on `src/app/api/internal/agent-effects/route.ts` and state the value. Size it from that route's own budget, not the automation cron's — the cron dispatches in seconds and the generation runs here. Give the worst-case seam sum explicitly: constraint enforcement + anti-slop + the 240s article-requirements repair + judge + §15 repair + re-judge.
7. Gate the judge, the repair and the block together on KTD6's flag.

**Test scenarios.**
- A piece whose article-requirements repair fires is judged on the repaired body, and the persisted hash matches the body the publish gate later reads.
- A violated piece whose repair passes fidelity and re-judges compliant: saved, both verdicts recorded, no block.
- A violated piece whose repair fails fidelity: original body saved, refused candidate stored, verdict stays `violated`.
- A violated piece whose repair passes fidelity but still re-judges violated: saved, blocked, chat notice names the rule.
- The judge throwing: piece saved, verdict `judge_failed`, generation completes.
- A truncated repair response: treated as a failed repair, not a valid one, and recorded as a distinct timeout outcome so it can be excluded from the block rate.
- A workspace with no strict rules: no judge call, generation time unchanged.
- The chat notice failing to insert: the piece is still saved.
- With KTD6's flag off: no judge call, no repair, no block, and the body is not rewritten.
- Assert the call site, not only the function — the existing red-line check has no test proving the pipeline calls it.
- Covers AE2, AE4.

**Verification.** A generation on a workspace with strict rules produces a persisted piece, verdict and hash in every one of the four outcomes.

### U5. Persist the verdict, the judged-body hash, and the per-rule record

**Goal.** Give `content_outputs` the server-managed fields the publish gate and the counts surface read.

**Requirements.** R12, R16. **Depends on:** none.

**Files.** `supabase/migrations/<dated>_content_output_guideline_verdict.sql`, `supabase/migrations/<dated>_extend_audit_log_for_guideline_override.sql`, `src/types/database.ts`, `src/types/content-output.ts`, `src/lib/social/verify-ownership.ts`, `src/app/api/content-feed/[id]/publish/route.ts`, `__tests__/integration/rls-smoke.test.ts`.

**Approach.**
1. `ADD COLUMN IF NOT EXISTS`, nullable, no default: the final verdict, the judged-body hash, and a jsonb record holding the pre-repair verdict, per-rule violations with their category, and the refused candidate (KTD10, KTD11). Naming the store here is what stops two implementers diverging.
2. Extend the existing `content_outputs_block_sources_writes()` function rather than adding a second trigger: reject non-null on INSERT and any change on UPDATE, for every new field.
3. Re-emit the trigger and re-apply the `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` / `GRANT EXECUTE … TO service_role` footer. `CREATE OR REPLACE` silently restores default grants.
4. Add the new fields to every gate-read select — both lists in `verify-ownership.ts`, the content-feed publish route's fixed select, and `ContentOutputDetails` — and mirror the existing `content_class` docstring warning. The double cast makes an omission invisible to `tsc`.
5. Second migration: extend the `client_workspace_audit_log.field` CHECK with a distinct §15 value so a clearance is attributable, following `20260726_extend_audit_log_for_claim_check_override.sql`.
6. Regenerate the database types. They are already stale — `content_class` exists in the database and in live code but not in the row type.

**Test scenarios.**
- A non-service role inserting a row with any new field set is rejected with 42501.
- A non-service role updating, or clearing to null, any new field is rejected.
- The service role writes and updates them freely.
- Re-running either migration is a no-op.
- After `CREATE OR REPLACE`, `authenticated` still cannot execute the trigger function.
- A structural assertion that each gate-read select string contains the verdict and hash fields.
- A clearance writes an audit row whose field names the §15 gate, not the claim check.

**Verification.** The guard holds for all three write verbs with the trigger enabled — a prior guard test passed with the trigger physically disabled.

### U6. Block at publish, on every surface

**Goal.** A piece whose verdict refuses is refused by every publish surface while enforcement is on.

**Requirements.** R12, R14, R17. **Depends on:** U5.

**Files.** `src/lib/content/publish-guideline-gate.ts`, `src/app/api/content-feed/[id]/publish/route.ts`, `src/app/api/social/post/route.ts`, `src/app/api/social/wordpress/publish/route.ts`, `src/app/api/x/post/route.ts`, `src/app/api/linkedin/post-text/route.ts`, `src/app/api/linkedin/post-image/route.ts`, `src/app/api/linkedin/post-multi-image/route.ts`, `src/lib/agent/agent-tools.ts`, `__tests__/lib/content/publish-surface-coverage.test.ts`.

**Approach.**
1. A pure synchronous reader over the persisted row, keyed on server-owned fields only. The route composes gate plus clearance; the reader itself stays pure.
2. Refuse on `violated` and on `stale_after_violation` (KTD8), and on a hash mismatch against the current body (KTD13).
3. Return a distinct refusal code so the claim-check dialog cannot mis-handle it.
4. Place it after the sources gate and before the existing compliance chokepoint (`src/lib/compliance/`) and any claim or upload step, so a refusal cannot strand a piece mid-publish.
5. A null verdict publishes only when the row predates this migration, matching how `content_class` time-bounds its grandfather. A post-migration null is refused and recorded — it means a piece that should have been judged was not.
6. `judge_failed` and `not_applicable` publish (KTD7).
7. Gate on KTD6's flag, which defaults ON, and log every request where the gate is skipped because it is disabled.

**Test scenarios.**
- Each of the eight surfaces — seven routes plus the agent's `executePublishContent` — refuses a refusing verdict. Enumerate them from the hardcoded body-publish list in the coverage test, not from its `src/app/api` route walk, which cannot see the agent tool.
- The structural assertion fails when a new publish surface omits the gate, including a new agent tool.
- The agent publish tool refuses without offering a clearance path.
- `judge_failed`, `not_applicable`, and a pre-migration null all publish on every surface.
- A post-migration null verdict is refused.
- A verdict whose hash does not match the current body is refused.
- With both env vars unset, a refusing verdict is still refused.
- With the flag explicitly off, a violating piece publishes, the skip is logged, and the body was never rewritten.
- The refusal fires before any state-mutating publish step.
- Covers AE2, AE5.

**Verification.** All eight surfaces agree, and the structural test fails if a ninth ships without the gate.

### U7. Let a human clear the block

**Goal.** An operator can publish a blocked piece by acknowledging the exact body that was judged, and the record says whether they thought the judge was right.

**Requirements.** R13, R16. **Depends on:** U6.

**Files.** `src/lib/content/claim-check-override.ts`, `src/lib/agent/agent-tools.ts`, the override dialog component, `__tests__/api/claim-check-override-surfaces.test.ts`.

**Approach.**
1. Reuse the override contract's four properties: two-part payload, a body hash computed server-side over the judged text, human-initiated only, and an audit write that must land or the publish is refused.
2. Generalise the override module and its dialog to carry a gate identity rather than widening the claim-check path in place.
3. Restrict clearance to staff via the existing staff predicate (KTD17); a non-staff actor is refused before the hash is even compared.
4. Generalise `claimCheckOverrideRefusal` in the same change. It matches the literal key `claim_check_override` on RAW args before schema validation strips unknown keys, and it is the only thing stopping an agent from clearing its own violation. Moving the payload shape without moving this check disables it silently, and it must be enforced at both dispatcher entry points.
5. Carry an operator disposition on the clearance — judge was right, judge was wrong, or rule is wrong — so U10 can report a judge-error rate rather than only a block rate.
6. Clearance is per-request and stateless. Nothing persists a `cleared` verdict.

**Test scenarios.**
- A valid clearance against the judged body permits the publish and writes the audit row.
- A clearance whose hash does not match the current body is refused as issued for a different version.
- An agent tool call carrying a §15 clearance in raw args is refused before validation strips it, at both entry points.
- A clearance whose audit write fails refuses the publish.
- A non-staff workspace member's clearance is refused, and the refusal does not reveal the judged-body hash.
- A malformed payload is refused without touching the piece.
- No clearance is offered for `judge_failed` — there is nothing to clear.
- A regression scenario proving the claim check's own not-overridable outage rule is unchanged after the generalisation.
- Covers AE5.

**Verification.** No blocked piece reaches an audience without a named human, a durable audit row, and a recorded disposition.

### U8. A body change on a violating piece leaves it blocked

**Goal.** A verdict never outlives the text it judged, and editing a blocked piece is not a way around the clearance.

**Requirements.** R12, R13. **Depends on:** U5, U6.

**Files.** `src/app/api/content-feed/[id]/edit-text/route.ts`, `src/lib/content/graphics-queue.ts`, `__tests__/api/content-feed/` edit coverage.

**Approach.** At the sites that already void a review decision back to `draft`: a `compliant`, `judge_failed` or `not_applicable` verdict clears to null; a `violated` verdict becomes `stale_after_violation`, which U6 still refuses (KTD8). The hash binding in KTD13 covers the paths that do not run through these routes.

**Test scenarios.**
- Editing a blocked piece's body and publishing without a clearance is still refused, and the record says why.
- Editing a compliant piece's body clears its verdict; a stale pass is as wrong as a stale block.
- A re-rendered graphic follows the same rule.
- An edit that does not change the judged body leaves the verdict intact.
- A body swapped directly over PostgREST, bypassing both routes, is caught by the hash mismatch at publish.

**Verification.** A verdict that does not hash-match the current body is never honoured.

### U9. Article length on its own repair path, and correct the mismatched numbers

**Goal.** A client's stated word cap is honoured by something that counts, without routing through a repair that discards work.

**Requirements.** R2, R4, R5, R19. **Depends on:** U3.

**Files.** `src/lib/content/article-requirements.ts`, `src/lib/clients/lens-writer-constraints.ts`, the writer-constraints confirmation surface, `src/lib/content/article-requirements.test.ts`.

**Approach.**
1. Add a total-article word count, but keep its violations OUT of the article-requirements repair arm (KTD9). That arm gates on byte-identical prose and throws on failure; a length cut cannot satisfy it and the piece would be discarded. Length repairs use U3's comparator and R11's save-always disposition.
2. The two new article-bound columns form their own all-or-nothing group in `readConfirmationFromRow`. The existing five migrated fields are read as one group that throws on a mixed set, so adding fields to that group breaks generation for every already-confirmed client the moment the columns land — with locally-passing tests, because fixtures are fully populated.
3. Enumerate every workspace whose confirmed limits disagree with its own §15 text before correcting any of them, and record the list in the Goal Capsule's accepted consequences. Daman was found by hand; nothing says it is the only one.
4. Correct each affected client's limits and tell each client what changed and why.

**Test scenarios.**
- An article above the confirmed maximum produces a violation naming the count and the cap, and the piece is saved.
- An article below a confirmed minimum produces a violation.
- An article inside the band produces none.
- The Sources footnote and headings are excluded from the count.
- A row with the five migrated fields present and both article columns NULL parses as a valid confirmation rather than throwing.
- A §15 stating "600-800 words" pre-fills both bounds; "keep it short" pre-fills neither.
- A confirmed value disagreeing with §15 surfaces the disagreement rather than overwriting either side.

**Verification.** A Daman generation lands inside 600-800 words, checked rather than hoped, and no already-confirmed client's generation breaks on the new columns.

### U10. Per-rule counts, judge-failure rate, and operator disposition

**Goal.** Make the week-three trigger evaluable: which rule fires, how often the judge fails, and whether the operator agreed with the block.

**Requirements.** R16, R20, R21. **Depends on:** U5, U7.

**Files.** a read surface under `src/app/api/`, the content-feed item and filter components, plus their tests.

**Approach.** Surface a refusing verdict on the content-feed item and as a filter value, so a blocked piece is visible without opening its conversation (R20, KTD15). Auto-mute a rule whose block rate crosses the threshold: it stops refusing, records a warning instead, appears as muted beside its rate, and stays muted until a human re-arms it (R21, KTD16). Aggregate persisted verdicts by rule and by workspace over a window, reporting the measured denominator alongside the counts. Report the `judge_failed` share and the gate-disabled share as first-class figures — a total judge outage drives the block rate to zero, which reads as success. Report the operator disposition from U7 so a high block rate can be read as a judge problem or a rule problem rather than guessed at.

**Test scenarios.**
- Counts group by rule and by workspace.
- `judge_failed` and `not_applicable` are excluded from the denominator but reported as their own shares.
- A repaired-then-compliant piece is distinguishable from a never-violated one.
- A workspace with no strict rules reports no rate rather than a 100% pass.
- The judge-failure share is reported even when the block rate is zero.
- A blocked piece appears in the feed as awaiting clearance and is reachable by filter, with no conversation opened.
- A rule crossing the mute threshold stops refusing, is reported as muted, and its pieces still record the warning.
- A muted rule does not un-mute itself when its rate falls; only a human re-arms it.

**Verification.** Every Success Criterion can be evaluated from this surface alone.

---

## Verification Contract

- `npm run test:run` passes. Single file: `npx vitest run path/to/file.test.ts`.
- `npx tsc --noEmit` is clean, excluding three files already failing on this branch: `__tests__/integration/agent-workflow-production.test.ts`, `__tests__/lib/ai/research-topic.test.ts`, `src/app/api/x/__tests__/access-token.test.ts`.
- `__tests__/lib/content/publish-surface-coverage.test.ts` passes with the §15 gate added to the hardcoded body-publish surface list, not only the route walk.
- `__tests__/integration/rls-smoke.test.ts` passes with the trigger enabled, proving the guard on all three write verbs for every new field.
- Both migrations are hand-applied to production and verified by probing `pg_proc.prosrc` for the replaced trigger function, before the deploy that uses them.
- Post-deploy on production, from the database: one generation on a workspace with strict rules produces a piece, a verdict and a hash; one deliberately violating piece is refused at publish, survives an edit still refused, and is cleared by a human with an audit row carrying a disposition.

## Definition of Done

**Global.**
- All ten units land with their test scenarios covered.
- No path discards a generated piece. This is the single non-negotiable criterion, and U9 is where it was nearly lost.
- Every publish surface refuses a violating piece, proven by the structural enumeration over the body-publish list rather than by inspection.
- Enforcement is on fleet-wide and defaults on; turning it off is an environment change and takes effect on redeploy.
- Dead-end and experimental code from abandoned approaches is removed, not left in the diff.

**Per unit.** Each unit is done when its test scenarios pass, its verification statement holds, and no requirement it cites is left partially satisfied.

---

## Open Questions

**Deferred to Planning**

- Which verdict governs when the first and the re-judge disagree in the compliant-to-violated direction.
- Whether `not_applicable` is recomputed at publish or trusted from generation, for a workspace that adds strict rules after a piece was generated.
- Whether the §15 verdict is dual-written into `runs.metadata` beside the existing `red_line_check` record, or replaces it.
- The numeric block-rate threshold at which a rule auto-mutes (R21). The week-three measurement is what sets it; shipping a guessed number would mute rules on no evidence.

---
## Sources / Research

- `src/lib/content/red-line-check.ts` — the existing detect-only judge and its four-outcome contract.
- `src/lib/content/writer-prompt-signals.ts` — the 4-of-7 compliance measurement and the disproved prompt hoist.
- `src/lib/automation/pipeline.ts` — the writer article seam and the article-requirements repair loop with its five reject conditions.
- `src/lib/content/article-requirements.ts` — the deterministic checker and the four violation codes it enforces today.
- `src/lib/clients/lens-writer-constraints.ts` — the confirmed writer constraints and the all-or-nothing migrated-field group.
- `src/lib/social/verify-ownership.ts` — the approval gate, its hand-written selects, and the double cast that hides an omission.
- `src/lib/content/claim-check-override.ts` — the human-override contract this work reuses.
- `src/lib/content/slop/enforce-constraints.ts` — the two-switch pattern, and its own explanation of why an edit switch defaults off and a refusal switch defaults on.
- `supabase/migrations/20260724_add_content_output_class.sql` — the server-managed column convention and the time-bounded grandfather.
- `docs/solutions/conventions/a-repair-layer-is-a-liability-on-a-judge.md` — why the judge avoids the shared parser.
- `docs/solutions/logic-errors/a-gate-that-refuses-the-repair-it-licenses.md` and its sequel — 23 of 26 false alarms, and why narrowing the comparator was a P0 fail-open.
- `docs/solutions/conventions/publish-surfaces-must-all-enforce-the-approval-gate.md` — the surface enumeration and the agent tool outside it.
