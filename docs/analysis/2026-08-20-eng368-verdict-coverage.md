# ENG-368 — why 193 of the 209 content outputs in the measurement window carry no §15 guideline verdict

**Date:** 2026-08-20 · **Issue:** ENG-368 · **Plan:** [`docs/plans/2026-08-20-2137-chore-eng368-guideline-verdict-coverage-plan.md`](../plans/2026-08-20-2137-chore-eng368-guideline-verdict-coverage-plan.md)
**Method:** read-only production query via [`scripts/eng368-verdict-coverage.ts`](../../scripts/eng368-verdict-coverage.ts), at head `a9ea79f2`. **No schema change, no behaviour change, no backfill. No model calls.**

---

## The answer in one paragraph

**94.8% of the 193 unverdicted outputs were created before the verdict feature existed, and the rest
are formats the check never enters by design. Nothing is broken.** The §15 check shipped on
2026-08-17 — three days before the measurement, inside its own 14-day window. Over the population
that *can* receive a verdict, coverage is **16 of 16 = 100%** — not the 7.7% that comes from dividing
by every output in the window. The violation rate of **7 of the 16 pieces actually judged (43.8%)** is
real, but it rests on n=16, and 13 of those 16 come from test workspaces.

The headline number in ENG-368 is a **measurement artifact**: a lifetime-shaped denominator laid
over a three-day-old feature.

