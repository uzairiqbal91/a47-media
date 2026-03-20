---
title: "feat: Add web search context to enhance-prompt"
type: feat
status: active
date: 2026-03-20
---

# feat: Add Web Search Context to Enhance-Prompt

## Overview

Add a Perplexity Sonar web search pre-pass to the enhance-prompt API. When a user types a topic like "csgo gameplay" or "traditional Japanese tea ceremony", the system searches the web for visual context before enhancing the prompt. A lightweight classifier skips the search for generic prompts like "a sunset" that don't need topic-specific research.

## Proposed Solution

Mirror the existing **vision pre-pass pattern** in `enhance-prompt/route.ts`. Before the main Claude Sonnet 4.5 enhancement call, optionally run a Perplexity Sonar search via the existing `callOpenRouter()` function (just a different model ID). Inject the search result as additional context in the user prompt.

**Flow:**
1. User submits prompt → client sends `enableWebSearch: true` (or auto-detected)
2. **Classifier** (Haiku, <1s): "Does this prompt reference a specific topic that would benefit from web research?" → yes/no
3. **If yes**: Perplexity Sonar search → visual context about the topic (~5-8s)
4. Inject search context into userPrompt → Claude Sonnet 4.5 enhances → condense if needed
5. Return enhanced prompt

## Technical Approach

### 1. Add Perplexity Sonar model constant

**File: `src/lib/ai/openrouter.ts`**

```typescript
export const PERPLEXITY_SONAR_MODEL = 'perplexity/sonar'
```

No new functions needed — `callOpenRouter()` already accepts `options.model`.

### 2. Create topic classifier utility

**File: `src/lib/ai/topic-classifier.ts`**

```typescript
export async function needsWebSearch(prompt: string): Promise<boolean>
```

- Uses Haiku (`anthropic/claude-haiku-4.5`) via `callOpenRouter()` for speed (<1s)
- System prompt: "Does this video prompt reference a specific real-world topic, game, sport, brand, event, person, place, or cultural reference that would benefit from web research for visual details? Respond with only YES or NO."
- Temperature: 0, maxTokens: 5, timeout: 5_000
- Returns `true` if response contains "YES"
- On error: returns `false` (skip search — silent degradation)

**Examples:**
- "csgo gameplay" → YES (specific game)
- "F1 race pit stop" → YES (specific sport)
- "a cat walking on a beach" → NO (generic scene)
- "sunset over mountains" → NO (generic scene)
- "Harajuku street fashion" → YES (specific cultural reference)

### 3. Create web search pre-pass utility

**File: `src/lib/ai/search-topic-context.ts`**

```typescript
export async function searchTopicContext(prompt: string): Promise<string | null>
```

- Calls `callOpenRouter()` with `model: PERPLEXITY_SONAR_MODEL`
- System prompt: "You are a visual research assistant for AI video generation. Given a topic, describe its key visual elements, typical appearance, colors, movements, environments, and distinctive features. Focus on what it LOOKS like, not history or facts. Be concise (3-5 sentences)."
- User prompt: `Describe the visual appearance of: ${prompt.trim()}`
- Options: `temperature: 0.2, maxTokens: 400, timeout: 12_000`
- Returns trimmed result, or `null` on error (silent degradation)

### 4. Modify enhance-prompt route

**File: `src/app/api/ai-videos/enhance-prompt/route.ts`**

Add web search pre-pass **after** the vision pre-pass, **before** building the final userPrompt:

```typescript
import { needsWebSearch } from '@/lib/ai/topic-classifier'
import { searchTopicContext } from '@/lib/ai/search-topic-context'

// ... existing vision pre-pass ...

// Web search pre-pass (mirrors vision pre-pass pattern)
let webSearchContext = ''
const shouldSearch = await needsWebSearch(prompt)
if (shouldSearch) {
  try {
    const context = await searchTopicContext(prompt)
    if (context) {
      webSearchContext = `\nTopic context from research:\n${context}`
    }
  } catch (err) {
    console.error('[Enhance] Web search pre-pass failed, continuing without:', err)
  }
}

// Inject into userPrompt (after imageContext, before user's prompt)
const userPrompt = `${audioContext}\n${durationContext}${imageContext ? '\n' + imageContext : ''}${webSearchContext}\n\nUser's video idea:\n${prompt.trim()}`
```

### 5. Update system prompt guidance

Add to `buildEnhanceSystemPrompt()` after existing rules:

```
11. **Topic Awareness**: When topic context is provided from research, use those specific visual details
    (e.g., specific game maps, character appearances, equipment, environments) to make the prompt
    authentic. Don't use generic descriptions when specific ones are available.
```

### 6. Frontend: Loading state update

**File: `src/components/ai-videos/VideoGeneratorForm.tsx`**

The enhance button already shows a spinner during the API call. Since the total time may increase from ~3s to ~10-12s, update the loading text:

```typescript
// During enhancement, show progressive status
{isEnhancing && <span className="text-xs text-muted-foreground">Researching & enhancing...</span>}
```

No other frontend changes needed — the API contract stays the same (`{ enhancedPrompt }`).

## Acceptance Criteria

- [x] Perplexity Sonar model constant added to `openrouter.ts`
- [x] Topic classifier (`needsWebSearch`) correctly identifies topic-specific vs generic prompts
- [x] Web search pre-pass returns visual context for topic-specific prompts
- [x] Search context injected into enhance-prompt system prompt
- [x] Generic prompts ("a sunset") skip the search step entirely (no extra latency)
- [x] Silent degradation: classifier failure → skip search; search failure → enhance without context
- [x] Total latency under 15s for topic-specific prompts
- [x] Enhancement output uses specific visual details from search (e.g., game-specific maps, weapons, environments)

## Reference Files

| File | Role |
|------|------|
| `src/app/api/ai-videos/enhance-prompt/route.ts` | Main route — add web search pre-pass |
| `src/lib/ai/openrouter.ts` | Add `PERPLEXITY_SONAR_MODEL` constant |
| `src/lib/ai/topic-classifier.ts` | NEW — lightweight topic classifier |
| `src/lib/ai/search-topic-context.ts` | NEW — Perplexity Sonar search utility |
| `src/lib/ai/condense-prompt.ts` | Existing — condensing fallback (no changes) |
| `src/lib/ai/load-seedance-guide.ts` | Existing — prompt guide loader (no changes) |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Update loading text |

## Implementation Checklist

### Phase 1: Search infrastructure
- [x] Add `PERPLEXITY_SONAR_MODEL` constant to `src/lib/ai/openrouter.ts`
- [x] Create `src/lib/ai/topic-classifier.ts` — Haiku-based YES/NO classifier
- [x] Create `src/lib/ai/search-topic-context.ts` — Perplexity Sonar visual context search

### Phase 2: Route integration
- [x] Modify `src/app/api/ai-videos/enhance-prompt/route.ts` — add web search pre-pass after vision pre-pass
- [x] Add topic awareness rule to `buildEnhanceSystemPrompt()`

### Phase 3: Frontend polish
- [x] Update loading text in `VideoGeneratorForm.tsx` for longer enhancement time

### Phase 4: Testing
- [x] Test with topic-specific prompts: "csgo gameplay", "F1 pit stop", "Harajuku fashion"
- [x] Test with generic prompts: "a sunset", "a cat walking" — verify no extra latency
- [x] Test error handling: verify silent degradation when search fails
- [x] Test total latency is under 15s
