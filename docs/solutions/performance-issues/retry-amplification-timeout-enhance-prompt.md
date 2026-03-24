---
title: "Retry amplification causes enhance-prompt timeout cascade"
category: performance-issues
severity: P1
date_solved: "2026-03-23"
modules:
  - src/lib/ai/openrouter.ts
  - src/lib/ai/topic-classifier.ts
  - src/lib/ai/search-topic-context.ts
  - src/app/api/ai-videos/enhance-prompt/route.ts
  - src/lib/ai/index.ts
tags:
  - timeout-cascade
  - retry-amplification
  - prompt-injection
  - barrel-export-convention
  - openrouter
  - perplexity-sonar
  - ai-videos
  - maxDuration
related_issues:
  - "PR #138"
  - "API timeout handling (P2 active issue in CLAUDE.md)"
  - "AI module barrel export convention (Feb 2025 refactor, auto memory)"
---

# Retry Amplification Causes enhance-prompt Timeout Cascade

## Problem

PR #138 added a web search pre-pass (Haiku classifier + Perplexity Sonar) to the video prompt enhancement route. A 7-agent code review caught a critical timeout cascade: the new classifier (5s timeout) and search (12s timeout) calls inherited 3 retries with exponential backoff from `callOpenRouterBase`, producing a worst-case execution time of ~216s against a `maxDuration=60` limit. Even without retries, the happy-path worst case was 67s > 60s because all pre-passes ran sequentially.

Secondary issues found in the same review:
- Unsanitized web search results injected into LLM context (prompt injection vector)
- New AI modules missing from barrel export at `src/lib/ai/index.ts` (auto memory: this convention was established during the Feb 2025 AI module refactor)
- Full error objects logged to console, potentially leaking API keys or request metadata
- Redundant `as string` type casts and duplicate imports

## Investigation Steps

1. Performance Oracle agent calculated total worst-case timeout budget: Haiku (18s with retries) + Sonar (39s) + Vision (33s) + Enhance (78s) + Condense (48s) = **216s** — 3.6x the 60s maxDuration.
2. Architecture Strategist confirmed vision pre-pass and classifier have no data dependency — can run in parallel.
3. Security Sentinel identified indirect prompt injection risk: attacker publishes adversarial page → user prompts about topic → Sonar summarizes → adversarial content flows into enhance LLM.
4. Learnings Researcher found past P1 for missing `maxDuration` on video routes causing production 504s (`docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md`).

## Root Cause

`callOpenRouterBase` had a hardcoded `MAX_RETRIES = 3` with no caller override. The classifier and search calls were **best-effort pre-passes** designed to degrade gracefully on failure, but they inherited the full retry behavior intended for critical content generation calls. Additionally, independent pre-passes (vision + web search) ran sequentially, wasting wall-clock time.

## Solution

### Fix 1: Add `maxRetries` parameter to callOpenRouter (backward-compatible)

```typescript
// openrouter.ts
async function callOpenRouterBase(
  payload: object,
  timeout: number,
  label: string,
  maxRetries: number = MAX_RETRIES  // default 3 for backward compat
): Promise<string> {
  for (let attempt = 0; attempt < maxRetries; attempt++) { ... }
}

export async function callOpenRouter(
  systemPrompt: string,
  userPrompt: string,
  options: { ..., maxRetries?: number } = {}
): Promise<string> {
  const { ..., maxRetries } = options
  return callOpenRouterBase(payload, timeout, 'API', maxRetries)
}
```

### Fix 2: Use `maxRetries: 1` for best-effort calls

```typescript
// topic-classifier.ts
await callOpenRouter(CLASSIFIER_SYSTEM_PROMPT, prompt.trim(), {
  model: HAIKU_MODEL, temperature: 0, maxTokens: 5, timeout: 5_000,
  maxRetries: 1,  // fail fast — best-effort pre-pass
})

// search-topic-context.ts
await callOpenRouter(SEARCH_SYSTEM_PROMPT, `...${prompt.trim()}`, {
  model: PERPLEXITY_SONAR_MODEL, temperature: 0.2, maxTokens: 400, timeout: 12_000,
  maxRetries: 1,  // fail fast — best-effort pre-pass
})
```

