# Run Log Analysis: 9553d1e1 (v2 — Post-Fix Re-Run)
**Article**: 'Please don't tell me she's dead!' Abusive boyfriend wailed to police as he was arrested for murdering partner after he kept her prisoner for 10 days and force fed her vodka lollies.
**Duration Target**: 30s
**Actual Duration**: 25.57s
**Status**: completed
**Started**: 2026-02-28T09:29:26.822Z
**Completed**: 2026-02-28T09:41:08.025Z
**Total Time**: 11.7 min
**Final Video**: https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/runs/9553d1e1-05ca-427d-b91b-616254078e8d/final.mp4

**This is a re-run of the same article after deploying two fixes to `visual-orchestrator.ts`:**
1. System prompt updated with YouTube-friendly query rules (Rules 12-17, COMMON MISTAKES section, crime/court Example 3)
2. `applyVisualBrief()` changed from full overwrite to hybrid merge (expander entity queries interleaved with orchestrator narrative queries)

**Previous analysis (pre-fix)**: [docs/run-analysis-9553d1e1.md](./run-analysis-9553d1e1.md)

---

## TLDR: Fix Impact

**Both fixes are working.** The orchestrator now generates YouTube-searchable queries instead of photo descriptions, and the hybrid merge preserves the expander's entity-specific queries.

**Before (pre-fix)**:
- Scene 1: "Luxury Office Design Ideas" and "How to Declutter Your Home Office" (completely irrelevant)
- Scene 2: "Coercive Control: The Hidden Abuse" (topically adjacent talking-head, not footage)
- Scene 3: "7 Warning Signs of Emotional Abuse" (reused from Scene 2)

**After (post-fix)**:
- Scene 1: "Luxury Marketing | Patek Philippe brand strategy" (relevant luxury watch brand content)
- Scene 2: Pexels domestic violence/police footage (via expander query "domestic violence arrest UK police")
- Scene 3: "5 Early Signs You Should NEVER Ignore in a New Relationship" (relationship awareness)

**Also found as candidates** (downloaded but not final selection):
- `8cUKUCtQSj0` — "TAG Heuer - In Theory / Don't Crack Under Pressure" (actual Tag Heuer footage!)
- `nhBJ_TAu6R8` — "Chester man sentenced for the murder of Stephanie Blundell" (actual case news footage!)
- `2jL4NefqRT4` — "On patrol with police battling UK's domestic abuse epidemic" (relevant UK news footage)
- `yVQ78xZSCG8` — "Enough. Campaign to Tackle Violence Against Women & Girls Launches" (UK gov campaign)

The candidate pool is dramatically better — even the clips that weren't selected are highly relevant.

---

## 1. Script Expansion (AI: Claude Sonnet 4.5)
- **Model**: anthropic/claude-sonnet-4.5
- **Temperature**: 0.4
- **Tokens**: 7,998 in / 1,774 out
- **Elapsed**: 39,829ms (~40s)

### Script Expander B-Roll Queries (BEFORE hybrid merge)
These are the entity-specific queries the expander generated:

| Scene | Tier 1 (Specific) | Tier 2 (Broad) |
|-------|-------------------|----------------|
| s1-hook | `Tag Heuer watch commercial footage`, `luxury watch brand marketing campaign` | `corporate marketing executive presentation`, `addiction recovery support group meeting` |
| s2-context | `Tony Devenport Chester court footage`, `domestic violence arrest UK police` | `apartment interior isolation confinement`, `medical forensic examination documentation` |
| s3-close | `domestic violence awareness campaign UK`, `relationship red flags warning signs` | `emergency helpline contact support`, `mental health recovery support resources` |

**Assessment**: The expander's Tier 1 queries are excellent — "Tag Heuer watch commercial footage", "Tony Devenport Chester court footage", and "domestic violence awareness campaign UK" are exactly the kind of YouTube-searchable terms that find real content. In the pre-fix run, these were completely discarded by the orchestrator.

## 2. Visual Orchestrator (AI: Claude Sonnet 4.5)
- **Tokens**: 4,177 in / 710 out (vs 3,195 in / 943 out pre-fix — more input from longer prompt)
- **Elapsed**: 9,870ms (~10s)
- **Visual Arc**: "From professional success and recovery hope, through the hidden reality of coercive control and violence, to urgent awareness of domestic abuse warning signs."

### Per-Scene Visual Briefs (Post-Fix)

