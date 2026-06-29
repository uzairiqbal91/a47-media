---
title: Story Studio cross-scene context — the story bible is sufficient; scene-to-scene threading is not (yet) justified
date: 2026-06-26
category: integration-issues
tags:
  - story-studio
  - llm
  - story-generation
  - cross-scene-context
  - prompt-engineering
  - evaluation
  - validate-before-build
  - emotion-aware-narration
components:
  - src/lib/ai/story-studio/prompts.ts
  - src/lib/story-studio/emotion.ts
  - src/app/api/story-studio/episodes/[id]/beats/route.ts
related_features:
  - story-studio
  - story-bible
  - emotion-aware-narration
---

## Problem / question

Story Studio generates each scene's script in a **separate, parallel LLM call** that sees only
the episode `digest` (a "story bible") + that scene's single beat — never the other scenes'
actual scripts. We worried this "each scene generated in isolation" gap hurt story *flow*
(scenes not escalating from each other, callbacks/setups not paying off, character voice
drifting), and planned a "scene-to-scene threading" feature ("Track A": arc map / two-pass /
neighbor-scene threading) to fix it.

**Before building it, we tested whether it was actually needed.** Result: it isn't, on current
evidence. This documents how we decided — and the methodology, so the next "should we build X?"
is faster.

## Two kinds of context (the key distinction)

1. **Shared STORY context (the bible)** — every scene sees the whole story: characters, voice,
   motifs, arc. **Shipped** (the `digest` is generated as a labeled story bible in
   `buildBeatSheetPrompts`). Delivers ~80% of "flow."
2. **Scene-to-scene THREADING** — each scene also sees the *previous scene's actual lines*.
   **Not built.** The last ~20% (exact-line escalation, guaranteed callbacks, anti-repetition).

The storyboard already threads a "prior-scene tail" for *visuals*; the script does not for *text*.

## Investigation (validate-before-build)

Ran offline harnesses (temporary `scripts/` files, since removed) that call the **real** prompt
builders + LLM, so we tested production code paths, not a mock:

1. **Read a real episode.** A 7-beat enemies-to-lovers episode generated in the app read as a
   coherent arc with an emergent callback — using only the bible, no threading. First signal the
   bible alone may be enough.
2. **Falsification stress test.** Engineered a deliberately *hard* story (planted prop = a mother's
   cracked teacup that must pay off; a twist = mentor is the secret saboteur; a hard fact = an
   exact "$40,000"; 8 beats) and ran it through the bible-only pipeline. Graded: payoff landed?
   clues seeded? fact consistent? repetition?
