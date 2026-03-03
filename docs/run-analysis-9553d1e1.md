# Run Log Analysis: 9553d1e1
**Article**: 'Please don't tell me she's dead!' Abusive boyfriend wailed to police as he was arrested for murdering partner after he kept her prisoner for 10 days and force fed her vodka lollies.
**Duration Target**: 30s
**Actual Duration**: 28.37s
**Status**: completed
**Started**: 2026-02-28T03:36:43.882Z
**Completed**: 2026-02-28T03:49:19.587Z
**Total Time**: 12.6 min
**Final Video**: https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/runs/9553d1e1-05ca-427d-b91b-616254078e8d/final.mp4

## TLDR: Why B-Roll Is Irrelevant

**Root Cause**: The visual orchestrator correctly identified the story's narrative arc (domestic violence, coercive control, warning signs) but produced overly abstract/generic search queries that YouTube can't match to relevant footage. The script expander had better queries (e.g., "Tony Devenport Chester court", "Stephanie Blundell memorial Chester") but the orchestrator REPLACED them with softer conceptual queries.

**Key Problem**: The orchestrator's queries are designed for "visual storytelling" concepts — not for finding actual YouTube footage. Queries like `luxury watch brand marketing office workspace` or `captivity signs residential interior dark claustrophobic` are too abstract for YouTube search. YouTube needs concrete, searchable terms.

**Result**:
- Scene 1: Got "Luxury Office Design Ideas" and "How to Declutter Your Home Office" — completely irrelevant interior design videos
- Scene 2: Got "Coercive Control: The Hidden Abuse You Need to Know" and "Everything wrong with Rehab & Group Therapy" — topically adjacent but visually wrong (talking-head explainer videos, not footage)
- Scene 3: Got "7 Warning Signs of Emotional Abuse" — again a talking-head video, not visual footage

---

## 1. Script Expansion (AI: Claude Sonnet 4.5)
- **Model**: anthropic/claude-sonnet-4.5
- **Temperature**: 0.4
- **Tokens**: 7,998 in / 1,645 out
- **Elapsed**: 35,896ms (~36s)

### Script Expander B-Roll Queries (BEFORE orchestrator override)
These are the queries the script expander generated — they were then REPLACED by the visual orchestrator.

| Scene | Tier 1 (Specific) | Tier 2 (Broad) |
|-------|-------------------|----------------|
| s1-hook | `Tag Heuer watch collection display`, `luxury watch boutique interior` | `marketing executive presentation`, `corporate office workspace` |
| s2-context | `Tony Devenport Chester court`, `domestic abuse arrest footage` | `apartment interior empty room`, `door lock close-up` |
| s3-close | `Stephanie Blundell memorial Chester`, `domestic violence awareness campaign` | `emergency contact phone screen`, `support hotline interface` |

**Assessment**: The expander's Tier 1 queries were better-targeted. "Tony Devenport Chester court" and "Stephanie Blundell memorial Chester" would likely find actual news footage. "Tag Heuer watch collection display" would find relevant luxury content. These were discarded by the orchestrator.

## 2. Visual Orchestrator (AI: Claude Sonnet 4.5)
- **Tokens**: 3,195 in / 943 out
- **Elapsed**: 16,487ms (~16.5s)
- **Visual Arc**: "From professional success and hope in recovery, through the dark reality of coercive control and violence, to the urgent warning signs that could save lives."

### Per-Scene Visual Briefs

#### Scene 0 (s1-hook): EFFECT mode
- **narrative_moment**: Professional life before tragedy — establishing victim's humanity and success
- **primary_concept**: Modern corporate office environment, marketing workspace with luxury brand materials, professional woman's empty desk with personal items
- **forbidden_subjects**: `['Stephanie Blundell', 'Tony Devenport', 'Chester', 'Canal Street', 'crime scene', 'police', 'courtroom']`
- **search_phrases**:
  - tier1_specific: `luxury watch brand marketing office workspace`
  - tier1_alt: `corporate marketing executive desk professional environment`
  - tier2_broad: `empty office desk personal belongings`
  - tier2_alt: `professional woman career success workspace`

**Problem**: ALL four queries are abstract interior design concepts. YouTube returns office makeover/declutter videos, not anything related to the article. The expander's "Tag Heuer watch collection display" would have been far better.

