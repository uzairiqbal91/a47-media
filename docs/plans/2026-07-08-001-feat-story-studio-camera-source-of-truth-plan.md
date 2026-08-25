# Story Studio — Camera as a Single Source of Truth

**Date:** 2026-07-08
**Branch:** `feat/story-studio-camera-source-of-truth` (off the foundation `feat/seedance-prompt-kit`)
**Status:** Phases 0–3 DONE. Shipped as **PR #355**. Phase 4 DEFERRED.

**Progress:**
- ✅ **Phase 0 (Ken) — DDL APPLIED 2026-07-13.** `20260708_add_story_shot_camera_move.sql` ran in the Supabase SQL Editor. Re-verified against prod 2026-07-16 (`information_schema` → `camera_move | text | YES`; also in the 2026-07-14 `supabase/baseline` prod dump; 3 live rows). DDL landed before the code, which was the required order.
- ✅ Phase 1 (`3f50cd22`) — vocab low-band moves + `decideCameraMove` + restraint lever + tests.
- ✅ Phase 2 (`cbf8924e`) — storyboard tell-not-suggest, `cameraMove` in JSON schema, persist to `story_shots.camera_move`, migration `20260708`.
- ✅ Phase 3 (`bf08f5e6`) — motion board depicts the decided move.
- ⏸️ Phase 4 (render-time consistency log) — deferred per recommendation. **Note this is why `camera_move` does not yet drive the render** (`submit-shot-render` still uses `video_prompt`); today the field's only consumer is the motion board.
- 🔧 **Review follow-ups applied in PR #355** (see that PR's review commit): the restraint lever is word-boundary matched (`includes()` was negation-blind — "unrestrained" matched `restrain`); `allowedCameraKeys()` is now the single contract the prompt offers AND the route enforces (the route previously accepted the whole vocab, so an off-family `whip_pan` could persist on a grief beat — the audited bug); `cutRhythmRule`'s camera clause removed (the surviving 3rd voice).
- ✅ **Trigger coverage — APPLIED 2026-07-16 (Ken).** `20260716_extend_story_block_client_writes_camera_move.sql`, the coverage this plan's Phase 0 scoped in (see the correction under Phase 0 — the original instruction pointed at the wrong file). Probed live: forged `camera_move` UPDATE → 42501; the storyboard INSERT still succeeds; no existing protection dropped.

## Problem (from the path audit)

Camera has **no single decider**. Five voices in the storyboard prompt independently touch camera:

1. `cameraGuidance(mood, intensity)` — emotion → soft "high arousal → fast/aggressive."
2. `shotTempoGuidance(mood, intensity)` — emotion → shot length + "slow/static camera" at low arousal.
3. The `cutRhythmRule` low-arousal branch — a third "slow or static camera."
4. Hard rules `INTENTIONAL CAMERA` + `REAL-TIME MOTION` — absolutes.
5. The **LLM** — reconciles all of the above + scene content and writes the camera into the free-text `videoPrompt`.

The LLM is the real arbiter; emotion is a weak, **partly-wrong** hint. On the audited run a grief beat (intensity 9) got told "fast, unstable, aggressive" by `cameraGuidance`, and only the LLM's override ("holds static low angle") saved it. Correct by luck, not design.

Two structural faults:
- **`cameraGuidance` keys on intensity alone** — it conflates high-intensity-ACTIVE (panic/triumph → fast) with high-intensity-STILL (grief/restrained-tense → static). The disambiguator (`moodFamily(mood, valence)`) is already computed in `emotion.ts` but never wired in.
- **Camera lives only in free text.** No structured field → it can't be validated, can't be kept consistent with the motion board (which re-parses `video_prompt` via `toPanels`), can't be corrected. The de-facto source of truth is the `videoPrompt` string.
- **The vocab can't even express the fix.** `CAMERA_VOCAB` `low` band = `static` ONLY. There is no `slow_push_in` / `slow_drift` key, so "still-but-barely-moving" (grief/tender) has no structured representation.

## Goal

Make **one** camera decision, from emotion + scene, in one place; record it on the shot; have every downstream consumer read it.

**Source of truth after this change:** `decideCameraMove(mood, intensity, valence)` → a `CameraMove` key, persisted as `story_shots.camera_move`. The LLM is *told* the move (bounded to the emotion-correct family) instead of inferring it; the motion board is drawn *from* it; the render can be checked against it.