#### Scene 0 (s1-hook): Context mode
- **narrative_moment**: "Victim's professional life before tragedy"
- **primary_concept**: "Tag Heuer luxury watch brand marketing, corporate success imagery"
- **forbidden_subjects**: `['Stephanie Blundell', 'Tony Devenport']` (reduced from 7 to 2 — no longer blocking Chester, Canal Street, crime scene, police, courtroom)
- **search_phrases**:
  - tier1_specific: `Tag Heuer watch commercial showcase`
  - tier1_alt: `luxury watch marketing campaign footage`
  - tier2_broad: `corporate marketing executive success`
  - tier2_alt: `addiction recovery support group meeting`

**Improvement**: The orchestrator now includes "Tag Heuer" by name in Tier 1 (vs pre-fix `luxury watch brand marketing office workspace` which contained no brand name). The queries are 3-5 word YouTube-searchable phrases, not photo descriptions.

#### Scene 1 (s2-context): Impact mode
- **narrative_moment**: "The reality of coercive control and violence"
- **primary_concept**: "Domestic violence coercive control, captivity, isolation"
- **forbidden_subjects**: `['Stephanie Blundell', 'Tony Devenport', 'Chester Crown Court']`
- **search_phrases**:
  - tier1_specific: `domestic violence coercive control documentary`
  - tier1_alt: `domestic abuse captivity news report`
  - tier2_broad: `controlling relationship warning signs video`
  - tier2_alt: `domestic violence awareness footage`

**Improvement**: "documentary", "news report", "video", "footage" — these are footage-finding words (Rule 16 in the updated prompt). Pre-fix had `captivity signs residential interior dark claustrophobic` — a photo description that returns nothing on YouTube.

#### Scene 2 (s3-close): Resolution mode
- **narrative_moment**: "Call to awareness and action"
- **primary_concept**: "Domestic violence awareness campaign, red flag warning signs"
- **forbidden_subjects**: `[]` (empty — correctly allowing all terms for the closing awareness scene)
- **search_phrases**:
  - tier1_specific: `domestic violence red flags awareness video`
  - tier1_alt: `coercive control warning signs campaign`
  - tier2_broad: `domestic abuse helpline support advert`
  - tier2_alt: `relationship abuse prevention awareness`

**Improvement**: Includes "video", "campaign", "advert" — searchable format words. Pre-fix had `domestic abuse prevention campaign materials` — the word "materials" is a stock photo concept, not a video format.

### Hybrid Merge Results (CRITICAL FIX)

The `applyVisualBrief()` function now interleaves expander and orchestrator queries instead of full overwrite:

| Position | Source | Scene 1 Query | Scene 2 Query | Scene 3 Query |
|----------|--------|---------------|---------------|---------------|
| 0 | **Expander** Tier 1 #1 | `Tag Heuer watch commercial footage` | `Tony Devenport Chester court footage` | `domestic violence awareness campaign UK` |
| 1 | **Orchestrator** tier1_specific | `Tag Heuer watch commercial showcase` | `domestic violence coercive control documentary` | `domestic violence red flags awareness video` |
| 2 | **Expander** Tier 1 #2 | `luxury watch brand marketing campaign` | `domestic violence arrest UK police` | `relationship red flags warning signs` |
| 3 | **Orchestrator** tier2_broad | `corporate marketing executive success` | `controlling relationship warning signs video` | `domestic abuse helpline support advert` |

**Key insight**: Position 0 (expander) is tried first — this is the entity-specific query most likely to find exact-match content. Position 1 (orchestrator) adds narrative context. Positions 2-3 are broader fallbacks.

## 3. Highlight Video Smart Snippeting
- **Search query**: "'Please don't tell me she's dead!' ... highlights"
- **Best match**: None (no match above threshold)
- **Result**: Graceful degradation — no snippets injected
- **Elapsed**: 9,870ms

**Assessment**: Expected — crime stories rarely have highlight reels on YouTube.

---

## Scene 1: s1-hook
**Presenter**: Ali
**Dialogue**: "Stephanie Blundell was crushing it. Tag Heuer marketing exec, international experience, the whole package. Then addiction recovery introduced her to someone."
**Duration**: 9.43s (composed)

### On-Camera Segment (5s)
- **Model**: OmniHuman 1.5 (BytePlus)
- **Task ID**: 11606815977632225406
- **Generation time**: 158,068ms (158s)

