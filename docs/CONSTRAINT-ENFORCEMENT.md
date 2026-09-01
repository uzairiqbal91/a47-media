# Constraint Enforcement (the four lens rules)

> **A lens EDIT no longer withdraws a client's constraints (ENG-404 / KD19, prod 2026-08-25).**
>
> `save_master_lens_version` used to carry exactly one writer column onto the new version
> (`writer_target_article_words`) and leave the other fourteen NULL — including
> `writer_constraints_confirmed_at`. `resolveWriterConstraints` reads a NULL attestation as "this
> client confirmed nothing" and serves `HOUSE_DEFAULT_CONSTRAINTS`, where both `forbid*` are FALSE.
> So every ordinary master-lens edit silently disarmed enforcement for that client, and nothing said
> so. It fired once, on an archived workspace, before any content was generated under it; six active
> workspaces holding a confirmed agreement were one edit away.
>
> All fifteen now ride across from the replaced row. Carry-forward, not re-confirmation: editing lens
> TEXT does not withdraw an agreement to a word band, and requiring re-confirmation after every edit
> would make the safe act — fixing a typo — also the act that disarms enforcement. Carry-forward also
> never INVENTS an agreement: a client who confirmed nothing still gets house defaults.


*Extracted from CLAUDE.md, August 2026. Covers ENG-250, ENG-268, ENG-269, ENG-270.*

**LIVE on every workspace since 2026-08-08.** The four lens rules edit real client
articles at the writer ARTICLE seam. This is not detect-only.

Related: [SOURCE-FIDELITY.md](SOURCE-FIDELITY.md) ·
[writer-constraints-confirmation runbook](runbooks/writer-constraints-confirmation.md) ·
[`docs/solutions/`](solutions/)

---

## Where it is wired

Enforcement is wired at the **writer ARTICLE seam ONLY**. The four lens rules act via the
whole-piece **annotation loop** (`enforce-constraints.ts`):

> scan → annotate with measured values + limits → nonce-wrapped Sonnet 4.5 F3 rewrite →
> re-scan, ≤2 passes, **ship the BEST gate-clean candidate**

They **NEVER** act via the Haiku span-rewriter.

`SHIPPED_SLOP_CONFIG.detectOnly` still holds all 31 patterns — **do NOT "finish the job" by
narrowing it**; that ADDS the broken span-rewriter path (KD15).

### Seam licence

`SEAM_EDITABLE_PATTERN_IDS` (pipeline-text only, R44) **AND** `isArticleTextFormat` — a
video script's bracketed cues are not prose. The workspace R27/R11 declaration binds the
loop like the filter.

**ENG-447 made the licence a function of a second switch.** `enforceableIdsAt(seam, { live })`
returns the four lens ids as before; when the anti-slop filter's live switch names the
workspace it returns those four **plus sixteen catalogue ids** — every `repair: 'structural'`
pattern, and `em-dash` / `title-case-heading`, whose individual instances can turn out
unrepairable (`disposition: 'structural'`). Those sixteen are a reviewed literal
(`LIVE_LOOP_CATALOGUE_PATTERN_IDS`), not a filter over the catalogue: every id in it is an id
whose repair a model performs on a real client's prose.

Two boundaries the switch does **not** move, and both are deliberate:

- **It never widens the SEAM.** R44's boundary is evidence about the loop's measured behaviour
  on article prose. No environment variable is evidence about a carousel.
- **It never admits a MECHANICAL instance.** The deterministic swaps run first (ENG-447 U6), so
  a mechanical tell has already been repaired; annotating it would point the model at a span
  that no longer exists, or buy with a model call what a lexicon answers for free.

A catalogue tell inside the **closing block** is recorded and never annotated. The
closing-block byte-identity gate rejects any candidate that changes the last two paragraphs,
so annotating one would spend both passes on a span the loop was never permitted to change —
measured during implementation, outcome `original-kept` with two wasted model calls. The lens
question/exclamation rules never reach that state because `measureLensViolations` declines to
fire them in the window; the catalogue rules have no carve-out of their own, so the scan
applies it.

### Parity gates

