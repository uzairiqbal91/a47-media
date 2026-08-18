# ENG-287 — is a footnote's attribution validated at write time?

**Date:** 2026-08-18 · **Issue:** ENG-287 · **Plan:** [`docs/plans/2026-08-18-1407-chore-eng287-attribution-investigation-plan.md`](../plans/2026-08-18-1407-chore-eng287-attribution-investigation-plan.md)
**Method:** static code trace, head `66d5c76d`. **No model calls, paid or otherwise. No product code changed.**

ENG-287 was opened on the finding that 42% of the publish gate's objections on articles an editor
would have published are wrong-outlet attributions — a claim credited to an outlet whose excerpt does
not carry it ([`2026-08-09-eng278-u5-the-gate-was-right.md`](./2026-08-09-eng278-u5-the-gate-was-right.md)).
The ticket forbids building a fix until ENG-277 re-measures the refusal rate on post-`7adf9f00`
bodies, because every audited article predates that fix. What is safely knowable now is a **code
fact**, not a measurement. This document establishes two of them and drafts the re-scope.

---

## R1 — Does anything validate a citation marker at write time?

**No. Nothing in the write path maps an in-text citation marker to a source, and nothing checks
whether that source's excerpt supports the sentence carrying it.** The marker and the numbered list
are produced by two processes that never meet: the model writes the markers, the server appends the
list, and no code compares them.

### The trace, hop by hop

This is the free-form text path — the one the agent uses. Every hop is `file:line` at `66d5c76d`.

| # | Hop | Where | What it does about attribution |
|---|---|---|---|
| 1 | Evidence assembled | `src/lib/automation/pipeline.ts:879` → `src/lib/content/claim-check.ts:253` | Builds the verified-set string. Frames each entry `[n] Outlet: <name>\nVerified excerpt: ` (`claim-check.ts:227`) over the **excerpt-bearing subset only** (`claim-check.ts:256-257`, `if (!excerpt) continue`). |
| 2 | Evidence handed to the writer | `pipeline.ts:1249` (block), `:1258` (wrapped) | `## VERIFIED SOURCE EXCERPTS`, injected into the writer's user prompt at `:1315`. Tells the model the gate will check every claim against exactly this text. |
| 3 | Marker instruction injected | `sources.ts:206` used at `pipeline.ts:535`, `:1330`, `:1521` | `NO_MODEL_SOURCES_BLOCK_RULE`. On markers it says one thing (`sources.ts:211`): *"Superscript or numbered in-text citation markers are fine, and remain encouraged where the creator's guideline asks for them."* That is **permission**, with no contract about what a marker must point at. The rest of the rule forbids the model writing its own closing list. |
| 4 | Model writes; output parsed | `pipeline.ts:1527` `parseAIResponse` | Free-form JSON envelope. No structured field carries citations. The only format envelope validated is `blogPostOutputSchema` (`:1535`) — shape, not citations. |
| 5 | Marker rejections | `pipeline.ts:590`, `:1568`, `:2100`, `:2135` (+ repair guards `:1851`, `:1986`) | All six call `hasUntrustedSourcesMarker` (`sources.ts:227`) — a **presence** test for a model-authored *"Sources"* heading (`sources\s*:` plus a section-label grammar). None of them reads an in-text marker, and none opens the source array. |
| 6 | Body mutators (anti-slop, §15 repair) | `pipeline.ts:1581` (anti-slop), `:1998` (§15 repair) | `citationMarkers()` (`slop/furniture-parity.ts:67`) extracts `⁰¹²³`, `[^n]`, `[n]`; `judgedAttributions()` (`slop/judged-content.ts:228`) extracts outlet names. Both feed **before/after parity** comparators (`judged-content.ts:334`): *did this rewrite drop or move one?* Neither ever sees the verified source set. |
| 7 | Footnote appended | `pipeline.ts:2117-2118` → `sources.ts:276` → `sources.ts:258` | `formatSourceFootnote` numbers `normalizeSources(sources)` `1.`…`N.` (`sources.ts:259-262`). It reads the source array and the body's *existing text* only to avoid a double-append. It never parses the body for markers. |
| 8 | Persisted | `pipeline.ts:2155` | `insertPayload.sources = provenanceSources`. |