### Fix 3: Parallelize independent pre-passes with `Promise.all`

```typescript
// route.ts
const [imageContext, webSearchContext] = await Promise.all([
  (async () => { /* vision pre-pass */ })(),
  (async () => {
    const shouldSearch = await needsWebSearch(prompt)
    if (!shouldSearch) return ''
    const context = await searchTopicContext(prompt)
    if (!context) return ''
    return `\n<research_context>\n${context}\n</research_context>\n...`
  })(),
])
```

### Fix 4: XML boundary tags for prompt injection defense

```typescript
// Before (vulnerable):
webSearchContext = `\nTopic context from research:\n${context}\n...`
// After (defense-in-depth):
webSearchContext = `\n<research_context>\n${context}\n</research_context>\n...`
```

### Fix 5: Sanitized error logging

```typescript
// Before: console.error('[TopicClassifier] Failed:', err)
// After:
console.error('[TopicClassifier] Failed:', err instanceof Error ? err.message : 'Unknown error')
```

### Fix 6: Barrel exports and TypeScript cleanup

Added `needsWebSearch`, `searchTopicContext`, `HAIKU_MODEL`, `PERPLEXITY_SONAR_MODEL` to `src/lib/ai/index.ts`. Merged duplicate imports. Removed redundant `as string` casts.

## Timeout Budget: Before vs After

| Phase | Before (worst case) | After (worst case) |
|---|---|---|
| Vision pre-pass | 10s (sequential) | 10s (parallel) |
| Web search pre-pass | 57s (retries + sequential) | 17s (no retries, parallel with vision) |
| Combined pre-passes | 67s | 17s |
| Enhance call | 25s | 25s |
| Condense call (conditional) | 15s | 15s |
| **Total** | **107-216s** (exceeds maxDuration=60) | **42-57s** (within maxDuration=60) |

## Prevention Strategies

### 1. Categorize AI calls by criticality
Establish two tiers: **Critical** (content generation, storyboard — retries warranted) and **Best-effort** (pre-passes, enrichment, classification — no retries, fail fast). Any new `callOpenRouter()` invocation must document its tier and retry rationale.

### 2. Budget-check sequential AI calls
When chaining N AI calls in a route, add a timing budget comment at the top:
```
// Timing budget: maxDuration = 60s
// - classifier: ~5s (no retry)     | parallel
// - search: ~12s (no retry)        | with vision
// - vision: ~10s (no retry)        |
// - enhance: ~25s (3 retries)
// - condense: ~15s (conditional)
// Total worst case: ~57s — within budget
```

### 3. Wrap all external data in XML boundary tags
When injecting external/untrusted data into LLM prompts, always use `<research_context>` or similar XML tags. The system prompt should instruct the model to treat tagged content as data, not instructions.

### 4. Automate barrel export checks
Any PR adding a file to `src/lib/ai/` must include a corresponding update to `index.ts`. Consider a CI check that verifies all exported modules are re-exported from the barrel.

### 5. Sanitize error logging
Never log full error objects in catch blocks — use `err instanceof Error ? err.message : 'Unknown error'`. OpenRouter errors may contain request metadata or partial API keys.

## Related Documentation

- `docs/solutions/integration-issues/enhance-prompt-over-enhancement-and-vision-context.md` — Prior pipeline documentation (may need update for new web search stage)
- `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md` — Previous P1 for maxDuration on video routes
- `docs/solutions/integration-issues/byteplus-omnihuman-429-concurrency-limit-timeout.md` — Related timeout/retry patterns for external API calls
- `docs/solutions/integration-issues/openrouter-model-format-mismatch.md` — OpenRouter model ID conventions

## Key Takeaway

When adding AI calls to an existing pipeline, always check: (1) what retry behavior the shared infrastructure will impose, (2) whether total worst-case timeout fits within `maxDuration`, and (3) whether the new calls can run in parallel with existing ones. Best-effort pre-passes should explicitly opt out of retries.
