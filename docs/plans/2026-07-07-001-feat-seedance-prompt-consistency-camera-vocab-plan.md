# Seedance 2.0 Prompt Consistency + Camera Vocabulary — Plan

*Date: 2026-07-07 · Status: ✅ DONE (2026-07-07) · Owner: Ken*

## ✅ Completion summary (2026-07-07)

All phases delivered; every success criterion met. Shipped across two branches (foundation `feat/seedance-prompt-kit`, reels `feat/reels-broll-negatives`), verified (18 kit + 72 reel tests green, typecheck clean), backed up to origin. Not yet merged to `upstream/main` (Andre's PR — Ken's call).

**Delivered:**
- **Phase 0** — reference syntax resolved from code evidence (`@Image N`); camera terms live-probed on Seedance 2.0 (10 validated); A/B confirmed the negatives fix the duplicate-subject artifact.
- **Phase 1** — `seedance-prompt-kit.ts` (`refToken`, `negativesList`, `constraintTail` w/ dedup + object-physics + i2v-preservation clause, `withConstraintTail`, `CAMERA_VOCAB` w/ intensity+effect, `cameraMovesFor`, `cameraPhrase`) + enhance route `@Image` fix + the two UI tips (`ReferenceUploadZone`, `VideoGeneratorForm`).
- **Phase 2** — `constraintTail` wired into all 3 Seedance 2.0 paths (AI-Videos route+drainer, reels b-roll, Story Studio via `negativesList`); reels b-roll passes `i2v:true`.
- **Phase 3** — reels `movement` enum expanded to the curated b-roll set (pull-out/orbit/arc/crane-up/drone-push-in; jarring/effect moves excluded).
- **Camera vocab consumed by every path** (beyond the original plan): AI-Videos **dropdown**, Story Studio **emotion-aware `cameraGuidance`** (grounded in `docs/reference/camera-grammar.md` — camera amplifies mood, speed scales intensity), reels **expanded enum**.
- **Camera grammar reference** authored: `docs/reference/camera-grammar.md`.

Commits (foundation): `830541c1` (kit+@Image) · `7902ade4` (Phase 2a) · `850bc2f9` (Story Studio negatives) · `11f60ae0` (UI tips + i2v clause) · `14dec88d` (camera dropdown) · `c1efb107` (emotion-aware camera grammar). Reels: `5f8c9bf3` (b-roll negatives) · `157fbe9c` (i2v flag) · `2f6802f4`-area (enum expansion).

## Problem

We build Seedance 2.0 prompts in **four independent code paths**, each with its own structure and vocabulary. Only one applies our documented standard, and even it disagrees with the standard on reference syntax. The result is inconsistent output quality and drift no one owns.

Our documented standard lives in `docs/seedance-2.0-prompt-guide.md`: **8 core elements** (subject → action → setting → light/shadow → camera → visual style → image quality → constraints), a **3-section layout** (global settings / time-slice storyboard / quality+anti-distortion), **`@Image N` reference binding** with a trailing noun, one camera move per slice, and a mandatory anti-distortion/quality tail.

### Current-state audit (2026-07-07)

| Path | File(s) | Conforms to standard? |
|---|---|---|
| AI-Videos enhance button | `src/app/api/ai-videos/enhance-prompt/route.ts` | Closest — loads the guide, applies 8 elements. **Bug: emits `[Image N]` (square brackets), guide mandates `@Image N`.** |
| Story Studio render | `src/lib/story-studio/optimize-render-prompt.ts` + `src/lib/ai/story-studio/prompts.ts` | Partial — optimizer binds `@Image N` correctly but only as a post-hoc pass; real structure is a bespoke `imagePrompt`/`videoPrompt`+`Sound:`+`Avoid:` schema. No image-quality element. |
| UGC Reels b-roll | `src/lib/ai/reel/prompts.ts` + `src/lib/ai/reel/generate-broll.ts` | No — own cinematography/VIN vocabulary; camera limited to a 6-value enum (`static\|pan\|tilt\|dolly\|push-in\|follow`); no `@Image N`, no anti-distortion tail. |
| Paper-explainer | `src/lib/ai/reel/derive-paper-cutsheet.ts` + `generate-paper-*` | No — own `STYLE_PREAMBLES` lock. |