> **⚠ The 43.8% violation rate is superseded, 2026-08-22.** The coverage finding above — the
> unverdicted rows are a denominator artifact, nothing is broken — stands unchanged. The violation
> *rate* does not: its numerator counted rows the instrument produced wrongly. Three corrections have
> since landed. A word-band breach no longer resolves `violated` at all (#645, ENG-327); nine rows
> whose verdict was decided on an unstored length measure were backfilled (#644, ENG-385); and two
> rows carried violations the judge **fabricated** out of phrases quoted inside the client's own rule
> text, which is now checked in code and which corrected both rows to `compliant` (#648, ENG-384 —
> `67cd33a0` is one of them, and it is in the 7 above). Post-correction census: **34 verdict-bearing
> rows; production 11 judged, 2 violated.** Do not quote 43.8% as a rate about the writer.

---

## 1 · The boundary, pinned from three independent sources

The migration was hand-applied to production, so the commit instant alone could not be trusted.

| Evidence | Instant | Source |
|---|---|---|
| Code shipped | `2026-08-17T07:12:10Z` | commit `6f0583d6` (PR #585 — migration + verdict write in one commit) |
| Deploy configured | `2026-08-17T07:14:00Z` | `GUIDELINE_VERDICT_MIGRATION_TS` on Vercel production |
| First verdict-bearing row | `2026-08-17T07:38:11.886Z` | `content_outputs.2a8c7663-0ad6-43ec-9a11-598700866556` (`violated`) |

**Working boundary: `2026-08-17T07:38:11.886Z`** — the latest of the three. Choosing the latest can
only *over*-count "pre-ship"; it can never invent a post-ship explanation. The three instants sit
26 minutes apart, so the choice moves no row in this window.

> `GUIDELINE_VERDICT_MIGRATION_TS` is set in production for `publish-guideline-gate.ts`, which is
> **not on `main`** (PR #586 unshipped). It is evidence about the deploy, not about a live behaviour.

## 2 · The measurement, re-derived exactly

**Population predicate:** `content_outputs.created_at` in `[2026-08-06T06:46:00Z, 2026-08-20T06:46:00Z]`
— 14 days back from the instant ENG-368 was filed.

"All live workspaces" turned out to be a **no-op filter**: all 209 rows in the window carry a
`client_workspace_id`, so no workspace predicate can account for any delta.

| `guideline_verdict` | ENG-368 | re-derived | |
|---|---|---|---|
| (never judged) | 193 | **193** | MATCH |
| `compliant` | 9 | **9** | MATCH |
| `violated` | 7 | **7** | MATCH |
| **total** | 209 | **209** | MATCH |
| `not_applicable` | — | **0** | absent |
| `judge_failed` | — | **0** | absent |
| `stale_after_violation` | — | **0** | absent |

**R5 answered:** the original measurement did **not** lump a written verdict into "never judged".
All three unlisted verdict values are genuinely absent from the window. In particular
`not_applicable` — the value a workspace with no §15 rules receives — never occurs, which rules out
"the client has nothing to judge against" as an explanation for any of the 193.

## 3 · Every unverdicted row, in exactly one bucket

Classified in the plan's decision-tree order; first match wins. The buckets sum to 193 exactly
(asserted in the script).

| Bucket | Rows | Share of the 193 unverdicted | Deciding evidence |
|---|---:|---:|---|
| 1 · created before the feature shipped | **183** | 94.8% | `created_at` < the pinned boundary |
| 2 · format the check never enters | **10** | 5.2% | `isArticleTextRequest({runs.metadata.format_intent, format_specs.spec_name})` is false |
| 4 · separate creation path (agent media) | 0 | 0% | `content->>'kind'` marker — every such row is already non-article, so bucket 2 claims it first |
| 5 · workspace switch off | 0 | 0% | neither `GUIDELINE_ENFORCEMENT_ENABLED` nor `GUIDELINE_ENFORCEMENT_WORKSPACES` exists in production; both halves default permissive |
| 3 · article body unresolved | 0 | 0% | `article_requirements_check->>'failureReason'` never carries the no-body string |
| 6 · judge failure not recorded | 0 | 0% | — |
| **unexplained** | **0** | 0% | **the residual is empty** |

**Bucket 1, broken down** — "pre-ship" alone does not say whether a row *would* have been judged:

- **18** were article-shaped. Those, and only those, would have carried a verdict had the feature
  existed. They are the entire live gap the pre-ship cohort hides, and it closed by itself on
  2026-08-17.
- **165** are formats the check never enters — carousels, infographics, videos, non-article text,
  agent media.

**Bucket 2, broken down** (all 10 post-boundary): 7 `text/non_article`, 2 agent video storyboards,
1 carousel.

### Overlap — the tree order hides nothing important

| Rows | Predicates matched together |
|---:|---|
| 158 | pre-ship **+** non-article format |
| 7 | pre-ship **+** non-article format **+** agent creation path |
| 2 | non-article format **+** agent creation path |

Read plainly: 165 of the 183 pre-ship rows would have been skipped for format **anyway**. The
ordering choice (pre-ship first) therefore changes the *label* on 165 rows and the *conclusion* on
none.

### The one pattern inside bucket 2 that is not deliberate

**135 rows are free-form text runs whose `format_intent` carries no `text_kind`.**
`isArticleTextRequest` reads that absence as "not an article" (`article-text-format.ts:30`), so §15
never runs — on runs whose descriptions include *"Blog post about Reid Hoffman's optimistic views"*
and *"US Blue Chip Stock Market Movements"*. Those are articles.

- All 135 are pre-ship; **0 post-boundary**.
- First 2026-08-06, **last 2026-08-13** — the pattern stopped on its own four days before the verdict
  feature shipped.
- 118 of the 135 are from `xyz-2 (test)`; 9 from `Daman Markets (prod)`, 3 from `takaful emarat`,
  3 from `Daman Markets — QA Asad (test)`, 1 from `MENA Fintech (prod)`.
- ENG-343 (2026-08-19, commits `875df5ce` / `cff7ce8c`) now makes `text_kind` structurally required
  at the wire when `modality` is `text`. That is what prevents recurrence — **not** what stopped it.

**What is still open:** the classification is silent. A missing `text_kind` routes an article out of
the §15 check and writes nothing anywhere saying so. See ENG-372.

## 4 · Measurement artifact or live gap — per bucket

| Bucket | Verdict |
|---|---|
| 1 · pre-ship (183) | **Measurement artifact.** The window predates the feature. Self-clears entirely; already has, as of 2026-08-17T07:38Z. |
| 1 · the 18 article-shaped pre-ship rows | **Historical live gap, already closed.** They were never judgeable; a backfill is explicitly out of scope. |
| 2 · non-article formats (10 + 165) | **By design, and correct.** §15 is wired at the writer ARTICLE seam only. |
| 2 · the 135 missing-`text_kind` rows | **Real live gap, intake closed 2026-08-13 / structurally 2026-08-19; the silent-skip half is still open.** → ENG-372 |
| 3 · body unresolved (0) | Not observed in this window. The route exists (`pipeline.ts:1799`) and would also be silent. → covered by ENG-372 |
| 4 · agent creation path (0 standalone) | **By design.** `media-bridge.ts` writes video/storyboard rows that were never article text. |
| 5 · switch off (0) | **Not a cause.** The switch is unset in production, which means ON for every workspace. |
| 6 / unexplained (0) | **Nothing left to explain.** |

## 5 · R4 — were judge failures being silently swallowed?

**Demonstrated: no. They did not occur in this window.**

- `judge_failed` verdicts written in the window: **0**.
- Post-boundary rows that reached the check and recorded nothing (the residual): **0**.
- `checkGuidelineCompliance` never throws (`red-line-check.ts:332`), and the pipeline's own catch
  writes `judge_failed` (`pipeline.ts:2028-2046`). A failure that happened would be *on the row*.

Since every post-boundary row that entered the check carries a verdict, there is no row where a
failure could have been swallowed. This is the first of R4's two outcomes, established positively
rather than inferred from an absence.

**The limit, stated rather than hidden:** a run that dies *before* the `content_outputs` insert
leaves no row at all, and no row-based metric can see it. **14 of the 223 runs in the window
(`runs.status = 'failed'`) wrote no output row.** They are invisible to every coverage number in
this report, including the corrected one. → follow-up ticket 2.

## 6 · Corrected rates — each with its populations named

Cohorts are never blended: **pre-boundary 183 rows, post-boundary 26 rows.**

**Coverage, corrected — 16 / 16 = 100.0%**
- *Numerator:* post-boundary outputs carrying any `guideline_verdict`, article-format, on the
  pipeline path, workspace switch on.
- *Denominator:* post-boundary outputs that can by design receive a verdict — the same four
  predicates.

**Coverage, as ENG-368 measured it — 16 / 209 = 7.7%**
- *Numerator:* every output in the 14-day window carrying any verdict.
- *Denominator:* **every** output in the window, including 183 created before the feature existed
  and every non-article format the check never enters.

**Violation rate, post-boundary — 7 / 16 = 43.8%, n=16**
- *Numerator:* post-boundary outputs with verdict `violated`.
- *Denominator:* post-boundary outputs with verdict `compliant` **or** `violated` only.
  `not_applicable` and `judge_failed` are excluded — a judge's denominator is what it actually
  judged.
- *Caveat:* n=16. This is a sample of that size, not a fleet rate.

**Who the 16 judged pieces actually are** — the bias question, answered with names. *Rate* is that
workspace's `violated` count over its own `compliant` + `violated` count:

| Workspace | Judged (compliant + violated) | Violated | Rate |
|---|---:|---:|---:|
| `andre-trungphan (test)` | 9 | 3 | 33.3% |
| `Daman Markets (prod)` | 3 | 3 | 100.0% |
| `Daman Markets — QA Asad (test)` | 3 | 0 | 0.0% |
| `xyz-2 (test)` | 1 | 1 | 100.0% |

**13 of the 16 judged pieces are from test workspaces.** The one production client in the sample,
Daman Markets, is **3 for 3 violated** — the same client whose confirmed 20-word sentence cap is the
subject of ENG-371, and whose articles the requirements repair destroyed on 2026-08-17. A 44% figure
that averages a test workspace with a production one is not a quality estimate of either.

The window as a whole is dominated by one test workspace: `xyz-2 (test)` 146, `andre-trungphan (test)`
18, `Daman Markets (prod)` 16, `Daman Markets — QA Asad (test)` 11, `takaful emarat` 10,
`A47 News (prod)` 5, `MENA Fintech (prod)` 1, `Asad_test` 1, `THR` 1. "All live workspaces" is
**146 of the 209 rows — 70% — from one test workspace**.

## 7 · ENG-371 — same cause? **No.**

`article_requirements_status` is NULL on **1,986 of 1,987** outputs all-time. Its gate is
`isScalarArticleTextFormat && writerConstraints.articleRequirements` (`pipeline.ts:1772`), and the
second half attaches **only when a lens version carries a `complete` constraint confirmation**
(`lens-writer-constraints.ts:637`).

**Only 1 of 70 definitive lens versions arms the checker** (1 of 140 across all versions).

So: **same shape, different cause, different fix.** ENG-368's NULLs are a ship date plus by-design
format skips, and they self-clear. ENG-371's NULLs are a checker that stays dormant until a
workspace's writing constraints are confirmed complete — an adoption fact already tracked by
ENG-263 and ENG-251, not a bug in the checker. Nothing in this diagnosis's fixes will move it.

## 8 · Two systems, kept apart (R12)

ENG-368's candidate list borrows vocabulary from the wrong system. For the record:

| | §15 guideline check | Constraint-enforcement loop |
|---|---|---|
| What it does | judges a piece against the client's standing editorial rules | rewrites prose against the lens's writing constraints |
| Code | `src/lib/content/red-line-check.ts`, `guideline-check-pass.ts` | `src/lib/content/slop/enforce-constraints.ts` |
| Switch | `GUIDELINE_ENFORCEMENT_ENABLED` / `_WORKSPACES` — **default ON** | `CONSTRAINT_ENFORCEMENT_ENABLED` / `_WORKSPACES` — **default OFF** |
| Writes | `content_outputs.guideline_verdict` | no verdict at all |
| Fallback | none — a workspace with no rules gets `not_applicable` | `HOUSE_DEFAULT_CONSTRAINTS` (both `forbid*` FALSE) |

`HOUSE_DEFAULT_CONSTRAINTS` and `CONSTRAINT_ENFORCEMENT_*` belong to the right-hand column and
cannot explain a NULL `guideline_verdict`.

## 9 · What ENG-313 needs from this

Stated so the enforcement decision can be argued from this document alone:

1. **Coverage is not the blocker it appeared to be.** Over the judgeable population the check runs
   on everything: 16/16.
2. **The sample is still too small and too test-heavy to size the blast radius.** n=16, 13 of them
   from test workspaces, one production client at 3/3 violated.
3. **§15 is check-only in production today.** PR #586 (`publish-guideline-gate.ts`) is not on `main`,
   so no verdict blocks anything right now — `violated` and `stale_after_violation` publish like
   everything else.
4. **A NULL verdict always publishes**, and after the boundary a NULL means "the check does not
   apply to this format", not "the check failed".
5. Re-running `scripts/eng368-verdict-coverage.ts` with the window moved forward gives a clean
   post-boundary cohort — the honest way to grow n before deciding.

This report makes **no** enforcement recommendation. That decision is ENG-313's.

## 10 · Follow-ups filed

<!-- routing:begin -->
**Follow-up tickets** — one per cause that needs a fix, both linked back to ENG-368:

| Ticket | Cause it fixes | Priority |
|---|---|---|
| [ENG-372 — §15 skips silently; a NULL `guideline_verdict` cannot be told from a piece the check refused to enter](https://linear.app/a47-media/issue/ENG-372/15-skips-silently-a-null-guideline-verdict-cannot-be-told-from-a-piece) | buckets 2, 3 and 5 record nothing when they skip — including the 135 missing-`text_kind` articles | Medium |
| [ENG-373 — a run that fails before the output insert is invisible to every §15 coverage number (14 of 223)](https://linear.app/a47-media/issue/ENG-373/a-run-that-fails-before-the-output-insert-is-invisible-to-every-15) | the coverage instrument itself cannot see a run that wrote no row | Low |

**No ticket filed for:** pre-ship rows (self-clearing artifact), by-design format skips (correct behaviour), the switch (unset in production = ON), or ENG-371 (a different cause, already tracked by ENG-263 / ENG-251).

**Comments posted:**

- [ENG-368 — the diagnosis](https://linear.app/a47-media/issue/ENG-368/92percent-of-articles-are-never-checked-against-the-clients-own#comment-54ac1ebe-6cfa-44d5-af6e-27978d7f3ac4)
- [ENG-313 — corrected numbers, no enforcement recommendation](https://linear.app/a47-media/issue/ENG-313/a-clients-red-line-is-honoured-4-times-in-7-the-gate-now-measures-it#comment-984d4960-94c7-4e1e-9503-715ba5850046)
- [ENG-371 — same-cause verdict: no](https://linear.app/a47-media/issue/ENG-371/damans-confirmed-20-word-sentence-cap-was-broken-and-nothing-noticed#comment-ee1a5b4d-f364-41e1-ad6e-47e36e239d3a)
<!-- routing:end -->

---

### Reproducing this

```bash
npx tsx scripts/eng368-verdict-coverage.ts
```

Read-only. The window is pinned to constants in the script, so a re-run reproduces this table
rather than a moving one.
