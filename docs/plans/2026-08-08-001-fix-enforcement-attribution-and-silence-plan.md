# ENG-270 + ENG-269 — the rewriter must stop garbling attribution, and a skip must stop being silent

*Planned 2026-08-08. Two independent PRs off `main`, ENG-270 first.*

> **AMENDED 2026-08-08 after U0 — Track A was re-scoped, with the operator's approval.**
>
> U0's whole purpose was to test the issue's premise before building on it, and the premise did not
> survive. Replaying the four failing runs with the refused candidates captured showed **23 of 26
> rejection reasons were false alarms** on rewrites that moved no fact
> (`docs/analysis/2026-08-08-eng270-rejection-diagnosis.md`). The speech-skip described in U1 below
> was therefore **not built** — it would have suppressed repair on the sentences the loop handles
> correctly, to avoid alarms that were not real. What was built instead:
>
> 1. `judgedQuotations` folds boundary punctuation (`.,;:` — never `?`/`!`), the rule the figures
>    arm already carries with the same written rationale;
> 2. `judgedAttributions`' cue-first arm stops reading a reported clause's subject as the speaker;
> 3. the response contract moved from `{"body": …}` to a nonce-delimited block, because quote-dense
>    prose broke JSON string escaping deterministically.
>
> Consequences for the decisions recorded above: the "skipped but still counted" semantics and the
> "`enforced` becomes unreachable on quote-heavy pieces" trade-off are **moot** — nothing is
> skipped, so nothing becomes unreachable. `CONSTRAINT_ENFORCEMENT_VERSION` stays at **2**: the
> record shape did not change. Both parity fingerprints moved deliberately.
>
> U0's own validation, on the same four pieces: piece 1 went from **0 of 3 trials repaired to 3 of
> 3**; the others follow in the post-fix evidence doc.

| | ENG-270 (critical) | ENG-269 |
|---|---|---|
| what | the constraint rewriter garbles attribution on quote-heavy articles, the parity gate refuses the pass, and the piece ships with every violation intact | a non-article piece writes NO enforcement record, so a correct stand-down is indistinguishable from a broken call site |
| blast radius | edits real client prose on **every** workspace (`CONSTRAINT_ENFORCEMENT_WORKSPACES='*'`) | telemetry only — `runs.metadata.constraint_enforcement` |
| branch | `andreteow01/eng-270-the-constraint-rewriter-garbles-attribution-on-quote-heavy` | `andreteow01/eng-269-a-non-article-piece-records-no-enforcement-outcome-so-a` |
| merges | first | rebases onto ENG-270 |

**Decisions taken at planning (yours):** adaptive skip (not unconditional) · skipped quote violations stay counted, so `enforced` becomes unreachable on those pieces · new pass mode + withheld count, record version → 3 · diagnose the rejections before building · corpus run gates the merge, then straight to `*` · two independent PRs · done includes an analysis writeup, a solutions writeup, CLAUDE.md and Linear.

---

## Track A — ENG-270

### What is actually happening today

`enforceConstraints` annotates every enforceable violation and asks Sonnet 4.5 for a whole-piece
rewrite. When the over-long sentence *is* reported speech, the rewrite moves who-said-what;
`furnitureRegressions` → `judgedContentMoved` reports `attributions` or `quotations`; the pass is
rejected; **`basisText` and `basisEnforceable` are left unchanged**, so pass 2 re-asks the identical
question and is rejected the same way (`enforce-constraints.ts:1033-1048`). No candidate survives,
`best` stays null, the targeted attempt is skipped, and the original ships with all N violations.

That "pass 2 is currently a pure re-roll" is the lever: **the fix needs no extra model call and no
change to the seam's time budget** (which is at exactly zero slack — 45s residual, 20s per call,
2 full + 1 targeted).

### U0 — diagnose before building (gate on the result)

The record stores `rejectedReasons` but never the rejected candidate, so nothing on disk shows
whether those rejections were real attribution damage or `judgedAttributions` over-firing on a
legitimate split — and its own docblock says it errs toward over-reporting. The issue's premise is
plausible; it is not evidenced. Cost of checking it: ~$1–2 and one build unit.

