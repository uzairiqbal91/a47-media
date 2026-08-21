---
title: "ENG-377 — the citation-marker sentence boundary, counted before and after"
date: 2026-08-22
status: "MEASURED and GATED. KD4 review: PROCEED — 5 genuinely new enforcement targets across 1,756 current production outputs, all on one workspace, all spot-checked genuine, against 43 phantom sentence flags removed and a net −10 enforceable violations. Before-arm validated against the ENG-371 counter's stored rows (n=1, the entire stored population — stated as a limit, not a pass). Cutover PINNED: production deploy READY 2026-08-21T17:52:26Z. R8 SATISFIED 2026-08-21T18:02:44Z on Daman output bfc9779b — 1 recorded breach, genuine; the same body under the old splitter yields 7, of which 6 are phantom."
issue: ENG-377 (follow-up ENG-386)
plan: docs/plans/2026-08-21-2333-fix-eng377-citation-marker-sentence-splitter-plan.md
harness: scripts/eng377-splitter-before-after.ts (READ-ONLY, zero model calls)
before-arm: scripts/eng377-frozen/ (frozen pre-fix sentences.ts + lens-constraints-rules.ts, commit 7c0d7663)
window: content_outputs where is_current = true and created_at <= 2026-08-22T00:00:00Z
---

# What changing one sentence boundary does to production

`splitSentences` used to require whitespace **immediately** after a terminator (plus any closing
quote or bracket). Daman Markets' confirmed §15 guideline requires a superscript citation marker
after every factual claim, so their prose reads `…in August 2026.⁽⁷⁾ The platform's…` — and the
marker sitting between the full stop and the space cancelled the split. Three compliant sentences of
17 / 9 / 8 words measured as one 34-word violation of their confirmed 20-word cap.

This document is the counted before/after that R5, R6 and KD4 required **before** the change could
merge, because the splitter is not only an instrument: `enforce-constraints.ts` shares it and has
been rewriting real client articles on every workspace since 2026-08-08.

Reproduce with `npx tsx scripts/eng377-splitter-before-after.ts`. It is read-only and makes no model
calls.

---

## 0 · The before arm is validated first, and its witness population is ONE row

The measurement's "before" arm runs frozen copies of the pre-fix splitter and the counting module
that hardwires its import. Before any delta below is trusted, that arm is checked against an
instrument it does not share code with: the ENG-371 counter's own stored `writing_rule_check` rows,
written by the pre-fix code in production.

**Result: PASSED.** The before arm reproduces the stored row's violations verbatim — the same count
*and* the same two spans, character for character.

**⚠ The witness population is 1 row.** That is not a sample; it is every stored counter row in
production. The counter shipped 2026-08-21 and only stamps caps-confirmed text rows, so one row is
as large as this check can currently be. The script hard-aborts on any mismatch, so the check is
load-bearing — but it is narrow, and saying "validated" without saying "n=1" would be the exact kind
of green line this ticket exists to distrust.

The second, independent check is therefore a **fixture probe table** (KTD7), in
`src/lib/content/slop/lens-constraints-rules.test.ts`: 18 fixtures run against the pre-fix boundary
logic *before* it was touched, their spans pinned as literals, and re-run against the new logic. It
asserts both directions — every pre-existing boundary survives, and only the marker fixtures gain
boundaries. Reverting the marker charset fails it.

---

## 1 · Population

| | rows |
|---|---|
| current outputs in the window | 1,756 |
| — non-text (no writing rule applies) | 1,210 |
| — unbindable (no run, or no lens version) | 0 |
| — text rows with no resolvable article body | 122 |
| **measured** | **424** |
| — measured at a client's **confirmed** caps | 260 |
| — of those, already in force when the row was generated | 16 |
| — measured at **house defaults** (20 words / 4 sentences) | 164 |
| carrying a superscript citation marker anywhere in the body | 29 |

Two notes on how rows were bound, both of which change what the table means:

- **Constraints are per row, from `resolveWriterConstraints` — the same resolution the live loop
  uses.** House defaults are 20/4, identical to Daman's confirmed numbers, so enforcement is
  materially active on unconfirmed workspaces too. The two populations are reported apart so a
  confirmed client's effect is never diluted by rows nobody confirmed anything for.
