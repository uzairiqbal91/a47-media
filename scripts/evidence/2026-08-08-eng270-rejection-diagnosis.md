# ENG-270 U0 — what the fidelity gate actually refused

*Measured 2026-08-08. Replay of the 4 ENG-262 corpus runs that shipped unrepaired, 3 trials each,
18 rejections captured, $0.45. Runner: `scripts/eng270-replay-rejections.ts`.*

ENG-270 states: *"The gate is doing its job — it caught a real fidelity regression every time it
fired."* **On this evidence that is not so.** Of 26 rejection reasons captured, 23 are false alarms
raised by the comparator on a rewrite that changed no fact, and the 3 real ones are not about
reported speech at all — they are the JSON transport mangling the body.

The issue's prescribed fix — withhold speech-bearing sentences from the annotation — would suppress
repair on exactly the sentences the loop repairs correctly, in order to avoid alarms that are false.

## How it was measured

Every failing run in the ENG-262 corpus is `original-kept`, so the body persisted on
`content_outputs` **is** the writer's original — no regeneration was needed. Each body was
reconstructed by stripping what production appends *after* the loop (the structural `Sources:`
footnote and the inline `![](url)` blocks), and the reconstruction was **validated against the
`violationsBefore` the stored record already carries**: 18 / 8 / 8 / 7, all four exact. Then
`enforceConstraints` was replayed with the new `onRejected` observer capturing the refused candidate.

## The classification

| reason | n | verdict |
|---|---|---|
| `attributions` | 11 | **artifact** — `He said <Name>` where the name is the SUBJECT of the reported clause |
| `quotations` | 10 | **artifact** — a full stop moved inside the quote marks; no word changed |
| `factDiff:numbers` | 2 | **artifact** — `900+ pounds` re-rendered as `more than 900 pounds` |
| `unparseable` | 2 | **real defect** — unescaped `"` inside the model's JSON string; the 3-layer repair failed |
| `headings` | 1 | **real damage** — a heading's emoji came back with a broken surrogate (`�🚫`) |

### 1. `attributions` — the cue-first arm reads the wrong noun as the speaker

All three pieces produced the identical shape. Splitting a long sentence — the loop's signature
repair — creates `He said <Name> will …`, and `ATTRIBUTION_RE`'s `(?:said|told|…)\s+(Name)` arm
cannot tell an inverted attribution (`said Reuters`) from the subject of the reported clause:

```
original : President Trump told reporters the US has had 'very good talks' with Iran in the last
           24 hours and that Netanyahu will do 'whatever I want' on strategy, as Japan's Nikkei…
candidate: … He said Netanyahu will do 'whatever I want' on strategy.
                    ^^^^^^^^^^^^^^^ captured as a SPEAKER. The speaker is Trump, in both.
```

Same in the other two: `He said Israel does not consider itself bound …` (speaker: Netanyahu) and
`He said the Fed will conclude …` (speaker: Chris Low, a named economist). In every case **the
attribution is unchanged in substance** — no name lost, no claim re-credited.

`told reporters` produces no token before the split (`reporters` is lowercase, and
`ATTRIBUTION_TOKEN` requires a capital), so the after-set gains a token the before-set never had.
The rejection is therefore *created by the repair*, on ordinary news writing where a source talks
about a named third party.

Confirmed by probe: a pure split does **not** move the set; a speaker re-designation does. These
were not re-designations.

### 2. `quotations` — punctuation moving inside the quote at a split boundary

```
original : President Trump said on Truth Social that "all sides should stand down" and that
           "this morning's attack on Beirut should not have happened."
candidate: President Trump said on Truth Social that "all sides should stand down." He added that
           "this morning's attack on Beirut should not have happened."
```

The compared token goes from `all sides should stand down` to `all sides should stand down.` —
US-style punctuation follows the quote inside the marks when the sentence is split there. **No word
changed** in any of the 10.

This is precisely the shape `judgedFigures` already neutralizes on purpose, with the rationale
written into its docblock: *"Strip TRAILING punctuation. `2024.` at the end of a sentence and
`2024,` mid-sentence are the same year, and splitting a long sentence necessarily moves that
punctuation."* The quotations arm never got the same treatment, so the arms disagree about the same
event: `judgedFigures('in 2024.')` and `judgedFigures('in 2024,')` are equal; the two quote spellings
are not.

### 3. `factDiff:numbers` — a faithful re-rendering read as a dropped number

```
original : the US pushes for Iran to hand over 900+ pounds of enriched uranium
candidate: The amount is more than 900 pounds
```

`900+` and `more than 900` are the same quantity. `factDiff` keys on magnitude+unit and reports the
first spelling as dropped.

### 4. The two REAL failures are both the JSON transport, not the prose

- **`unparseable` ×2** (deterministic on the quote-densest piece): the model returns
  `{"body": "… negotiations were "at a deadlock." …"}` — raw quotation marks inside the JSON string
  value. `parseFixedBody`'s tolerant layer is documented as existing for exactly this, and here it
  still failed. A quote-dense body is the population that breaks the contract.
- **`headings` ×1**: the candidate's `## 🚫 The Rejection…` came back as `## �🚫 The Rejection…`
  — a broken surrogate pair. The gate refused it, correctly. That is real damage, and it is an
  encoding fault of the same family as the parse failure, not a prose edit.

## The other thing the trials showed

