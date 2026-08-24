---
title: Voice-fidelity baseline — runbook for the run
date: 2026-08-07
status: design complete, RUN NOT STARTED
prereg: scripts/evidence/2026-08-07-voice-fidelity-baseline-prereg.md
---

# How to execute the voice-fidelity baseline

The design is fixed and pre-registered. This is the mechanical part. **Read the pre-registration
first** — its decision rule and both void conditions are binding, and amendments 1 and 2 are part of
it.

## Before anything: re-pull the corpus

It was staged at `/tmp/voicefid/corpus.json`, which does not survive. It is NOT committed — 222KB of
real client writing does not belong in the repo. Re-pull it:

```bash
# Read ONLY the connection string out of .env.local — do NOT `source` the file: it carries
# non-shell lines that spray "command not found" (the harness's own loadEnv parses it the same
# line-oriented way this grep does).
SUPABASE_DB_URL="$(grep -m1 '^SUPABASE_DB_URL=' .env.local | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'\$//")"
mkdir -p /tmp/voicefid
/opt/homebrew/opt/postgresql@17/bin/psql "$SUPABASE_DB_URL" -At -o /tmp/voicefid/corpus.json -c "
select json_agg(json_build_object(
  'client', w.name,
  'workspaceId', w.id,
  'samples', w.sample_inputs,
  'lens', (select v.json_payload->>'master_lens_md'
             from lenses l join lens_versions v on v.lens_id=l.id
            where l.client_workspace_id=w.id and l.lens_type='master'
              and l.archived_at is null
              and v.is_definitive and v.lens_type='master'
            order by v.created_at desc, v.id desc limit 1)
))
from client_workspaces w
where w.archived_at is null
  and w.name in ('Daman Markets','MENA Fintech','takaful emarat','south asian desk','South Era Network');"
```

Expected: 5 clients, 35 samples, every one with a Definitive lens. **Re-run the contamination screen**
(`looksPlatformGenerated` from `src/lib/content/slop/human-corpus.ts`) and report the drop count —
it was 0/35 on 2026-08-07, and a different number means the corpus moved.

## The run, in order

**1. Generate 20 pieces.** Four per client, each from that client's approved lens through the
production writer prompt (`GENERATE_FREEFORM_TEXT`), the way `scripts/spike-projection-delivery.ts`
calls it. No pipeline run, no DB rows, no credits.

**Each piece targets the word count of the sample it will be paired with, ±15%** (amendment 2). Then
assert every pair's length ratio is inside 0.85–1.18 and **throw** outside it. Without this, four
Daman pairs are decidable by size and measure nothing.

**2. Build the anchor.** One extra pair whose "generated" side comes from a DIFFERENT client's lens,
length held to the field. The judge must catch it. **Throws if not caught** — that is a void
condition, not a warning.

**3. Seal the key.** Write the pairing key (which side is the client's) to a file you do not read
until round 1 is scored. This exists because the person running it wants an answer.

**4. Round 1.** For each pair, shuffled order, ask the judge which piece the publication wrote.
Record accuracy `p`.

**5. Round 2 — the step that decides whether any of this means anything.** Re-run the SAME pairs,
re-shuffled, with no framing and no reference to round 1. Report agreement and kappa. **Below kappa
0.20 voids the run** — that is the floor the convention itself observed.

Do not report round 1 alone as a result. ENG-126's round 1 was wrong, and round 3 is what revealed
it.

**6. Write up** into `scripts/evidence/2026-08-07-voice-fidelity-baseline.md`: question, design, the
result table, the decision-rule outcome, and a limits section. Reproduce the pre-registration's
decision rule verbatim and state which branch fired.

## Ceiling

$12. Abort and report rather than exceed it.

## What the answer feeds

- `p ≤ 60%` — enforcement may proceed without a fidelity guard. Next work is the ENG-245 gaps.
- `60% < p < 80%` — enforcement needs a fidelity check on its rewrites.
- `p ≥ 80%` — a product finding that outranks the enforcement gaps.

## The other open thread, independent of this

ENG-245 shipped detect-only. `src/lib/content/slop/lens-constraints-rules.ts` carries a KNOWN GAPS
list that narrowing `detectOnly` must close first:

- `lens-paragraph-too-long` emits a whole-paragraph span that `sentenceFor` can never contain, so
  `selectSentencesToRewrite` drops it every time;
- `lens-body-question` and `lens-body-exclamation` are inert at `HOUSE_DEFAULT_CONSTRAINTS` (both
  `forbid*` default false) and nothing passes `lensConstraints` in production;
- thresholds must come from `resolveWriterConstraints(row).constraints` — the operator-confirmed
  value — NOT `deriveConstraintsFromLens`, whose regex is wrong on 24 of 45 realistic lens lines,
  five of them inventing a limit the client never stated.