- **"Measured at confirmed caps" is not "confirmed at generation".** `recordConfirmedConstraints`
  patches the lens version in place, so a row generated before its version was confirmed still
  resolves to those confirmed values today. 260 rows are measured at confirmed numbers; only 16 had
  them in force when they were written. Both are reported.

---

## 2 · Deltas — per rule, both directions, the two read paths as separate columns

**The two paths legitimately disagree and are never pooled.** The ENG-371 counter reads the raw
resolved body. The enforcement loop reads a **masked** copy, where `computeProtectedRanges` blanks a
paired quotation whole — terminator included. So a marker after a closing quote is reachable by the
counter's boundary and unreachable by enforcement's. That is AE4, and it has a test.

### Rows measured at CONFIRMED caps (260)

| rule | RAW before | RAW after | RAW gone | RAW new | MASKED before | MASKED after | MASKED gone | MASKED new |
|---|---|---|---|---|---|---|---|---|
| sentence_length | 1,035 | 1,009 | **44** | 18 | 937 | 908 | **43** | 14 |
| paragraph_length | 96 | 116 | 0 | **20** | 86 | 105 | 0 | **19** |
| body_question | 0 | 0 | 0 | 0 | 20 | 20 | 0 | 0 |
| body_exclamation | 0 | 0 | 0 | 0 | 1 | 1 | 0 | 0 |

### Rows measured at HOUSE defaults (164)

Every cell is unchanged: sentence_length 561 → 561 raw / 548 → 548 masked; paragraph_length 66 → 66
raw / 58 → 58 masked. No row in this population carries a citation marker, so the fix cannot reach
it — which is the expected result, and worth recording as the control it is.

**"Gone" and "new" are per row, not netted.** A row that loses one violation and gains another shows
in both columns. Netting them is what would hide the direction KD4 gates on.

The shape is exactly the predicted mechanism: **sentence-length violations disappear** (44 raw / 43
masked) because merged spans stop being over-long, and **paragraph-length violations appear** (20
raw / 19 masked) because those same paragraphs now count their real sentences.

### The other four consumers: all 31 catalogue rules, and only two move

`measureLensViolations` is two of the splitter's **six** consumers. `rules.ts` (dramatic
fragmentation, the rhetorical-trope opener, the fake-profound kicker) and `em-dash.ts`
classification think in sentences too, and the plan's blast-radius diagram is explicit that "every
anti-slop rule that thinks in sentences moves when its boundaries move".

So rather than hand-pick the three found by grep, the measurement runs the **whole 31-rule
`scanText`** under both boundary rules — a rule whose boundary dependence nobody enumerated shows up
by construction. Result across all 424 measured rows:

| pattern | RAW before | after | gone | new | MASKED before | after | gone | new |
|---|---|---|---|---|---|---|---|---|
| `lens-sentence-too-long` | 2,309 | 2,283 | 44 | 18 | 2,178 | 2,149 | 43 | 14 |
| `lens-paragraph-too-long` | 162 | 182 | 0 | 20 | 144 | 163 | 0 | 19 |

**2 of 31 catalogue rules move.** The other 29 — every regex pattern, all three sentence-consuming
anti-slop rules, and em-dash classification — are byte-for-byte unchanged on every measured
production body. The feared wider blast radius is empty in practice.

(The lens rules run at **house defaults** inside `scanText`, which is why their absolute counts here
differ from §2's client-resolved ones. §2 is the number to quote; this table exists to show what
else moved, and the answer is nothing. All 31 are detect-only in `SHIPPED_SLOP_CONFIG`, so even a
change here would move records, not prose.)

---

## 3 · Where it lands: one workspace

| workspace | rows | with markers | raw Δ | masked Δ | enforceable Δ |
|---|---|---|---|---|---|
| **Daman Markets (prod)** | 32 | 29 | **−6** | **−10** | **−10** |
| xyz-2 (test) | 173 | 0 | 0 | 0 | 0 |
| (no workspace — self-serve) | 107 | 0 | 0 | 0 | 0 |
| South Era Network | 35 | 0 | 0 | 0 | 0 |
| every other workspace (10 more) | 62 | 0 | 0 | 0 | 0 |

The effect is entirely Daman's — the only production workspace with both writing rules confirmed,
the client whose guideline mandates the markers, and the client this line of work was filed about.

---

## 4 · The pass counterfactual, as two numbers