**The corpus is already on disk and its bodies are intact.** Every failing run was `original-kept`,
which means the persisted body *is* the writer's original:

| run | tag | reasons | violations |
|---|---|---|---|
| `e8576191-cef4-4f25-aa25-409d2e5650fd` | prefix | `quotations, attributions, attributions` | 18 → 18 |
| `3cb945e5-f3e4-4478-9d47-ae8f4366245d` | postfix | `attributions, attributions` | 8 → 8 |
| `da9762c8-88d5-412e-a26d-f63f3d61d492` | postfix | `attributions, attributions` | 8 → 8 |
| `0ce8ad37-ffef-486e-8cc2-7cb2e8d86e86` | postfix | `quotations, unparseable` | 7 → 7 |

**Build:**

1. `onRejected?: (pass, candidate, reasons) => void` on `EnforceConstraintsInput` — the exact
   observer contract `onCandidate` already sets: void return, called after every decision the pass
   makes, wrapped so a throwing observer cannot fail a pass, production passes nothing. This is
   permanent value, not scaffolding: it is what makes the *next* rejection diagnosable.
2. `scripts/eng270-replay-rejections.ts` — loads those runs, reconstructs the pre-enforcement body
   (persisted body minus the appended structural `Sources:` footnote, which the loop runs before),
   replays `enforceConstraints` with the observer, and writes `(original, candidate, reasons,
   attribution-set diff)` per rejection.
3. **The reconstruction validates itself**: re-scan the reconstructed body and require
   `violationsBefore` / `enforceableBefore` to equal the values the stored record already carries.
   If they disagree, the reconstruction is wrong and the diagnostic says so instead of measuring a
   different string. (This is the ENG-170 lesson applied to an instrument.)

**Then I read every captured pair by hand** and classify each rejection: *real damage* (a name,
outlet or quotation genuinely moved/reworded) vs *comparator artifact* (the sets differ but no fact
did).

**Gate — this decides whether Track A proceeds as written:**

- mostly real damage → build U1 as planned;
- mostly artifact → **stop and come back to you.** The right fix would then be in the comparator,
  which ENG-270 explicitly forbids loosening, so that is your call and not mine to make silently.

### U1 — the speech-safe retry

New `src/lib/content/slop/speech-spans.ts`:

```ts
// A violation span is speech-bearing iff editing it could move the very sets the gate compares.
// Keyed to the gate's OWN extractors, never a second speech detector — a twin would drift, and
// the whole point is to stop asking for edits this gate will refuse.
isSpeechBearing(v) = judgedAttributions(v.text).length > 0 || judgedQuotations(v.text).length > 0
```

Applied to `sentence_length`, `body_question`, `body_exclamation` — **not** `paragraph_length`.
A paragraph flag asks for a blank line, which cannot move an attribution if the model complies, and
a paragraph in news prose almost always contains one; withholding it would forfeit safe repair for
nothing. (Flagged as a knob: if U0 shows paragraph flags in the rejection set, this changes.)

Loop changes, all inside `enforceConstraints`:

- a `speechSafe` latch, set when any pass's `rejectedReasons` contains `attributions` or
  `quotations`, **sticky for the rest of the call** (the next full pass *and* the targeted attempt);
- when set, the annotated set is filtered through the predicate. Pass 2 then re-annotates the same
  basis with the speech-bearing spans withheld — the call it was going to spend anyway;
- `EnforcementPassRecord.mode` gains `'full-speech-safe'`; the pass carries
  `speechSpansWithheld: number`;
- **narrowed set empty** ⇒ do not call the model. Push a pass record
  (`mode: 'full-speech-safe'`, `violationsAnnotated: 0`, `accepted: false`,
  `rejectedReasons: ['no-annotatable-spans']`) and stop, so the targeted attempt is not spent on
  spans it may not annotate either. A decline that writes a record — which is exactly ENG-269's
  doctrine, applied here at the same time;
