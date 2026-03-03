---
title: "feat: Video Script Humanization — Prompt Overhaul + Script Refiner"
type: feat
status: completed
date: 2026-03-02
brainstorm: docs/brainstorms/2026-03-02-video-script-humanization-brainstorm.md
---

# feat: Video Script Humanization

## Overview

Make A47 video narration sound like a real human news presenter — not an AI reading a teleprompter. Two changes: (1) overhaul the video storyboard prompt to strip rule overload and anchor on a clear conversational voice, (2) add a Script Refiner AI call that humanizes narration before it reaches TTS.

## Problem Statement

The current video narration scripts suffer from:
1. **AI-sounding language** — overpolished, rhythmically identical, emotionally flat
2. **Too formal** — traditional TV anchor, not a person talking to you
3. **Disconnected storytelling** — data dumps, not a narrative arc

Root causes: prompt rule overload (11 narrative frameworks, 20+ micro-rules), one-shot generation with no revision step, and over-specified persona templates that make the AI follow patterns instead of writing naturally.

## Proposed Solution

### Part 1: Prompt Overhaul (`video-storyboard-prompt.ts`)

Strip the storyboard prompt down to essentials:
- **Keep**: angles injection, lens injection, banned words list, word budget calibration (2.5 wps), scene duration rules, JSON output schema
- **Strip**: 11 narrative frameworks, micro-formatting rules (max 15 words/sentence, comma placement, abbreviation dotting, ellipsis rules), detailed persona speech patterns (70/30 ratios, prescribed sentence structures, rigid catchphrases)
- **Add**: clear conversational voice description, BBC-hybrid tone target, 2-3 example scripts as primary guidance
- **Change**: "FINAL word-for-word script" → "draft narration" (refiner will polish)

Simplified personas: Ali and Aisha keep their beats and core personality but lose percentage breakdowns, prescribed patterns, and rigid catchphrases. Short character descriptions that give the AI room to write naturally.

### Part 2: Script Refiner (`worker/script-refiner.ts`)

A new AI call that takes draft narration and rewrites it for natural spoken delivery. Runs on the VPS worker **before** `expandStoryboard()`, modifying `videoStructure.acts[].beats[].narration` in-place. The expander's dialogue passthrough enforcement then correctly copies the refined text.

The refiner's job is purely about **HOW** things are said:
- Read the draft like you'd say it out loud
- Fix stiff phrasing, add conversational rhythm
- Apply TTS formatting rules (spell out numbers, dot abbreviations, contractions)
- Preserve: facts, angle alignment, scene structure, presenter personality
- Enforce: total word count within +/-5% of draft total

## Technical Approach

### Pipeline Position (Resolved from SpecFlow Q1)

```
BEFORE (current):
  expandStoryboard(videoStructure) → scenes
  orchestrateVisuals(scenes) → visualBrief

AFTER (proposed):
  refineScript(videoStructure, context) → mutated videoStructure    ← NEW
  expandStoryboard(videoStructure) → scenes
  orchestrateVisuals(scenes) → visualBrief
```

**Why before the expander**: The expander has a dialogue passthrough enforcement mechanism (script-expander.ts:476-486) that force-copies `allBeats[i].narration` into `scenes[i].dialogue`. By refining the beats' narration **before** the expander runs, the passthrough enforcement works in our favor — it copies the already-refined text. No changes needed to the expander.

### Architecture Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Pipeline position | Before `expandStoryboard()` | Works with existing passthrough enforcement |
| Failure mode | Graceful degradation | Fall back to draft narration on error — video still usable |
| Word budget scope | Total word count (+/-5%) | Per-beat tolerance is too tight on short beats (7s = 17 words ≈ 0 margin) |
| TTS formatting rules | Move to refiner | Refiner is last text-processing step before TTS; storyboard can write naturally |
| Model | Claude Sonnet 4.5 via OpenRouter | Same quality bar as storyboard/expander |
| Temperature | 0.5 | Slightly more creative than expander (0.4), less than storyboard (0.7) |
| Feature flag | `ENABLE_SCRIPT_REFINER` env var | Safe rollout, quick kill switch |
| Applies to | Presenter + voiceover only | Kinetic uses text cards, not spoken narration |
| Example scripts | Embedded in prompt, curated manually | Most effective prompt engineering tool; store in Supabase later for easy iteration |

### Implementation Phases

#### Phase 1: Prompt Overhaul

**File**: `src/lib/ai/video-storyboard-prompt.ts`

