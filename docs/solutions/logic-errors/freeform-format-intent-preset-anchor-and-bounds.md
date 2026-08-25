---
title: "Free-form format_intent: the preset anchor must honor numeric hints, and bounds must hold at intake AND at read"
date: 2026-07-18
category: logic-errors
module: content-generation-pipeline
problem_type: logic_error
component: service_object
symptoms:
  - "A long audio request (target_seconds > 180) anchored 'Audio Short', whose system prompt hard-locks '1-3 minutes / 150-450 words' at 4096 maxTokens, while the user prompt injected 'aim for about N seconds' — a system-vs-user contradiction the system prompt wins"
  - "target_words above ~9,500 instructed the model past getFreeformTextMaxTokens's 16384-token ceiling; the truncated JSON was silently closed by jsonrepair and saved with status 'final'"
  - "format_description and numeric targets flowed unbounded into runs.metadata and prompts; the 1-20 slide clamp existed only in the carousel copy step, not the storyboard interpolation"
  - "generateStoryboardForRun cast runs.metadata.format_intent with zero validation while its sibling generateContentForRun validated modality — metadata is client-writable under runs_update_own RLS"
root_cause: logic_error
resolution_type: code_fix
severity: high
tags: [format-intent, free-form, agent, pipeline, preset-anchor, token-budget, jsonrepair, clamps, runs-metadata]
---

# Free-form format_intent: the preset anchor must honor numeric hints, and bounds must hold at intake AND at read

## Problem

#369 made agent content free-form via a "preset anchor + intent overlay" design: a run's NOT-NULL `format_spec_id` anchors the nearest preset spec (whose prompt guarantees the output schema TTS/renderers need) while the operator's real request rides in `runs.metadata.format_intent` as guidance. Multi-agent review of PRs #372/#373 found the two failure modes this design invites: the anchor was picked while **ignoring the intent's numeric hints** (audio always anchored `Audio Short`), and the intent's values were **honored without bounds** at several read sites.

## Symptoms

- Operator asks for a 10-minute podcast; the system prompt says 1–3 minutes and the token budget (4096) truncates anything longer — the injected "aim for about 600 seconds" line loses to the system prompt.
- Operator asks for a 20,000-word piece; the prompt demands it, the budget caps at 16384 tokens, `jsonrepair` closes the truncated body, and it saves as `final` with no error (the same silent-truncation class CLAUDE.md documents for carousel maxTokens below 8192).
- A tampered or malformed `format_intent` (metadata is client-writable) reached the storyboard prompt unvalidated.

## What Didn't Work

- **Treating the preset purely as a "schema anchor".** The preset's prompt does more than fix the output schema — it also carries hard content rules (duration bands, word counts). Anchoring a long request to a short preset makes the schema anchor actively fight the intent overlay.
- **Clamping only at one layer.** The slide clamp lived in the carousel copy step, so the storyboard prompt still interpolated the raw value; and intake-only clamping would not survive direct `runs.metadata` tampering (the `runs_update_own` RLS policy lets the owning publisher rewrite metadata via PostgREST).
- (Review-validated non-fix) A shared "intent → prompt string" formatter was proposed and rejected: the four renderings (storyboard target join, infographic style arg, carousel style block, audio/video style block) serve genuinely different consumers — deduplicating them is premature abstraction.

## Solution

Fixed in the review commits on PR #373 (`fix(review): harden free-form intent…`, merged to main in #373):

1. **Anchor selection consults the same hints the intent carries** — `presetSpecNameForMediaModality` routes audio by `seconds` exactly as it already routed video: over 180s anchors `Audio Essay` (same `script.segments` schema, 16384-token budget) instead of always `Audio Short` (`src/lib/content/format-intent.ts`).
2. **Bounds applied twice, deliberately** (`INTENT_BOUNDS` in `src/lib/content/format-intent.ts`): at the executor's intake (`executeGenerateFullPipeline` clamps description to 1000 chars, words ≤ 9000, slides ≤ 20, seconds ≤ 3600) AND at every pipeline read via `readFormatIntent()` — the one sanctioned way to read `runs.metadata.format_intent`. It validates the modality, requires a non-empty description, clamps every number, and degrades malformed input to `undefined` (the legacy path) rather than into a prompt.
3. **The words cap and the token ceiling are one contract**: `maxWords` (9000) is chosen so `getFreeformTextMaxTokens(9000)` = 15,600 < the 16,384 cap — a maximally long honored request can never instruct the model past its own output budget (asserted in `__tests__/lib/ai/text-prompts.test.ts`).

## Why This Works

The design's whole premise is a split contract: the **anchor** guarantees structure, the **intent** carries the operator's wishes. Both failure modes were the two halves drifting: an anchor chosen blind to the intent contradicts it; intent values honored without bounds overrun the budgets the anchor's machinery assumes. Routing the anchor by the intent's own hints and funneling every metadata read through one validating accessor makes the two halves consistent by construction — and the read-side validation holds even against direct DB tampering, which intake clamps alone cannot see.

## Prevention

- When adding a new modality or preset band, route the anchor by the intent's numeric hints (the `video`/`audio` switch shape in `presetSpecNameForMediaModality`) — never a constant.
- Never read `runs.metadata.format_intent` with a raw cast; use `readFormatIntent()`. The structural guard in `__tests__/lib/automation/pipeline-freeform-guards.test.ts` asserts both pipeline functions do.
- When a prompt states a length target, derive its ceiling from the same clamped value that sets `maxTokens` — a prompt must never demand what the budget forbids (jsonrepair makes the failure silent).
- Boundary tests live in `__tests__/lib/content/format-intent.test.ts` (bands, clamps, sanitation) and `__tests__/lib/agent/generate-format-spec.test.ts` (intake clamps, preset-miss fallback, missing-base-spec error).

## Related Issues

- PRs #371 / #372 / #373 (review + merge run that surfaced these; #373 carries the fixes)
- `docs/solutions/runtime-errors/postgrest-ambiguous-join-content-feed.md` — the `format_specs` schema foot-gun history (`name` column does not exist)
- `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md` — the hero-image ordering context PR #371 completed ("always set terminal status")
- CLAUDE.md "Carousel maxTokens: Must be 8192+" — the documented silent-truncation class this generalizes; the native carousel call was raised 6144 → 8192 in the same review
- Known follow-up (deliberately deferred in the PR bodies): feed/detail/history and the agent tool result label free-form runs by anchor spec name ("Custom Text", "Carousel 7") instead of `format_intent.description`