Recovered from `runs.metadata.constraint_enforcement`, on the pre-enforcement text: the record's
stored `originalText` where the loop shipped an edit, the persisted body otherwise.

- Rows with an enforcement record that ran at least one pass: **159**
- **EXACT — 0 rows, 0 passes.** No row's enforceable count goes to zero under the fixed splitter, so
  there is no pass this can prove would not have run.
- **INFORMATIONAL — 9 rows, 23 passes.** Every one is Daman. Their enforceable counts shrink but stay
  nonzero, so those 23 model passes ran against a phantom-inflated count without any exact claim
  being available about how many would have run.

| output | before → after (enforceable) | recorded passes | outcome |
|---|---|---|---|
| `7149a926-…` | 14 → 13 | 3 | improved |
| `136ef035-…` | 10 → 6 | 3 | improved |
| `37d33e41-…` | 5 → 2 | 2 | original-kept |
| `11e8d6fc-…` | 8 → 6 | 2 | enforced |
| `67cd33a0-…` | 13 → 8 | 3 | enforced |
| `2a8c7663-…` | 9 → 5 | 3 | improved |
| `5c6e01e0-…` | 8 → 6 | 3 | improved |
| `98ee9f3c-…` | 20 → 13 | 1 | original-kept |
| `3d560f06-…` | 9 → 3 | 3 | improved |

The last row is the evidence article — the one whose two ENG-371 flags were both this artefact.

Re-running the model loop to recover the true counterfactual pass count is out of scope (Scope
Boundaries), which is why the informational bucket makes no pass claim.

---

## 5 · The KD4 gate: what the live rewriter would begin editing

| | rows / violations |
|---|---|
| rows whose enforceable count RISES | 9 |
| rows whose enforceable count FALLS | 12 |
| net enforceable violations, all 424 measured rows | **−10** |
| rows going from clean to non-clean (the loop would newly call the model) | 1 |
| rows going from non-clean to clean (the loop would no longer call it) | 2 |
| **net change in the population the rewriter touches at all** | **−1** |

**A rising count is not the same as new prose being edited, and the gate turns on which.**

- **98 new violations OVERLAP a span the old splitter already flagged.** A 71-word merged span
  becoming six real sentence flags raises the count by five while pointing the rewriter at exactly
  the same text. The loop was already annotating that prose; it is now told the truth about it.
- **5 new violations fall on prose NO old violation covered.** These are the genuinely new editing
  targets. **This is the number KD4 gates on.**

All five are `paragraph_length`, measured 5 against a limit of 4, and all five are on Daman. Read as
prose, each is genuinely five short sentences in one paragraph — for example:

> States without alternative export routes face immediate revenue disruption. Bahrain, Kuwait, and
> Qatar lack alternative supply routes.⁽²⁾ This limits subsidy capacity even as energy costs rise.
> The result is divergent consumer experiences. Energy costs rise faster in economies lacking both
> alternative routes and fiscal headroom.

That is a correct flag the loop was previously blind to, not a false one it is newly exposed to.
`scripts/eng377-splitter-before-after.ts` §6 prints all five in full for re-checking.

### Gate decision — KD4 / R9

**PROCEED.** Not a spike, on four counts:

1. **5 genuinely new editing targets across 1,756 current production outputs**, all on a single
   workspace, against 43 phantom sentence flags removed.
2. **Net enforceable violations fall by 10.** The loop does less work after the fix, not more.
3. **All five were spot-checked against the stored prose and are genuine** — real 5-sentence
   paragraphs against a confirmed 4-sentence cap.
4. **The population the rewriter touches SHRINKS.** One row goes clean → non-clean; two go the other
   way. Net −1 out of 424.

The staged-rollout lever (`CONSTRAINT_ENFORCEMENT_WORKSPACES`) was therefore **not** used; the
change ships to all workspaces, as the plan's step 1 allows for a reviewed non-spike.

---

## 6 · The ENG-371 breach rate, restated with the fixed instrument (R7)

Re-running `scripts/eng371-writing-rule-breach-report.ts` with the fixed splitter in the tree
returns a table **byte-identical** to the original — and that is a result, not a null one.

Its pinned `WINDOW_END` is `2026-08-21T00:00:00Z`, and every caps-in-force row inside that window
belongs to a workspace with no citation markers at all. The one marker-bearing caps-in-force row in
production was generated at `2026-08-21T10:22Z` — after it. Both runs report:

