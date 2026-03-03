---
title: "Clip Scorer Ignores Candidate Titles — Generic Stock Footage Outscores Topically-Relevant News Clips"
category: logic-errors
tags:
  - clip-scoring
  - b-roll
  - vision-ai
  - claude-haiku
  - title-matching
  - keyword-extraction
  - youtube
  - pexels
  - video-pipeline
  - relevance-ranking
module: "worker/pipeline/clip-scorer.ts, worker/pipeline/clip-acquirer.ts"
symptom: "Topically-relevant YouTube clips found by search lose to generic Pexels stock footage during scoring because scorer only evaluates thumbnails visually"
root_cause: "scoreClips() received thumbnails and visual brief but not candidate titles — the ClipCandidate.clipTitle field was never forwarded to the scorer, making scoring 100% vision-based with zero title/topical relevance consideration"
date: 2026-03-01
severity: medium
---

# Clip Scorer Ignores Candidate Titles — Generic Stock Footage Outscores Topically-Relevant News Clips

## Symptom

The B-roll clip acquisition pipeline successfully found topically-relevant YouTube clips via search, but the scorer consistently selected generic Pexels stock footage over them. The scorer had no mechanism to prefer clips whose titles matched article entities (names, locations, case details).

**Observed example**: Article about "Tony Devenport sentenced for murder of Stephanie Blundell in Chester". YouTube clip `nhBJ_TAu6R8` titled "Chester man sentenced for the murder of Stephanie Blundell" was found as a candidate but lost to generic courtroom Pexels footage.

## Root Cause

The B-roll clip scorer (`worker/pipeline/clip-scorer.ts`) scored candidate clips using Claude Haiku vision on thumbnail images only. The `ClipCandidate` interface had a `clipTitle: string | null` field populated by the acquisition pipeline, but this field was never forwarded to `scoreClips()`. As a result, topically-exact YouTube clips (whose titles directly matched the article subject) lost to generic Pexels stock footage that happened to look more "relevant" visually.

The `scoreClips()` signature accepted `thumbnailPaths`, `sceneDialogue`, `usedCategories`, `usedClipIds`, `candidateIds`, and `visualBrief` — but no title data. Titles were used only for logging.

The scoring pipeline at time of investigation:

1. Haiku vision scores thumbnails (0.0-1.0) based on visual match to scene
2. Dedup penalty: -0.15 if clip used in a previous scene
3. Continuity penalty: -0.10 if same visual category as last clip
4. Forbidden subjects floor: cap at 0.1
5. Sort by score, select highest — **no title relevance at any step**

## Investigation

1. Created run analysis (`docs/run-analysis-9553d1e1-v2.md`) comparing pre-fix and post-fix B-roll quality across scenes.
2. Confirmed that visual orchestrator fixes (YouTube-friendly queries + hybrid query merge) successfully found topically-relevant clips — the acquisition pipeline was working correctly.
3. Read `clip-scorer.ts` (253 lines) — confirmed `scoreClips()` has no title parameter anywhere in its signature or body.
4. Read `clip-acquirer.ts` scoring section — confirmed `ClipCandidate.clipTitle` exists and is populated but is passed only to the logger, never to `scoreClips()`.
5. Identified the exact gap: titles were available in `acquireSceneClips()` at the point of candidate construction but were not forwarded into the scoring call.

## Solution

Three changes across two files. Dual approach: both prompt-based (Haiku sees titles) AND heuristic (keyword extraction bonus).

### Change 1: `clip-scorer.ts` — Add titles to vision prompt

Added `candidateTitles?: (string | null)[]` as an optional final parameter to `scoreClips()`. Each thumbnail label in the vision request now includes the clip title:

```typescript
// Before
imageContent.push({ type: 'text', text: `Clip ${i + 1}:` });

// After
const titleLabel = candidateTitles?.[i] ? ` (title: "${candidateTitles[i]}")` : '';
imageContent.push({ type: 'text', text: `Clip ${i + 1}${titleLabel}:` });
```

Updated system prompt:

```
Before: 'You score B-roll video clips for visual relevance. Return JSON only.'
After:  'You score B-roll video clips for relevance to the scene topic. Consider both visual content and clip titles. Return JSON only.'
```

Updated scoring instruction:

```
Before: Score these N clip thumbnails for how well they visually match this scene
After:  Score these N clip thumbnails for how well they match this scene.
        Clips with titles directly about the topic should score higher than generic stock footage
```

### Change 2: `clip-scorer.ts` — Post-scoring keyword bonus

Added `extractKeywords()` helper that lowercases input, splits on non-alphanumeric characters, and filters words under 3 characters plus a stop-word list (`the`, `and`, `video`, `footage`, `stock`, etc.), returning a `Set<string>` of meaningful terms.

Added title-match bonus logic applied after Haiku scores are built but before the forbidden subjects floor:

