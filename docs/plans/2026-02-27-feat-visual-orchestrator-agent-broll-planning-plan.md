---
title: "feat: Visual Orchestrator Agent for B-Roll Planning"
type: feat
status: completed
date: 2026-02-27
brainstorm: docs/brainstorms/2026-02-27-visual-orchestrator-agent-brainstorm.md
---

# feat: Visual Orchestrator Agent for B-Roll Planning

## Overview

Add a dedicated `visual-orchestrator` module that runs between storyboard expansion and clip acquisition. It reads the full article, all storyboard beats, and the expanded narration scripts to produce a `VideoVisualBrief` — a narrative-aware visual plan for the entire video — and replaces the script expander's mechanically-generated B-roll queries with semantically-planned ones.

**Core problem solved:** B-roll queries are currently generated lexically from narration text ("Trump tariff auto") rather than semantically from what the narration communicates. The visual orchestrator understands *cause vs. effect vs. emotion vs. symbol* distinctions and plans each scene's visuals with that narrative awareness. A scene about "economic disruption hitting factory floors" will get queries like `"Michigan auto factory workers idle machinery"` rather than `"Trump car factory"`.

**Secondary fix:** Promote burned-in caption detection to always-on (currently gated behind an env flag), with a tier-retry fallback chain.

---

## Problem Statement

### Current Flow

```
Storyboard → Script Expander → Clip Acquirer → Clip Scorer
                   ↑
           Generates 4 tiered queries per scene
           from raw narration text (lexical match only)
```

### The Gap

The script expander produces B-roll queries by asking *"what does this narration mention?"* It does not ask *"given where we are in the narrative arc, what should a viewer see right now?"*

**Concrete failure case:**
- Article: Trump wins election; US auto industry braces for tariffs
- Scene 3 narration: "The ripple effects have already reached factory floors across Michigan"
- Expander generates: `["Trump tariff auto 2025", "Michigan factory workers", "US automotive tariffs", "car manufacturing"]`
- Result: YouTube returns "Trump visits Michigan auto plant" footage — technically about the right topic but the wrong visual — when the scene calls for footage that communicates *economic disruption* (quiet assembly lines, idle machinery, anxious workers)

**Caption quality gap:**
`detectBurnedInCaptions()` only runs when `ENABLE_MULTI_ORIENTATION_BROLL=true`. Most runs don't have this enabled, so captioned clips silently enter the final video.

---

## Proposed Solution

### New Pipeline Step

```
Storyboard
  ↓
expandStoryboard()          → SceneInstruction[] (with AI-generated queries)
  ↓
[visualOrchestrator()]  ← NEW — full article + all scenes → VideoVisualBrief
  ↓ enriches SceneInstruction.brollVideoQueries with orchestrated queries
  ↓ enriches SceneInstruction with visualBrief per scene
  ↓
Scene processing loop
  ↓
acquireSceneClips()         → uses orchestrated queries
  ↓
scoreClips()                → uses primary_concept + forbidden_subjects for grounding
  ↓
[detectBurnedInCaptions()]  ← ALWAYS-ON (remove env gate)
  ↓ caption detected → retry with next tier → T2I fallback
  ↓
Final B-roll
```

### Fail-Open Design

If the orchestrator LLM call fails for any reason (API error, timeout, malformed JSON), the pipeline falls back silently to the original script-expander-generated queries with a logged warning. No video generation is blocked.

---

## Technical Approach

### New Types (`worker/types.ts`)

```typescript
// Per-scene visual planning data from the orchestrator
export interface SceneVisualBrief {
  sceneIndex: number;
  narrative_moment: string;         // "Consequence: economic disruption hits factory floors"
  primary_concept: string;          // "Michigan auto factory floor, workers at assembly stations"
  secondary_concept: string;        // "idle assembly line, US manufacturing plant exterior"
  forbidden_subjects: string[];     // ["Donald Trump", "White House", "political rally"]
  emotional_tone: string;           // "anxious, uncertain, economic weight"
  search_phrases: {
    tier1_specific: string;         // "Michigan auto factory workers 2025 tariffs"
    tier1_alt: string;              // "Ohio automotive assembly line slowdown"
    tier2_broad: string;            // "US manufacturing workers uncertainty"
    tier2_alt: string;              // "factory floor idle machinery"
  };
  image_prompt_guidance: string;    // Guidance for T2I fallback
}

// Full-video visual plan produced by the orchestrator
export interface VideoVisualBrief {
  visual_arc: string;               // Narrative arc summary (for logging)
  scenes: SceneVisualBrief[];
}
```