| rule | rate (unchanged) |
|---|---|
| sentence_length | 12/15 = **80.0%** |
| paragraph_length | 1/15 = 6.7% |
| source_minimum | 2/31 = 6.5% |
| overall | 14/45 = 31.1% |

So the rate is restated over the wider window this measurement uses, where the marker rows do fall:

| population | sentence_length BEFORE | AFTER |
|---|---|---|
| caps in force at generation (the report's own predicate) — 16 rows | 13/16 = 81.3% | **12/16 = 75.0%** |
| every row measured at a client's confirmed caps — 260 rows | 234/260 = 90.0% | **232/260 = 89.2%** |

Numerator: rows carrying at least one words-per-sentence breach on the raw body. Denominator: the
named population — not every output.

---

## 7 · Cutover, so pre-fix and post-fix records never pool (R10 / KTD6)

### The claim-check tripwire, answered with a count

`claim-check-parity.test.ts` pins `CONSTRAINT_ENFORCEMENT_VERSION` deliberately: bumping it is not
the fix, and a change that enlarges the population reaching the claim check **having been rewritten**
owes a claim-check re-measurement (ENG-268 enlarged it by 4 in 30 and paid; ENG-270 likewise).

ENG-377 is a third kind the tripwire's taxonomy does not name — neither the record shape nor the
ship rule's *expression* changed, but the **instrument underneath the ship rule** did, which by the
tripwire's own test ("which pieces get rewritten is different") lands on the ship-rule side. It fires
correctly.

**The debt is answered with the numbers above, not an argument: the rewritten population shrinks by
one (1 added, 2 removed, out of 424).** A re-measurement exists to catch the claim check degrading
over a *larger* rewritten corpus; this corpus is smaller, and ENG-273's full-power re-measurement
(48 judgements, 0 pairs moved) stands over a population that now strictly contains this one minus a
row.

**One piece is genuinely newly rewritten, and that is recorded rather than rounded away.** If Andre
wants the re-measurement run anyway on the letter of the rule, it is a separate, model-calling
exercise and should be its own ticket — it is not in this plan's scope or Definition of Done.

Basis note: these transitions are computed on the **persisted body**, as the closest available proxy
for the text a fresh writer run produces for that client. The historical counterfactual in §4 uses
the pre-enforcement text instead, which is why the two sections' numbers answer different questions.

---

- **`CONSTRAINT_ENFORCEMENT_VERSION` bumped 4 → 5.** A v4 and a v5 record carry identical fields;
  the bump is about the **instrument**, exactly as the 2 → 3 bump was. Rows either side were
  produced by different sentence boundaries, so pooling them into one convergence or violation rate
  averages two measurements. Read a v4 row as "counted with the pre-ENG-377 splitter".
- **The ENG-371 counter's record has no version field**, so its cutover is this pinned timestamp
  instead of a schema change:

  > ### ENG-371 counter cutover: **`2026-08-21T17:52:26Z`**
  >
  > Merge commit `7dfbfbbe` (PR #639), merged `2026-08-21T17:52:22Z`; the production deployment
  > `a47-newsroom-platform-andre-ukgpe8pl3` reached READY at `2026-08-21T17:52:26Z`, and that instant
  > is the cutover. The deploy instant is used rather than the merge instant because the merge does
  > not change what production runs — nothing counted differently until the deployment served.
  >
  > Every `content_outputs.writing_rule_check` written **before** this instant was counted with the
  > pre-fix splitter; every one written **after** it was not. There is exactly **one** such row in
  > all of production (`3d560f06-1675-42a9-9920-565b5df1e9ec`, written `2026-08-21T10:22:24Z`), and
  > **both** of its recorded sentence-length breaches are ENG-377 artefacts — re-counted with the
  > fixed splitter, that article has zero sentence-length breaches.
  >
  > The counter's record carries no version field, which is why this timestamp exists (KTD6). The
  > enforcement record does carry one: `version: 4` and below are pre-fix, `version: 5` and above are
  > post-fix, and the two must never be pooled into one rate.

---

## 8 · What this measurement cannot say

Stated with the tables, not underneath them.

1. **Stored bodies are a reconstruction.** They carry the `Sources:` footnote, appended after both
   live scans ran, and the images the pipeline inlines after the insert. `stripPipelineAdditions`
   removes both, but absolute counts here are still not "what the live loop saw". **Deltas over the
   same string are valid regardless**, and the deltas are the finding.
2. **Confirmations patch the lens version in place**, so a row is judged by its version's values as
   they stand today. A cap re-confirmed tighter in place is unrecoverable from the data.
3. **Enforcement's own stored counts are not comparable to these**, and no abort depends on them:
   the loop ran pre-footnote, and on `original-kept` rows the pre-repair string is gone unless
   `originalText` was stored.
4. **Nothing here was retroactively corrected.** Recorded breach rows, `runs` enforcement metadata,
   and already-shipped bodies — including the Daman article the loop edited partly on phantom
   violations — stay as written (KD2). The report is restated; the history is not.
5. **The masked arm masks less than production does.** It calls `computeProtectedRanges` with empty
   `disclaimerTexts` and `outletNames`; the live seam supplies real ones, which mask more text and
   suppress more violations. The masked columns are therefore an **upper bound** on what the loop
   actually sees. Both arms mask identically, so this cannot move a delta — same argument as (1).
6. **No compensation accounting** for the model passes spent on phantom violations.

---

## 9 · Still open after this change

- **The shared-primitive hazard is unchanged.** Six consumers still read one boundary definition, so
  they can never check each other. The fix removed a wrong boundary; it did not add a witness. See
  [`an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md`](../solutions/conventions/an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md).
- **Bracket-style citations (`[7]`, `[^7]`) reproduce the same bug** for any future client that
  mandates them — deferred to **ENG-386**, because consuming `[` collides with markdown links.
- **A spaced marker (`2026. ⁽⁷⁾ Next`) still does not split.** No production instance exists; the
  current behaviour is pinned by a test so the deferral stays a recorded decision.
- **R8 — the post-deploy spot-check is a SCRIPT, not a promise.** The plan's review flagged that R8
  lived only in the Definition of Done with no owning unit, and so risked being "satisfied by
  inference". It is now `scripts/eng377-r8-post-deploy-check.ts` — read-only, run it with
  `npx tsx scripts/eng377-r8-post-deploy-check.ts`.

  For every output generated after the cutover on a caps-confirmed workspace, it re-derives the count
  from the **stored body** with the live splitter and checks each recorded breach twice: that the
  quoted span still **exists** in the body, and that it is still **over the cap** when re-measured.
  Both, separately — a check comparing only totals passes on a body it never read.

  > ### R8 STATUS: ✅ **SATISFIED — `2026-08-21T18:02:44Z`, ten minutes after cutover.**
  >
  > Daman generated `content_outputs.bfc9779b-0aac-44b9-9576-5c100e8b1a1c`. The script's verdict:
  > **1 recorded breach, 1 genuine, 0 phantom.**
  >
  > ```
  > [GENUINE] sentence_length 21/20
  >   "The Cayman Islands Monetary Authority notes that CFDs can result in losing
  >    "all your investments in the blink of an eye."⁽⁵⁾"
  > ```
  >
  > A real 21-word sentence against a confirmed 20-word cap — and note it *ends in a citation
  > marker*, so it is precisely the shape that used to be mis-split, now counted correctly.
  >
  > **Re-counting the same stored body with the OLD splitter yields 7 breaches.** Six of the seven
  > are marker-glued sentence pairs that do not exist as sentences:
  >
  > | | old splitter | live splitter |
  > |---|---|---|
  > | sentence_length breaches recorded | **7** | **1** |
  > | of which genuine | 1 | 1 |
  > | of which phantom | **6** | **0** |
  >
  > On day one, on one article, the fix removed **six phantom flags out of seven** — and the
  > enforcement record for that run reads `version: 5`, confirming KTD6's cutover marking works:
  > post-fix rows are distinguishable from pre-fix rows without reference to any timestamp.
  >
  > (That run's masked/enforcement path counted `violationsBefore: 5`, `enforceableBefore: 4` — a
  > different number from the counter's raw 1, which is the two-read-paths divergence of R6/AE4
  > behaving exactly as the measurement said it would, not a discrepancy.)

  What a PASS will and will not mean, stated now so it is not overread later: it means every
  *recorded* breach is genuine. It cannot see a breach the counter **missed** — a false negative is
  invisible to a check that reads recorded flags. That direction is bounded by §2 above, not by R8.