- the targeted attempt filters `best.enforceable` through the same predicate when the latch is set;
- `CONSTRAINT_ENFORCEMENT_VERSION` → **3**, with the v2-vs-v3 note the field's docblock requires.

**Unchanged on purpose:** the ship rule, the counting, `furnitureRegressions`, and every threshold.
A withheld violation stays in `enforceableBefore` and in every candidate's re-scan, so it counts on
both sides of `best < before` — the comparison stays valid, and a quote-heavy piece lands
`'improved'`, **never `'enforced'`**. That is the semantic you chose and it must be written into the
outcome docs, because a convergence rate quoted without it will read as a regression.

`buildEnforcementPrompt` is byte-unchanged (only its inputs change), so the parity harness's pinned
`f3PromptFingerprint() === '738175f01711'` must still pass — asserted, not assumed.

### U2 — tests

- **the quote-heavy fixture the issue asks for**, taken from a real captured U0 body (trimmed), in
  `enforce-constraints.test.ts`: pass 1 rejected on `attributions` → pass 2 runs speech-safe with a
  smaller `violationsAnnotated` → accepted → `'improved'`;
- mutation proofs, each must fail on the mutation: latch never set (pass 2 re-rolls identically,
  piece ships unrepaired); predicate always false (withheld count 0); predicate always true
  (`no-annotatable-spans`, no second call); latch not sticky (targeted attempt re-annotates the
  speech spans);
- pieces with no attribution rejection are **byte-identical in behaviour to today** — pinned by an
  existing-test-unchanged assertion plus a prompt-equality check.

### U3 — the paid acceptance run

```bash
npx tsx scripts/eng262-real-corpus.ts --n 30 --ceiling 30 --tag eng270-postfix
```

Baseline is the existing `postfix` tag (current `main`, post-ENG-268): **19 enforced · 5 improved ·
4 original-kept · 1 clean · 1 error**, rejection mix `attributions ×4, figures ×2, quotations ×1,
unparseable ×1`.

- **Pairing first**: the runner picks the newest 30 `news` rows, so news created since 2026-08-08
  would silently change the corpus. I will pin the comparison to the same `newsId` set the baseline
  file carries (a `--news-file` flag, or a verified id match) — an unpaired "improvement" is not one.