**Three concrete inconsistencies found:**
1. Reference syntax split: **16 uses of `@Image N`** vs **5 uses of `[Image N]`** across `src/`. Our guide mandates `@Image N`; the enhance route uses `[Image N]`. Separately, the verified BytePlus API doc says plain **`Image 1`** (type + number, array order) — so *neither* of our conventions provably matches ByteDance's stated format. **Unresolved — needs an empirical probe.**
2. Camera vocabulary is thin: reels allow 6 movements, the enhance route ~8. We have a 46-movement reference library (`camera-movement-prompts.md`, from aicameramovements.com) that could enrich the camera element — but those terms are unvalidated against Seedance 2.0 (the "formal camera taxonomy" claim was *refuted* in our research).
3. **Negatives are scattered and incomplete (audit 2026-07-07):** the good `Avoid:` system (`STYLE_NEGATIVES` + `MOTION_NEGATIVES`) lives **only in Story Studio**. **Reels b-roll — a Seedance 2.0 path — passes essentially NO negatives** (just inline "no text/logos" from its plan prompt). Other agents each carry their own separate negative string (Wan/HappyHorse structured `negative_prompt`, Seedream, DashScope T2I constant, swap-frame hardcoded). And even Story Studio's set has **two blind spots**: no subject-duplication negatives, and human-centric physics negatives that miss non-human objects. → `constraintTail()` (Phase 1) fixes all of this in one place.

## Goals

- One shared substrate owning the **reference syntax**, the **mandatory constraint/quality tail**, and a **validated camera vocabulary** — consumed by every path.
- Fix the enhance route's reference syntax to match the settled standard.
- Enrich the camera element with the validated subset of the 46-movement library.

## Non-goals (scope guardrails)

- **Not** homogenizing the four paths. B-roll needs shot-grammar a talking-head storyboard doesn't; the 3-section format is for multi-reference R2V, overkill for a single silent b-roll clip. We standardize the *shared elements*, not the whole prompt.
- **Not** adding the 46 camera prompts as raw drop-in prompts — they're full single-clip prompts; we harvest vocabulary + one-line intent only.
- **No** new abstractions beyond the one shared helper.
- This is the **website prompt paths** — separate from the parked `/video` skill camera-library integration (that stays parked).

## Dependency: Phase 0 must run first

Everything downstream depends on two questions only the live endpoint can answer. **Do not write builder code before Phase 0 findings exist.**

### Phase 0 — Settle the unknowns

**Reference syntax — RESOLVED from code evidence (2026-07-07), no probe needed.** Our own working integration (`src/lib/ai/ai-video-providers.ts` → `buildSeedance2Content`) shows references bind **structurally via a `role` field** in the `content[]` array (`first_frame`/`last_frame`/`reference_image`/`reference_video`/`reference_audio`), not via a text token. The `@Image N` token is *only* for disambiguating **which** `reference_image` a subject maps to in prose (multi-ref case). **Story Studio already ships `@Image N` in production and it works** → canonical syntax is **`@Image N`**; the enhance route's `[Image N]` is the outlier to fix. Confidence: high (production evidence). A live probe is optional confirmation, not a blocker.