**Changes to `COMMON_HEADER` (lines 16-42)**:
- Change "FINAL word-for-word script" → "draft narration that captures the story and key facts. A refinement step will polish it for natural speech delivery."
- Keep the 11 Narrative Framework Selection block (lines 24-42) — helps AI think in story arcs
- Add a concise voice target section (after frameworks):

```
VOICE TARGET:
You're a smart friend explaining this news story over coffee. You're genuinely
interested in the topic and want the viewer to understand why it matters.

- Direct, warm, occasionally surprising, always clear
- Start mid-thought ("So here's the thing about...") not with formal intros
- Use rhetorical questions naturally ("But here's what nobody's talking about...")
- React genuinely ("And the number is wild.") not formally ("The figure is noteworthy.")
- Vary rhythm — short punchy fragments mixed with longer flowing sentences
- One idea per sentence, but sentences can be fragments for punch
```

**Changes to `PRESENTER_RULES` (lines 46-141)**:
- Simplify Ali/Aisha to 2-3 sentences each:

```
PRESENTERS:
- Ali covers Money & Work. Direct, cuts through noise, leads with data.
  Talks like he's telling you something he just figured out.
- Aisha covers Life & Society. Sharp observer, connects dots others miss.
  Talks like she's letting you in on something she noticed.
```

- Remove: percentage breakdowns, prescribed sentence patterns, rigid catchphrases
- Remove: micro-formatting rules block (max 15 words, comma rules, ellipsis rules, abbreviation dots)
- Keep: scene duration rules (7-10s), word budget calibration (2.5 wps), scene count ranges
- Keep: visual description rules (concrete subjects, no faces)
- Keep: banned words list
- Add: 2-3 example script excerpts (30-45s each) demonstrating the target voice
- **Note**: Examples should be curated from real A47 video outputs that sounded good, or hand-written to demonstrate the BBC-hybrid tone. Placeholder examples will be used initially, then swapped for real ones after testing.

**Note on DB-driven storyboard rules**: When `videoType.storyboard_rules` is not a placeholder (checked via `isPlaceholder()` at line 328), the hardcoded `PRESENTER_RULES`/`VOICEOVER_RULES`/`KINETIC_RULES` are bypassed entirely — only `COMMON_HEADER` and `COMMON_FOOTER` apply. The prompt overhaul to mode-specific rules only affects the hardcoded fallback. DB-driven rules should be updated separately in Supabase if needed.

**Changes to `VOICEOVER_RULES` (lines 145-218)**:
- Same simplification pattern: strip micro-formatting, keep timing/structure rules
- Adjust voice target for third-person narrator: "warm authority, like a knowledgeable documentary narrator who respects the viewer's intelligence"

**Changes to `COMMON_FOOTER` (lines 260-324)**:
- Keep the 7 Golden Rules
- Keep `narrative_framework` in output schema (all 11 frameworks staying — user decision)
- Keep all other schema fields (`video_structure`, `key_facts`, `pacing_notes`, `quality_checks`)
- **Keep acts→beats hierarchy** unchanged (evaluated in separate brainstorm — acts help AI narrative quality and are user-visible in Step 5 UI; see `docs/brainstorms/2026-03-02-storyboard-structure-evaluation-brainstorm.md`)

**Changes to barrel export** (`src/lib/ai/index.ts`):
- No changes needed — `buildVideoStoryboardPrompt` and `GENERATE_VIDEO_STORYBOARD` exports stay the same

#### Phase 2: Script Refiner Module

**New file**: `worker/script-refiner.ts`

```typescript
// worker/script-refiner.ts

interface RefinerInput {
  videoStructure: VideoStructure;       // acts > beats with draft narration
  newsContent: string;                  // article text (first 3000 chars)
  selectedAngle?: SelectedAngle;        // thesis, key focus, hook
  lensMarkdown: string;                 // brand voice
  presenterSlug?: string;               // ali | aisha
  durationSec: number;                  // target video duration
  workerMode: string;                   // presenter | voiceover
}

interface RefinerResult {
  refined: boolean;                     // true if refinement was applied
  totalWordsBefore: number;
  totalWordsAfter: number;
  wordBudgetDrift: number;              // percentage drift
  elapsedMs: number;
  inputTokens: number;
  outputTokens: number;
  beatsDraft: string[];                 // original narrations (for debugging)
  beatsRefined: string[];              // refined narrations (for debugging)
}

export async function refineScript(input: RefinerInput): Promise<RefinerResult>
```

