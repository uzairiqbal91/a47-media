# Wizard Workflow Improvements Brainstorm

**Date**: February 23, 2026
**Status**: Draft
**Scope**: Content creation wizard - all 6 steps + general UX

---

## What We're Building

A comprehensive UX overhaul of the 6-step content wizard, addressing layout issues, introducing a consistent "full visual card" design system across steps, fixing bugs, and improving the generation waiting experience. This touches every step of the wizard.

---

## Key Decisions

### Design System: Full Visual Card Component
- **Style**: Large card (~200-300px wide) with icon/logo at top, title, 2-3 line summary, hover shimmer effect
- **Reused across**: House Lens (Step 2), Format sub-categories (Step 3), Story Angles (Step 4)
- **Right panel layout**: Carousel/slider — one card fills the right panel at a time, with navigation dots and left/right arrows
- **Left panel**: Compact list (current style) — clicking an item on the left controls which card is shown on the right
- **Interaction**: Shimmer effect on hover, selected state highlight, smooth transitions between cards

### Step-by-Step Changes

#### Step 1: Select Source (Search Flow Fix)
**Problem**: After processing a keyword-searched article, the left panel shows a summary card (incorrect) and the right panel only shows "Article selected" + headline (insufficient).

**Fix**:
- **Left panel**: After processing, keep showing the search results list (so user can process/select another article)
- **Right panel**: Show the full article detail page (title, hero image, AI-extracted sections, summary) — identical to how A47 Browse articles display when selected
- User can click different articles from the search results list on the left to preview them on the right

#### Step 2: House Lens Selection (Card Redesign)
**Problem**: Right panel shows lens detail + brand voice container (too much info). No visual card treatment.

**Fix**:
- **Left panel**: Keep compact list of lens names (current style)
- **Right panel**: Remove brand voice container. Show only the lens summary as a full visual card in carousel/slider format
- Card content: Lens name, icon/logo, audience, tone, topics, 2-3 line summary
- Carousel navigation dots for multiple lenses (synced with left panel selection)

#### Step 3: Select Format (Category + Sub-category Split)
**Problem**: Left panel shows all formats in an accordion. Right panel shows a boring description.

**Fix**:
- **Left panel**: Show ONLY the 4 main categories as a compact list:
  - Audio (icon: Mic)
  - Text (icon: FileText)
  - Graphics (icon: Image)
  - Video (icon: Video)
- **Right panel**: When a category is clicked, show sub-category cards in carousel/slider format:
  - **Audio**: Audio Short, Audio Essay, Podcast (3 cards)
  - **Text**: Blog Post Long, Blog Post Short, LinkedIn Post, Newsletter, Tweet Thread (5 cards)
  - **Graphics**: Carousel 5, Carousel 7, Carousel 10, Quote Card, Single-page, Infographic (6 cards)
  - **Video**: Presenter, Voiceover, Kinetic (3 cards)
- User clicks a category on the left, browses sub-category cards on the right, selects one, then clicks Continue

#### Step 4: Story Angles (Full Text + Card Design)
**Problem**: Left panel truncates angle text. Right panel design is inconsistent with other steps.

**Fix**:
- **Left panel**: Show full angle text (title + thesis) — don't truncate. May need to increase the panel's scroll area
- **Right panel**: Use the same full visual card design (carousel/slider) for angle details:
  - Angle title, type badge, thesis, engagement potential, lens alignment, key focus areas, rationale
  - Consistent with lens cards and format cards

#### Step 5: Storyboard (Conditional Skip Logic)
**Current behavior**: Only Video shows explicit storyboard step. All others do silent storyboard generation.

**Updated skip logic**:
| Format | Explicit Storyboard (Step 5)? | Silent Storyboard? |
|--------|------|------|
| Video (all types) | YES | N/A |
| Audio (all types) | NO — skip | YES |
| Text (all types) | NO — skip | YES |
| Carousel 5/7/10 | NO — skip | YES |
| Infographic | NO — skip | YES |
| Quote Card | NO — skip | NO — skip entirely |
| Single-page | NO — skip | NO — skip entirely |

**Right panel**: No changes needed (confirmed good as-is).

**Bug fix needed**: Storyboard JSON parsing failure for graphic formats. The `parseAIResponse()` regex can fail on deeply nested JSON structures. Need to improve the JSON extraction logic.