#### Scene 1 (s2-context): EMOTION mode
- **narrative_moment**: The reality of coercive control and domestic violence
- **primary_concept**: Dimly lit residential interior showing signs of control and captivity, confiscated keys on table, locked doors
- **forbidden_subjects**: `['Stephanie Blundell', 'Tony Devenport', 'Chester', 'Canal Street', 'blood', 'body', 'specific crime scene details']`
- **search_phrases**:
  - tier1_specific: `domestic abuse coercive control locked door keys`
  - tier1_alt: `captivity signs residential interior dark claustrophobic`
  - tier2_broad: `addiction recovery support group empty chairs`
  - tier2_alt: `domestic violence warning signs home interior`

**Problem**: "domestic abuse coercive control locked door keys" is 6 words but extremely abstract — YouTube returns educational talking-head videos, not visual footage. "captivity signs residential interior dark claustrophobic" is a photo description, not a YouTube search query. The expander's "domestic abuse arrest footage" would have found actual news footage.

#### Scene 2 (s3-close): SYMBOL mode
- **narrative_moment**: Public safety message — empowering viewers to recognize warning signs
- **primary_concept**: Domestic violence awareness campaign materials, red flag warning symbols
- **forbidden_subjects**: `['Stephanie Blundell', 'Tony Devenport', 'Chester', 'specific victim details', 'graphic violence']`
- **search_phrases**:
  - tier1_specific: `domestic violence red flags warning signs awareness`
  - tier1_alt: `coercive control warning signs support resources`
  - tier2_broad: `domestic abuse prevention campaign materials`
  - tier2_alt: `relationship warning signs safety resources`

**Problem**: These queries return PSA videos and educational content — talking heads, slide presentations, awareness campaigns. Not cinematic B-roll footage.

## 3. Highlight Video Smart Snippeting
- **Search query**: "'Please don't tell me she's dead!' Abusive boyfriend wailed to police as he was arrested for murdering partner after he kept her prisoner for 10 days and force fed her vodka lollies. highlights"
- **Best match**: None (score too low, threshold not met)
- **Result**: Graceful degradation — no snippets injected

**Assessment**: Expected failure. This is a crime story with a very long, specific title. YouTube highlight finder is designed for sports/event videos where the exact match is likely to exist.

---

## Scene 1: s1-hook
**Presenter**: Ali
**Dialogue**: "Stephanie Blundell was crushing it. Tag Heuer marketing exec, international experience, the whole package. Then addiction recovery introduced her to someone."
**Duration**: 9.67s (total elapsed: 153s = ~2.6 min)

### On-Camera Segment (5s)
- **Model**: OmniHuman 1.5 (BytePlus)
- **Task ID**: 4091511842750525918
- **Generation time**: 131,326ms (131s)
- **25 poll attempts** before completion

### TTS (Text-to-Speech)
- **Model**: qwen3-tts-vd-2026-01-26 (DashScope Voice Design)
- **Voice**: qwen-tts-vd-a47_ali-voice-20260226160128281-c619
- **Characters**: 157
- **Split**: First 5s → on-cam audio, remainder → B-roll voiceover
- **Elapsed**: 2,895ms

### Overlay Intents
- **Lower-third**: ALI KHALED (title not specified in log)
- **Caption**: pill style (word-level via Whisper, 21 words)