**System prompt** — the refiner prompt covers:
1. Identity: "You are a script editor for short-form news video. Your job is to make draft narration sound natural when spoken aloud."
2. Voice target: BBC-hybrid (same as storyboard, reinforced here)
3. Presenter personality (simplified): if Ali → direct/data-driven; if Aisha → observational/connecting
4. TTS formatting rules (moved from storyboard): spell out numbers, dot abbreviations, contractions always, sentence fragments OK
5. Banned words list (same as storyboard)
6. Word budget constraint: "Total word count across all beats must stay within +/-5% of the draft total. You may redistribute words between beats."
7. Angle compliance: "The narration must serve this editorial angle. Do not change the facts, thesis, or key focus."
8. Lens compliance: "Match the creator's voice, tone, and vocabulary."

**User prompt** — structured input:
```
PRESENTER: [ali/aisha/none]
TARGET DURATION: [N]s
TOTAL WORD BUDGET: [N] words (+/-5%)

ARTICLE CONTEXT:
[first 3000 chars of article]

EDITORIAL ANGLE:
Thesis: [...]
Key Focus: [...]

CREATOR LENS:
[lens markdown]

DRAFT NARRATION BEATS:
Beat 1 (duration: Xs, words: N):
[draft narration text]

Beat 2 (duration: Xs, words: N):
[draft narration text]
...

Rewrite each beat's narration for natural spoken delivery. Return JSON:
{ "beats": [{ "beat_number": 1, "narration": "refined text", "word_count": N }, ...] }
```

**Post-processing**:
1. Parse JSON response
2. Validate total word count is within +/-5% of draft total
3. If out of bounds: retry once with explicit "you exceeded the word budget by X%" feedback
4. If still out of bounds after retry: fall back to draft narration, log warning
5. Map refined narration back to `videoStructure.acts[].beats[].narration`
6. Return `RefinerResult` for logging

**AI call parameters**:
- Model: `anthropic/claude-sonnet-4.5` via OpenRouter
- Temperature: 0.5
- Max tokens: 4096
- Response format: `{ type: 'json_object' }`
- Max retries: 2 (1 initial + 1 word budget retry)
- Timeout: 30s

#### Phase 3: Pipeline Integration

**File**: `worker/server.ts`

Insert refiner call in `processJob()` at ~line 188, **before** the existing `expandStoryboard()` call:

```typescript
// Phase 0.5: Script Refinement (presenter/voiceover only)
const workerMode = job.videoType?.worker_mode || 'presenter';
if (
  process.env.ENABLE_SCRIPT_REFINER === 'true' &&
  (workerMode === 'presenter' || workerMode === 'voiceover')
) {
  updateProgress(jobId, 3, 'Refining script...');
  try {
    const refinerResult = await refineScript({
      videoStructure: job.videoStructure,
      newsContent: job.newsContent,
      selectedAngle: job.selectedAngle,
      lensMarkdown: job.lensMarkdown,
      presenterSlug: job.presenterConfig?.slug,
      durationSec: job.durationSec,
      workerMode,
    });
    runLog.scriptRefinement = refinerResult;
    logger.info({ ...refinerResult }, 'Script refinement complete');
  } catch (err) {
    logger.warn({ err }, 'Script refiner failed — proceeding with draft narration');
    runLog.scriptRefinement = { refined: false, error: String(err) };
  }
}

// Phase 1: Script Expansion (existing code at ~line 196)
updateProgress(jobId, 5, 'Expanding storyboard...');
const { scenes, expansionLog } = await expandStoryboard({ ... });
```

**Progress stages update**:
- 3%: "Refining script..." (new)
- 5%: "Expanding storyboard..." (unchanged)
- 8%: "Planning visual brief..." (unchanged)

#### Phase 4: Logging

**File**: `worker/run-logger.ts`

Add `scriptRefinement` field to `RunLog` interface:

```typescript
scriptRefinement?: {
  refined: boolean;
  totalWordsBefore?: number;
  totalWordsAfter?: number;
  wordBudgetDrift?: number;
  elapsedMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  beatsDraft?: string[];    // draft narrations before refiner
  beatsRefined?: string[];  // refined narrations after refiner
  error?: string;
};
```

**File**: `worker/sheets-logger.ts`

Add refiner token columns to the Google Sheets log row so cost tracking stays accurate.

## Acceptance Criteria

### Functional Requirements