Every pass must hold **furniture parity vs the ORIGINAL** (`furniture-parity.ts`):
sign-correct ORDERED figures via `judged-content.ts`, links, citation markers, headings,
blockquote/fence CONTENT, list items, emphasis counts — plus finish_reason / tail
truncation gates.

Thresholds come **ONLY** from `resolveWriterConstraints` (the deriver is pinned
unreachable).

Time budget = the seam-ceilings **45s residual, 20s/call**.

---

## The switch is a CONJUNCTION and both halves fail closed

- `CONSTRAINT_ENFORCEMENT_ENABLED` must be exactly `'true'`, **AND**
- `CONSTRAINT_ENFORCEMENT_WORKSPACES` must name the workspace (comma-separated ids;
  `*` alone = all; `*` **mixed with ids is REFUSED**).

Unset / empty / unlisted, or a call that cannot say which workspace it holds ⇒
`not-allowlisted`, no edit.

**Production now sets `CONSTRAINT_ENFORCEMENT_WORKSPACES='*'`** — every workspace,
including every newly onboarded one, with no per-workspace enrolment step (operator
decision 2026-08-08). The conjunction and its fail-closed behaviour are UNCHANGED: lose the
env var and the loop stops editing, which is why `*` is a **deployed config and not a code
default**.

`workspaceId` is **REQUIRED** on the input — it was optional for one PR and the parity
harness silently measured nothing.

---

## ENG-269 — Every decline writes a record, and the call site no longer gates the call

`enforceConstraints` runs for **any** text body. The two conditions that used to guard it
are now **REQUIRED inputs**:

| Input | Missing/false ⇒ decline reason |
|---|---|
| `articleText` (`isArticleTextRequest(format_intent.description)`) | `not-article-text` |
| `declarationLoadFailed` — an **explicit flag** | `declaration-load-failed` |

`declarationLoadFailed` must **NEVER** be inferred from `declaration === undefined`, which
legitimately means "personal run". Both refuse before any scan or model call.

> **Do NOT re-add a call-site gate.** A skip that writes nothing is ambiguous between a
> correct stand-down, an undeployed build, and a broken call site — that cost real debugging
> time twice.

### Scope the invariant precisely

For a **TEXT** run with a **resolvable article body**, an absent
`runs.metadata.constraint_enforcement` means **the code is not deployed**.

It does **NOT** generalise. Two caller-side conditions still write nothing and both are
correct:
1. A **non-text modality** (audio / video / carousel / image never reach this seam).
2. A text payload `resolveArticleBody` **cannot resolve** — a fixed-spec Tweet Thread's
   `{thread_hook, tweets[]}`, a Newsletter's `sections[]`.

### Decline order — most-specific first

```
seam → disabled → declaration-load-failed → workspace-disabled → not-article-text → not-allowlisted
```

When two reasons hold, the record names the one that would **STILL hold after the other was
fixed**.
[Convention](solutions/conventions/a-correct-skip-must-record-that-it-skipped.md)

---

## THREE-LAYER STANDARD, most specific wins

1. A workspace's **operator-confirmed `writer_*` columns** on its definitive
   `lens_versions` row, via `resolveWriterConstraints`.
2. Otherwise **`HOUSE_DEFAULT_CONSTRAINTS`** — 20 words/sentence, 4 sentences/paragraph,
   **both `forbid*` FALSE**, so an unconfirmed client is never held to a rule it never
   agreed to.
3. A workspace **opts OUT entirely** with `slop_filter.disabled` in its guideline (R27 →
   `workspace-disabled`). **This check runs BEFORE the allowlist**, so an opt-out is honoured
   and RECORDED regardless of enrolment.

---

## ENG-270 — The fidelity comparator must not fire on a SENTENCE SPLIT

A sentence split is **the loop's own repair**. Measured by replaying the 4 runs that shipped
unrepaired: **23 of 26 rejection reasons were false alarms.** Two arms were fixed and both
narrowings are load-bearing.

### (a) `judgedQuotations` folds boundary punctuation only

Folds `.` `,` `;` `:` — a split moves the full stop inside the marks
(`"stand down"` → `"stand down."`).

`?` and `!` are **deliberately NOT folded**: a quoted question turned into a statement is a
**fact change**.

### (b) `judgedAttributions` splits attribution by ROLE CERTAINTY