#### Step 6: Generate Content (Format-Specific Refinements + UX)

**Refinement options by format**:

| Format | Refinements |
|--------|------------|
| **Text** (all) | Shorter, Longer, More Casual, More Formal, Add Data, More Story |
| **Audio** (all) | NONE — remove refinements entirely. User regenerates script if needed |
| **Graphics** (carousel) | NONE — remove refinements. Images are generated externally (n8n) |
| **Graphics** (infographic) | Aspect ratio selector: 1:1, 3:4, 4:3, 9:16 (default), 16:9. Shortest edge = 2160px |
| **Video** (all) | NONE — remove refinements. Video takes 15-25 min to regenerate |

**Audio output display**:
- Right panel: Show script in a collapsible accordion (collapsed by default after synthesis)
- Audio player appears below the script when audio is synthesized
- Remove the metadata box (angle, lens, pacing, words) from the right panel for audio

**Infographic sizing**:
- Aspect ratio selector shown on LEFT panel before generation (alongside Generate button)
- Default: 9:16 (current behavior)
- Shortest edge: 2160px always
- Pixel dimensions: 1:1=2160x2160, 3:4=2160x2880, 4:3=2880x2160, 9:16=2160x3840, 16:9=3840x2160

### Generation Wait Experience

**Approach**: Background generation + unlock navigation

When user clicks Generate:
1. Generation starts in background
2. User stays in wizard but ALL navigation is unlocked:
   - Can open/close accordion steps to review previous selections
   - Can navigate to other pages via sidebar
   - Can start a new wizard run
3. Small "generating..." indicator stays visible (corner badge or floating indicator)
4. Toast notification when generation is complete: "Your [format] is ready!"
5. Click toast to jump back to the result

**During generation**:
- All buttons that could interfere with generation remain disabled (e.g., "Regenerate", "Refine")
- Navigation buttons (Back, accordion toggles, sidebar) are fully active
- The generating step shows a progress indicator (spinner + status text)

**Button locking rules**:
- **Locked during generation**: Generate, Refine, Back (on current step), Continue
- **Unlocked during generation**: Accordion expand/collapse (read-only view of other steps), Sidebar navigation, Start new wizard

---

## Bug Fixes Required

### 1. Storyboard JSON Parsing (Graphic Formats)
**Error**: "AI returned invalid JSON format" in `Step5ReviewStoryboard.tsx:440`
**Root cause**: `parseAIResponse()` in `openrouter.ts` uses a greedy regex that can fail on nested JSON or when AI adds explanatory text after the closing brace
**Fix**: Improve JSON extraction — use balanced brace matching or try multiple extraction strategies. Also add better error recovery (retry with stricter prompt).

### 2. n8n Webhook "Webhook not configured" (Carousel Generation)
**Error**: `POST /api/webhook/n8n-images 500 {success: false, error: 'Webhook not configured'}`
**Root cause**: `N8N_GRAPHIC_WEBHOOK_URL` environment variable is NOT SET in `.env.local`
**Fix**:
- Set the env var in `.env.local` pointing to the n8n webhook endpoint
- Set the env var in Vercel production environment
- Check if the n8n instance at the old Hetzner server is still running
- If n8n is no longer available, need an alternative image generation approach

---

## HeyGen Video Integration (Brainstorm Only — Not Committing)

Three possible integration approaches documented for future reference:

### Option A: HeyGen as 4th Video Sub-type
- Add "HeyGen Avatar" alongside Presenter, Voiceover, Kinetic in the wizard
- When selected, wizard generates a HeyGen-compatible script instead of VPS worker payload
- Sends to HeyGen API, polls for completion
- **Pros**: Clean separation, user chooses explicitly
- **Cons**: Adds complexity, another video option to maintain

### Option B: Replace Presenter with HeyGen
- Current "Presenter" mode uses in-house VPS worker with DashScope avatars
- Replace with HeyGen's more polished avatar system
- Voiceover and Kinetic stay on VPS worker
- **Pros**: Better avatar quality, simpler options (3 types)
- **Cons**: Dependent on HeyGen API availability/pricing

### Option C: Keep Separate
- Keep HeyGen on its own `/video` page for standalone video generation
- Wizard video pipeline stays independent
- **Pros**: No integration work, each system serves its purpose
- **Cons**: Fragmented video experience

