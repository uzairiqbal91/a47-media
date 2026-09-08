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

1. **One source of truth for the model id.** Added `GROK_SEARCH_MODEL = 'x-ai/grok-4.3:online'` in `src/lib/ai/openrouter.ts` (now line 69) and re-exported it from the `@/lib/ai` barrel (`src/lib/ai/index.ts:88`). Every call site imports the constant instead of repeating the literal. The sites at PR #332 were:
   - `src/lib/ai/research-topic.ts` — still live (`:549`, the Grok fallback behind Tavily)
   - `src/app/api/search/process/route.ts` — since deleted (`ecdc2bc3`)
   - `src/app/api/search/keyword/route.ts` — since deleted (`ecdc2bc3`)
   - `src/app/api/runs/[id]/discover-articles/route.ts` — since deleted (`a64411da`)
   - (plus the doc-comment references in `src/lib/ai/search-prompts.ts:11,39,87,132`)

   The centralisation kept paying after those deletions: `src/lib/agent/scan-trending.ts:523` (ENG-482, shipped later) reads the same constant and inherited the fix without knowing this incident happened. `callOpenRouterLiveSearch` at `src/lib/ai/openrouter.ts:630` also defaults to it.

2. **Verified the replacement against the live API before deploying.** A direct probe confirmed `x-ai/grok-4.3:online` returns `200` with web search intact, while `x-ai/grok-4.1-fast:online` returns `404`, and `perplexity/sonar` also works (a viable fallback). Do not deploy a guessed model id.

`CLAUDE.md` was updated at the time so its AI-model table and the "Grok search" gotcha pointed at the constant rather than a literal. ⚠ That table no longer exists — `CLAUDE.md` has since been reduced to an `@AGENTS.md` import, and no root instruction file mentions Grok or `GROK_SEARCH_MODEL`. The only surviving carrier of this rule is the comment at `src/lib/ai/openrouter.ts:66-68`, directly above the constant.

## Why This Works
The `:online` suffix is OpenRouter's live-web-search plugin; only the base model (`grok-4.1-fast` → `grok-4.3`) had to change. The duplication was the actual hazard: a value that can be deprecated by a third party at any time was copy-pasted into five files, so there was no single place to change and no way for one edit to protect all paths. Centralizing it makes the blast radius of the *next* deprecation exactly one line.

## Prevention
- **Never let the same external model id string appear in more than one place.** This rule is about the *identifier*, not about which model a job should run — it was written before the second question existed, and needs scoping two ways:
  - **A vendor-owned id shared by several jobs** — a search backend, a vision model, a video model — gets one named constant in `src/lib/ai/openrouter.ts`, re-exported from `@/lib/ai`, imported everywhere. That is what `GROK_SEARCH_MODEL` is, and it is why a path added two releases later inherited this fix for free.
  - **A model chosen for one measured job** goes in `src/lib/ai/text-models.ts` with the measurement that chose it, wired at that one call site — never into a shared constant. Followed without this split, the rule above is exactly what gave `HAIKU_MODEL` seven readers across four unrelated jobs, so a swap measured on three would have moved all seven. See `docs/solutions/conventions/a-model-swap-must-be-named-by-the-job-not-made-at-a-shared-site.md`.
  - ⚠ **The old smell grep no longer works.** A search for a bare model-namespace literal outside `openrouter.ts` now returns 21 deliberate per-job pins. A hit is not a defect; check whether the *same string* appears twice. One duplication is deliberate and documented: `src/lib/content/claim-check-config.ts:592-596` repeats `HAIKU_MODEL`'s literal on purpose, because importing the symbol there breaks every suite that partial-mocks `@/lib/ai/openrouter` — as zero collected tests, not a red assertion.
- **When an AI/model call fails, read the provider's error body from the runtime logs first** (Vercel `get_runtime_errors` / `get_runtime_logs` filtered to the route). OpenRouter's 404 named the exact cause; the app-level symptom did not. Note the separate house gotcha: OpenRouter sometimes wraps upstream errors (429/502) in an HTTP **200** with `{"error": {...}}` — check `data.error` before `choices` (this deprecation was a genuine 404, but the logging habit is the same).
- **Verify a replacement model against the live API before shipping** — a one-off probe (`curl`/script) that asserts `200` + a usable response, so you never trade one broken model id for another.
- **Consider a dedicated search backend with a fallback** for anything business-critical. Follow-up PR #333 made Tavily the primary web-search backend with Grok as automatic fallback (`webSources = tavilySearch(topic) ?? grokSearch(topic)`), so a single vendor deprecation degrades instead of outaging. An LLM's built-in `:online` plugin is convenient but a single point of failure.

## Related Issues
- `docs/solutions/conventions/a-model-swap-must-be-named-by-the-job-not-made-at-a-shared-site.md` — the inverse failure, and the scope this doc's prevention rule needs. Centralize the *identifier* here; scope the *choice* to the job there.
- `docs/solutions/integration-issues/openrouter-model-format-mismatch.md` — the id **format** any replacement must obey (dot-versioned, no date suffix).
- `docs/solutions/integration-issues/happyhorse-1-0-video-models-ai-video-integration.md` — the same principle ("never hardcode model ID strings") in the AI-video config-flag area; this doc is its search-model, deprecation-driven sibling.
- PR #331 — introduced `research_topic` (the web-search content path this bug broke).
- PR #333 — Tavily as the primary search backend, Grok fallback (the resilience follow-up).
- Memory: `berita-ks-run-and-stage3` — this bug surfaced during berita ks's first real end-to-end run.