**Only** unambiguous cues enter the **POSITIONAL** multiset:
- `according to`, `reported by`, `per`
- bracketed labels
- the speaker-before-verb arm (`<Name> said`)

**`said X` / `told X` do NOT.** The same surface also spells the subject of a reported
clause (`He said Netanyahu will…` credits Netanyahu with nothing), and in
`Trump told Reuters` the name is the **LISTENER**.

Every other cue-touched name is held by a **PRESENCE guard** instead: it must still exist
somewhere in the other text.

> **Position may move; the noun may not appear from nowhere or vanish** — which is exactly
> what a sentence split does and does not do. A swapped or dropped attribution still fires.

### Do NOT reintroduce a lexicon of following-words

The first cut did, and because **NOTHING else in `furnitureRegressions` compares entities**,
a dropped token was compared by nothing — a **swapped head of state compared EQUAL** — while
the same lexicon manufactured a new false alarm (`Reuters obtained` vs
`Reuters has obtained`), since it keyed on a word the rewriter controls.

**Do NOT "restore" either arm to its broad form.** Over-reporting is only the harmless
direction when the false alarm is *uncorrelated* with what the editor does — and here it was
*caused* by it.
[Writeup](solutions/logic-errors/a-gate-that-refuses-the-repair-it-licenses.md)

---

## ENG-270 — The rewriter's response contract is a NONCE-DELIMITED BLOCK

Not `{"body": …}`. Quote-dense prose returns raw `"` inside the JSON string value and failed
to parse on *every* trial of the quote-densest real article; an emoji heading came back as a
broken surrogate.

The legacy JSON shape stays **only as a fallback**. A missing **CLOSING** marker is
`unparseable`, never a partial body.

Both parity pins moved deliberately so pre-ENG-270 results files refuse to resume:

| Pin | Value |
|---|---|
| `f3PromptFingerprint` | `5520c98e4258` |
| `LOOP_FINGERPRINT_PIN` | `f2cc2734ef18` |

### A rejection is only diagnosable if the refused candidate is kept

`onRejected` is the observer that makes that possible (mirror of `onCandidate`; production
passes nothing). `scripts/eng270-replay-rejections.ts` replays a persisted body —
**validating its reconstruction against the record's own `violationsBefore` before believing
a word of it**.

---

## Deployment status as of the 2026-08-08 widening

- **31** onboarded workspaces
- **17** with a definitive lens
- **8** with confirmed constraints

So **most live clients are currently edited to house defaults.**

Measurement behind the decision is
[`docs/analysis/2026-08-08-eng268-ship-improved-evidence.md`](analysis/2026-08-08-eng268-ship-improved-evidence.md)
(86% repaired, 29 real articles) and was taken on **ONE TEST workspace** — treat real-client
convergence as **unmeasured** until records accumulate.

- `lens-body-question` first fired on real output 2026-08-08.
- **`lens-body-exclamation` has still never fired** — the writer complies upstream, so it may
  be unexercisable by normal generation.
- Closing-block length flags are **recorded, never repaired**. Since ENG-447, so are
  closing-block catalogue tells.

## ENG-447 — what changes when the live switch is on

`CONSTRAINT_ENFORCEMENT_VERSION` moved 5 → 6 and the claim-check parity tripwire fired, as
designed. The exposure is the largest this loop has taken: sixteen more rules repaired means
more pieces reach the claim check having been rewritten, and each rewritten piece has moved
further from the writer's text than any previous version could move it.

**The 86% repair figure and the ENG-272 voice result were both measured with FOUR annotated
rules.** This loop's behaviour with twenty is unmeasured until R16's post-flip voice test runs.
Two properties observed while building it are worth carrying into that reading:

- **The catalogue rules interact.** Repairing an em dash by splitting the clause creates
  `dramatic-fragmentation` in its place; the count does not fall, the strictly-reduces rule
  declines, and the piece ships with the dash. The gates behaved exactly as designed — but it
  is a plausible reason for the Mission Control tile's number to stall short of zero.
- **The annotation is the catalogue's own `repairNote`, quoted.** This module inventing its own
  phrasing for "what to do about a colon reveal" would be a second definition of the rule,
  sitting one module away from the first and free to drift from it.