- [x] Storyboard prompt produces draft narration with simplified voice guidance
- [x] Script refiner rewrites narration for natural spoken delivery
- [x] Refined narration total word count stays within +/-5% of draft total
- [x] Refiner preserves: facts from article, angle thesis/focus, lens voice
- [x] Refiner applies TTS formatting: numbers spelled out, abbreviations dotted, contractions used
- [x] Refiner applies to presenter and voiceover modes only (not kinetic)
- [x] On refiner failure, pipeline falls back to draft narration gracefully
- [x] Feature flag `ENABLE_SCRIPT_REFINER` controls whether refiner runs

### Non-Functional Requirements

- [x] Refiner adds ≤20s to total pipeline time (target: 5-15s)
- [x] Refiner token usage logged in run log and Google Sheets
- [x] Progress stage "Refining script..." visible in frontend during refinement
- [x] No changes to existing storyboard API route, content route, or scene processing

### Quality Gates

- [ ] Manual comparison: 5 videos with refiner ON vs OFF — refined versions sound more natural
- [ ] Word budget drift check: run 10 test storyboards through refiner, verify all within +/-5%
- [ ] Fallback test: simulate OpenRouter timeout, verify pipeline completes with draft narration

## Files to Modify

### New Files
- `worker/script-refiner.ts` — refiner module (AI call, validation, fallback)

### Modified Files
- `src/lib/ai/video-storyboard-prompt.ts` — prompt overhaul (Part 1)
  - `COMMON_HEADER`: voice target, remove frameworks
  - `PRESENTER_RULES`: simplified personas, remove micro-rules, add examples
  - `VOICEOVER_RULES`: same simplification
  - `COMMON_FOOTER`: remove `narrative_framework` from schema
- `worker/server.ts` — pipeline insertion, progress reporting, feature flag check
- `worker/run-logger.ts` — add `scriptRefinement` field to `RunLog`
- `worker/sheets-logger.ts` — add refiner token columns
- `CLAUDE.md` — document new pipeline step and file

### Unchanged Files
- `worker/script-expander.ts` — no changes (passthrough enforcement works as-is)
- `src/app/api/runs/[id]/storyboard/route.ts` — no changes (storyboard save unchanged)
- `src/app/api/runs/[id]/content/route.ts` — no changes (payload to worker unchanged)
- `worker/scene-processor.ts` — no changes (receives refined narration transparently)

## Risk Analysis

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Refiner makes narration worse | Medium | High | Feature flag OFF by default; manual review before enabling |
| Word budget drift breaks timing | Low | High | Total-only tolerance; retry + fallback to draft |
| Increased latency perceived by users | Low | Low | Progress stage shows "Refining script..." |
| Prompt overhaul degrades storyboard quality | Medium | High | Test on 5-10 articles before deploying; can revert prompt independently |
| OpenRouter rate limits with extra call | Low | Medium | Same retry/backoff as expander; graceful fallback |

## Rollout Strategy

1. **Deploy with flag OFF**: Ship code with `ENABLE_SCRIPT_REFINER=false` on VPS
2. **Test prompt overhaul first**: Generate 5 videos with new storyboard prompt, refiner OFF — validate draft quality
3. **Enable refiner**: Set `ENABLE_SCRIPT_REFINER=true`, generate 5 more videos — compare draft vs refined
4. **Curate examples**: After seeing real output, select the best 2-3 scripts as prompt examples
5. **Production**: Leave flag ON if quality improves; iterate on prompts based on feedback

## References

### Internal
- Brainstorm: [2026-03-02-video-script-humanization-brainstorm.md](../brainstorms/2026-03-02-video-script-humanization-brainstorm.md)
- Current storyboard prompt: [video-storyboard-prompt.ts](../../src/lib/ai/video-storyboard-prompt.ts)
- Script expander: [script-expander.ts](../../worker/script-expander.ts)
- Pipeline orchestration: [server.ts](../../worker/server.ts)
- Run logger: [run-logger.ts](../../worker/run-logger.ts)

### External
- [BBC News Styleguide (PDF)](https://www.peteburns.com/downloads/BBC%20news%20styleguide.pdf)
- [Short-form vertical news (journalism.co.uk)](https://www.journalism.co.uk/training/short-form-vertical-news-creating-impactful-tiktoks-and-reels/)
- [Crafting Compelling Scripts for TV News Anchors](https://journalism.university/broadcast-and-online-journalism/compelling-scripts-tv-news-anchors/)

### Institutional Learnings Applied
- Fire-and-forget pattern (not needed here — refiner is synchronous within worker)
- State sync gotcha: run log must capture both draft and refined narration
- Graceful degradation: refiner failure falls back to draft, matching highlight-finder pattern
