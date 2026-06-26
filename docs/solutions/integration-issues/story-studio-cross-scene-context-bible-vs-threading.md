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
