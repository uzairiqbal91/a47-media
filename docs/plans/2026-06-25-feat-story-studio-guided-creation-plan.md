# Plan — Story Studio: Guided creation (direction options · clarifying questions · brief gate)

**Date:** 2026-06-25 · **Branch:** `feat/happyhorse-1-1-video-models` · **Type:** feat (UI + routes + prompt + **manual DDL**)
**Related:** the story-bible work (`buildBeatSheetPrompts`) and the emotion plan
(`docs/plans/2026-06-25-feat-story-studio-emotional-pacing-plan.md`).

## 1. Problem
Creation today is **idea + genre → beats directly**. The model invents the lead, the
conflict, the tone, the ending, and the length with **no user steering and no confirmation**.
A thin idea (*"Meeting a new…"*) becomes a generic story you only discover is off at the end.
The user can't shape *direction* or *confirm scope* before the model commits to structure.

## 2. Goal
Let the user **shape** and **confirm** the story's scope before beats are generated — without
a wall of fields. Three layers, smallest-footprint first:
1. **Direction options** (a few pills on the create screen).
2. **Adaptive clarifying questions** (only when the idea is thin).
3. **The brief gate** — an editable one-screen treatment the user confirms, which **seeds the
   story bible** (today the model writes that bible blind).

**Non-goals:** not a full screenwriting form; genre/sub-genre/style/language/voice stay as the
existing creation choices.

## 3. The flow
```
create (idea + Layer-1 options)
        │
        ▼  (only if the idea is thin)
   [ Layer 2: 2-3 clarifying questions · skippable ]
        │
        ▼
   Layer 3: BRIEF  ── generate ──▶ logline · lead(want/flaw) · setting · tone · ending · ~length/beats
        │            ◀── edit/confirm ──  (user tweaks any line)
        ▼
   beats (seeded by the confirmed brief → which becomes the bible) → script → references → ...
```
New wizard step **`brief`** sits between `idea` and `beats`.

## 4. Layer 1 — direction options (create screen)
Three pills with genre-aware defaults; one tap or skip. They become inputs to the brief.

| Option | Values | Feeds |
|---|---|---|
| **Length / format** | Quick (≤30s) · Standard (30–60s) · Extended (60–120s) | episode-seconds budget + target beat count |
| **Ending** | resolved · cliffhanger · twist · bittersweet · open | the payoff beat's nature (cliffhanger = the serialized-drama engine) |
| **Tone** | serious · heartfelt · tense/dark · light/comedic · inspirational | the emotion-curve baseline (valence/mood seeding) — composes with the emotion plan |

## 5. Layer 2 — adaptive clarifying questions (only when the idea is thin)
- **Gate:** idea richness — short `idea_text` and/or missing a lead / conflict / setting.
- **Mechanism (recommended, model-driven):** `POST /episodes/[id]/clarify` → the model reads the
  idea and returns **2–3 targeted questions** (who's the lead + what they want · the central
  tension · where/when). Cheaper fallback: static questions when `idea_text` is below a length
  threshold. Skippable. Answers are carried into the brief input.

## 6. Layer 3 — the brief gate (the core)
- `POST /episodes/[id]/brief` → generates a **brief** from idea + Layer-1 options + Layer-2
  answers: **logline · lead (name?/role/wants/flaw) · setting · tone · ending · target length +
  beat count**. Returned editable.
- User tweaks any line → `PATCH /episodes/[id]/brief` persists it (`confirmed: true`).
- **"Build beats"** → `POST /beats` reads the confirmed brief and seeds the beat prompt.
- **The brief becomes the bible seed.** Today `buildBeatSheetPrompts` makes the model invent the
  digest/story-bible inside the beats call; now the bible's spine (logline, lead want/flaw,
  setting, tone, ending) is **human-confirmed** first. Higher quality, fewer surprises.

## 7. Data model (needs manual DDL — write the SQL, Ken runs it)
- **New column** `story_episodes.brief jsonb` (nullable) — holds the whole creation direction +
  confirmed brief: `{ length, ending, tone, answers, logline, lead, setting, confirmed }`.
  One column keeps it tidy and migration-light.
- **`current_step` CHECK** currently allows `('idea','beats',…)`; adding `'brief'` requires
  `ALTER … DROP CONSTRAINT … ADD CONSTRAINT … CHECK (... 'brief' ...)`. (manual)
- `WIZARD_STEPS` enum + `current_step` type gain `'brief'` (between `idea` and `beats`).
- `idea_text` stays project-level; the brief is **per-episode** (so a series' episodes each get
  their own brief while sharing the project idea/genre/style).

## 8. Pipeline integration
- `buildBeatSheetPrompts(genre, ideaText, subGenre)` gains an optional **`brief`** param. When
  present: the prompt uses the brief's logline/lead/setting/tone/ending as the SPINE and treats
  `idea_text` as supporting detail; the brief fields seed the digest/bible fields directly;
  `length` overrides the seconds budget + target beat count; `ending` directs the payoff beat;
  `tone` seeds the emotion-curve baseline.
- Absent (old episodes / skipped) → today's idea-only behavior, unchanged.

## 9. Build phases
| Phase | Scope | DDL |
|---|---|---|
| **1** | **Brief gate** — Layer-1 options on create → generate brief → edit/confirm → seed `POST /beats`. New `brief` step + endpoint + UI + `buildBeatSheetPrompts(brief)`. The scope-confirm + options together. | `brief` jsonb column + `current_step` CHECK |
| **2** | **Adaptive clarifying questions** — the thin-idea gate + `/clarify` endpoint + UI. | none |
| **3** | **Polish** — auto-fill + one-tap confirm for rich ideas (skip friction), series handling, brief↔bible unification, re-open brief to re-shape. | none |

Phase 1 is the high-leverage core (it delivers both the options and the confirmation, and the
bible quality jump). Phases 2–3 refine.

## 10. Back-compat
- `brief` null → beats generate from the idea as today; existing episodes untouched.
- Rich idea / pasted script → the brief auto-fills confidently → effectively a one-tap confirm
  (Phase 3 can auto-skip when confidence is high).

## 11. Open decisions (need a call before building)
1. **Hard gate vs skippable?** Recommend: a confirm screen, **skippable** when the idea is rich.
2. **Clarify questions:** model-driven (better UX, one LLM call) vs static-when-thin (cheaper). Recommend model-driven.
3. **Length authority:** does `length` hard-cap the seconds budget, or just guide the model? Recommend a soft target the beat prompt aims for, clamped by `MAX_EPISODE_SECONDS`.
4. **Where Layer-1 options live for a series:** per-episode (recommended) vs project default.
5. **The one migration** (brief column + current_step CHECK) — confirm before I write the SQL.

## 12. How it composes with what's shipped
- **Story bible** — the brief is the human-confirmed seed of the bible the model now writes; unify so the brief's fields populate the bible rather than the model re-inventing them.
- **Emotion plan** — `tone` (Layer 1) seeds the emotion-curve baseline; `ending` aligns with the payoff beat's intensity/valence.
- **Cross-scene (Track A)** — the brief gives the two-pass outline a stronger global spine to plan against.