3. **Two-pass A/B.** Same beats + same bible, scripts generated two ways: (A) bible-only (today)
   vs (B) two-pass — a global pass plans a per-scene outline ("pay off X here · don't repeat
   scene N-1 · continue from Z"), then expand each scene with its outline. Compared head-to-head.

## Findings (root analysis)

- **The bible carries the gist reliably.** Across runs: the twist was seeded before the reveal,
  and the exact "$40,000" stayed consistent (no drift). Shared story context works.
- **The "cracks" were NOISE, not a robust failure.** The *first* stress run missed the teacup
  payoff and repeated a phrase; a *second* bible-only run **landed the teacup and had zero
  repetition.** A single LLM run (temperature 0.7) cannot decide this — the variance dominates.
- **The two-pass prototype did NOT win** (this run it *dropped* the teacup entirely). Appending a
  cross-scene plan to the script prompt was overridden by the prompt's strong length/density
  rules. No slam-dunk for threading.
- **The one reproducible "bug" was a misread.** A `payoff` beat (titled "The Receipt and the
  Teacup") was assigned `narrationDensity: 'silent'` by the emotion curve-shaping → empty
  `script_text` → the teacup never named in the voiceover. **This is correct behavior**:
  narration is the character's *human* emotional interior; **objects pay off in the VISUAL
  chain** (`story_scenes.description` → storyboard → shot), which silence does **not** touch.
  Narrating "the teacup" would be the on-the-nose mistake the silence rule exists to prevent. We
  were measuring the wrong half (looking for an object word in the voiceover).

## Decision

**Do not build scene-to-scene threading (Track A) on this evidence.** The bible is sufficient;
two-pass showed no clear gain; the loudest "crack" was correct behavior. Park Track A; revisit
only if real episodes actually drift on longer/twistier material — and decide it with a
**rate-based multi-run evaluation**, not a single A/B.

## Rate-based evaluation (the decisive run, 2026-06-26)

We then *did* the rate-based run the decision above asked for. Harness:
`scripts/story-eval/run-eval.ts` (kept, reproducible) — generates one real beat sheet from a
deliberately hard revenge story (planted motif = a chipped cobalt-blue enamel pot that must pay
off visually; seeded twist = Marcus hides the original recipe card / touches his pocket; hard
fact = $250,000; **a 3-round same-location repetition trap**), **freezes** it, then generates the
scripts **5× per condition** through the **real** `buildSceneScriptPrompts` + `parseAIResponse`:

- **A = bible-only** (production: parallel, each scene sees only the bible + its beat).
- **B = two-pass** (Track A's recommended shape: one global outline pass plans per-scene
  continue-from / setup-or-payoff / escalate / don't-repeat, then parallel expand with that directive).

Graded **blind to condition** by a strict rubric. Motif payoff is judged in the **visual chain
(descriptions)**, not the voiceover (avoiding the prior category error).

| metric | A bible-only | B two-pass |
|---|---|---|
| payoff landed (motif, visual) | **100%** | **100%** |
| twist seeded | **100%** | **100%** |
| fact consistent | **100%** | **100%** |
| repetition penalty (0-5, lower better) | 3.00 | 2.20 |
| escalation (1-5) | 4.00 | 4.40 |
| voice consistency (1-5) | 5.00 | 5.00 |
| continuity (1-5) | 4.80 | 4.80 |

**Conclusion — confirmed, do NOT build Track A.** The high-value flow properties Track A was meant
to fix — callback/payoff landing, twist seeding, fact consistency, voice, continuity — are at
**100% / ceiling for BOTH conditions**. The bible delivers them reliably; threading adds nothing
there. Two-pass's *only* reproducible gain is a mild repetition reduction (3.0→2.2) plus a marginal
escalation edge (4.0→4.4) — and every grader note (both conditions) attributes the repetition to
the **engineered same-location trap** (three judging rounds at the same steel pass with the same
pocket-tic). That is **visual-framing** repetition → the **storyboard/shot layer's** job (which
already threads a one-line prior-scene visual tail), not the script's. A new global LLM call per
episode + added latency + a fragile directive layer (the prior single run showed the directive
gets overridden by the prompt's length/density rules) is not worth ~0.8/5 on one engineered trap.
If repeated-location repetition ever becomes a real complaint, the cheaper lever is at the visual
layer (vary framing across repeated beats in the storyboard), not a script two-pass.

**Next storytelling lever instead:** the guided-creation **brief gate** (`docs/plans/2026-06-25-feat-story-studio-guided-creation-plan.md`) — it fixes "thin idea → generic story" at the input, which the bible can't compensate for.

## Emotion-VISUALS verification (shot tempo, 2026-06-26)

Separately verified the emotion layer's VISUAL half — does `emotionalIntensity` actually move
shot tempo via `shotTempoGuidance` → `buildStoryboardScenePrompts`? Harness:
`scripts/story-eval/verify-shot-tempo.ts` (fixed scene + 20s budget, varying ONLY intensity over
the four bands 2/5/8/10, 3× each, real builder).

| intensity (intended band) | avg #shots | avg shot dur | montage rate |
|---|---|---|---|
| 2 (long 10-15s, few cuts) | 2.7 | 7.8s | 100% |
| 5 (moderate 5-8s) | 2.7 | 7.8s | 100% |
| 8 (high 4-5s) | 3.0 | 7.2s | 100% |
| 10 (peak 4s montage) | 4.0 | 5.0s | 100% |

**Original verdict: works directionally but SOFT at the low end.** Peak (10) clearly separated
(more, shorter shots); but intensity 2 and 5 produced identical output (2.7 shots @ 7.8s), the
low-arousal band never yielded the intended long/sparse 10-15s "let it breathe" shots, and
timecoded cut-lists appeared at EVERY level — the builder's strong general "put a timecoded
cut-list inside a shot" instruction overrode the gentler low-arousal tempo note (same override
pattern as the threading directive).

**FIXED (applied + re-verified).** In `buildStoryboardScenePrompts`, gated the montage/cut-list
guidance OFF for low-arousal beats (`emotionalIntensity ≤ 3`, matching `shotTempoGuidance`'s own
low band) and hardened the low band to "1-2 long held shots, no internal cut-lists" — both the
CRITICAL cut-rhythm paragraph and the "prefer one rich timecoded shot" hard rule are now
conditional. Moderate/high/peak keep the montage-positive guidance (they work). Re-ran the same
verifier:

| intensity | before | after |
|---|---|---|
| 2 (low) | 2.7 shots @ 7.8s, montage 100% | **2.0 shots @ 10.0s, montage 0%** |
| 8 (high) | 3.0 @ 7.2s | 3.7 @ 5.6s |
| 10 (peak) | 4.0 @ 5.0s | 3.7 @ 5.6s |

Low-arousal now lands the long held takes with no cut-lists; the high end is unchanged and clearly
distinct (2 long shots @ low vs ~4 short montage shots @ high). `scripts/story-eval/verify-shot-tempo.ts`
is the regression test.

## Reusable lessons (the compounding bit)

1. **Validate-before-build via falsification.** To decide whether a feature is needed, engineer
   the *hardest* case it would fix and run the *current* system against it. If you can't break
   the current system, you've saved a build.
2. **Single LLM A/B runs are too noisy to conclude.** At temperature > 0, one run's "failure"
   may not reproduce. Decide LLM-quality questions on **rates over N runs** (e.g. "teacup lands
   4/5 times"), never one shot.
3. **Test the real code path.** The harnesses called the actual `build*Prompts` + `parseAIResponse`
   (the naive `JSON.parse` choked on quote-heavy dialogue that `parseAIResponse`'s jsonrepair
   fallback handles) — so the test matched production behavior.
4. **Match the lever to the medium.** Voiceover = the character's *human* emotion; visuals carry
   *objects/props*. Don't "fix" a silent narration beat to name an object — that's the visual
   chain's job. Measuring an object's payoff in the voiceover is a category error.

## Adjacent gotcha discovered/fixed in the same work — server-managed columns

While wiring the emotion + narration work we hit repeated **HTTP 500s** whose Postgres error was:

> `ERROR: column is server-managed` (SQLSTATE **42501**)

**Root cause:** `story_scenes` / `story_shots` have a `BEFORE UPDATE` trigger
(`story_studio_block_client_writes`) that **rejects writes to "server-managed" columns from the
authenticated (RLS) client** — and over time migrations *added* columns to that list
(`narration_status`, `narration_audio_url/storage_path` on scenes; `keyframe_status`,
`video_status`, `motion_board_url/path`, `end_keyframe_*`, `stale`, etc. on shots). Any route
still writing those via the **RLS** client (`createClient()`) raises 42501.

**Fix:** write server-managed columns via the **service** client (`createServiceClient()`), after
verifying ownership with an explicit `publisher_id` filter. `motion_board_status` and
`narration` enum values like `'none'` are valid; only the *protected* columns need the service
client. Swept all story-studio routes; the unprotected fields (e.g. `motion_board_status`,
`script_text`, `description`) can stay on the RLS client.

**Prevention:** when a migration adds a column to `story_studio_block_client_writes`, audit every
route that writes that column — it must use the service client. Grep:
`grep -rn "supabase.from('story_(shots|scenes)').update" src/app/api/story-studio` and check the
client variable.

## Related

- Emotion-aware narration architecture (beat `valence`/`mood`/`emotionalIntensity`/
  `narrationDensity` → per-scene TTS delivery + narration density/silence + shot tempo):
  `docs/plans/2026-06-25-feat-story-studio-emotional-pacing-plan.md`.
- Storytelling research (cross-scene context systems: Dramatron/Re³/DOC/RecurrentGPT/SCORE/DOME;
  emotion arcs): `docs/story-studio-storytelling-research-notes.md`.
- Guided-creation brief gate (the actual next storytelling lever): `docs/plans/2026-06-25-feat-story-studio-guided-creation-plan.md`.
- Workflow audit (state×UI, open §7 issues): `docs/story-studio-workflow-audit.html`.
