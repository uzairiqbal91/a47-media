# Lens delivery: one story, before and after U2+U3

*2026-08-05 · workspace `xyz-2` · the regression check the plan's Definition of Done requires*

This is **not** a fidelity score. Nothing in this repository measures whether output sounds like the
client, and the plan says so plainly — U2 and U3 ship on the argument that the machine should
receive documents it already holds, not on measured improvement. This exists to catch a visibly
**worse** output, which would block the merge. It did not find one.

It is also **one run each**. Model output is not deterministic, so every number below is a data
point and none of them is a result. Do not cite the delta as an effect size.

## Setup

Same workspace, same article, same format spec, same lens — only the code differs.

| | |
|---|---|
| Workspace | `xyz-2` (`2526fc16-6d08-487a-80ec-805b88d9845f`) — the instrumented workspace the plan's Problem Frame traced |
| Article | "Malaysia Data Centre Electricity Tariff Review 2026: Grid Strain and Policy Recalibration" |
| Format spec | Custom Text (`71fd3b78-…`) |
| Lens | master `28c9e2bb-…`, Definitive version `25769112-…` |
| Before | `main` at `5d92712f` |
| After | this branch, U1+U2+U3 |

## What reached the writer

| | chars of lens | first line |
|---|---|---|
| Before | 7,807 | `# Brand Voice & Personality` |
| After | 11,794 | `# xyz-2 — Brand Voice & Editorial Profile` |

The before figure is the six-field reconstruction. The after figure is the approved document,
whole: the row stores 11,786 Postgres characters, and the document contains 8 astral characters,
which JavaScript counts as two UTF-16 units each — 11,786 + 8 = 11,794. Nothing was truncated and
nothing was added; the two numbers are the same string measured two ways.

So the writer went from a rebuild of six sections to the document those sections came from, and
gained about 4,000 characters of approved guidance it had never seen — including the Voice Fidelity
Sample, the paragraph written for the client to confirm the lens sounds like them.

## Anti-slop detector, per run

| | words | instances | per 1,000 words |
|---|---|---|---|
| Before | 1,027 | 37 | 36.03 |
| After | 852 | 20 | 23.47 |

Per rule:

| rule | before | after |
|---|---|---|
| `em-dash` | 13 | 7 |
| `rule-of-three` | 9 | 6 |
| `colon-reveal` | 6 | 1 |
| `emoji-in-heading` | 5 | 0 |
| `often-empty-adverbs` | 2 | 2 |
| `title-case-heading` | 1 | **3** |
| `vague-attribution` | 1 | 1 |

## Reading them side by side

Both pieces cover the same story, lead on the same tension (hyperscaler investment against a 14%
consumer tariff rise), and carry the same figures. Neither is visibly worse. The after piece is
tighter — 175 fewer words for the same ground — and its section headings are plain
(`## The Numbers Behind the Rate Increase`) where the before piece's carried decorative emoji
(`## 📍 The Singapore Redirect`, `## ⚡ The Grid Math`).

**`title-case-heading` went the other way: 1 → 3.** Recorded rather than explained. Sentence case
for headlines is an Editorial Guideline rule, and the guideline reaches no generation seam at all —
that is the Problem Frame's own finding, and U8 is where it gets addressed. Nothing in U2 or U3
should have moved this rule in either direction, so a single run moving it by two is most likely
noise. It is written down here so that if the same drift shows up again after U6, someone has a
prior observation to compare against rather than a fresh surprise.

## Caveats worth carrying

- The plan asks for this check "before and after U2, U3, and **U6**". U6 is out of scope for this
  increment, so this is the U2+U3 half. Re-run it when U6 lands.
- Body-image generation timed out against the image providers on the before run. That is unrelated
  to lens delivery and does not touch the text under comparison.
- Both runs wrote real `runs` and `content_outputs` rows in `xyz-2`. Neither published anything.