**Success criteria:**
- A grief/devastation beat at intensity ≥7 resolves to `static` or a slow move — never `whip_pan`/`crash_zoom_in`. (unit test)
- A panic beat at intensity ≥7 resolves to an active/high move. (unit test)
- The chosen move is stored on the shot and appears verbatim in the motion-board panel lines. (integration check)
- The three overlapping camera voices collapse to one; `shotTempoGuidance` keeps only its LENGTH role.

## Design decisions

**D1 — Who decides what.** Emotion decides the **family/bounds** (the intent — the source of truth). The LLM picks the **specific move within bounds** (scene fit) and echoes it back; we store the echo. This keeps the LLM's scene-awareness (a grief beat can be `static` if the subject is frozen, or `slow_push_in` if they're breaking down) while making it impossible to go off-family (no more "fast" grief). Deterministic-single-move was considered but rejected: it throws away the one thing the LLM is genuinely good at here.

**D2 — Extend the vocab, don't invent per-call phrases.** Add the missing low-arousal moves to `CAMERA_VOCAB` so "still" has structured options:
- `slow_push_in` (low) — slow, smooth push toward the subject; intimacy/dread building.
- `slow_pull_out` (low) — slow drift back; isolation/aftermath.
- `slow_drift` (low) — a barely-perceptible slow pan/drift; keeps a still frame alive.
These are Story-Studio-motivated but live in the shared kit, so the AI-Videos camera dropdown (`VideoGeneratorForm`, the ONLY CAMERA_VOCAB picker in the app) inherits them for free. NOTE: earlier drafts of this plan also claimed a reels picker — there is none.

**D3 — Family → move map** (in `decideCameraMove`, gated by `moodFamily` first, arousal backbone as fallback):

| family | low intensity | high intensity | never |
|---|---|---|---|
| grief | static | static / slow_push_in / slow_pull_out | any high-band |
| tense | static | static / slow_push_in (held) | whip/crash |
| tender | slow_drift | slow_push_in | any high-band |
| panic | low_tracking | whip_pan / crash_zoom_in / low_tracking (fast) | — |
| triumph | slow_push_in | orbit_cw (slow→build) / crane_up / drone_push_in | crash_zoom_in |
| playful | slow_drift | arc_right / tilt_shift | — |
| (null) | static / slow_push_in | active med/high per arousal | — |

The key insight encoded: **for still families, intensity scales stillness, not speed** — a grief 9 is *more* locked-off, not faster.

**D4 — Backward compatible.** `story_shots.camera_move` is nullable. Legacy shots (null) fall back to today's behavior: motion board + render parse the `videoPrompt`. No backfill.

**D5 — Story Studio only.** AI-Videos already has the CAMERA_VOCAB dropdown; it is untouched except that it gains the new low-band moves (D2). (Reels has NO camera picker — a claim in earlier drafts of this plan that it did was wrong; `VideoGeneratorForm` is the only consumer.) The decision function is Story-Studio-specific (it needs `moodFamily`, which is a story concept).

## Phases