- **Pass criterion (the issue's):** `attributions` rejections move toward zero **while `figures` and
  `factDiff` rejections do not move at all**. If those move, the gate was weakened rather than the
  rewriter improved, and the change does not merge.
- **Honesty caveat that goes in the writeup, not just here:** the whole failure population is 4
  rejections in 30 pieces. 4 → 0 is not statistically significant on its own; the argument for the
  fix is the *mechanism* plus U0's hand-read of the rejections, and the corpus run is a check that
  nothing else regressed. It will be stated that way and not as a rate claim.

### U4 — docs

`docs/analysis/2026-08-08-eng270-speech-safe-retry-evidence.md` (U0 classifications + the paired
before/after table) · a `docs/solutions/` writeup for the shape *"a gate refuses the repair it was
built to license"* · the CLAUDE.md enforcement bullet gains the speech-safe retry and the
"`enforced` is unreachable on quote-heavy pieces" consequence · Linear comment + status on ENG-270.

---

## Track B — ENG-269

### The load-bearing change

Today the call site is `if (isArticleTextFormat && sharedDeclaration !== undefined)`
(`pipeline.ts:1054`), and the metadata write lives inside it. **The call becomes unconditional for a
text-modality body, and the two new declines move inside `enforceConstraints`** — one function owns
"decline *and* record", which is the only arrangement where an absent record stops being ambiguous.

### U1 — two new outcomes

`not-article-text` and `declaration-load-failed` (the issue is explicit that the second must not be
folded into the first). New input fields:

- `articleText: boolean` — REQUIRED, following `workspaceId`'s precedent: as an optional field it
  degrades silently to "article" and the veto stops being recorded, which is this issue's own bug
  wearing a new hat.
- `declarationLoadFailed?: boolean` — an **explicit** flag, never inferred from
  `declaration === undefined`. Undefined legitimately means "no workspace context" for personal runs
  and every unit test; inferring would label all of them a load failure.

Check order inside the function (existing precedence preserved, new checks slotted by what they
depend on):

```
seam-not-enforceable → disabled → declaration-load-failed → workspace-disabled(R27)
                     → not-allowlisted → not-article-text → scan
```

`declaration-load-failed` sits above `workspace-disabled` and `not-allowlisted` because both of
those read a declaration we failed to load — a workspace that may have opted out must not be
recorded as merely un-allowlisted. `workspace-disabled` stays above `not-allowlisted` for the reason
already written into the code: an opt-out must be recorded as an opt-out regardless of enrolment.

No version bump here — additive enum values, and ENG-270 already takes `3`. ENG-269 must **not**
bump independently or two different shapes ship as v3.

### U2 — the risk this transfers, and how it is held

Today a prose rewriter cannot touch a video script *by construction* (the call never happens). After
this change the call always happens and the refusal is internal. Held by: the veto being checked
**before any scan or model call**, and by tests asserting, for the veto path, that the returned text
is byte-identical, `passes` is empty, and the injected `callModel` was **never invoked**.

### U3 — tests

- a run whose `format_intent.description` names a non-article form records `not-article-text`;
- an ordinary article still records `enforced` / `improved` / `clean` / `original-kept`;
- a thrown `loadWorkspaceDeclaration` records `declaration-load-failed`, and a personal run
  (no workspace) does **not**;
- **the mutation the issue names**: make `isArticleTextRequest` always return true → the
  non-article assertion must fail.

### U4 — docs

`docs/solutions/` writeup for *"silence cannot say which of three states you are in"* · CLAUDE.md
gains the two outcomes and the "absence now means not-deployed" reading · Linear comment + status.

---

## Parallelism, merge order, CI

The two tracks touch one shared file at two non-adjacent places: ENG-270 in the loop internals and
the version constant, ENG-269 in the `EnforcementOutcome` union and the early-return ladder. Real
work is independent; the conflict is the union and the version constant, resolved once when ENG-269
rebases. ENG-270 merges first because it is the one changing client prose and it carries the paid
measurement.

Before merging either: **check `main` is green by failing test _names_, not counts** — a red `main`
is stop-the-line (ENG-222), and `Trigger.dev deployment` + `rpc-trycatch-guard` red on every PR here
for environmental reasons that are already documented.

## Spend and sequencing

| step | cost | when |
|---|---|---|
| U0 replay diagnostic (4 runs, ≤3 Sonnet calls each) | ~$1–2 | before building U1 |
| U3 acceptance corpus (30 real articles, `--ceiling 30`) | ~$9 | after U1/U2, gates the merge |

Both run against the `xyz-2` test workspace on the production Supabase, which is how every prior
enforcement measurement was taken.

> **One thing to confirm at approval:** you approved "the diagnostic rides the run we're already
> paying for". Sequenced that way it would mean a *second* full corpus run pre-fix (~$9 more),
> because the run we are paying for is the post-fix arm. The replay above gets the same answer from
> the four bodies that actually failed, for ~$1–2, and it replays a **fixed** corpus so the
> before/after is paired rather than regenerated. That is what is planned; say the word if you'd
> rather I burn the second full run instead.

## Open risks

1. **U0 may refute the premise.** If the rejections are comparator artifacts, the planned fix
   forfeits repair to satisfy a false alarm. That is why U0 gates U1 rather than running beside it.
2. **n is small.** 4 rejections in 30 pieces. The corpus run can confirm "nothing else regressed"
   far better than it can confirm "attribution damage is fixed".
3. **`enforced` becomes unreachable on quote-heavy pieces** by design. Every place that quotes a
   convergence number — the runner's summary, the analysis docs, CLAUDE.md — has to say so, or the
   next reader reports a regression that is the fix working.
4. **The corpus set can drift** if new `news` rows landed since 2026-08-08; pinned by id.
5. **Nothing here touches the veto rules themselves** (`article-text-format.ts`), which ENG-269 puts
   out of scope in as many words.