**There is no hop 9.** The write path ends at the insert. Nothing between the prompt and the row
performs a marker→source lookup.

### The structural reason it *cannot* be validated today: the two lists are numbered off different sets

This is the finding that matters most for the re-scope.

- The writer sees `[1] Outlet: …`, `[2] Outlet: …` — indices assigned in `buildVerifiedSet` over
  **only the sources carrying an excerpt** (`claim-check.ts:256-257`).
- The reader sees `1. <label> — <url>`, `2. …` — indices assigned in `formatSourceFootnote` over
  **every normalized source** (`sources.ts:259-261`).

`normalizeSources` deliberately admits entries with no `excerpt` — legacy and citation-only rows, per
its own field docs (`sources.ts:25-38`). Whenever the cited set contains one, the writer's `[2]` and
the reader's `2.` name **different outlets**, silently, with nothing anywhere detecting the offset.

So the question "is marker *n* attributed correctly?" has no well-defined answer in the current code:
there is no shared index to check against. A write-time validator is not a check that was omitted —
it is a check that has no argument to take yet.

### Adjacent divergence, recorded so it is not re-discovered

On the **multi-article audio** branch, `provenanceSources` is reassigned at `pipeline.ts:1358` to the
union of every covered article's sources — *after* `verifiedSet` was built from the anchor article's
sources at `:879`. The text footnote is unaffected (the append is gated on `isTextFormat`,
`pipeline.ts:2117`), but the array persisted at `:2155` — the one `checkClaims` reads at publish — is
the union, while the writer read the anchor's set. That is ENG-170's writer/gate SET-divergence class
on a branch its scope did not reach. **Out of ENG-287's scope; not investigated further here.**

### Where validation *does* live, and why none of it is write-time

- **`citation-guard.ts`** — edit-time, one caller (`src/app/api/content-feed/[id]/edit-text/route.ts:5`).
  Extracts the trailing block's URL set (`citation-guard.ts:31`, `:56`) and blocks a save that drops
  one. It guards the **integrity of the list across an edit**, never a marker against a claim.
- **`checkClaims`** — publish-time, three callers and no more:
  `src/app/api/content-feed/[id]/publish/route.ts:159`, `src/app/api/social/wordpress/publish/route.ts:188`,
  `src/lib/agent/agent-tools.ts:1751`. **Zero calls from `pipeline.ts`.**

**The publish gate is the only thing in the system that ever judges whether an attribution is right.**
ENG-287's premise holds exactly as filed.

---

## R2 — Could the gate's per-sentence outlet check run at the writer seam?

**Mechanically yes; as a per-sentence check, no.** The judgement is already a pure function of two
strings, both of which exist in-process at the writer seam. But what it returns is a single verdict on
the whole body, and relocating it does not change that. A per-sentence check is a **new instrument**,
not a moved one.

### What the check consumes

`judgeGrounded` (`src/lib/ai/grounded-judge.ts:289`) takes:

- `untrustedText` — the verified-set string, capped at `MAX_MULTI_SOURCE_BODY_LENGTH` = 24,000 (`:146`);
- `checkedText` — the **whole shipping body**, capped at `MAX_CHECKED_BODY_LENGTH` = 24,000 (`:152`);
- one instruction; returns one enum verdict + a 0-10 score (`claim-check.ts:86-92`).

The outlet rule is one prompt line, enabled by `considerSourceLabels: true` (`claim-check.ts:364`),
rendered at `grounded-judge.ts:268`:

> "The SOURCE TEXT lists verified outlets, each labeled "Outlet:" with the excerpt verified from it.
> Those outlet labels ARE meaningful data — use them to check that every outlet the TEXT TO CHECK
> attributes a claim to matches an outlet present in the source text whose excerpt supports that claim."

