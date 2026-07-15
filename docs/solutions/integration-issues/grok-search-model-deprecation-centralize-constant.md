---
title: Grok search model deprecation 404'd every web-search path (model ID hardcoded in 5 files)
date: 2026-07-15
category: integration-issues
module: src/lib/ai
problem_type: integration_issue
component: tooling
symptoms:
  - "OpenRouter returns 404: \"Grok 4.1 Fast is deprecated. xAI recommends switching to Grok 4.3\""
  - "Agent chat reports \"web search is temporarily down due to a technical configuration issue\""
  - "research_topic and every /api/search/* path fail silently — empty results, no loud error reaches the user"
root_cause: config_error
resolution_type: code_fix
severity: high
related_components:
  - openrouter
  - tavily
tags: [grok, openrouter, model-deprecation, web-search, config-constant, tavily, integration]
---

# Grok search model deprecation 404'd every web-search path (model ID hardcoded in 5 files)

## Problem
xAI deprecated `x-ai/grok-4.1-fast:online`, and OpenRouter began returning a hard **404** for it. That model id was hardcoded — as an identical string literal — in **five separate files**, so the instant the vendor pulled it, *every* live-web-search path in the product broke at once, and it broke **silently**: the agent surfaced only a vague "web search is temporarily down" message, and the `/api/search/*` routes returned empty results instead of an error.

## Symptoms
- OpenRouter error body: `404 — {"error":{"message":"Grok 4.1 Fast is deprecated. xAI recommends switching to Grok 4.3","code":404}}` (seen in Vercel runtime logs on `POST /api/agent/[workspaceId]/chat`).
- The chat agent told the user "the live web search tool is temporarily down due to a technical configuration issue."
- `research_topic` (the agent's web-research tool) and the topic-search wizard produced no sources; the agent fell back to the (empty-for-this-client) library and stalled.

## What Didn't Work
- **Trusting the symptom's framing.** The agent's own words — "technical configuration issue" — pointed at a missing/broken **env var or a bad deploy**. Chasing that (checking `OPENROUTER_API_KEY`, re-checking the deployment) would have found nothing: the key was fine and the deploy was healthy. The failure was a stale model *string*, not configuration.
- **Assuming a stale/"still broken" report meant the fix hadn't landed.** After the fix deployed, a pasted agent message from *before* the deploy made it look unfixed. The database (fresh `user_topic` news rows + a produced content_output) showed the later attempt had actually succeeded. Lesson: verify against live state (runtime logs + DB), not against a chat transcript that may predate the deploy.

## Solution
The real cause was only visible in the provider's error body in the runtime logs. Two moves fixed it (PR #332):

1. **One source of truth for the model id.** Added `GROK_SEARCH_MODEL = 'x-ai/grok-4.3:online'` in `src/lib/ai/openrouter.ts` and re-exported it from the `@/lib/ai` barrel. Every call site now imports the constant instead of repeating the literal:
   - `src/lib/ai/research-topic.ts`
   - `src/app/api/search/process/route.ts`
   - `src/app/api/search/keyword/route.ts`
   - `src/app/api/runs/[id]/discover-articles/route.ts`
   - (plus the doc-comment references in `src/lib/ai/search-prompts.ts`)

2. **Verified the replacement against the live API before deploying.** A direct probe confirmed `x-ai/grok-4.3:online` returns `200` with web search intact, while `x-ai/grok-4.1-fast:online` returns `404`, and `perplexity/sonar` also works (a viable fallback). Do not deploy a guessed model id.

`CLAUDE.md` was updated so its AI-model table and the "Grok search" gotcha point at the constant (`GROK_SEARCH_MODEL`), not a literal, so the next deprecation is a one-line bump rather than a five-file hunt.

## Why This Works
The `:online` suffix is OpenRouter's live-web-search plugin; only the base model (`grok-4.1-fast` → `grok-4.3`) had to change. The duplication was the actual hazard: a value that can be deprecated by a third party at any time was copy-pasted into five files, so there was no single place to change and no way for one edit to protect all paths. Centralizing it makes the blast radius of the *next* deprecation exactly one line.

## Prevention
- **Never hardcode an external model id (or any vendor-owned identifier that can be deprecated) in more than one place.** Put it in a named constant in `src/lib/ai/openrouter.ts` and re-export it from `@/lib/ai`; import the constant everywhere. Grep for a bare model-namespace literal — `x-ai`, `openai`, `perplexity`, `google` — appearing outside `openrouter.ts` as a smell.
- **When an AI/model call fails, read the provider's error body from the runtime logs first** (Vercel `get_runtime_errors` / `get_runtime_logs` filtered to the route). OpenRouter's 404 named the exact cause; the app-level symptom did not. Note the separate house gotcha: OpenRouter sometimes wraps upstream errors (429/502) in an HTTP **200** with `{"error": {...}}` — check `data.error` before `choices` (this deprecation was a genuine 404, but the logging habit is the same).
- **Verify a replacement model against the live API before shipping** — a one-off probe (`curl`/script) that asserts `200` + a usable response, so you never trade one broken model id for another.
- **Consider a dedicated search backend with a fallback** for anything business-critical. Follow-up PR #333 made Tavily the primary web-search backend with Grok as automatic fallback (`webSources = tavilySearch(topic) ?? grokSearch(topic)`), so a single vendor deprecation degrades instead of outaging. An LLM's built-in `:online` plugin is convenient but a single point of failure.

## Related Issues
- `docs/solutions/integration-issues/happyhorse-1-0-video-models-ai-video-integration.md` — the same principle ("never hardcode model ID strings") in the AI-video config-flag area; this doc is its search-model, deprecation-driven sibling.
- PR #331 — introduced `research_topic` (the web-search content path this bug broke).
- PR #333 — Tavily as the primary search backend, Grok fallback (the resilience follow-up).
- Memory: `berita-ks-run-and-stage3` — this bug surfaced during berita ks's first real end-to-end run.
