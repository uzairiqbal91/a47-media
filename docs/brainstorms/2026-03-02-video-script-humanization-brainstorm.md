# Video Script Humanization Brainstorm

**Date**: 2026-03-02
**Status**: Approved
**Author**: Ken + Claude

## What We're Building

A two-part improvement to how A47 generates video narration scripts, so they sound like a real human news presenter — not an AI reading a teleprompter.

**Part 1 — Prompt Overhaul**: Rewrite the video storyboard prompt (`video-storyboard-prompt.ts`) to strip rule overload and replace it with a clear conversational voice target inspired by the BBC Newsbeat / BBC Verify hybrid style. Keep angles, lens, and banned words. Drop the 11 narrative frameworks, micro-formatting rules, and overloaded persona details. Simplify Ali and Aisha to core voice traits. Add 2-3 example scripts that embody the right tone.

**Part 2 — Script Refiner**: Add a new AI call after storyboard generation that takes the draft narration and rewrites it for natural spoken delivery. This "editor pass" reads the script like a human would say it out loud, fixing stiff phrasing, adding conversational rhythm, and ensuring it sounds like someone sharing news with a friend — not reading a press release.

## Why This Approach

### The Problem

The current narration scripts suffer from three compounding issues:

1. **AI-sounding language**: Despite banned word lists, the output has that unmistakable AI polish — every sentence is grammatically perfect, rhythmically identical, and emotionally flat.

2. **Too formal / newscaster-y**: Reads like a traditional TV anchor reading a teleprompter, not a person talking to you. Missing the intimacy that makes BBC short-form work on TikTok.

3. **Disconnected storytelling**: Scenes feel like data dumps stitched together rather than a narrative arc that pulls you through. No "lean forward" moments.

### Root Causes

1. **Rule overload in prompts**: 11 narrative frameworks, 20+ micro-formatting rules (max 15 words/sentence, dotted abbreviations, comma placement), detailed persona speech patterns. The AI pattern-matches constraints instead of writing naturally. More rules = more robotic.

2. **One-shot generation**: The storyboard prompt writes final narration in a single pass. No opportunity to self-edit, read it back, or fix unnatural phrasing. Human writers always revise.

3. **Over-specified personas**: Ali and Aisha have detailed speech patterns, percentage breakdowns (70% serious / 30% playful), and prescribed sentence structures that make the AI follow templates rather than find a natural voice.

### Why Approach A (Prompt Overhaul + Refiner)

- Fixes BOTH root causes — better input AND a revision step
- The refiner acts as a human editor would: reading the draft out loud, catching stilted phrasing, adding natural rhythm
- Keeps angles and lens as non-negotiable inputs (they shape WHAT is said, not HOW it sounds)
- Adds ~5-10s to generation time — acceptable tradeoff for significantly better quality
- Lower risk than restructuring the whole pipeline (Approach C)

## Key Decisions

### 1. Aggressive prompt simplification
Strip the 11 narrative frameworks, micro-formatting rules, and detailed persona speech patterns. Replace with:
- A clear voice description ("you're sharing news with a smart friend over coffee")
- The BBC-hybrid tone target (punch of Newsbeat + substance of an explainer)
- 2-3 full example scripts as primary guidance
- Banned words list (keep — these genuinely help)
- Angles + lens injection (keep — these are the editorial backbone)

### 2. Simplified personas
Ali and Aisha keep their beats (Money & Work / Life & Society) and core personality, but lose:
- Percentage breakdowns (70/30 serious/playful)
- Prescribed sentence patterns (`[Short punchy.] [Brief pause.] [Longer explanation.] [Punchline.]`)
- Rigid catchphrases ("That's the signal." / "Now you see it too.")
Replace with short character descriptions that give the AI room to write naturally within the persona.

### 3. Script Refiner as a separate AI call
A dedicated "humanizer" pass after storyboard generation. Input: draft narration scenes + angle + lens. Output: rewritten narration that sounds spoken, not written. The refiner's job is purely about HOW things are said, not WHAT is said. It must preserve facts, angle alignment, timing calibration, and scene structure.

### 4. Angles and lens remain untouched
These are the editorial foundation — they determine what story we're telling, from what perspective, in whose voice. The changes are purely about making the delivery sound human, not about changing the editorial direction.

### 5. BBC-hybrid voice target
Not full BBC formal ("Good evening, here's what we know...") and not TikTok casual ("Yo so this is crazy..."). The sweet spot: a knowledgeable friend who's genuinely interested in the story and wants you to understand why it matters. Direct, warm, occasionally surprising, always clear.

## Voice Target Reference

### What "human" sounds like in short-form news

**Natural speech patterns to aim for:**
- Start mid-thought: "So here's the thing about..." not "Today we examine..."
- Rhetorical questions: "But here's what nobody's talking about..."
- Incomplete thoughts finished in next beat: "The short answer? It's complicated."
- Genuine reactions: "And the number is wild." not "The figure is noteworthy."
- Conversational transitions: "OK so..." / "Here's where it gets interesting..." / "And look..."

**What to avoid:**
- Every sentence the same length and rhythm
- Perfect grammar throughout (real speech has fragments)
- Smooth transitions between every scene (sometimes a hard cut is more human)
- Emotional consistency (real presenters react — surprise, concern, wry humor)

## Scope

### In scope
- Rewrite `COMMON_HEADER` in `video-storyboard-prompt.ts` (voice description, tone target)
- Rewrite `PRESENTER_RULES` and `VOICEOVER_RULES` (simplified personas, fewer micro-rules)
- Add 2-3 example scripts to the prompt (can be stored in Supabase for easy iteration)
- New `script-refiner.ts` in `worker/` pipeline (AI call between storyboard and expander)
- Wire refiner into `server.ts` pipeline
- Keep `KINETIC_RULES` mostly as-is (text-on-screen has different needs than speech)

### Out of scope
- Changing the angle generation or lens system
- Changing the script expander (it already passes narration through verbatim)
- Audio pipeline scripts (separate from video — could apply learnings later)
- TTS voice/model changes (already improved with Voice Design)
- Visual pipeline changes

## Open Questions

_None — all resolved during brainstorming._

## Technical Notes

### Current pipeline (video):
```
Article → Angles → Storyboard (writes FINAL narration) → Script Expander (passes narration through) → Scene Processing → Assembly
```

### Proposed pipeline:
```
Article → Angles → Storyboard (writes DRAFT narration) → Script Refiner (humanizes narration) → Script Expander (passes narration through) → Scene Processing → Assembly
```

### Timing impact
- Current storyboard: ~8-12s (Claude Sonnet 4.5)
- New refiner call: ~5-10s (Claude Sonnet 4.5, lower temperature, focused task)
- Total added time: ~5-10s per video generation
- No impact on scene processing, TTS, or rendering time

### Example scripts source
BBC News TikTok / Reels content as reference for the conversational-yet-substantive tone. We won't copy BBC style directly — A47 has its own brand identity via the lens system — but use BBC short-form as the gold standard for "news that sounds human."

## References
- [BBC News Styleguide (PDF)](https://www.peteburns.com/downloads/BBC%20news%20styleguide.pdf)
- [Short-form vertical news: Creating impactful TikToks and Reels](https://www.journalism.co.uk/training/short-form-vertical-news-creating-impactful-tiktoks-and-reels/)
- [Crafting Compelling Scripts for TV News Anchors](https://journalism.university/broadcast-and-online-journalism/compelling-scripts-tv-news-anchors/)