### Phase 0 — DDL (Ken runs manually in Supabase SQL Editor — NEVER `apply_migration`)
```sql
ALTER TABLE story_shots ADD COLUMN camera_move text;
```
Also add to `supabase/migrations/20260708_add_story_shot_camera_move.sql` (committed, not auto-applied) and extend `story_studio_block_client_writes` coverage (it's a server-managed column).
→ verify: `SELECT camera_move FROM story_shots LIMIT 1` returns without error.

> **CORRECTION (2026-07-16, PR #355 review).** This section originally said to "fold into the
> already-pending `20260623_extend_story_block_client_writes.sql` rather than a new trigger
> migration." **That instruction is wrong and was acted on by five separate reviewers.**
> `20260623` **is applied in prod** (verified via `pg_get_functiondef`; also visible in the
> 2026-07-14 baseline dump) — editing it is a **silent no-op**: the file looks fixed, prod keeps
> the gap, and `migrations-fresh-replay` self-skips so CI never catches it. The instruction came
> from CLAUDE.md's then-stale "ready but unapplied" line, now corrected. A new server-managed
> column needs a **NEW** migration that `CREATE OR REPLACE`s the whole function →
> `20260716_extend_story_block_client_writes_camera_move.sql`.
>
> Two further constraints that file records in full: keep the guard **`BEFORE UPDATE` only**
> (the storyboard route inserts shots through the *user's* RLS client and writes `camera_move`,
> so an INSERT arm — copying the sibling `client_workspaces` guard's `INSERT OR UPDATE` shape —
> raises 42501 on every generation), and re-assert the `REVOKE …/GRANT TO service_role` footer
> on every `CREATE OR REPLACE`.

### Phase 1 — Vocab + the decider (pure, no DB) — foundation kit
- `seedance-prompt-kit.ts`: add `slow_push_in` / `slow_pull_out` / `slow_drift` to `CAMERA_VOCAB` (low band). Update the kit test count (10 → 13) + the `cameraMovesFor('low')` assertion.
- `emotion.ts`: add `decideCameraMove(mood, intensity, valence): { key: string; alternates: string[]; phrase: string; effect: string }` per the D3 table, gating on `moodFamily` then the arousal backbone. Rewrite `cameraGuidance` to be **derived from** `decideCameraMove` (so the prose the LLM sees names the decided move + its alternates, not a whole band). `shotTempoGuidance` loses its camera clause (keeps LENGTH only) to end the overlap.
→ verify: new `emotion.camera.test.ts` — grief@9→still, panic@9→active, tender@8→slow_push_in, triumph@10→crane/orbit not crash, null-family falls back by arousal.

### Phase 2 — Storyboard: tell-not-suggest + persist
- `buildStoryboardScenePrompts`: replace the `cameraGuidance` band-injection with the decided move — "CAMERA FOR THIS BEAT: `{phrase}` — `{effect}`. Use this move (or `{alternates}`, or hold static if the subject is frozen); write it into each shot's videoPrompt." Add `cameraMove` to the emitted JSON schema (the LLM echoes the key it actually used, constrained to `{key} ∪ alternates ∪ 'static'`).
- Storyboard route (`episodes/[id]/storyboard/route.ts` + the legacy `runs/[id]/storyboard`): SELECT nothing new; on shot insert/upsert, store the echoed `cameraMove` → `story_shots.camera_move` (validated against `CAMERA_VOCAB` keys; unknown → null, not a throw).
→ verify: generate one episode locally, `SELECT shot_number, camera_move, video_prompt FROM story_shots` — camera_move populated + consistent with the videoPrompt's described motion; grief beats show still moves.

### Phase 3 — Motion board reads the field
- `generate-shot-motion-board.ts` SELECT `camera_move`; pass it into `buildMotionBoardPrompt`.
- `buildMotionBoardPrompt`: each panel line appends the move ("P{i}: {action} — camera: {phrase}") so the board **depicts** the decided move instead of the current generic "vary camera distance."
→ verify: regenerate a motion board for a still beat — panels read as locked/slow, not dynamic.

### Phase 4 (optional) — render-time consistency log
- `submit-shot-render.ts`: SELECT `camera_move`; if present and the `video_prompt` motion text clearly contradicts it (cheap keyword check), `console.warn` (log only — don't block or rewrite). Data to decide whether a hard enforcement is ever needed.
→ verify: intentionally mismatch one shot, confirm the warn fires; no render behavior change.

## Risk / scope
- **DB column** — one nullable TEXT, manual DDL, coordinated with Ken. Low blast radius (nullable, fallback path intact).
- **Prompt change** — the storyboard prompt is load-bearing and heavily tuned; the change is *narrowing* the camera guidance (one move vs a band), not restructuring. Keep the hard rules (`INTENTIONAL CAMERA`, `REAL-TIME MOTION`) verbatim.
- **Shared vocab** — adding low-band moves is additive; existing keys unchanged, so the AI-Videos dropdown does not break (it gains 3 options).
- **Touch list:** `seedance-prompt-kit.ts` (+test), `emotion.ts` (+test), `prompts.ts` (storyboard + motion board builders), the two storyboard routes, `generate-shot-motion-board.ts`, `submit-shot-render.ts` (Phase 4). Story-Studio-scoped.
- **Not in scope:** backfilling legacy shots; a seed/IP-Adapter hard-lock; changing `routeShot`/model selection; AI-Videos camera behavior.

## Open question for Ken
- Phase 4 — worth building the consistency log now, or ship Phases 0–3 and add enforcement only if the field and the free text drift in practice? (Recommend: defer Phase 4.)
