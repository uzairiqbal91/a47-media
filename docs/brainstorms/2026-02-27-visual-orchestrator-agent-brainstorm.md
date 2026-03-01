---
topic: Visual Orchestrator Agent for B-Roll Planning
date: 2026-02-27
status: decided
approach: Pre-acquisition narrative arc planning agent
---

# Visual Orchestrator Agent

## What We're Building

A dedicated AI agent that runs between storyboard generation and script expansion. Its sole job is to read the full article + all scene narrations + storyboard beats, then produce a `VisualBrief` — a narrative-aware visual plan for the entire video that tells the acquirer exactly what to look for, scene by scene, and what to reject.

This solves a fundamental flaw in the current system: B-roll queries are generated *lexically* from the narration text, not *semantically* from what the narration is actually communicating. The result is footage that matches the surface words but misses the story — e.g. "Donald Trump wins election → car industry hit" surfaces Trump-in-a-car footage instead of factory floor footage.

## Why This Approach

The February 25 brainstorm improved query quality (tiered specific/broad) and clip scoring (Claude Haiku vision). Those fixes are necessary but not sufficient. The problem isn't that we're scoring badly — it's that we're searching for the wrong thing in the first place. The clip scorer can only evaluate candidates it was handed; it can't course-correct a bad query.

**Root cause:** `script-expander.ts` generates `brollVideoQueries` mechanically by asking "what does this scene narration mention?" It doesn't ask: "Given the full article context and where we are in the narrative arc, what *should* a viewer see right now?"

**Example illustrating the gap:**
- Article: Donald Trump wins election. US auto industry braces for tariffs.
- Scene 4 narration: "The ripple effects have already reached factory floors across Michigan and Ohio."
- Current queries generated: `["Trump tariff auto", "Michigan factory workers", "car manufacturing US"]`
- Problem: "Trump tariff auto" might return footage of Trump at a car plant — technically relevant but wrong. The viewer should see disrupted workers, quieter assembly lines, raw economic impact — not the political figure causing it.
- Orchestrator plan: Primary = "Michigan auto factory floor, workers at assembly stations" / Secondary = "idle automotive assembly line, US manufacturing plant" / Forbidden = "Donald Trump, political rally, White House footage" / Tone = "anxious, uncertain, economic weight"

## Key Decisions

### 1. Where in the Pipeline

The orchestrator runs as a new step **between storyboard generation and script expansion**:

```
Storyboard generation (Next.js API)
  ↓
[Visual Orchestrator Agent] ← NEW
  → Produces VisualBrief (full video)
  ↓
Script Expander (VPS worker) — simplified
  → Reads VisualBrief per scene
  → Uses pre-planned queries instead of reasoning from scratch
  ↓
Clip Acquirer (unchanged)
  ↓
Clip Scorer (enhanced — receives primary_concept as grounding)
```

### 2. When it Runs

**Option A — VPS side (in script-expander.ts, before expansion):** Runs on the VPS worker as the first step, before scene-by-scene expansion. This means the orchestrator receives the full storyboard + article text that were passed to the worker in the job payload.

**Option B — Next.js side (in content route, before firing VPS job):** Runs on Next.js API route before sending the job to the VPS. The result is stored in the `runs` table and sent to VPS as part of the job payload.

**Recommendation: Option A (VPS side)** — the script expander already has all the context (article text, storyboard beats, full narration structure). No schema changes needed; the VisualBrief is generated and consumed entirely on the worker.

### 3. The VisualBrief Structure

Per scene (one entry per `SceneInstruction`):

```typescript
interface SceneVisualBrief {
  sceneIndex: number;
  narrative_moment: string;       // "Consequence: economic disruption hits factory floors"
  primary_concept: string;        // "Michigan auto factory floor, workers at assembly stations"
  secondary_concept: string;      // "idle assembly line, US manufacturing plant exterior"
  forbidden_subjects: string[];   // ["Donald Trump", "White House", "political rally"]
  emotional_tone: string;         // "anxious, uncertain, economic weight"
  search_phrases: {
    tier1_specific: string;       // "Michigan auto factory workers 2025 tariffs"
    tier1_alt: string;            // "Ohio automotive assembly line slowdown"
    tier2_broad: string;          // "US manufacturing workers uncertainty"
    tier2_alt: string;            // "factory floor idle machinery"
  };
  image_prompt_guidance: string;  // For T2I fallback: "factory floor in Michigan, row of stationary robotic arms, dim industrial lighting, sense of stillness"
}

interface VideoVisualBrief {
  visual_arc: string;             // Full-video narrative arc summary
  scenes: SceneVisualBrief[];
}
```

### 4. Impact on Script Expander

The script expander currently reasons about B-roll from scratch. With the VisualBrief available, it changes to:

- **Receive** the VisualBrief as part of its input
- **Use** `search_phrases` directly as `brollVideoQueries` (no need to generate them)
- **Use** `image_prompt_guidance` to seed `brollImagePrompts` (can still elaborate)
- **Use** `forbidden_subjects` to annotate the prompts passed to the clip scorer

The expander's existing work (narration, timing, overlay intents) is unchanged — only the B-roll query generation is offloaded to the orchestrator.

### 5. Impact on Clip Scorer

The clip scorer currently scores candidates against "scene dialogue text" (first 500 chars). With the VisualBrief:

- **Primary context:** `primary_concept` (not raw dialogue) — "Does this clip show a Michigan factory floor?"
- **Negative context:** `forbidden_subjects` — clips matching any forbidden subject get a score floor of 0.1
- This makes scoring intent-aware, not just word-matching