Extension to `SceneInstruction`:
```typescript
export interface SceneInstruction {
  // ... all existing fields ...
  visualBrief?: SceneVisualBrief;   // NEW — added by orchestrator, used by scorer
}
```

### Architecture

**`worker/pipeline/visual-orchestrator.ts`** — New module, single responsibility:
- Accepts: article text, news title, `SceneInstruction[]` (expanded narration + beat context)
- Calls: Claude Sonnet 4.5 via OpenRouter (one call, full video context)
- Returns: `VideoVisualBrief | null` (null on any failure)
- Enriches: `SceneInstruction.brollVideoQueries` with the orchestrated `search_phrases`

**`worker/script-expander.ts`** — Minimally modified:
- B-roll query generation section is unchanged at prompt level (still produces queries as fallback)
- Orchestrator runs *after* expansion and overwrites the queries
- This means the expander continues to work identically if orchestrator is off/fails

**`worker/pipeline/clip-scorer.ts`** — Enhanced:
- Accepts optional `visualBrief?: SceneVisualBrief` per scene
- When brief is present: scores clips against `primary_concept` instead of raw dialogue text
- Applies score floor of `0.1` to clips whose thumbnails match any `forbidden_subjects` keyword

**`worker/pipeline/clip-validator.ts`** — Caption detection always-on:
- Remove `MULTI_ORIENTATION_ENABLED` gate from `detectBurnedInCaptions()` call site
- This function is already written and working — just needs the guard removed

**`worker/pipeline/clip-acquirer.ts`** — Caption retry chain:
- When `detectBurnedInCaptions()` returns `valid: false`:
  - Retry with the next tier query (specific → broad, or YouTube → Pexels)
  - If retry also has captions or fails: fall through to T2I + Ken Burns
- `usedClipIds` dedup check still applies to retried clips

**`worker/run-logger.ts`** — Observability:
- Add `visualBrief?: VideoVisualBrief` to `RunLog` struct
- Add `setVisualBrief(brief: VideoVisualBrief): void` method
- Called from `server.ts` after orchestrator succeeds

---

## Implementation Phases

### Phase 1 — Types & Interfaces
**Files:** `worker/types.ts`

**Tasks:**
- [x] Add `SceneVisualBrief` interface with all fields as specified in Technical Approach
- [x] Add `VideoVisualBrief` interface with `visual_arc: string` and `scenes: SceneVisualBrief[]`
- [x] Add optional `visualBrief?: SceneVisualBrief` field to `SceneInstruction` interface

**Acceptance:** TypeScript compiles without errors. No runtime changes.

---

### Phase 2 — Visual Orchestrator Module
**Files:** `worker/pipeline/visual-orchestrator.ts` (new)

**Tasks:**
- [x] Create module with single named export: `orchestrateVisuals(input: OrchestratorInput): Promise<VideoVisualBrief | null>`
- [x] Define `OrchestratorInput` interface (local to module): `{ newsTitle, newsContent, scenes: SceneInstruction[] }`
- [x] Build system prompt: instruct Claude Sonnet to act as a visual director, understand narrative arc, plan per-scene briefs
- [x] Build user prompt: include `newsTitle`, first 4000 chars of `newsContent`, and all scenes' `dialogue` text with their beat index
- [x] System prompt must include:
  - The visual interpretation modes: cause / effect / emotion / symbol
  - The example of cause-vs-effect reasoning (Trump → auto industry)
  - Instruction to vary visual approach across the arc (not all the same category)
  - `forbidden_subjects` guidance: name specific people/places only when the scene is an intro/context scene
  - Output JSON schema example matching `VideoVisualBrief`
