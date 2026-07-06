---
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
execution: code
date: 2026-07-06
tier: deep-product
output_format: md
---

# UGC Reel — Structured-Brief Ingestion (R7) — Implementation Plan

**Parent:** `docs/plans/2026-07-02-001-feat-ugc-reel-generator-plan.md` §R7 (roadmap scope). This is the build-level plan.
**Status:** ready to build. Precondition (R3 live retest) met 2026-07-06.

---

## Goal Capsule

**Objective.** Let a user paste a full **production brief** (VO lines + timecodes + on-screen text + direction + music mood — e.g. the A47 "2.5 hours saved" brief) into the Reels flow and get a reel whose plan **honors the brief exactly**, reviewed on an editable segment list before any credits are spent. Today such a brief hits the R1 *condense* branch and is mangled into one ≤900-char blob.

**One-line architecture.** Detect brief → one LLM parse pass → `buildSpecFromBrief()` builds a validated `ReelSpec` **directly** (reusing `derive-reel-spec.ts`'s existing invariants) → editable segment-list review → existing `POST /api/reels` generate path, unchanged downstream.

**Decisions locked (Ken, 2026-07-06).** (1) **Honor the brief exactly** — use its timecodes/on-screen-text/tasks to build segments+overlays directly, not "extract VO + re-derive." (2) **Segment-list review** before generate (not fully automatic) — NOT a Story-Studio node canvas. (3) Build R7 first, before R5.

---

## What exists vs. net-new

| Piece | Exists? | Where | Net-new |
|---|---|---|---|
| `ReelSpec` (segments/overlay/brollShot/vinRole) | ✅ | `reel-models.ts` | reuse as the build target |
| Span/overlay/shot parsers, `assignKind`, `splitBroll`, `assertTimeline` | ✅ | `derive-reel-spec.ts` | **factor out** the shared validators into a reusable seam |
| Idea/script planning (expand/as-is/condense) | ✅ | `plan-reel.ts` | add a **brief branch** ahead of condense |
| Plan route | ✅ | `api/reels/plan/route.ts` | return a parsed brief spec when detected |
| Shot vocabulary enums | ✅ | `shot-vocabulary.ts` | map brief direction → enums |
| Input field (5000 cap) + Plan button | ✅ | `ReelStudio.tsx` | raise cap / brief affordance + segment-review UI |
| Brief detection + parse prompt + `buildSpecFromBrief` | ✗ | — | **build** |
| Segment-list review surface | ✗ | — | **build** |

`ReelSpec` is stored in `ugc_reels.reel_spec jsonb` → **no migration needed.**

---

## Architecture

1. **Detection** (`isStructuredBrief(text)` — cheap heuristic, no LLM): true when the input has ≥2 of: a timecode pattern (`[0:00`, `0:04–0:09`, `0:00–0:04`), an `On-Screen`/`Text on Screen` block, a `Script`/`Direction`/`🎬` marker, or a caption/hashtag block. Plain idea/script → unchanged R1 path. Structured brief → R7 path.
2. **Parse** (one LLM pass → validated JSON; same retry discipline as `deriveReelSpec`): extract
   - `spokenVO` per segment (quoted lines **only** — never stage directions),
   - `segments[]` `{ startSec, endSec }` from timecodes (fallback: infer from VO length when absent),
   - `overlays[]` from the on-screen-text block → `OverlayCard{kind,text,emphasisText}` (numeric/emphasis fragment → `emphasisText`),
   - `brollShot.prompt` per b-roll segment from direction/editing notes → mapped to `shot-vocabulary` enums,
   - `musicMood` → nearest track in the closed catalog,
   - **IGNORE** post caption, hashtags, platform-export notes.
3. **Build** (`buildSpecFromBrief()` in a new module): assemble a validated `ReelSpec` using the SAME `assignKind` / `splitBroll` / `assertTimeline` invariants as `deriveReelSpec` (extract them to `reel-spec-core.ts` so both paths share one seam — U5/U7 never learn which produced the spec). Any missing piece (no timecodes / no overlays) falls through to derive-style inference for that piece only — never fail the whole parse on a partial brief.
4. **Review** → editable segment list (VO / overlay text / shot prompt / A-B toggle per row; totals + est. duration; inline validation) → approve → existing `POST /api/reels`. Credits only after approval (extends R1's script-review gate to a plan-review gate).

---

## Data contract (parse output → validated)

```ts
interface BriefParseResult {
  segments: Array<{
    startSec: number; endSec: number
    vinRole: VinRole                    // inferred: open_loop | credibility | escalation | payoff
    captionText: string                 // spoken VO only
    overlay?: { kind: OverlayKind; text: string; emphasisText?: string }
    brollShot?: BrollShot               // present when the segment is a cutaway
  }>
  musicMood?: string                    // → getTrackById nearest match
}
```
Validated by parsers reused from `reel-spec-core.ts`; `buildSpecFromBrief` applies A/B `assignKind`, `splitBroll`, `assertTimeline`.

---

## File-by-file

- **NEW `src/lib/ai/reel/reel-spec-core.ts`** — extract `parseSpan`/`parseOverlay`/`parseBrollShot`, `assignKind`, `splitBroll`, `assertTimeline`, constants (`VIN_ROLES`, `OVERLAY_KINDS`, `EPSILON`). `derive-reel-spec.ts` imports from here (behavior-preserving refactor — existing tests must stay green).
- **NEW `src/lib/ai/reel/parse-brief.ts`** — `isStructuredBrief()` + `parseBriefToSpec()` (LLM call + validation + `buildSpecFromBrief`, with partial-fallback to inference).
- **NEW prompt in `prompts.ts`** — `buildBriefParsePrompt()` (extraction contract; ignore caption/hashtags; map direction → shot vocab).
- **EDIT `plan-reel.ts` / `api/reels/plan/route.ts`** — if `isStructuredBrief(input)` → return `{ mode:'brief', spec }`; else current `{ mode:'script', script }`. (Keep the route one entry point.)
- **EDIT `ReelStudio.tsx`** — raise input cap or add a "paste brief" affordance; on `mode:'brief'` open the review panel; thread the approved spec to submit.
- **NEW `src/components/reels/ReelPlanReview.tsx`** — the editable segment-list review (reuse editorial styling; mirror `ReelReviewPanel` layout).
- **EDIT `api/reels/route.ts` + `submit-reel.ts`** — accept an optional pre-built `reelSpec` (skip `deriveReelSpec` when supplied); validate server-side with `reel-spec-core` (never trust client spec blindly).
- **Tests** — `parse-brief.test.ts` (detection true/false; full brief; partial brief w/o timecodes; caption/hashtags ignored), `reel-spec-core.test.ts` (moved invariants), plus a submit test for the pre-built-spec path.

---

## Phases (each shippable, with verify)

1. **Refactor seam** — extract `reel-spec-core.ts`; `derive-reel-spec.ts` re-imports. *Verify:* existing reel vitest suite green, tsc clean (pure refactor, zero behavior change).
2. **Detection + parse** — `isStructuredBrief` + `parseBriefToSpec` + prompt. *Verify:* unit tests on the A47 brief → 7 segments, correct timecodes, overlays populated, direction stage-notes NOT in `captionText`, hashtags absent.
3. **Wire the plan route** — return brief spec when detected; plain path unchanged. *Verify:* pasting the brief returns `mode:'brief'`; a one-liner still returns `mode:'script'`.
4. **Review UI** — `ReelPlanReview` editable segment list; approve → submit with the spec. *Verify:* edit a VO line + toggle A/B, generate, confirm the emitted reel matches edits.
5. **Submit accepts pre-built spec** — server re-validates. *Verify:* end-to-end from a pasted brief → reel with the brief's structure; a malformed client spec is rejected (400).

---

## Risks / open

- **Input cap.** Field caps at 5000; a big brief can exceed it (the A47 one is ~4k). Raise to ~12k for the brief affordance, or a dedicated paste box with its own limit.
- **Loose brief formats.** Not every user writes timecodes — the partial-fallback-to-inference rule is load-bearing; test the no-timecode and no-overlay cases explicitly.
- **One seam.** Keep derive vs brief behind the single `reel-spec-core` invariant set so U5/U7 stay format-agnostic.
- **Server trust.** The client sends an approved spec → server MUST re-validate with `reel-spec-core` (RLS + the block-client-writes posture: never let the client set an unvalidated spec).

---

## Reuses (verbatim)
`ReelSpec` + all `derive-reel-spec.ts` invariants (via the new core seam), `shot-vocabulary`, `RICH_IDEA_CHARS`, the closed music catalog (`getTrackById`), R1's review-before-generate gate, R3's `product_image_url` (a brief can still carry an uploaded product image), `ReelReviewPanel` layout patterns.

---

## Built + follow-ups (2026-07-06)

**Shipped (5 phases + a fix, all committed local):** detection → parse → plan-route branch → editable review → validated submit. 66/66 reel tests green, tsc clean. NOT yet live-tested in the browser (needs a paid run).

**Length-cap fix (post-first-test).** Pasting a brief and clicking *Generate* (not *Plan*) hit the 900-char guard with a confusing "shorten it". Root cause: 900 is the **HeyGen avatar's hard DB limit** (`ai_avatar_generations.script` 1..900), applied uniformly. Fixes:
- **Format-aware cap** `maxScriptChars()` in `reel-models.ts`: `ugc_ad = 900` (avatar limit), `faceless = 3000` (ElevenLabs TTS, no avatar limit). Enforced consistently in the submit route, `plan-reel`, and `ReelPlanReview`. (Was inconsistent — the review only warned ugc_ad but the route capped both at 900.)
- **Generate auto-opens Plan** when an unplanned brief is still in the box (`isStructuredBrief` moved to client-safe `reel-models.ts`).

**R8.1 — progressive preview + faster b-roll (BUILT 2026-07-06).** Surfaced by the first live faceless-brief run (b-roll took ~15 min and the reel briefly flashed `ready` with no clips). Shipped:
- **Parallelized b-roll** (`BROLL_CONCURRENCY=3`, order-preserving) — a no-product-image reel's ~120s-each GPT-Image keyframes now run ~3× faster instead of sequentially. (No credit-flow change.)
- **Premature-ready fix** — `resolveReelStatus` keeps `generating_assets` until `broll_generation_ids` is written (`brollIdsWritten`) when the plan expects b-roll, so the reel can't flash `ready` mid-generation.
- **Progressive preview** — the status route returns `brollClips` (per-clip `pending`/`ready`/`failed` + url) + `expectedBrollCount`; `ReelReviewPanel` is openable DURING generation ("Preview" vs "Review"), renders one slot per clip (skeleton → video → held-frame), shows a live `N/M ready` count, polls every 5s, and gates the assembly handover behind `ready`.
- **Note:** clips appear from the moment `broll_generation_ids` is written (after all submitted) onward — NOT during the keyframe phase, because ids are persisted once at the end. Showing clips during keyframe-gen needs reserving the clip rows up front, which touches the charge/submit ordering (credit-flow-adjacent, parked refund bug) → deferred, needs explicit go-ahead. See R8.2 below.

**Known limitations / follow-ups (NOT built):**
0. **R8.2 — reserve clip rows up front** so the preview shows every slot from t=0 (rendering during keyframe-gen too). Requires splitting `submitClipRow` into reserve (pending row) + process (charge+keyframe+submit) — credit-flow-adjacent; confirm before building.
0b. **Faceless "people" briefs trip Seedance's face filter** (`InputImageSensitiveContentDetected`) — a faceless brief describing teams/people generates person keyframes that Seedance rejects (held-frame fallback fires). Nudge b-roll prompts toward objects/hands/data/no-faces for faceless.
1. **A/B kind toggle in the review** — deferred; flipping an A-roll segment to b-roll needs re-deriving the brollShot dropped at assembly. Text edits are live.
2. **Multi-part split for over-cap briefs (R7.1, proposed).** A brief can describe content longer than even the faceless cap (3000 ≈ ~2 min), or a multi-part campaign. Options, cheapest-first: **(a) trim** — current behavior: the review warns + the user trims (ship this, done). **(b) Offer "split into N reels"** — when the VO exceeds the cap, auto-chunk the segments at natural beat boundaries (never mid-segment) into N sub-cap reels, framed as Part 1/N. Needs: chunker at segment boundaries, N `ugc_reels` rows, part ordering/labelling, and a per-part hook/CTA vs continuous decision. **(c) Full series builder** — one brief → an ordered playlist with continuity. **Recommendation:** keep (a) for v1; scope (b) as R7.1 only if long briefs prove common — it adds real series semantics (ordering, part framing, N paid rows) that deserve their own scoping. Do NOT silently truncate an over-cap brief — always warn + offer the choice.
