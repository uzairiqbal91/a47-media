---
topic: Brand Knowledge RAG — Fixes, RAG Integration & Topic-Based Content Creation
date: 2026-02-25
status: complete
participants: [user, claude]
---

# Brand Knowledge RAG — Fixes, RAG Integration & Topic-Based Content Creation

## What We're Building

Three layers of work on the Brand Knowledge system:

1. **Fix broken features** — PDF upload error, YouTube extraction failure, missing lens picker
2. **Add RAG to content generation** — Make uploaded brand documents actually influence the content the AI creates (angles, storyboard, content) alongside the House Lens
3. **Topic-based content creation** — Allow users to create content from a topic/idea (not just news articles), powered by web research + brand knowledge

## The Vision (User's Words)

Brands (Uber Eats, a florist, etc.) upload their marketing collateral, Instagram content, price lists, brand guidelines, etc. This forms a knowledge base that:
- Helps the AI understand HOW the brand creates content (tone, style, topics)
- Provides SPECIFIC details the AI can reference (product names, prices, store info)
- Complements the House Lens — lens defines voice/personality, brand knowledge provides substance

Content creation should work TWO ways:
- **News-based** (existing): User picks a trending article → creates brand-aligned content about it
- **Topic-based** (new): User types "create a post about how flowers are beneficial" → AI searches the web + brand knowledge → creates content

## Current System Summary (Non-Technical)

The Brand Knowledge system currently works in 3 parts:

1. **Upload & Index** — Users upload PDFs, DOCX files, web page URLs, or YouTube links. The system extracts text, chops it into ~1000-character pieces ("chunks"), converts each chunk into a mathematical fingerprint (1,536 numbers called an "embedding"), and stores everything in a vector database (Supabase pgvector). This lets the AI quickly find relevant brand knowledge by comparing meaning, not just keywords.

2. **Brand News Discovery** — The "What's Trending for You?" section reads the user's House Lens profile + their uploaded brand knowledge, asks Claude to generate 3 tailored search queries, runs those queries through Grok's live web search (which searches real-time web + X/Twitter), deduplicates and ranks results by relevance (0-100 score from Grok), and displays up to 15 articles.

3. **Integration gap** — Brand knowledge currently does NOT feed into content generation. Only the House Lens (Q&A-based) is used when generating angles, storyboards, and content. Uploaded documents are only used for the Brand News Discovery search queries.

## Problems Found & Decisions

### 1. PDF Upload 500 Error (FIXED)

**Root cause**: Storage RLS policies for the `brand-documents` bucket were never applied to the remote Supabase database. The migration file (`2026-02-19-brand-rag-setup.sql`) includes them, but they failed silently during migration. The bucket existed but had zero permissions.

**Fix applied**: Ran 3 CREATE POLICY statements directly against remote Supabase:
- INSERT: Users can upload to own folder
- SELECT: Users can read own files
- DELETE: Users can delete own files

All scoped by `(storage.foldername(name))[1] = auth.uid()::text`.

**Status**: FIXED (applied during brainstorm session).

### 2. YouTube "No Text Extracted" Error

**Root cause**: The `youtube-transcript` library only fetches existing captions/subtitles. If a YouTube video has no auto-generated or manually uploaded captions, the library returns nothing or throws an error.

**Decision**: Show a graceful error message — "This video has no captions available. Only videos with subtitles are currently supported."

**Why not Whisper transcription?** The VPS worker has Whisper, but wiring it into the serverless Brand Knowledge pipeline adds significant complexity (download audio → upload to VPS → wait for transcription → return text). Not worth it for the current use case. Can revisit later.

**Implementation**: Wrap `YoutubeTranscript.fetchTranscript()` in try-catch, return a user-friendly error message when extraction fails.

### 3. Instagram / Visual Content

**Root cause**: Instagram pages are JavaScript-rendered — the current URL extractor does a plain HTML fetch and regex stripping, which returns almost no text. Additionally, the system cannot analyze images/graphics at all (no vision AI).

**Decision**: Skip visual analysis for now. Show a clear message that JavaScript-heavy social media pages (Instagram, TikTok, etc.) aren't supported. Focus on fixing PDF/YouTube and the lens picker first.

**Phase 2 note**: Vision AI (Claude) could analyze screenshots of pages to understand visual brand identity — documented as a future enhancement below.

### 4. House Lens Selection (No Picker)

**Root cause**: The Brand News Discovery section always grabs the first lens found:
```sql
FROM lenses WHERE publisher_id = user.id LIMIT 1
```
The API accepts a `lens_id` parameter, but the frontend never sends one. Users with multiple lenses have no control over which one drives their trending news.

**Decision**: Add a dropdown lens picker at the top of the Brand Knowledge page. Remember the last-selected lens in localStorage so it persists across visits.

**Implementation details**:
- Fetch all user lenses on page load (same query but without `LIMIT 1`)
- Show dropdown with lens names
- Pass selected `lens_id` to `POST /api/search/brand`
- Store `selectedLensId` in localStorage
- On load, read from localStorage and default to that lens (or first available)

### 5. Brand Documents — Shared Across All Lenses

**Decision**: All uploaded brand knowledge documents are shared across all House Lenses (one knowledge base per account, not per-lens). This keeps things simple and avoids duplicate uploads.