- [x] Parse response using the `parseJSON()` pattern from `script-expander.ts` (strips markdown fences, regex fallback)
- [x] Validate response: check `scenes.length === input.scenes.length`; return null if mismatch
- [x] Wrap entire function in try/catch; `logger.warn` + return null on any error (fail-open)
- [x] Add `logger.info` with `elapsedMs` and `sceneCount` on success

**Output JSON schema (to include in prompt):**
```json
{
  "visual_arc": "Election victory → industrial consequence → human stories → market reset",
  "scenes": [
    {
      "sceneIndex": 0,
      "narrative_moment": "Context: Trump wins, sets the stage",
      "primary_concept": "election night celebration at rally venue",
      "secondary_concept": "US Capitol building with American flag",
      "forbidden_subjects": [],
      "emotional_tone": "dramatic, pivotal, historic",
      "search_phrases": {
        "tier1_specific": "election night rally 2024 victory crowd",
        "tier1_alt": "US election results celebration crowd",
        "tier2_broad": "American political victory celebration",
        "tier2_alt": "US Capitol democracy crowd"
      },
      "image_prompt_guidance": "election night venue, crowd celebrating, large screen showing results, dramatic lighting"
    }
  ]
}
```

**Acceptance:** Module can be imported and called; returns valid `VideoVisualBrief` for a 3-scene test input; returns null when given invalid JSON from a mocked LLM response.

---

### Phase 3 — Pipeline Integration
**Files:** `worker/server.ts` (modify `processJob` function), `worker/script-expander.ts` (minor)

#### server.ts changes

After `expandStoryboard()` returns and before the scene loop:

```typescript
// 1. Run orchestrator to enrich scenes with visual brief
const visualBrief = await orchestrateVisuals({
  newsTitle: job.newsTitle,
  newsContent: job.newsContent ?? '',
  scenes,
});

if (visualBrief) {
  runLog.setVisualBrief(visualBrief);
  // Overwrite brollVideoQueries on each SceneInstruction
  for (const sceneBrief of visualBrief.scenes) {
    const scene = scenes[sceneBrief.sceneIndex];
    if (scene) {
      const { tier1_specific, tier1_alt, tier2_broad, tier2_alt } = sceneBrief.search_phrases;
      scene.brollVideoQueries = [tier1_specific, tier1_alt, tier2_broad, tier2_alt];
      scene.visualBrief = sceneBrief;
    }
  }
  logger.info({ runId: job.runId, sceneCount: visualBrief.scenes.length }, 'Visual brief applied');
} else {
  logger.warn({ runId: job.runId }, 'Visual orchestrator returned null — using expander queries');
}
```

**Tasks:**
- [x] Import `orchestrateVisuals` from `'./pipeline/visual-orchestrator.js'`
- [x] Add the orchestrator call block after `expandStoryboard()` return (lines ~183-187 in server.ts)
- [x] Ensure `newsContent` from job payload is passed (check `WorkerJob` type — add `newsContent?: string` if missing)
- [x] Pass `scene.visualBrief` into `processScene()` → down to `acquireSceneClips()` → `scoreClips()`

#### Passing visualBrief down to scorer

`processScene()` in `scene-processor.ts` already receives the full `SceneInstruction`. The `visualBrief` field is part of `SceneInstruction`, so it flows automatically to `acquireSceneClips()` which receives the scene object. The scorer call in `acquireSceneClips()` needs one addition: pass `scene.visualBrief` to `scoreClips()`.

**Tasks:**
- [x] Update `acquireSceneClips()` signature to accept `visualBrief?: SceneVisualBrief` (or extract from `scene` if the scene object is passed directly)
- [x] Pass `visualBrief` into `scoreClips()` call inside `acquireSceneClips()`

---

### Phase 4 — Scorer Enhancement
**Files:** `worker/pipeline/clip-scorer.ts`

**Tasks:**
- [x] Add optional `visualBrief?: SceneVisualBrief` to `scoreClips()` parameter
- [x] When `visualBrief` is present, use `visualBrief.primary_concept` as the scoring context instead of raw `sceneDialogue.slice(0, 500)`:
  ```typescript
  const scoringContext = visualBrief?.primary_concept
    ? `The clip should show: ${visualBrief.primary_concept}. Emotional tone: ${visualBrief.emotional_tone}`
    : sceneDialogue.slice(0, 500);
  ```
