# Plan — Story Studio: Emotional pacing, silence & tempo

**Date:** 2026-06-25 · **Branch:** `feat/happyhorse-1-1-video-models` · **Type:** feat (prompts + jsonb schema, **no DDL**)
**Research:** `docs/story-studio-storytelling-research-notes.md` §B · **Flow:** `docs/story-studio-storytelling-flow.html`

## 1. Problem
Emotion is invisible to the generation pipeline. Each beat carries an `emotionalIntensity`
(1–10) that is **never read downstream**; there is no valence, no pacing, no concept of
silence. Every scene gets dense narration sized to a fixed ~2.3 words/sec and voiced in one
genre-wide TTS tone. Result: flat emotional delivery, over-narrated peaks, and no contrast —
the same texture whether a scene is a quiet grief beat or a panic climax.

The research is unanimous: **emotion is a curve across the beats, and impact comes from
CONTRAST on that curve, not absolute intensity.** Over-narrating a peak is the failure mode;
high emotion wants FEWER words (or none), SLOWER delivery, MORE space — set against louder,
denser neighbors.

## 2. Goals / non-goals
**Goals**
- A per-beat **emotion layer** (valence + intensity/arousal + mood + narration density).
- **Curve-shaping** at beat time so the arc is non-monotonic and contrast-rich (enforced).
- That curve drives four output levers: **narration density/silence**, **TTS delivery**,
  **visual shot tempo**, and (optional) **assembly pauses**.
- Make the existing `emotionalIntensity` finally load-bearing.

**Non-goals (this plan)**
- No music/score generation. Silence = absence of VO + held frames; clips keep natural audio.
- No DB migration — the beat layer rides the existing `beat_sheet` jsonb (zod only).
- Cross-scene context (Track A: arc map / two-pass) is a **separate plan**; this one only
  touches the beat sheet + per-scene prompts in ways that compose with it (see §7).

## 3. Design