The bracketed-tag half — the one that catches ENG-287's defect shape — is `CITATION_RULE`
(`claim-check-config.ts:251-258`):

> "Treat a bracketed outlet tag as a claim that THAT outlet's excerpt supports THAT sentence. If the
> sentence is instead supported only by a DIFFERENT outlet in the verified set, the attribution is
> wrong and the text is unsupported — being present in the verified set is not enough on its own."

### Verdict: the semantics are per-sentence, the delivery is whole-body

The instruction reasons about individual sentences but is explicitly framed as a whole-piece judgement
(`claim-check-config.ts:220`):

> "Judge the text as a WHOLE. One sentence you are unsure about, in a piece whose factual spine is
> otherwise excerpt-backed, is not grounds to reject the piece."

And the output schema has no room for a location: `verdicts: ['supported','unsupported','unclear']`
plus an integer score (`claim-check.ts:86-92`), with **no free-text field, deliberately** — the judge
reads attacker-influenced page text, so a free-text field it populates is a channel out of the sandbox
(the same reasoning that keeps `scripts/eng278-objection-probe.ts` offline, stated in its header).

**So even when the gate catches a wrong-outlet footnote today, it cannot say which one.** That is why
ENG-278's probe had to ask the judge offline to find out.

### Where a writer-seam variant would sit

`src/lib/automation/pipeline.ts`, in the slot the last marker rejection already occupies (`:2100`),
immediately before the append at `:2118`. Everything it needs is in scope there: `verifiedSet`
(built `:879`) and `resolveArticleBody(parsed)`.

**But that slot is before the footnote exists.** The `Sources:` list is appended at `:2118`; at `:2100`
the body has no numbered list to check a marker against. Running the check *after* `:2118` is possible,
but then a rejection discards a piece whose provenance block was already baked in. **The natural
insertion point is upstream of the very artifact ENG-287 is about** — which is the same conclusion R1
reached from the other side: there is no shared index at write time.

### Cost per article, from declared limits