- [x] Add forbidden subjects score floor: after scoring, check each clip's `reasoning` field; if reasoning mentions any `forbidden_subjects` keyword (case-insensitive), apply score floor of `0.1`:
  ```typescript
  if (visualBrief?.forbidden_subjects.length) {
    const forbidden = visualBrief.forbidden_subjects.map(s => s.toLowerCase());
    for (const result of results) {
      const reasoning = result.reasoning?.toLowerCase() ?? '';
      if (forbidden.some(f => reasoning.includes(f))) {
        result.score = Math.min(result.score, 0.1);
      }
    }
  }
  ```
- [x] No changes to the Haiku vision call structure — same batched multimodal request

**Note:** The forbidden subjects floor is heuristic (based on Claude's `reasoning` field, not a separate vision call). This is sufficient because Haiku already explains what it sees. A future improvement could use a dedicated visual classification step.

---

### Phase 5 — Caption Detection Upgrade
**Files:** `worker/pipeline/clip-validator.ts`, `worker/pipeline/clip-acquirer.ts`

#### clip-validator.ts
**Tasks:**
- [x] No changes to `detectBurnedInCaptions()` itself — it is already well-implemented
- [x] The function currently has `maxCalls = 20` on `VisionCostTracker` — this is sufficient for always-on use

#### clip-acquirer.ts — Remove the env gate
**Tasks:**
- [x] Find the call site of `detectBurnedInCaptions()` in `acquireCandidates()` (currently inside `if (MULTI_ORIENTATION_ENABLED)` block or similar guard)
- [x] Move the caption check so it runs on **all YouTube-sourced clips** regardless of orientation mode
- [x] Keep it on YouTube clips only (Pexels/T2I clips don't have burned-in captions from user content)

#### Tier retry on caption rejection
**Tasks:**
- [x] When `detectBurnedInCaptions()` returns `{ valid: false }` for a candidate, mark it as rejected
- [x] Retry that clip slot using the next available query/tier combination in the sequence:
  - If the rejected clip used `tier1_specific` query → retry with `tier1_alt` → if rejected again → retry with `tier2_broad` → if rejected → T2I fallback
  - Use `costTracker.canMakeCall()` before each caption check
- [x] Log rejection: `logger.info({ sceneId, query, source, reason: 'captions_detected' }, 'Clip rejected, retrying')`
- [x] Rejected clip files are deleted from disk (same as current handling)

---

### Phase 6 — Run Log Observability
**Files:** `worker/run-logger.ts`

**Tasks:**
- [x] Add `visualBrief?: VideoVisualBrief` to `RunLog` type definition:
  ```typescript
  // In RunLog class
  private data: {
    // ... existing fields ...
    visualBrief?: VideoVisualBrief;
  }
  ```
- [x] Add `setVisualBrief(brief: VideoVisualBrief): void` method:
  ```typescript
  setVisualBrief(brief: VideoVisualBrief): void {
    this.data.visualBrief = brief;
  }
  ```
- [x] Include `visualBrief` in the final JSON output from `save()` (it should be serialized automatically if included in `this.data`)

---

## Acceptance Criteria

### Functional Requirements

- [x] Orchestrator runs after `expandStoryboard()` and before the scene processing loop
- [x] Each `SceneInstruction.brollVideoQueries` is replaced with orchestrator-planned queries when orchestrator succeeds
- [x] Orchestrator failure does not block video generation — original queries are used silently
- [x] `VideoVisualBrief` appears in `run-log.json` under a `visualBrief` key when orchestrator succeeds
- [x] Caption detection runs on all YouTube clips (not just when multi-orientation mode is enabled)
- [x] Captioned YouTube clips are rejected and retried with the next tier query; T2I fallback is used if all tiers produce captioned clips
- [x] Clip scorer uses `primary_concept` as the scoring context when a visual brief is present
- [x] Clips that match `forbidden_subjects` receive a score floor of 0.1

### Non-Functional Requirements

- [x] Orchestrator LLM call adds < 10 seconds to pipeline (single Sonnet call, ~2000 input tokens)
- [x] Orchestrator cost < $0.05 per video (Sonnet 4.5 pricing at expected token counts)
- [x] Caption detection cost < $0.01 per clip (Haiku, 10-token response, within `VisionCostTracker.maxCalls = 20`)
- [x] TypeScript strict mode: no `any` types introduced, no suppressed errors
- [x] All new AI calls use OpenRouter format model IDs: `anthropic/claude-sonnet-4.5`, `anthropic/claude-haiku-4.5`

### Quality Gates

- [x] `npm run build` passes in the worker directory
- [x] No TypeScript errors (`npx tsc --noEmit` in worker)
- [x] Test run with a known article produces a `run-log.json` that includes `visualBrief` with correct scene count
- [x] Test run verifies forbidden subjects don't appear in B-roll (manual review of a politics/economy article)

---

## Risk Analysis

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Orchestrator LLM returns wrong scene count | Low | Medium | Validate `scenes.length === input.scenes.length`; return null on mismatch |
| Orchestrator adds latency | Low | Low | Single batched Sonnet call; expected 3-8s on OpenRouter |
| Forbidden subjects check is too aggressive | Medium | Medium | Score floor of 0.1 (not zero) — clip can still win if all alternatives are worse |
| Caption retry loop exceeds `VisionCostTracker.maxCalls` | Low | Low | Fail-open: if cost limit hit, clip passes validation |
| `newsContent` not in `WorkerJob` payload | Medium | High | Check `worker/types.ts` `WorkerJob` interface before Phase 3; may need to pass from content route |

---

## Cost Impact

| Component | Current | After |
|-----------|---------|-------|
| Visual orchestration | $0 | ~$0.02–0.04 per video (1 Sonnet call) |
| Caption detection | Conditional (~0) | ~$0.005–0.01 per clip (Haiku, always-on YouTube only) |
| Scorer enhancement | Same Haiku call | Same — just different context string |
| Caption retry downloads | $0 | Minimal — rejected clips are rare; retry uses existing sources |
| **Total extra per video** | — | **~$0.04–0.10** |

---

## References

### Internal
- Brainstorm: `docs/brainstorms/2026-02-27-visual-orchestrator-agent-brainstorm.md`
- B-roll quality framework: `docs/solutions/integration-issues/b-roll-clip-selection-quality-framework.md`
- OpenRouter model ID format: `docs/solutions/integration-issues/openrouter-model-format-mismatch.md`
- Script expander: `worker/script-expander.ts:392` — `expandStoryboard()` public API
- Clip acquirer: `worker/pipeline/clip-acquirer.ts:663` — `acquireSceneClips()` public API
- Clip scorer: `worker/pipeline/clip-scorer.ts:46` — `scoreClips()` public API
- Caption validator: `worker/pipeline/clip-validator.ts:88` — `detectBurnedInCaptions()`
- Run logger: `worker/run-logger.ts:119` — `RunLog` structure
- Cross-scene state: `worker/server.ts:187` — `usedClipIds` / `usedCategories` initialisation
- SceneInstruction type: `worker/types.ts:91`

### Key Patterns to Follow
- Fail-open pattern: `clip-validator.ts` — all validation returns `{ valid: true }` on error
- JSON parsing: `script-expander.ts:106` — `parseJSON()` with markdown fence stripping
- OpenRouter retry: `script-expander.ts:58` — 3-retry exponential backoff
- RunLog methods: `run-logger.ts` — `setScriptExpansion()`, `addScene()` as model for `setVisualBrief()`
- Module structure: `clip-scorer.ts` — single-purpose, named exports, JSDoc header

---

## Future Considerations

- **Storyblocks integration**: Orchestrator's `primary_concept` can be used as Storyblocks API search term (more semantic than keyword)
- **Orchestrator prompt caching**: If the article text is the same (automation re-runs), the system prompt is identical — Anthropic prompt caching could reduce cost to near-zero for repeated articles
- **User-editable visual brief**: A future UI feature could let users review/edit the `VideoVisualBrief` before acquisition starts
- **Caption retry improvement**: Currently retries with next query tier; a future version could request a different source type (Pexels instead of YouTube) for the same concept