### 3.1 Beat emotion layer (jsonb — no migration)
Extend `beatSchema` in `src/types/story-studio.ts` with three OPTIONAL fields (optional =
old beat_sheet rows still parse; consumers default to today's behavior):

| Field | Type | Meaning |
|---|---|---|
| `emotionalIntensity` | int 1–10 *(exists)* | arousal — calm(1) ↔ intense(10) |
| `valence` | `'positive' \| 'negative' \| 'neutral'` *(new)* | emotional sign; enables the contrast/flip rule |
| `mood` | string ≤40 *(new)* | the specific feeling (e.g. "tender", "simmering dread", "triumphant relief") — drives TTS delivery + script register |
| `narrationDensity` | `'dense' \| 'sparse' \| 'minimal' \| 'silent'` *(new)* | the VO/silence lever, decided at arc level so contrast can be enforced |

Pacing/visual tempo are **derived** downstream from `emotionalIntensity` + `mood` (no extra
field) — a "held climax" (intense but slow) is expressed via mood ("weighty", "held").

Add the matching enums (`STORY_VALENCES`, `NARRATION_DENSITIES`) + small helper
`emotionWordsPerSec(mood, intensity)` and `densityWordBand(density)` in
`src/lib/story-studio/` (or a new `emotion.ts`).

### 3.2 Curve-shaping (the spine) — `buildBeatSheetPrompts`
Instruct the beat model to emit the emotion fields AND shape a contrast-rich curve, enforcing:
- Open at intensity ≥5 (vertical-drama hook).
- No two consecutive beats at intensity ≥8, and none ≤3 — unless a deliberate sustained
  climax/grief (the model may override with a one-word justification in `mood`).
- Climax beat in the top-2 intensities; the beat immediately before/after it ≥3 points lower
  (the release/contrast beat).
- ≥1 valence flip (positive↔negative) per episode of ≥3 beats.
- Vary `narrationDensity` — never 3 consecutive beats at the same density; **the most intense
  beat should be the least narrated** (minimal/silent).
- Prefer a non-monotonic shape (Man-in-a-Hole / Cinderella / Oedipus).

Add a **soft server-side check** in the beats route: after parse, log a warning if the curve
violates the hard constraints (no auto-reject — the prompt is the primary control; the log
tells us if the model drifts). Optional Phase-1.5.

### 3.3 The four levers (consumption)

**Lever 1 — narration density & sizing** (`buildSceneScriptPrompts` + `buildSceneScriptRewritePrompt`)
- Receive the beat's `mood`, `emotionalIntensity`, `valence`, `narrationDensity`.
- Write to the density band:
  - `dense` → 20–40 words/sentence, fills the time (setup/exposition)
  - `sparse` → 10–20, leaves gaps, subtext
  - `minimal` → 5–10, one line that reorients, then let it breathe
  - `silent` → **emit empty `scriptText`** (the scene plays with no VO; handover already
    supports silent scenes + held frames; `generateEpisodeNarration` already skips empty)
- Match the `mood`'s emotional register; at high intensity, fewer words — never narrate what
  the image already shows.
- **Size by emotion** — replace the fixed `1.7` words/sec target with
  `emotionWordsPerSec(mood, intensity)` (grief ~1.4 · tender ~1.6 · neutral ~2.0 · tension
  ~2.5 · panic ~3.0 · triumph ~2.0), clamped by the density band.

**Lever 2 — TTS delivery** (`narrationTone` + `generateEpisodeNarration`)
- Make `narrationTone` take `(mood, intensity, genre)` and return an **explicit prosodic
  instruction** (best practice: explicit descriptors beat vague labels), e.g. grief-high →
  *"Slow, heavy delivery with long pauses; quiet, strained, holding back tears."*
- `generateEpisodeNarration` currently only has genre/sub_genre. Thread the per-scene emotion:
  SELECT the episode `beat_sheet`, map `scene_number → beat` (1:1), pass that beat's
  `mood`/`intensity` into `narrationTone`. Also use `emotionWordsPerSec` for the fit budget.

**Lever 3 — visual shot tempo** (`buildStoryboardScenePrompts`)
- Receive the beat's `intensity` (+ mood). Guide shot durations + cut character:
  1–3 → 8–15s lingering/held · 4–6 → 4–8s standard · 7–9 → 2–4s hard cuts · 10 → <2s rapid.
  Low arousal → slow camera, long takes; high arousal → short, fast, hard cuts. (The storyboard
  already sets per-shot `durationSec` — this just informs the choice.)

**Lever 4 — assembly pauses** (`build-handover`) *(optional, last)*
- Scale the held-frame tail / add a deliberate held pause after a high-intensity emotional
  button (e.g. the last beat's intensity ≥8 → longer tail). The handover already has
  lead-in/tail/held-frame; this just makes the breath proportional to the emotion.

## 4. Build sequence (phased, each independently shippable + testable)

| Phase | Change | Files | Acceptance |
|---|---|---|---|
| **1** | Beat emotion layer + curve-shaping | `types/story-studio.ts` (zod), `prompts.ts` (`buildBeatSheetPrompts`), beats route (soft check) | Re-gen beats on a test episode → fields present; intensities vary, ≥1 valence flip, density varies, climax in top-2 |
| **2** | Per-scene TTS delivery | `generate-narration.ts` (`narrationTone` + thread beat emotion), narration route | Voice a tender vs a tense scene → audibly different pace/tone |
| **3** | Narration density + emotion sizing | `prompts.ts` (`buildSceneScriptPrompts` + rewrite), `emotion.ts` helpers | A `silent` beat → empty script (silent scene); peaks are sparser; sizing tracks mood |
| **4** | Shot tempo | `prompts.ts` (`buildStoryboardScenePrompts`) | Shot durations track intensity (long@low, short@high) |
| **5** *(opt)* | Assembly pause polish | `build-handover.ts` | High-intensity ending → longer held tail |

Phase 1 is the root (everything keys off the beat fields). Phases 2–4 are independent and can
land in any order after 1. Phase 2 is the fastest visible/audible win.

## 5. Back-compat & rollout
- **No migration** — fields are optional jsonb; old beat_sheets parse unchanged.
- **Defaults reproduce today's behavior:** missing `valence`→neutral, `mood`→genre-derived,
  `narrationDensity`→`dense`, sizing→neutral 2.0 w/s. So existing episodes are unaffected.
- New beat sheets get the full layer; an existing episode upgrades on a **beats re-gen**
  (which restales its storyboard — same caveat as the story-bible change).
- Canvas/Wizard beat editors: surface the new fields read-only first (or leave hidden);
  editing them is a later nicety, not required for the generation win.

## 6. Risks / mitigations
- **Model under-fills the emotion fields** → optional with defaults; soft server log flags drift.
- **`silent` scenes feel broken** ("why no voice?") → the UI already shows per-scene "voiced /
  not voiced"; add a "silent by design" affordance so an intentional silent beat isn't mistaken
  for an un-voiced one (small Phase-3 UI note).
- **Over-correction** (everything goes sparse) → the curve-shaping enforces density *variation*,
  not blanket sparseness; dense is still correct for setup/exposition beats.
- **Fit loop interaction** → emotion-adjusted w/s feeds the same fit enforcement; a slower w/s
  for grief means fewer words fit, which is the intended behavior.

## 7. Composition with Track A (cross-scene context)
Both tracks touch `buildBeatSheetPrompts` and `buildSceneScriptPrompts`. Sequence so we don't
double-edit:
- Do **emotion Phase 1** (beat fields) first. Track A's "arc map / micro-outline" then layers
  the cross-scene plan on top of the same beat sheet.
- The scene-script prompt gets edited by both (emotion density here; neighbor context in A) —
  land emotion Phase 3 and Track A's script-context change in a coordinated pass, or sequence
  them and re-verify the prompt after each.

## 8. Verification (manual, on a fresh test episode)
1. Generate a new episode → inspect `beat_sheet`: emotion fields present, curve has contrast.
2. Script the scenes → a `silent`/`minimal` beat yields little/no `scriptText`; dense beats fuller.
3. Voice → tender vs tense scenes sound different; grief is slower with longer pauses.
4. Storyboard → shot durations track intensity.
5. Assemble (handover) → silent scenes play under held frames; high-intensity ending breathes.