| Dimension | Value | Source |
|---|---|---|
| Calls added | 1 | `judgeTrials: 1`, `claim-check-config.ts:427-433` |
| Model | `anthropic/claude-opus-5` | `claim-check-config.ts:121` |
| Timeout | 60s | `CLAIM_CHECK_TIMEOUT_MS`, `claim-check-config.ts:145` (the judge's own default is 15s, `grounded-judge.ts:61`) |
| Completion cap | 3,000 tokens | `grounded-judge.ts:126` |
| Retries | 1 | `grounded-judge.ts` call options |
| Money | **~$0.036 per article, measured** | `claim-check-config.ts:419` |
| Latency headroom | the writer's own model call already carries a 240s timeout (`pipeline.ts:1511`); the seam runs under the durable effect ledger, not a request | — |

Budget is not the blocker. **Failure mode is.** `judgeGrounded` fails CLOSED by design
(`grounded-judge.ts:340-347`): a provider outage returns the blocking sentinel. At the publish gate
that holds a finished piece, and the operator can retry or flip `CLAIM_CHECK_ENABLED`. At the writer
seam it would fail **generation** — the run dies and the work is lost. A writer-seam check therefore
needs its own posture decision before it needs any code.

If a repair loop is added on top, multiply everything: each rewrite→re-judge round is another
~$0.036 and up to another 60s.

### What a writer-seam check could not catch that the gate does

1. **Anything added after generation.** The WYSIWYG edit route and the agent's editing tools change
   the body after the writer seam; the gate judges the string that actually ships. A write-time check
   judges a draft. **This is an addition, never a replacement — the gate must stay.**
2. **The footnote itself**, at the natural insertion point, per the section above.

### And the per-sentence question, answered directly

Making this per-sentence is not a relocation. It needs a different question (*does excerpt k support
sentence j*), a different call shape (N calls, or one call returning spans), and a different output
schema — which reopens the free-text/sandbox decision above. It also carries a **re-measurement
obligation**: `claim-check-config.ts:394-425` records that the shipped pair (4% and 6% false flags,
100% detection over 218 judgements, 0 verdict flips) cost three people half a day each to establish,
and that **a change to that config object invalidates it**. A per-sentence variant is not covered by
that measurement and would need its own.

---

## Drafted ENG-287 re-scope

Paste whichever branch ENG-277's result selects. Both assume R1's answer above — *no write-time
validation exists* — which is settled and does not depend on ENG-277.

### Branch A — ENG-277's refusal rate falls materially below 46.4%

> **ENG-287 — close the citation-index gap (attribution fix deferred)**
>
> ENG-277 measured the post-`7adf9f00` refusal rate at **[X]%** against the 46.4% pre-fix baseline.
> The writer reading its own evidence accounts for most of the wrong-outlet attributions, so a
> write-time attribution *validator* is no longer justified by rate.
>
> What survives is the structural defect the ENG-287 investigation found
> (`docs/analysis/2026-08-18-eng287-attribution-investigation.md`): the writer's evidence block is
> numbered over the excerpt-bearing sources only (`claim-check.ts:256-257`) while the appended
> footnote is numbered over every normalized source (`sources.ts:259-261`). Any cited set containing
> an excerpt-less entry ships a body whose `[2]` and whose `2.` name different outlets. This is a
> correctness bug on its own terms, independent of the refusal rate.
>
> **Scope:** make the two numberings provably identical, or make the divergence impossible. Options,
> cheapest first — (a) number the appended footnote off the same filtered set the writer saw;
> (b) exclude excerpt-less sources from the cited set at persistence; (c) carry an explicit index on
> each `Source`. All are deterministic; none adds a model call.
> **Not in scope:** any judge at the writer seam. **The publish gate stays exactly as-is** (KD2).

### Branch B — the rate holds at ~46%

> **ENG-287 — write-time attribution check**
>
> ENG-277 measured the post-`7adf9f00` refusal rate at **[X]%**, statistically indistinguishable from
> the 46.4% pre-fix baseline. Giving the writer the right corpus did not fix attribution, so the
> defect is in how the writer cites, not in what it reads. A write-time check is now justified.
>
> **Do the deterministic fix first, and separately:** the citation-index divergence above
> (`claim-check.ts:256-257` vs `sources.ts:259-261`) must be closed before any validator is built —
> a validator has no well-defined index to check against until it is.
>
> **Then scope the check itself.** The investigation established the shape:
> - **Placement.** `pipeline.ts:2100` (before the append, no footnote to check) or after `:2118`
>   (footnote present, but a rejection discards a piece with provenance already baked in). Pick with
>   eyes open; this is the design's first real fork.
> - **Failure posture.** `judgeGrounded` fails CLOSED (`grounded-judge.ts:340-347`). At the writer
>   seam that kills the run, not the publish. A write-time check almost certainly wants
>   *annotate-and-continue*, not *block* — mirroring ENG-326's save-and-flag arm rather than the
>   publish gate.
> - **Cost.** ~$0.036 and up to 60s per article for one whole-body call; multiply per repair round.
> - **Instrument.** A per-sentence variant is a NEW judge, not a moved one: new question, new call
>   shape, new output schema, and its own measured false-flag/detection pair. `claim-check-config.ts:394-425`
>   records why the shipped pair may not be inherited.
> - **Constraint (unchanged, KD2):** `considerSourceLabels` and the wrong-outlet rule are not
>   negotiable. The gate is catching real defects and stays as-is; this is an addition upstream of it.

---

## R4 — Who runs ENG-277, and when

**Andre (operator), and before anything else in this area lands.**

**Why an operator, not a session.** ENG-277 is `npx tsx scripts/eng275-live-refusal-rate.ts`, re-run
unchanged — its own header names this as the intended use. It judges live-client bodies with Opus 5 at
real cost (the baseline run spent $2.83) and needs `NEXT_PUBLIC_SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY` and an OpenRouter key. Spending on live client data is an operator call.

**Readiness, measured 2026-08-18** (read-only database count, no judge calls, using the script's own
live-workspace filter — `archived_at IS NULL`, not personal, name not matching `/^xyz/i|/test/i`):

| | 2026-08-09 baseline | 2026-08-18 |
|---|---|---|
| live client workspaces | 6 | **7** |
| judgeable bodies | 37 | **55** |
| ... generated after `7adf9f00` | **0** | **18** |
| ... of those, carrying post-fix excerpts (so actually judged) | 0 | **18 — all of them** |

**ENG-277 is now runnable.** 18 post-fix bodies against the baseline's 28, and none of them would take
`checkClaims`'s silent pre-ENG-135-U3 skip, so the judged denominator is the full 18.

**But read the rate with the concentration in view: 13 of the 18 are Daman Markets**, 4
`andre-trungphan`, 1 A47 News. The 46.4% baseline spanned six workspaces. A post-fix rate computed on
this corpus measures Daman Markets more than it measures "live clients", and Daman Markets is the
workspace whose §15 requires a superscript marker on every factual claim (`slop/furniture-parity.ts:64`)
— i.e. the client most exposed to exactly the attribution defect being counted. Report the per-workspace
split alongside the headline, as the baseline did, and do not compare a Daman-dominated 18 against a
six-workspace 28 as though they were the same instrument.

Reproduce with `npx tsx scripts/eng275-live-refusal-rate.ts --dry` (corpus counts, free); the post-fix
split above needed one extra read-only query on `content_outputs.created_at` plus `buildVerifiedSet(...).hasPostFixEvidence`.

**The baseline is confounded the moment anything else lands.** Both ENG-276's retrieval changes and any
attribution fix move the same metric ENG-277 measures. Run it while the writer seam is still
`7adf9f00`-and-nothing-else, or the result cannot be attributed.

**Read these two before interpreting the result** — they change what a falling rate *means*:

- [`2026-08-09-eng275-live-workspace-refusal-rate.md`](./2026-08-09-eng275-live-workspace-refusal-rate.md)
  — the 46.4% (13/28) baseline. Two things carry forward: **13 of 13 refusals held over 3 trials**, so
  these are not judge noise; and the **denominator is bodies actually judged**, since `checkClaims`
  no-ops silently on pre-ENG-135-U3 excerpts. The first version of that measurement reported 35.1%
  by counting 9 never-judged bodies as passes.
- [`2026-08-09-eng276-angle-dilution.md`](./2026-08-09-eng276-angle-dilution.md) — ENG-276's
  thin-evidence and irrelevant-evidence causal chains are **disproved**, with the sign backwards
  (refused bodies carried *more* evidence than passed ones). So a falling rate after ENG-277 cannot be
  credited to retrieval, and a rate that holds cannot be blamed on it.

Also relevant: [`2026-08-09-eng278-u5-the-gate-was-right.md`](./2026-08-09-eng278-u5-the-gate-was-right.md)
withdrew the "75% of refusals are false flags" headline — it measured the reading packet, not the gate.
**Do not carry that figure into the ENG-277 write-up.** The 42% attribution share is from that same
document and stands.

---

## Limits of this investigation

- **Static trace only.** No article was generated, sampled or judged; no model call was made. The
  claim "nothing validates a marker at write time" is a claim about the code at `66d5c76d`, and it is
  the kind of claim static reading settles.
- **The free-form text path is traced end to end.** The other four writer branches share the system
  prompt injection (`pipeline.ts:1521`) and the same append funnel, so R1's answer covers them; the
  multi-article audio divergence noted above is the one branch-specific finding and is flagged, not
  resolved.
- **R2 is a feasibility answer, not a design.** Placement, failure posture and instrument shape are
  named as forks with their evidence, not decided.
- **No re-derivation of the objection list.** Per R5, the 42% figure is cited from ENG-278 U5; if
  objection data is needed again, re-run `scripts/eng278-objection-probe.ts`.
