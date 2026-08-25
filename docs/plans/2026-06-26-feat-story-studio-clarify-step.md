# Plan — Story Studio: conflict-aware "clarify" layer (guided creation Phase 2)

**Date:** 2026-06-26 · **Branch:** `feat/happyhorse-1-1-video-models` · **Type:** feat (route + prompt + UI, **no DDL**)
**Related:** the brief gate (Phase 1, shipped) · `docs/plans/2026-06-25-feat-story-studio-guided-creation-plan.md` §5.

## 1. Problem
Two failure modes the brief gate alone doesn't pre-empt:
1. **Thin idea** ("a love story") → the model invents everything; the user can't steer the gaps.
2. **Silent sub-genre vs idea conflict** (audit: pick `revenge`, type a love story → output is a pure love story, the sub-type **silently ignored**). The explicit choice is discarded with no signal until the brief.

## 2. Goal
A **bounded, conflict-aware** clarify layer that fires **only when needed**, resolves the gap/conflict as a **single explicit choice**, and feeds the brief — without a free-form chat (high friction, unbounded, duplicates the gate) and **without a new wizard step / migration**.

## 3. Shape (no new step, no DDL)
Clarify is a **pre-phase inside the existing Brief step**, not a new wizard step:
```
Idea → Brief step ─┬─ rich paste ──────────────▶ auto-draft brief (existing fast path; no clarify)
                   └─ non-rich ─▶ /clarify ─┬─ questions? ─▶ pills + chip questions ─▶ Generate
                                            └─ none ───────▶ pills only (today's picker) ─▶ Generate
                                                              ▶ brief (edit) ─▶ Confirm ─▶ beats
```
- On entering the Brief step with no confirmed brief AND non-rich input → call `POST /clarify`.
- It returns up to **3 short questions, each with 2–4 quick-reply chips** (+ optional free text), covering: the **sub-genre conflict** (if any) and the **missing pieces** (lead/want · central tension · where-when) when thin. A clear, aligned idea → **0 questions → today's picker**, no friction.
- Answers ride into brief generation via the **existing `brief.answers`** field (built in Phase 1) → they also reach the beat prompt (already rendered there). The conflict answer ("keep it a love story" / "make it a revenge-romance") becomes a CLARIFICATION the model honors, overriding the silent default.

## 4. Triggers
- **Rich input** (`idea_text ≥ RICH_IDEA_CHARS`): skip clarify → auto-draft (conflict still visible/editable on the brief). Keeps the one-tap fast path.
- **Non-rich**: always call `/clarify`; the model decides `needed` (returns 0 questions when the idea is clear + aligned).

## 5. Build
1. **Types** — `clarifyResponseSchema` `{ questions: [{ question, options: string[] }] }` (≤3 q, ≤4 opts). `answers` already exists on the brief.
2. **Prompt** — `buildClarifyPrompts(genre, ideaText, subGenre)`: ask the model to (a) flag thinness gaps, (b) detect a clash with the picked sub-type, and (c) emit short questions + chips; return `{ "questions": [] }` when the idea is clear and fits the sub-type.
3. **Route** — `POST /episodes/[id]/clarify` (Sonnet, rate-limited, read-only — no writes).
4. **buildBriefPrompts** gains an `answers` param (so the logline reflects the clarifications); `POST /brief` accepts `answers`, passes them in, and stores them on the brief.
5. **StepBrief** — for non-rich + no brief: fetch `/clarify` on entry; render the chip questions above the pills (conflict first); collect answers (skippable); pass `{ length, ending, tone, answers }` to generate.
6. **Wizard** — pass `episodeId`; `generateBrief` forwards `answers`.

## 6. Non-goals / deferred
- No free-form multi-turn chat. No new wizard step. No migration.
- Rich-paste conflict is left to the visible brief (no clarify on the fast path) — revisit only if it bites.
- Phase 3 (auto-fill polish, re-open brief) still later.
