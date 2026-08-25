# Storyboard Structure Evaluation Brainstorm

**Date**: 2026-03-02
**Status**: Resolved
**Author**: Ken + Claude
**Related**: docs/plans/2026-03-02-feat-video-script-humanization-plan.md

## Context

During the script humanization planning, we investigated whether the current `acts → beats` storyboard hierarchy should be restructured as part of the voice/tone improvements.

## What We Found

### Current Structure
The storyboard AI generates a hierarchy: `video_structure.acts[].beats[]` where acts are narrative containers (Setup, Development, Resolution) and beats are individual scenes with narration, visuals, timing, and shot type.

### How It Flows Through the Pipeline
1. **AI generation**: Acts help the AI think in narrative arcs (hook → build → payoff)
2. **Step 5 UI**: Acts are visible as sidebar groups — user sees named sections with beat counts, can edit narration/visuals per beat
3. **Worker entry**: Immediately flattened via `acts.flatMap(act => act.beats)` at `script-expander.ts:414`
4. **Everything downstream**: Operates on flat scene list — TTS, I2V, b-roll, assembly, overlays. No act awareness.
5. **Final video**: Continuous sequence with no structural breaks or act markers

### Research Findings
- **Structured prompts produce better AI output** than flat scene lists — confirmed by multiple sources on AI video generation quality
- **Short-form industry standard** is Hook → Body → Close (3 parts), not multi-act screenplay format
- **Beat sheets** originate from feature film screenwriting (90-120 min narratives) — overkill for 30-60s content
- **However**: the acts hierarchy serves as a thinking scaffold for the AI, even if it's discarded. Removing it risks lower narrative quality.

### Key Insight
The AI-sounding problem is NOT caused by the acts→beats structure. It's caused by:
- Rule overload in the prompt (11 frameworks, 20+ micro-rules)
- One-shot generation with no revision step
- Over-specified persona templates

The structure is fine — the words within the structure need work.

## Decision

**Keep acts→beats as-is.** Do not restructure as part of the script humanization work.

**Rationale**:
- Acts help AI narrative quality (removing scaffolding risks regression)
- Acts are user-facing in Step 5 UI (changing requires UI work for no video quality benefit)
- The refiner operates on individual beat narrations regardless of structure
- Changing structure AND voice at the same time adds risk and scope
- The 11 narrative frameworks stay (user decided) — they give the AI creative options

## What We're Doing Instead

Focus purely on voice and tone (per the humanization plan):
1. **Prompt overhaul**: Strip micro-rules, simplify personas, add voice target + examples
2. **Script Refiner**: New AI call to humanize narration before TTS

The acts→beats structure passes through both changes untouched.

## Future Consideration

If we later want to evolve the structure:
- **Add role labels to beats** (hook/context/evidence/payoff/close) — gives the pipeline semantic info without breaking the hierarchy
- **Reduce frameworks from 11 to 4-5** short-form-specific ones — could improve consistency
- These are independent improvements, not blockers for humanization

## Sources
- [Short-form vertical news (journalism.co.uk)](https://www.journalism.co.uk/training/short-form-vertical-news-creating-impactful-tiktoks-and-reels/)
- [How to Write a 30-Second Video Script](https://ghostwritingllc.com/blog/how-to-write-a-30-second-video-script/)
- [Beat Sheets in Screenwriting (MasterClass)](https://www.masterclass.com/articles/what-is-a-beat-in-screenwriting)
- [Short-Form Video Strategy (Content Whale)](https://content-whale.com/blog/master-short-form-video-content-guide/)
- [Narrative Structure for Video (Descript)](https://www.descript.com/blog/article/narrative-structure-how-to-compose-the-best-story-for-your-footage)