### B-Roll Acquisition
**Queries used** (from orchestrator — replaced expander's):
1. `luxury watch brand marketing office workspace`
2. `corporate marketing executive desk professional environment`
3. `empty office desk personal belongings`
4. `professional woman career success workspace`

**Candidates downloaded**: 1 (low — usually 2-5)
**Selected clip**:

| # | Source | Video ID | Title | Score | Category |
|---|--------|----------|-------|-------|----------|
| 1 | YouTube | 6xSgcnrwZ2g | "Luxury Office Design Ideas Make Your Workspace Stunning" | 0.92 | wide-shot |
| 2 | YouTube | 9JMo5peV7us | "How to Declutter Your Home Office" | 0.68 | wide-shot |

**Selected**: Candidate 1 (0.92 score — "Luxury Office Design Ideas")

**Relevance Assessment**: **POOR**. The article is about a murder victim who worked at Tag Heuer. The B-roll shows a generic luxury office renovation tutorial. There's zero connection to the victim, crime, or brand. The query was too abstract — "luxury watch brand marketing office workspace" doesn't find Tag Heuer or professional marketing footage, it finds interior design videos.

---

## Scene 2: s2-context
**Presenter**: Ali
**Dialogue**: "Tony Devenport. They met in recovery. He controlled her keys, her money, her movements. Ten days of captivity. One hundred two injuries."
**Duration**: 10.43s (total elapsed: 152s = ~2.5 min)

### On-Camera Segment (5s)
- **Model**: OmniHuman 1.5 (BytePlus)
- **Task ID**: 12343461600389705738
- **Generation time**: 131,235ms (131s)

### TTS
- **Characters**: 136
- **Elapsed**: 3,062ms

### Overlay Intents
- **Data-card**: 102 (injuries count)
- **Caption**: pill style (20 words)

### B-Roll Acquisition
**Queries used**:
1. `domestic abuse coercive control locked door keys`
2. `captivity signs residential interior dark claustrophobic`
3. `addiction recovery support group empty chairs`
4. `domestic violence warning signs home interior`

**Candidates downloaded**: 2
**Scoring Round 1** (queries 1-2):

| # | Source | Title | Score | Category |
|---|--------|-------|-------|----------|
| 0 | ? | (graphic — rejected) | 0.00 | graphic |
| 1 | YouTube | "Everything wrong with Rehab & Group Therapy" | 0.15 | indoor |
| 2 | YouTube | "Coercive Control: The Hidden Abuse You Need to Know" | 0.78 | close-up |
| 3 | ? | ? | 0.42 | indoor |

**Scoring Round 2** (queries 3-4):

| # | Source | Title | Score | Category |
|---|--------|-------|-------|----------|
| 0 | ? | (outdoor) | 0.15 | outdoor |
| 1 | YouTube | "Why was BEAUTY Agonizing, In Victorian England" | 0.00 | graphic |
| 2 | YouTube | "7 Warning Signs of Emotional Abuse" | 0.82 | indoor |
| 3 | ? | ? | 0.25 | indoor |

**Selected clips**: 2 clips — "Coercive Control: The Hidden Abuse" (Pexels ID 2070044) and "7 Warning Signs" (Pexels ID 11956047)

**Relevance Assessment**: **MIXED**. The clips are topically related (domestic violence/coercive control) but they're educational talking-head videos, not visual B-roll footage. The viewer sees someone explaining abuse warning signs — fine for a documentary, wrong for a 30s news video that needs atmospheric visuals. "Why was BEAUTY Agonizing, In Victorian England" scoring 0.00 shows the search queries returning wildly off-topic content.

---

## Scene 3: s3-close
**Presenter**: Ali
**Dialogue**: "If someone's controlling your access to keys or money, that's not love. That's the red flag. Recovery spaces aren't always safe spaces."
**Duration**: 8.27s (total elapsed: 230s = ~3.8 min)

### On-Camera Segment (5s)
- **Model**: OmniHuman 1.5 (BytePlus)
- **Task ID**: 16290691528952353758
- **Generation time**: 212,462ms (212s — longest of all 3 scenes, 41 poll attempts)

### TTS
- **Characters**: 135
- **Elapsed**: 2,522ms

### Overlay Intents
- **Caption**: pill style (22 words)

### B-Roll Acquisition
**Queries used**:
1. `domestic violence red flags warning signs awareness`
2. `coercive control warning signs support resources`
3. `domestic abuse prevention campaign materials`
4. `relationship warning signs safety resources`

**Candidates downloaded**: 1

| # | Source | Title | Score | Category |
|---|--------|-------|-------|----------|
| 0 | YouTube | "7 Warning Signs of Emotional Abuse" | 0.35 | close-up |
| 1 | YouTube | "YWCA of Lubbock raise awareness for Domestic Violence" | 0.05 | indoor |

**Selected**: Candidate 0 ("7 Warning Signs of Emotional Abuse" — same video used in Scene 2)

**Relevance Assessment**: **POOR**. Same educational talking-head video reused from Scene 2. The queries are too conceptual — "domestic abuse prevention campaign materials" describes a photo stock result, not a YouTube video. Also, only 1 candidate was downloaded (low yield).

---

## Assembly & Render
- **Segments**: 6 (3 scenes × 2 clips each: on-cam + B-roll)
- **Total Duration**: 28.37s
- **Render Engine**: Remotion (segment-based, with blur backgrounds for horizontal clips)
- **Render Time**: ~2.5 min (03:46:47 → 03:49:15)
- **Remotion frames**: 851 frames at 30fps
- **Stage**: "Rendering with blur backgrounds..."

### Overlay Elements
- **4 elements** across 3 scenes:
  - Lower-third (s1-hook): ALI KHALED
  - Data-card (s2-context): 102 injuries
  - Captions: 63 words total across 3 scenes (whisper word-level timing)

---

## Diagnosis: Why B-Roll Failed

### Problem 1: Visual Orchestrator Queries Too Abstract
The orchestrator generates **photo description queries** instead of **YouTube search queries**. Examples:

| Orchestrator Query (used) | What YouTube Returns | Better Query |
|---------------------------|---------------------|--------------|
| `luxury watch brand marketing office workspace` | Office design tutorials | `Tag Heuer watch commercial` |
| `captivity signs residential interior dark claustrophobic` | Nothing relevant | `domestic violence news footage UK` |
| `domestic abuse prevention campaign materials` | PSA talking heads | `domestic abuse awareness video` |
| `corporate marketing executive desk professional environment` | Declutter videos | `luxury brand marketing campaign` |

**Root cause**: The orchestrator system prompt tells Claude to think in visual concepts (primary_concept, secondary_concept, image_prompt_guidance) — these are T2I image prompts, not YouTube search queries. The search_phrases field gets contaminated by this "describe the visual" mindset.

### Problem 2: Orchestrator Overrides Better Expander Queries
The script expander produced more practical queries:
- `Tony Devenport Chester court` → would find actual court/news footage
- `Stephanie Blundell memorial Chester` → would find memorial/tribute footage
- `domestic abuse arrest footage` → would find actual news B-roll
- `Tag Heuer watch collection display` → would find relevant luxury content

The orchestrator replaced ALL of these with its abstract conceptual queries.

### Problem 3: forbidden_subjects Too Aggressive
The orchestrator put BOTH the victim and perpetrator names in forbidden_subjects for every scene:
- `['Stephanie Blundell', 'Tony Devenport', 'Chester', ...]`

This prevents finding the most relevant B-roll — actual news coverage of this specific case. While this is appropriate for victims (avoiding retraumatization), it removes the ability to find ANY case-specific footage.

### Problem 4: Low Candidate Count
- Scene 1: 1 candidate (should be 3-5)
- Scene 2: 2 candidates (acceptable but low)
- Scene 3: 1 candidate (too few for meaningful scoring)

When only 1 candidate is downloaded, the scoring system can't differentiate — it just picks whatever was found. This happens because the abstract queries return mostly irrelevant results that get filtered out.

### Problem 5: Cross-Scene Clip Reuse
Scene 3 reused the same "7 Warning Signs of Emotional Abuse" video from Scene 2. The dedup system should catch this (same videoId across scenes), but it appears the candidate pool was so small that the same clip made it through again.

---

## Recommended Fixes

### Fix 1: Make Orchestrator Queries More YouTube-Friendly (HIGH)
The orchestrator should generate queries that a human would type into YouTube search, not photo descriptions. Add to the system prompt:
- "search_phrases should be what a journalist would type into YouTube to find B-roll — NOT a description of a photograph"
- "Include proper nouns (people, places, brands) in Tier 1 queries when the article mentions them"
- Example: Instead of `luxury watch brand marketing office workspace`, generate `Tag Heuer watch commercial showcase`

### Fix 2: Don't Override All Expander Queries (MEDIUM)
Consider a hybrid approach where the orchestrator's queries are MERGED with the expander's queries rather than fully replacing them. This preserves the expander's entity-specific queries while adding the orchestrator's narrative-aware context.

### Fix 3: For Crime/Sensitive Topics, Use News Footage Queries (MEDIUM)
When the article is about a crime, the orchestrator should generate queries like:
- `[victim name] news report` (for the intro/context)
- `domestic violence UK news footage`
- `[city name] crime news report`
Rather than trying to find atmospheric "dark claustrophobic interior" footage.

### Fix 4: Add Query Validation (LOW)
Before sending queries to the clip acquirer, validate them:
- Does the query contain at least one proper noun OR a concrete subject?
- Is it under 6 words?
- Would a human search for this on YouTube?
Flag overly abstract queries and fall back to expander queries.

---

## Cost & Performance Summary

| Stage | Time | Cost Factor |
|-------|------|-------------|
| Script Expansion | 36s | Claude Sonnet: 7,998+1,645 tokens |
| Visual Orchestrator | 16.5s | Claude Sonnet: 3,195+943 tokens |
| Scene 1 (total) | 153s | OmniHuman: 131s, TTS: 2.9s |
| Scene 2 (total) | 152s | OmniHuman: 131s, TTS: 3.1s |
| Scene 3 (total) | 230s | OmniHuman: 212s, TTS: 2.5s |
| Remotion Render | ~148s | CPU-bound (851 frames) |
| Upload + Logging | ~9s | Supabase + Google Sheets |
| **Total** | **12.6 min** | |

**OmniHuman**: Scene 3 took significantly longer (212s vs ~131s for scenes 1-2). 41 poll attempts vs 25 for the other scenes. This is likely BytePlus server load variation — the same 5s audio input, same portrait image.