### 6. RAG Integration Into Content Generation (NEW)

**Problem discovered**: Brand knowledge documents currently have ZERO influence on content creation. The content generation routes (angles, storyboard, content) only use the House Lens. Uploaded brand documents only help with the Brand News Discovery search queries.

**Decision**: Add brand knowledge context to ALL content generation AI prompts:
- **Angles**: Include relevant brand knowledge chunks so the AI suggests angles aligned with the brand's documented content strategy
- **Storyboard**: Include brand knowledge so the AI structures content using brand-specific details
- **Content**: Include brand knowledge so the generated text references actual brand information (products, prices, style, etc.)

**How it works**:
1. When generating angles/storyboard/content, take the article text + lens topics as a query
2. Run a RAG vector search against the user's brand knowledge chunks
3. Include the top matching chunks as "Brand Context" in the AI prompt
4. The AI uses this context alongside the House Lens and article to generate content

**Relationship**: House Lens = brand VOICE (how you sound). Brand Knowledge = brand SUBSTANCE (what you know, what you sell, your specific details).

### 7. Topic-Based Content Creation (NEW)

**Problem**: Currently, content creation ALWAYS starts with selecting a news article. Users should also be able to create content from a topic/idea without needing a news article.

**Decision**: Replace the "Search the Web" option in Step 1 of the wizard with a "Create from Topic" option. User types their topic, AI does web research + RAG search, and synthesizes a pseudo-article that feeds into Steps 2-6 normally.

**UX flow**:
1. Step 1: Two tiles — "Browse A47 Articles" (existing) | "Create from Topic" (new, replaces Search the Web)
2. User types topic (e.g., "how flowers are beneficial for you")
3. AI performs web research (Grok live search) + RAG search (brand knowledge)
4. AI synthesizes a brief/pseudo-article from the combined results
5. User reviews the synthesized content and proceeds to Step 2 (lens selection)
6. Steps 2-6 proceed as normal, with brand knowledge enriching every step

**Content sourcing**: AI searches the web for current information about the topic AND pulls relevant chunks from brand knowledge, then blends both to create the content foundation.

### 8. Brand Knowledge Synthesis View (NEW)

**Decision**: Add a section on the Brand Knowledge page that shows an AI-generated summary of what it has learned from all uploaded documents. This helps users understand what the AI "knows" about their brand and identify gaps.

**Implementation**: After documents are processed, generate a synthesis that summarizes:
- Key brand themes detected
- Products/services identified
- Tone and style patterns
- Topics covered
- Gaps or areas with thin coverage

## Key Decisions Summary

| Decision | Choice | Rationale |
|----------|--------|-----------|
| PDF 500 fix | Applied storage RLS policies | Root cause was missing policies on remote Supabase |
| YouTube fix | Graceful error message | Whisper transcription too complex for this pipeline |
| Instagram fix | Skip for now, show unsupported message | Requires headless browser or vision AI — Phase 2 |
| Lens picker | Dropdown with localStorage persistence | API already supports `lens_id`, just need frontend UI |
| Document scope | Shared across all lenses | One knowledge base per account, simpler UX |
| RAG in content gen | Add brand context to all AI prompts | Brand docs currently have zero influence on content |
| Topic-based creation | Replace "Search the Web" in Step 1 | Users need to create content from ideas, not just news |
| Brand synthesis | Show on Brand Knowledge page | Users need to see what the AI knows about their brand |
| Visual brand analysis | Phase 2 future enhancement | Vision AI for Instagram/social media images |

## Implementation Scope

### Already Fixed
1. PDF upload 500 error (storage RLS policies applied)
2. Brand Knowledge page added to sidebar navigation (prior commit)

### Phase 1: Fix Broken Features
1. YouTube extraction error handling (try-catch + user-friendly message)
2. Instagram/JS-heavy URL detection + user-friendly message
3. House Lens dropdown picker on Brand Knowledge page
4. localStorage persistence for last-selected lens

### Phase 2: RAG Integration Into Content Generation
1. Add RAG query utility that content routes can call (search brand knowledge by article + lens context)
2. Add brand knowledge chunks to angles generation prompt
3. Add brand knowledge chunks to storyboard generation prompt
4. Add brand knowledge chunks to content generation prompt (carousel, video, audio, text, infographic)
5. Add brand knowledge chunks to automation pipeline (same routes)

### Phase 3: Topic-Based Content Creation
1. New "Create from Topic" tile in Step 1 (replaces "Search the Web")
2. Topic input UI with web research + RAG search
3. Pseudo-article synthesis from combined web + brand knowledge results
4. Feed synthesized content into existing Steps 2-6

### Phase 4: Brand Knowledge Synthesis
1. AI-generated brand summary on Brand Knowledge page
2. Shows key themes, products, tone patterns, coverage gaps
3. Updates when documents are added/removed

### Future (Phase 5+): Visual Brand Analysis
- Vision AI (Claude) to analyze uploaded images and screenshots
- Instagram/TikTok/social media visual content understanding
- Extract visual brand identity (colors, style, aesthetics)
- Feed visual brand context into content generation prompts

## Open Questions

None — all questions resolved during brainstorm.