Two of the four pieces **converged on some trials and failed on others** (`da9762c8` enforced 2 of
3; `3cb945e5` enforced 1 of 3). Their production failure was a per-attempt hazard, not a structural
property of a quote-heavy piece. Only `e8576191` (the punctuation case) failed every trial, because
its cause is deterministic.

## What follows

The fix ENG-270 specifies addresses a mechanism the evidence does not support, and would cost real
repairs. The failures this replay found sit in two places, neither of which is the rewriter:

1. **The comparator's two documented-as-over-reporting arms** fire on the loop's own signature
   repair. Aligning the quotations arm with the figures arm's existing trailing-punctuation rule,
   and stopping the cue-first attribution arm from reading the reported clause's subject as a
   speaker, are narrowings of *false* alarms — they remove no ability to detect a moved fact.
   ENG-270 forbids touching the comparator, so this needs an explicit decision.
2. **The `{"body": …}` JSON contract** breaks on quote-dense and emoji-rich prose, deterministically.

Both are out of ENG-270's stated scope as written. The issue's own "Do NOT" clause was written to
prevent weakening the gate to flatter a convergence number; what is proposed here is different in
kind — the alarms being removed are demonstrably false, one of them by the same argument the figures
arm already carries in its own docblock.

## The fix, measured on the same four pieces

Re-scoped with the operator's approval, three changes shipped: the quotation boundary-punctuation
fold, the reported-clause lookahead on the attribution arm, and the delimited response contract.
Same script, same four bodies, same 3 trials each, $0.58.

| run | violations | before the fix | after the fix |
|---|---|---|---|
| `e8576191` | 18 | **0 of 3** repaired (`quotations`, `attributions`, `headings` every trial) | **3 of 3** — improved 18→1, enforced, enforced |
| `3cb945e5` | 8 | 1 of 3 (`attributions`, `factDiff` twice) | **3 of 3** — improved 8→2 |
| `da9762c8` | 8 | 2 of 3 (`attributions`) | **3 of 3** — enforced 8→0, in ONE pass |
| `0ce8ad37` | 7 | **0 of 3** (`quotations`, `unparseable` every trial) | **3 of 3** — improved 7→2 |

**3 of 12 trials repaired → 12 of 12.** Rejections fell from 18 to 2, and both survivors are the
`factDiff:numbers` artifact above (`900+` → `more than 900`), which was left alone deliberately:
it lives in `fact-diff.ts`, which is shared with the ENG-227 fact-preservation check, and it now
costs a pass rather than the whole piece.

Two pieces still stop short of clean (best = 2). That residue is ordinary non-convergence, which
the ENG-268 ship rule already handles by shipping the improved candidate — the difference is that
these pieces now ship 8→2 and 7→2 instead of shipping unrepaired.

### What did NOT move

The narrowings are pinned by 7 damage cases that must still be refused, and all of them still fire:
a changed word inside a quotation, a quoted question flattened to a statement, a quoted exclamation
flattened, a dropped quotation, a swapped outlet, a dropped outlet, and a swapped speaker. `?` and
`!` are deliberately outside the punctuation fold for exactly the second and third of those.

## The acceptance run: 30 real articles, same corpus, $10.31

`npx tsx scripts/eng262-real-corpus.ts --n 30 --ceiling 30 --tag eng270-postfix --news-file <baseline>`

| | baseline (`main`, post-ENG-268) | post-fix |
|---|---|---|
| finished / errored | 29 / 1 | 29 / 1 |
| `enforced` | 19 | **21** |
| `improved` | 5 | **6** |
| `original-kept` | **4** | **1** |
| `clean` | 1 | 1 |
| **repaired** | **24 (83%)** | **27 (93%)** |
| rejection reasons | `attributions` ×5, `figures` ×2, `quotations` ×1, `unparseable` ×1, `deadline` ×1 — **10** | `truncated:tail` ×2, `attributions` ×1, `factDiff:numbers` ×1 — **4** |
| violations before → shipped | 256 → 67 | 222 → 43 |

`attributions` 5 → 1, `quotations` 1 → 0, `unparseable` 1 → 0. The one surviving `attributions`
rejection and the one `factDiff` rejection each cost a PASS, not a piece: both articles still
shipped repaired (20→3 `improved`, 19→1 `enforced`).

### Read these numbers with two caveats, both of which weaken the causal claim

**1. It is not a paired-BODY comparison.** `--news-file` pins the same 30 articles, but the runner
regenerates each piece end to end, so the writer's output differs between runs — visible in the
totals (256 vs 222 violations before). Piece-level before/after is therefore noisy, and the honest
unit of comparison is the distribution, not any single row.

**2. The issue's stated criterion cannot be checked by this run, and something better can.** ENG-270
asks that `figures`/`factDiff` rejections not move, on the theory that movement would mean the gate
was weakened. `figures` went 2 → 0 and `factDiff` went 0 → 1 here — but neither arm's code was
touched: `judgedFigures` and `factDiff` are byte-identical, which a diff settles and a corpus cannot.
Their movement is regeneration noise. What actually pins "the gate was not weakened" is the 7 damage
fixtures above, each of which fails if the corresponding narrowing is widened by one character.

**3. `truncated:tail` ×2 is new, and is one piece failing both its passes.** Under the JSON contract
a truncated response died at `unparseable` (×1 in the baseline); under the delimited contract it
surfaces at the terminal-tail belt instead. Same underlying event — a response that stopped
mid-piece — reported at a different gate. Transport-class failures are 2 in each run, so nothing
suggests the new contract truncates more; at n=1 per run, nothing suggests it truncates less either.
