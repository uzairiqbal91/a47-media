---
title: "Context-Aware Prompt Enhancement via Web Search"
type: feat
status: brainstormed
date: 2026-03-20
---

# Context-Aware Prompt Enhancement via Web Search

## What We're Building

A web search pre-pass for the enhance-prompt feature. When a user types a topic like "csgo gameplay", "F1 race", or "traditional Japanese tea ceremony", the system searches the web for visual context about that topic before enhancing the prompt. This gives the AI rich, specific details to work with instead of relying solely on its training knowledge.

## Why This Approach

- **Tested result**: Claude Sonnet 4.5 produces "okay but could be better" prompts for specific topics — it gets the gist but misses visual specifics
- **General topic depth**: Not just gaming — any niche topic (sports, culture, architecture, food, fashion) benefits from richer context
- **Quality over speed**: User accepts 10-15s total latency for significantly better output
- **Minimal new infra**: Perplexity Sonar via OpenRouter — same API we already use, just a different model

## Key Decisions

1. **Search API**: Perplexity Sonar via OpenRouter (already integrated, no new API keys)
2. **Latency budget**: Up to 15s total acceptable (currently ~2-3s, search adds ~5-8s)
3. **Scope**: General topic depth for any subject, not just gaming
4. **Approach**: Web search pre-pass → inject context → enhance (Approach A chosen over two-step LLM or prompt-only)

## How It Works

1. User types prompt (e.g., "csgo gameplay")
2. **New step**: Call Perplexity Sonar via OpenRouter with a focused query: "Describe the visual appearance of [topic] — what does it look like, key visual elements, colors, style, movements"
3. Inject the search result as `<topic_context>` into the enhance-prompt system prompt
4. Claude Sonnet 4.5 enhances the prompt with this rich visual context
5. Output: A prompt with specific details (e.g., "CT-side operator in tactical gear, dust-filled corridors of a Middle Eastern map, muzzle flash from an AWP...")

## Alternatives Considered

### B: Two-Step LLM (No Search)
Use a first LLM call to brainstorm visual details, then feed into enhancement. Rejected because Sonnet already has this knowledge — the issue is it doesn't spontaneously use it deeply enough. Adding the same model's knowledge via a second call may not improve much.

### C: System Prompt Improvement Only
Just tell Sonnet to "use your knowledge for specific topics." Rejected because user tested and confirmed current output is "okay but could be better" — the model needs external context, not just better instructions.

## Resolved Questions

1. **Smart skip for generic prompts**: Yes — use a quick LLM check (Haiku-class, <1s) to decide if the topic needs web research. Generic prompts like "a sunset" skip the search step entirely.
2. **Perplexity model**: `perplexity/sonar` — fast, cheap (~$1/M tokens), sufficient for visual context lookups.
3. **Caching**: Not in v1 — premature optimization. Revisit if cost becomes an issue.