### 6. Caption Detection (Quality Gate)

The user highlighted "without captions in the b-roll" as a top priority. The existing system has `detectBurnedInCaptions()` in `clip-validator.ts` (Claude Haiku vision) but it's only active in `MULTI_ORIENTATION_ENABLED=true` mode.

**Decision:** Promote caption detection to **always-on**, regardless of orientation mode. Cost: ~1 Haiku call per clip downloaded (already batched with scoring where possible). This is a separate small fix from the orchestrator.

### 7. Model for Orchestrator

**Claude Sonnet 4.5 via OpenRouter** — same model as script expansion. The orchestrator needs strong narrative reasoning (understanding what a story is "about" at each moment, not just what it mentions). Haiku would likely produce shallow queries. One Sonnet call covers the entire video's visual brief.

**Estimated cost:** ~$0.02-0.04 per video (single Sonnet call, ~2000 token input, ~800 token output for a 3-scene video).

### 8. Visual Arc Continuity

The orchestrator has global view of all scenes, so it can ensure:

- Visual variety across the arc (scene 1 = exterior establishing, scene 2 = human close-up, scene 3 = wide systemic view)
- Emotional escalation (calm → tension → resolution) mapped to visual tone
- No redundant visual concepts across scenes (spotted at planning time, not at scoring time)

This is the key capability the current system lacks — scenes are planned independently, so all three scenes might independently decide to show "factory floor" even if the arc should show escalation.

### 9. Visual Interpretation Mode

The orchestrator uses **context-sensitive, per-scene interpretation** — not a fixed rule. It reads the full narrative arc and decides for each scene whether the viewer should see:

- The **cause** (the named entity/event that triggered the story)
- The **effect** (the industry, people, or system being impacted)
- The **emotion** (the human feeling of the moment — anxiety, relief, anger)
- A **symbol** (visual metaphor for the concept — e.g. an idle assembly line for "disruption")

**Example (Trump/Venezuela oil story):**
- Scene 1 (intro): Show the cause → Trump + Venezuelan oil tankers (context-setting is appropriate here)
- Scene 2 (action): Show the effect → US Coast Guard, maritime seizure
- Scene 3 (human consequence): Show the emotion → Venezuelan people queuing for fuel
- Scene 4 (market impact): Show the symbol → US refineries, gas station prices

The orchestrator explicitly forbids the cause entity in consequence scenes. Without this, the script expander generates "Trump Venezuela" as a tier-1 query and pulls political imagery when the scene calls for documentary-style footage of human impact.

### 10. Caption Rejection Fallback Chain

When `detectBurnedInCaptions()` rejects a downloaded clip:

1. **Retry with next query tier** (broad query or alt source — YouTube → Pexels)
2. **If retry also has captions or fails** → T2I + Ken Burns fallback

Caption detection is promoted to **always-on** (remove `MULTI_ORIENTATION_ENABLED` gate).

### 11. VisualBrief Logging

The full `VideoVisualBrief` is stored in `run-log.json` alongside acquired clip data. This enables:
- Debugging relevance issues (compare planned vs. acquired)
- Auditing what the orchestrator intended vs. what was found
- No schema changes required (run-log is a freeform JSON uploaded to Supabase storage)

## Open Questions

None — all key decisions resolved during brainstorm.

## Implementation Files

### New File
- `worker/pipeline/visual-orchestrator.ts` — New module. Takes full article text + all storyboard beats + narration → returns `VideoVisualBrief`. Uses Claude Sonnet via OpenRouter.

### Modified Files
- `worker/script-expander.ts` — Accept `VideoVisualBrief` as input; use `search_phrases` from brief instead of generating from scratch; pass `forbidden_subjects` into expansion context; pass `primary_concept` to scorer context.
- `worker/pipeline/clip-scorer.ts` — Accept `primary_concept` and `forbidden_subjects` per scene; use these as scoring ground truth; apply score floor 0.1 for clips matching forbidden subjects.
- `worker/pipeline/clip-validator.ts` — Promote `detectBurnedInCaptions()` to always-on (remove `MULTI_ORIENTATION_ENABLED` gate).
- `worker/types.ts` — Add `SceneVisualBrief` and `VideoVisualBrief` types; add `visualBrief?: SceneVisualBrief` to `SceneInstruction`.

### Unchanged
- `worker/pipeline/clip-acquirer.ts` — No changes needed; receives queries from script expander as before
- `worker/scene-processor.ts` — No changes needed
- Next.js API routes — No changes needed (visual brief stays entirely on VPS worker)

## Cost Impact

| Component | Current | After |
|-----------|---------|-------|
| Visual orchestration | $0 | ~$0.02-0.04 (1 Sonnet call per video) |
| Caption detection | Conditional | Always-on (~$0.005/clip via Haiku) |
| Scoring | Same | Same (better grounding, not more calls) |
| **Total extra per video** | — | **~$0.05-0.08** |

## Success Criteria

- B-roll visually represents what the narration is *about*, not just what it *mentions*
- No footage of forbidden subjects (politicians when economic consequences are discussed, etc.)
- No burned-in captions in any B-roll clip (always-on detection)
- Visual arc escalates/shifts with the narrative (established at planning time)
- Extra cost stays under $0.10 per video
- No latency increase beyond ~5s (orchestrator call is single-pass, parallelizable with other prep)