### TTS (Text-to-Speech)
- **Model**: qwen3-tts-vd-2026-01-26 (Voice Design)
- **Voice**: qwen-tts-vd-a47_ali-voice-20260226160128281-c619
- **Characters**: 157
- **Full Audio Duration**: 9.52s
- **Split**: 5s on-cam + 4.52s B-roll voiceover
- **Elapsed**: 2,757ms

### Overlay Intents
- **Lower-third**: ALI KHALED — Reporter (1.5s–5.5s)
- **Caption**: pill style (word-level via Whisper)

### B-Roll Clip Acquisition

**Queries used (hybrid merge)**:
1. `Tag Heuer watch commercial footage` (expander)
2. `Tag Heuer watch commercial showcase` (orchestrator)
3. `luxury watch brand marketing campaign` (expander)
4. `corporate marketing executive success` (orchestrator)

**Candidates downloaded**: Multiple (PM2 logs show 2+ YouTube clips downloaded)

**Scoring** (4 candidates scored):

| # | Score | Video ID | Title | Category |
|---|-------|----------|-------|----------|
| 0 | **0.92** | `NuP-pPTCQhc` | Luxury Marketing \| Patek Philippe brand strategy | wide-shot |
| 1 | 0.68 | `8cUKUCtQSj0` | TAG Heuer - In Theory / Don't Crack Under Pressure | — |
| 2 | 0.15 | — | — | — |
| 3 | 0.05 | — | — | — |