**Camera terms — still needs a small live probe (the only credit-spend left).** T2V test (no reference image needed): one fixed base prompt ("a car on a coastal cliff road, [term], 5s") across ~8-10 terms spanning the 7 library groups (orbit, crane up, drone push-in, Snorricam, tilt-shift, infinite zoom, whip pan, arc, dolly in, static). Eyeball each output. Terms that render as intended → the canonical `CAMERA_VOCAB`; the rest are dropped/flagged. Output: a findings note appended here. **Needs Ken's go-ahead (spends ~50-100 credits) and Ken's eyes on the clips (motion can't be judged from stills).**

### Phase 1 — Shared substrate (small, central) — ✅ DONE 2026-07-07
Built `src/lib/ai/seedance-prompt-kit.ts` (`refToken`, `constraintTail`, `CAMERA_VOCAB`, `cameraPhrase`) + `__tests__/seedance-prompt-kit.test.ts` (10 tests, green). Enhance route (`ai-videos/enhance-prompt/route.ts`) now emits `@Image/@Video/@Audio N` (instructions + dynamic labels via `refToken`); zero `[Image N]` remain; typecheck clean. `constraintTail` carries the A/B-validated dedup + object-physics negatives.
- New helper (e.g. `src/lib/ai/seedance-prompt-kit.ts`) owning:
  - `refToken(n)` — the canonical reference syntax from Phase 0.
  - `constraintTail()` — the guide's mandatory anti-distortion + image-quality fallback, one place. **Must be emitted INLINE in the prompt text** — Seedance 2.0 has **no `negative_prompt` API field** (`ai-video-providers.ts:87`), so negatives only work as an `Avoid:` line. Builds on Story Studio's existing `STYLE_NEGATIVES` (per-style) + `MOTION_NEGATIVES` (universal), and **adds the two gaps the negatives audit (2026-07-07) found missing everywhere**:
    - **Subject-duplication negatives** — e.g. "no duplicate or cloned subjects, exactly one <subject>, no repeated or extra copies of the subject." (Nothing in any agent covers this today; it's the cause of the "2 cars" probe artifact.)
    - **General-object physics negatives** — e.g. "no warping or melting objects, no merging geometry, physically plausible motion." (Current `MOTION_NEGATIVES` is human-centric — *warping faces/hands, extra limbs, deformed hands* — so it barely applies to non-human subjects like vehicles/products.)
    - Keep Story Studio's style-aware layer intact.
  - `CAMERA_VOCAB` — the validated camera subset from Phase 0, each with a one-line intent.
- Fix `enhance-prompt/route.ts` to emit the canonical syntax (removes the `[Image N]` bug).
- Verify: unit test the helper; grep confirms the enhance route no longer emits the losing syntax.

**Composition reference — aicameramovements.com `/prompt-builder/`** (extracted 2026-07-07, see `ai-video-camera-modes-research.md` sibling `camera-movement-prompts.md`). Its labeled composition schema is a clean model for how a camera block slots into a scene prompt, and its i2v-preservation clause maps onto our first-frame/seam work:
```
Camera movement:  <5-field block, "Camera:" prefix stripped>
Reference image context:  <from the uploaded first frame>
Scene action:  <subject> in <setting>. <action>.
Mood and style:  <mood>.
Model notes:  Use the uploaded image as the first frame … preserve subject, framing,
lighting, depth, lens feel and screen direction … apply only the selected camera movement.
```
Takeaways for the kit: (1) camera vocab is a *slot-in block*, not a standalone prompt — reinforces harvesting vocabulary, not the raw 5-field entries; (2) the "Model notes" i2v clause ("apply *only* the camera move, preserve the frame") is a good default `constraintTail()` addition for i2v/first-frame Seedance calls (Story Studio seams especially). Note their order is camera-first; our canonical order stays subject-first per the Seedance guide — we borrow the *sectioning + i2v clause*, not the ordering.

### Phase 2 — Wire each path to the substrate (surgical) — ✅ DONE 2026-07-07
- Enhance route, Story Studio storyboard/optimizer, and reels b-roll each draw the camera vocab + constraint tail from the helper. Each keeps its own body vocabulary.
- **Priority: reels b-roll** — it currently ships to Seedance 2.0 with no negatives at all, so it's the biggest quality win from the shared `constraintTail()`.
- Story Studio already has an `Avoid:` line; here it just gains the two new negative categories (dedup + object-physics) via the shared helper instead of its local lists.
- Verify: each path emits the canonical syntax + a constraint tail; existing tests green; a sample prompt per path reviewed by eye.

### Phase 3 — Reels camera enum expansion — ✅ DONE 2026-07-07 (was optional)
- Grow the reels `movement` enum to the validated camera set (or map it onto `CAMERA_VOCAB`).
- Verify: `derive-reel-spec` tests updated; schema still validates.

## Risks

- **Phase 0 says "plain `Image N`" wins** → both our conventions are wrong; the fix touches all 21 reference sites, not just the 5. Larger but well-scoped.
- **Most library camera terms don't render** → camera enrichment shrinks to a handful; still worth it, but manage expectations.
- **Enhance route feeds ByteDance's own Qwen rewriter** → over-structuring our output can fight their rewrite. Keep our layer producing clean dense-caption shape, not maximal embellishment.

## Success criteria — ✅ all met (2026-07-07)

- ✅ One helper owns reference syntax + constraint tail + camera vocab; all Seedance 2.0 paths consume it (AI-Videos dropdown, Story Studio `cameraGuidance`, reels enum).
- ✅ Zero uses of the losing reference syntax remain (backend + both UI tips fixed).
- ✅ Camera vocabulary expanded to the Phase-0-validated set — and, beyond the plan, made emotion-aware in Story Studio.
- ✅ No path regressed; 18 kit + 72 reel tests green, typecheck clean.

## Open questions

- ~~Does `map-path → drone fly-by` belong in this plan or a separate feature?~~ **Resolved (research 2026-07-07, see `ai-video-camera-modes-research.md`):** it's a **separate feature track**, not part of this prompt-consistency work. Seedance 2.0 has **no** native draw-a-path / camera-path mode, so map fly-bys need either the **Earth Studio → Seedance reference-to-video** hybrid or **Wan-ATI freehand** (both in-stack). What *does* touch this plan: the research confirmed Seedance's **prompt camera control is only ~8-10 named moves** — reinforcing Phase 3's camera-vocab enrichment. The broader "new modes" list (first+last UI, video-reference mode, camera-preset dropdown, native-audio toggle, Wan-ATI advanced mode) should become its own roadmap item.