**Decision**: Defer. Revisit when there's a clear use case or when HeyGen API maturity warrants integration.

---

## Performance Optimization Ideas

### Why Generation Is Slow

| Pipeline | Typical Duration | Bottleneck |
|----------|-----------------|------------|
| **Text** | 30-60s | OpenRouter AI (Claude Sonnet) response time |
| **Audio script** | 30-60s | OpenRouter AI response time |
| **Audio TTS** | 30-60s | DashScope Qwen3-TTS synthesis |
| **Carousel images** | 60-180s | n8n external workflow + image rendering |
| **Infographic** | 30-90s | OpenRouter Gemini image generation |
| **Video** | 15-25min | VPS worker: TTS + I2V/T2I + FFmpeg + Remotion |

### Potential Optimizations

1. **Parallel storyboard + content**: For formats with silent storyboard, consider generating both in a single AI call instead of sequentially (saves 15-30s)
2. **Model selection**: Claude Sonnet 4.5 is high quality but slower. For storyboard-only calls, could use a faster model (Claude Haiku) since the output is structural, not creative
3. **Streaming responses**: Even with background generation, streaming text output to DB progressively could show partial results
4. **Cache storyboard**: If same article + lens + format, reuse existing storyboard instead of regenerating
5. **Prefetch**: When user is on Step 4 (selecting angle), start pre-generating the storyboard in the background so it's ready by Step 5/6
6. **Audio optimization**: Generate all segments in parallel instead of sequentially (DashScope allows concurrent calls)
7. **Video optimization**: Already fairly optimized with scene-level parallelism. Main bottleneck is I2V/T2I which is GPU-bound on VPS

---

## Resolved Questions

1. **n8n availability**: YES — n8n is running. Fix is to set `N8N_GRAPHIC_WEBHOOK_URL` env var correctly in `.env.local` and Vercel.
2. **Card shimmer effect**: Gradient sweep — a diagonal light gradient sweeps across the card on hover (credit card holographic effect). Use brand colors.
3. **Audio script collapsible**: Collapsible section above the audio player. Starts expanded for review, user can collapse to focus on playback. Toggle button.
4. **Mobile experience**: Deferred. Focus on desktop card experience first. Mobile layout addressed later.

---

## Why This Approach

- **Consistent card design** across 3 steps creates a cohesive, polished feel — users learn the interaction pattern once
- **Carousel/slider** in the right panel keeps focus on one item at a time, reducing cognitive load
- **Format-specific refinements** respect the nature of each content type instead of forcing a one-size-fits-all approach
- **Background generation + unlock navigation** is the least intrusive waiting strategy — users feel productive while AI works
- **Skipping simple storyboards** (Quote Card, Single-page) saves 15-30s per generation with negligible quality impact
- **Bug fixes** (JSON parsing, n8n webhook) are prerequisite for reliable graphic generation

---

### 3. Video Upload Retry Logic (VPS Worker)
**Error**: Supabase Storage returned HTTP 520 (Cloudflare "unknown error") during video upload
**Root cause**: Temporary Supabase Storage API outage — not a code bug
**Fix**: Add automatic retry with exponential backoff in the VPS worker's upload step:
- 3 retry attempts: wait 5s, then 15s, then 45s
- Most 520 errors resolve within seconds
- If all retries fail, mark video as `failed` with descriptive error message
- Location: `/worker/server.ts` (the Supabase upload step after FFmpeg rendering)

---

## Implementation Priority (Suggested)

1. **Bug fixes first**: JSON parsing + n8n webhook (unblocks graphic generation)
2. **Card component**: Build the reusable visual card with shimmer (foundation for Steps 2-4)
3. **Step 1 search flow fix**: Correct left/right panel behavior after article processing
4. **Step 2 lens cards**: Apply card design + remove brand voice container
5. **Step 3 format split**: Category left, sub-category cards right
6. **Step 4 angle cards**: Full text left, card design right
7. **Step 5 skip logic**: Update conditional storyboard generation
8. **Step 6 refinements**: Format-specific refinement options + infographic sizing
9. **Step 6 audio display**: Collapsible script + audio player layout
10. **Background generation**: Unlock navigation during generation + toast notifications
11. **Performance**: Parallel storyboard, model selection, prefetching