```typescript
if (candidateTitles && candidateTitles.some(Boolean)) {
  const contextText =
    sceneDialogue + ' ' +
    (visualBrief?.primary_concept || '') + ' ' +
    (visualBrief?.narrative_moment || '');
  const keywords = extractKeywords(contextText);

  for (const clipScore of scores) {
    const title = candidateTitles[clipScore.index];
    if (!title) continue;
    const titleWords = extractKeywords(title);
    let matchCount = 0;
    for (const tw of titleWords) {
      if (keywords.has(tw)) matchCount++;
    }
    if (matchCount > 0) {
      const bonus = matchCount >= 2 ? 0.15 : 0.10;
      clipScore.score = Math.min(1, clipScore.score + bonus);
    }
  }
}
```

Bonus values: **+0.10** for 1 keyword match, **+0.15** for 2+ matches. Applied before the forbidden subjects floor so forbidden clips are still capped at 0.1 regardless of title match.

### Change 3: `clip-acquirer.ts` — Pass titles into scorer

```typescript
// Before
const result = await scoreClips(
  thumbPaths, sceneDialogue,
  [...usedCategories, ...newCategories],
  usedClipIds, candidateClipIds, visualBrief
);

// After
const candidateTitles = scoringCandidates.map(c => c.clipTitle);
const result = await scoreClips(
  thumbPaths, sceneDialogue,
  [...usedCategories, ...newCategories],
  usedClipIds, candidateClipIds, visualBrief,
  candidateTitles
);
```

## Verification

- TypeScript build completed on VPS with no errors after both file changes.
- PM2 restart confirmed worker online and accepting jobs.
- Deployed 2026-03-01.

## Key Design Decisions

1. **Dual approach**: Both prompt-based (Haiku sees titles) AND heuristic (keyword extraction bonus) — neither alone is sufficient. The LLM layer has high semantic understanding but inconsistent execution; the heuristic layer is deterministic and auditable but brittle to edge cases.
2. **Modest bonuses**: +0.10 for 1 keyword, +0.15 for 2+ — enough to tip close races (typical visual score spread is 0.05-0.20), not enough to override truly terrible visual matches.
3. **Forbidden subjects floor preserved**: Title bonus applied BEFORE forbidden subjects floor, so forbidden clips still get capped at 0.1 regardless of title relevance.
4. **Stop word filtering**: Common words (the, and, video, footage, stock, news, signs, tips) filtered to prevent false matches.
5. **Graceful degradation**: If no titles available (T2I clips have null titles, Pexels clips may have no title), bonus is simply skipped — zero API calls, zero extra cost.

## Prevention Strategies

### Enumerate All Available Signals at Design Time

Before writing any scorer, explicitly list every signal available in the input data and document why each is or is not used. Deliberately excluding a signal should require a written justification — not an implicit omission. This makes "metadata blindness" a conscious choice rather than an oversight.

### Separate Data Ingestion From Scoring

Keep a strict boundary between the layer that fetches candidates and the layer that scores them. When ingestion and scoring are interleaved, metadata fields that are not immediately needed for the primary scoring logic tend to get dropped early. If `AcquiredClip` objects carry their full metadata through the pipeline, all fields are available when scoring needs evolve.

### Log Score Components, Not Just Final Scores

From the first deployment, log the breakdown of every score: visual score, title bonus applied, forbidden subjects cap applied, final score. Without component logging, a bug like "title is always ignored" is invisible — you only see a final score that looks plausible.

### Test Scorers Against Adversarial Fixture Pairs

Write fixtures that expose known failure modes before the system is deployed. A fixture pair like (generic B-roll, news clip titled with matching keywords) scored against a matching article would have exposed this gap immediately.

## Monitoring

- **Per-run log**: The `Title-match bonus applied` log line includes `clipIndex`, `matchCount`, `bonus`, and `title` — visible in PM2 logs.
- **Bonus fire rate**: Track what percentage of scored clips receive a title bonus across runs. Alert if < 5% (keyword extraction broken) or > 80% (stop words too permissive).
- **Score distribution**: Watch for clustering between 0.70-0.85 (score inflation where bonuses lose differentiating power).
- **Source distribution**: Track YouTube vs Pexels vs T2I win rate per run — if title bonus is too aggressive, YouTube clips will win disproportionately.

## Related Documentation

| Path | Relationship |
|------|-------------|
| `docs/solutions/integration-issues/b-roll-clip-selection-quality-framework.md` | Parent system — scoring architecture, penalty model, multi-candidate flow this bonus extends |
| `docs/solutions/code-review/clip-acquirer-multi-agent-review.md` | Known todos (dead code, category assertion, double encode) — the new feature should not worsen open P2 issues |
| `docs/solutions/integration-issues/yt-dlp-native-search-youtube-proxy-migration.md` | Where `videoTitle` and `query` fields were added to `AcquiredClip` — the data the bonus depends on |
| `docs/solutions/integration-issues/clip-acquisition-youtube-bot-pexels-schema-fixes.md` | Fallback chain and Pexels null-title behavior — bonus degrades gracefully for non-YouTube sources |
| `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md` | Ongoing pipeline constraint — new changes must not remove explicit trim steps |
| `docs/solutions/architecture-decisions/broll-horizontal-clips-blur-background-segments.md` | Most recent structural change to `clip-acquirer.ts` — verify call sites after this refactor |
| `docs/run-analysis-9553d1e1-v2.md` | Post-fix run analysis that identified this issue — shows Chester sentencing clip found but not selected |