**Winner**: `NuP-pPTCQhc` — "Luxury Marketing | Patek Philippe brand strategy | How Patek Philippe became an iconic watch brand"
- **Query that found it**: `luxury watch brand marketing campaign` (expander Tier 1 #2)
- **Acquisition time**: 8,650ms
- **Source**: YouTube (GCP proxy)

**Relevance Assessment**: **GOOD**. Patek Philippe brand strategy documentary footage — luxury watch marketing content that visually matches "Tag Heuer marketing exec" dialogue. The Tag Heuer clip (8cUKUCtQSj0) scored 0.68 — also highly relevant but the scorer preferred the Patek Philippe footage's visual quality/composition.

**vs Pre-Fix**: Was "Luxury Office Design Ideas" (0.92 score) — an interior design tutorial. Now it's actual luxury watch brand footage.

---

## Scene 2: s2-context
**Presenter**: Ali
**Dialogue**: "Tony Devenport. They met in recovery. He controlled her keys, her money, her movements. Ten days of captivity. One hundred two injuries."
**Duration**: 8.03s (composed)

### On-Camera Segment (5s)
- **Model**: OmniHuman 1.5 (BytePlus)
- **Task ID**: 992927556819771518
- **Generation time**: 137,891ms (138s)

### TTS
- **Characters**: 136
- **Full Audio Duration**: 8.16s
- **Split**: 5s on-cam + 3.16s B-roll voiceover
- **Elapsed**: 2,596ms

### Overlay Intents
- **Data-card**: "102" / "Injuries Documented" (7s–10s, animated counter 25 frames, accent #FF3366)
- **Caption**: pill style

### B-Roll Clip Acquisition

**Queries used (hybrid merge)**:
1. `Tony Devenport Chester court footage` (expander)
2. `domestic violence coercive control documentary` (orchestrator)
3. `domestic violence arrest UK police` (expander)
4. `controlling relationship warning signs video` (orchestrator)

**Candidates downloaded**: Multiple (YouTube + Pexels)

PM2 logs show these candidates were found:
- `nhBJ_TAu6R8` — "Chester man sentenced for the murder of Stephanie Blundell" (actual case footage!)
- `2jL4NefqRT4` — "On patrol with police battling UK's domestic abuse epidemic"
- Pexels clip `7784751` (domestic violence theme)

**Scoring** (2 rounds):

Round 1 (specific queries):

| # | Score | Notes |
|---|-------|-------|
| 0 | **0.78** | Likely nhBJ_TAu6R8 (Chester sentencing) |
| 1 | 0.42 | — |
| 2 | 0.15 | — |
| 3 | 0.00 | — |

Round 2 (broad queries):

| # | Score | Notes |
|---|-------|-------|
| 0 | **0.82** | Likely 2jL4NefqRT4 or Pexels clip |
| 1 | 0.25 | — |
| 2 | 0.15 | — |
| 3 | 0.00 | — |

**Winner**: Pexels `7784751` (domestic violence/police footage)
- **Query that found it**: `domestic violence arrest UK police` (expander Tier 1 #2)
- **Acquisition time**: 5,359ms
- **Source**: Pexels

**Relevance Assessment**: **ACCEPTABLE**. Pexels stock footage of domestic violence/police theme — visually appropriate for the dialogue about captivity and violence. The YouTube candidate `nhBJ_TAu6R8` ("Chester man sentenced for the murder of Stephanie Blundell") was the MOST relevant clip possible — it's actual news footage of this exact case — but Pexels was used instead, likely because the YouTube clip had lower visual scoring or was filtered by content type.

**vs Pre-Fix**: Was "Coercive Control: The Hidden Abuse You Need to Know" (talking-head explainer) and "Everything wrong with Rehab & Group Therapy" — both educational videos, not visual footage. Now it's actual DV-themed footage, and the candidate pool included the EXACT case news clip.

---

## Scene 3: s3-close
**Presenter**: Ali
**Dialogue**: "If someone's controlling your access to keys or money, that's not love. That's the red flag. Recovery spaces aren't always safe spaces."
**Duration**: 8.1s (composed)

### On-Camera Segment (5s)
- **Model**: OmniHuman 1.5 (BytePlus)
- **Task ID**: 11433891850766285040
- **Generation time**: 146,483ms (146s)

### TTS
- **Characters**: 135
- **Full Audio Duration**: 8.24s
- **Split**: 5s on-cam + 3.24s B-roll voiceover
- **Elapsed**: 2,516ms

### Overlay Intents
- **Caption**: pill style

### B-Roll Clip Acquisition

**Queries used (hybrid merge)**:
1. `domestic violence awareness campaign UK` (expander)
2. `domestic violence red flags awareness video` (orchestrator)
3. `relationship red flags warning signs` (expander)
4. `domestic abuse helpline support advert` (orchestrator)

**Candidates downloaded**: Multiple

PM2 logs show these candidates were found:
- `yVQ78xZSCG8` — "Enough. Campaign to Tackle Violence Against Women & Girls Launches" (UK gov campaign)
- `RqXoCQZgFU0` — "5 Early Signs You Should NEVER Ignore in a New Relationship"

**Scoring**:

| # | Score | Notes |
|---|-------|-------|
| 0 | 0.35 | — |
| 1 | 0.20 | — |
| 2 | 0.10 | — |
| 3 | 0.05 | — |

**Winner**: `RqXoCQZgFU0` — "5 Early Signs You Should NEVER Ignore in a New Relationship"
- **Query that found it**: `relationship red flags warning signs` (expander Tier 1 #2)
- **Acquisition time**: 9,552ms
- **Source**: YouTube (GCP proxy)

**Relevance Assessment**: **ACCEPTABLE**. Relationship awareness content matching the "red flag" dialogue. The "Enough." government campaign clip (`yVQ78xZSCG8`) would have been the ideal choice — actual UK domestic violence awareness campaign footage — but it scored lower, likely because the visual content (press conference/institutional) was less engaging than the relationship advice format.

**vs Pre-Fix**: Was "7 Warning Signs of Emotional Abuse" (same video reused from Scene 2, `K_CCA7KAou4`). Now it's a different video (`RqXoCQZgFU0`) — no cross-scene reuse. The candidate pool also included the UK government "Enough." campaign.

---

## Video Timeline

```
0:00 ─── SCENE 1: s1-hook ────────────────────────────────
│ 0:00-0:05  ON-CAM: Ali avatar (OmniHuman 1.5)
│            Audio: TTS "Stephanie Blundell was crushing it..."
│            Overlays: Lower-third (ALI KHALED, Reporter)
│
│ 0:05-0:09.5  B-ROLL: YouTube NuP-pPTCQhc
│              "Patek Philippe brand strategy"
│              Audio: TTS "...the whole package. Then addiction recovery..."
│              Overlays: Caption words (Whisper timestamps)
│
├── CROSSFADE (0.4s dissolve) ─────────────────────────────
│
0:09.5 ─── SCENE 2: s2-context ──────────────────────────
│ 0:09.5-0:14.5  ON-CAM: Ali avatar
│                Audio: TTS "Tony Devenport. They met in recovery..."
│
│ 0:14.5-0:17.5  B-ROLL: Pexels 7784751
│                DV/police footage
│                Audio: TTS "...One hundred two injuries."
│                Overlays: Data card (102 Injuries) + Caption
│
├── CROSSFADE (0.4s dissolve) ─────────────────────────────
│
0:17.5 ─── SCENE 3: s3-close ───────────────────────────
│ 0:17.5-0:22.5  ON-CAM: Ali avatar
│                Audio: TTS "If someone's controlling your access..."
│
│ 0:22.5-0:25.6  B-ROLL: YouTube RqXoCQZgFU0
│                "5 Early Signs You Should NEVER Ignore"
│                Audio: TTS "...Recovery spaces aren't always safe spaces."
│                Overlays: Caption words
│
0:25.6 ─── END ───────────────────────────────────────────
```

**Total Duration**: 25.57s (target was 30s — 4.43s short)

---

## Final Assembly
- **Scene stitching**: Crossfade (0.4s dissolve) — succeeded
- **Total duration**: 25.57s
- **Captions**: 4 overlay elements
- **Remotion frames**: 767
- **Final video**: https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/runs/9553d1e1-05ca-427d-b91b-616254078e8d/final.mp4

---

## Cost Breakdown

| Component | Model | Input | Output | Cost |
|-----------|-------|-------|--------|------|
| Script expansion | Sonnet 4.5 | 7,998 tokens | 1,774 tokens | ~$0.054 |
| Visual orchestrator | Sonnet 4.5 | 4,177 tokens | 710 tokens | ~$0.019 |
| Clip scoring (3 scenes) | Haiku 4.5 | 8,755 tokens | 724 tokens | ~$0.011 |
| OmniHuman I2V (3 scenes) | omnihuman-1.5 | 15s total | — | ~$1.80 |
| TTS (3 scenes) | Voice Design | 428 chars | — | ~$0.005 |
| **Total** | | | | **~$1.89** |

---

## Comparison: Pre-Fix vs Post-Fix (Same Article, Same Run ID)

### Query Quality

| Scene | Pre-Fix Orchestrator Query | Post-Fix Hybrid Query (Position 0) | Post-Fix Hybrid Query (Position 1) |
|-------|---------------------------|-----------------------------------|-----------------------------------|
| s1-hook | `luxury watch brand marketing office workspace` | `Tag Heuer watch commercial footage` (expander) | `Tag Heuer watch commercial showcase` (orch.) |
| s2-context | `domestic abuse coercive control locked door keys` | `Tony Devenport Chester court footage` (expander) | `domestic violence coercive control documentary` (orch.) |
| s3-close | `domestic violence red flags warning signs awareness` | `domestic violence awareness campaign UK` (expander) | `domestic violence red flags awareness video` (orch.) |

### B-Roll Clip Quality

| Scene | Pre-Fix Clip | Relevance | Post-Fix Clip | Relevance |
|-------|-------------|-----------|---------------|-----------|
| s1-hook | "Luxury Office Design Ideas" (`6xSgcnrwZ2g`) | POOR — interior design tutorial | "Patek Philippe brand strategy" (`NuP-pPTCQhc`) | **GOOD** — luxury watch marketing |
| s2-context | "Coercive Control: The Hidden Abuse" (`1VvF8svnO2I`) | MIXED — talking-head explainer | Pexels DV/police footage (`7784751`) | **ACCEPTABLE** — thematic stock footage |
| s3-close | "7 Warning Signs of Emotional Abuse" (`K_CCA7KAou4`) | POOR — reused from Scene 2 | "5 Early Signs...New Relationship" (`RqXoCQZgFU0`) | **ACCEPTABLE** — relationship awareness |

### Candidate Pool Quality

| Metric | Pre-Fix | Post-Fix | Change |
|--------|---------|----------|--------|
| Entity-specific clips found | 0 | 2 (Tag Heuer + Chester sentencing) | **Entity queries now work** |
| Clips with brand/case names in title | 0 | 4 (Tag Heuer, Patek Philippe, Chester sentencing, Enough campaign) | **Dramatic improvement** |
| Cross-scene clip reuse | Yes ("7 Warning Signs" in Scenes 2+3) | No (all different video IDs) | **Fixed** |
| Orchestrator query style | Photo descriptions | YouTube search terms | **Fixed** |
| forbidden_subjects count | 7 per scene | 2-3 per scene | **Relaxed** |

### Key Metrics

| Metric | Pre-Fix (v1) | Post-Fix (v2) | Change |
|--------|-------------|---------------|--------|
| Duration | 28.37s | 25.57s | -2.8s (both short of 30s target) |
| Total time | 12.6 min | 11.7 min | -0.9 min |
| Orchestrator tokens in | 3,195 | 4,177 | +31% (longer prompt) |
| Orchestrator tokens out | 943 | 710 | -25% (more efficient) |
| OmniHuman max scene time | 212s | 158s | -25% (server load variation) |
| B-roll relevance (avg) | POOR | ACCEPTABLE-GOOD | **Significant improvement** |

---

## Issues Identified in This Run

### 1. Best Candidates Not Always Selected (MEDIUM)
- **Problem**: The Chester sentencing video (`nhBJ_TAu6R8` — "Chester man sentenced for the murder of Stephanie Blundell") was downloaded as a candidate for Scene 2 but wasn't selected as the winner. Pexels stock footage was used instead.
- **Impact**: Medium — we found the PERFECT clip (actual news footage of this case) but the scorer chose stock footage instead.
- **Root cause**: The AI scorer (Haiku 4.5 Vision) evaluates visual quality and composition, not topical relevance. A well-composed Pexels clip may score higher than a news clip with lower production value, even though the news clip is far more relevant to the story.
- **Fix needed**: Add a relevance bonus for clips whose title contains keywords from the article (person names, place names, case details). This would boost `nhBJ_TAu6R8` above generic stock footage.

### 2. Duration Under Target (LOW)
- **Problem**: 25.57s vs 30s target (4.43s short)
- **Impact**: Low — still watchable, but slightly shorter than intended.
- **Root cause**: TTS generated 8-9.5s audio per scene with 5s on-cam, leaving only 3-4.5s of B-roll per scene. The total of 3 scenes doesn't quite reach 30s.

### 3. Low Candidate Downloads (LOW)
- **Problem**: Run-log shows `candidatesDownloaded: 1` per scene, though PM2 logs indicate more clips were searched.
- **Impact**: Low — the scoring still works with the available candidates.
- **Root cause**: May be a logging issue where `candidatesDownloaded` counts final selections rather than total downloads.

### 4. Scene 3 Low Scores (LOW)
- **Problem**: Scene 3 top score was only 0.35 (vs 0.92 for Scene 1 and 0.78-0.82 for Scene 2).
- **Impact**: Low — the clip is still topically relevant, just not high visual quality.
- **Root cause**: Domestic violence awareness content on YouTube tends to be talking-head/PSA format with limited B-roll quality. The queries are correct but the available content pool is limited.

---

## Fixes Deployed in This Run (vs Pre-Fix)

| Fix | Evidence | Impact |
|-----|----------|--------|
| YouTube-friendly orchestrator queries (Rules 12-17) | "Tag Heuer watch commercial showcase" vs "luxury watch brand marketing office workspace" | Queries now include proper nouns and footage-finding words |
| Hybrid merge (expander + orchestrator) | Position 0: expander entity query, Position 1: orchestrator narrative query | Entity queries preserved — found Tag Heuer and Chester sentencing clips |
| Crime/court story guidance (Example 3) | Orchestrator uses "documentary", "news report", "footage" words | Clips are actual video content, not photo descriptions |
| Relaxed forbidden_subjects (Rule 6b) | 2-3 items per scene vs 7 | Allows finding case-specific footage |
| COMMON MISTAKES section | BAD/GOOD examples in system prompt | Orchestrator avoids "office workspace", "residential interior" patterns |

---

## Recommendations for Next Iteration

### 1. Add Title-Match Relevance Bonus to Scorer (HIGH)
When scoring clip candidates, boost clips whose YouTube title contains keywords from the article (person names, locations, case details). The Chester sentencing video (`nhBJ_TAu6R8`) should have scored higher than generic Pexels footage because its title literally contains "Stephanie Blundell" — the victim in the article.

```
score = visual_score * 0.7 + title_relevance_score * 0.3
```

### 2. Prefer YouTube Over Pexels When Entity Match Exists (MEDIUM)
When a YouTube clip's title contains an entity from the article (e.g., victim name, defendant name, brand name), it should be preferred over Pexels stock footage regardless of visual score. Entity-matched clips are more informative and credible for news content.

### 3. Log All Candidates to run-log.json (LOW)
Currently only the final selected clip is logged per scene. Log all downloaded candidates with their scores, titles, and video IDs. This would make debugging much easier without needing to cross-reference PM2 logs.

### 4. Investigate Duration Shortfall (LOW)
The 25.57s total is 4.43s short of the 30s target. Consider whether the TTS audio durations are being correctly factored into the storyboard timing.
