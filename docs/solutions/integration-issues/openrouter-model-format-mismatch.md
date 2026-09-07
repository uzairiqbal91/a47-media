---
title: FAQ Chatbot Returns 502 Bad Gateway Due to Incorrect OpenRouter Model ID
date: 2026-02-23
category: integration-issues
severity: high
module:
  - Help System
  - AI Integration
  - OpenRouter
tags:
  - openrouter
  - model-id-format
  - api-error
  - faq-chatbot
  - 502-bad-gateway
symptoms:
  - POST /api/help/chat returns 502 Bad Gateway
  - FAQ chatbot shows "Sorry, something went wrong. Please try again."
  - Browser console shows failed help/chat request
root_cause: OpenRouter model ID used Anthropic native format (anthropic/claude-haiku-4-5-20251001) instead of OpenRouter format (anthropic/claude-haiku-4.5)
resolution: Updated model constant from anthropic/claude-haiku-4-5-20251001 to anthropic/claude-haiku-4.5
files_changed:
  - /src/app/api/help/chat/route.ts
---

# FAQ Chatbot Returns 502 Bad Gateway Due to Incorrect OpenRouter Model ID

> ⚠ **The incident is historical; the rule below is not.** The FAQ chatbot this bug hit has been
> retired — `src/app/api/help/chat/route.ts`, `src/lib/ai/help-prompts.ts` and `FAQChatWidget.tsx`
> are all gone, and their absence is asserted by
> `src/lib/help/__tests__/help-assistant-retirement.test.ts`. `CHATBOT_MODEL` has no readers left in
> `src/`. This doc is kept for the **Key Rule** and the format table, which six other solutions docs
> and `src/lib/ai/text-models.ts` still depend on.

## Symptoms

- FAQ chatbot returns 502 Bad Gateway error when users submit questions
- Console shows: `POST http://localhost:3000/api/help/chat 502 (Bad Gateway)`
- Chat input accepts questions but fails at API call
- Error occurs consistently on all queries — not transient

## Investigation

1. **Environment verification**: Confirmed `OPENROUTER_API_KEY` exists in `.env.local` (75 characters, valid)
2. **Code review**: Checked model ID in `/src/app/api/help/chat/route.ts` — found `anthropic/claude-haiku-4-5-20251001`
3. **API documentation research**: Searched OpenRouter documentation for correct Claude Haiku 4.5 model identifier
4. **Format comparison**: Identified mismatch between Anthropic native API format and OpenRouter format

## Root Cause

The API route was using the Anthropic native API model ID format: `anthropic/claude-haiku-4-5-20251001` (with date suffix and dashes). OpenRouter simplifies model IDs and does not recognize the date-suffixed format. OpenRouter expects `anthropic/claude-haiku-4.5` (no date suffix, dots instead of dashes in version).

This mismatch caused OpenRouter to reject the model ID as invalid, returning an error that our route caught and surfaced as a 502 Bad Gateway.

## Solution

**File**: `/src/app/api/help/chat/route.ts`

One-line change — update the model ID constant to use OpenRouter's expected format:

```typescript
// Before (Anthropic native format - WRONG for OpenRouter)
const CHATBOT_MODEL = 'anthropic/claude-haiku-4-5-20251001'

// After (OpenRouter format - CORRECT)
const CHATBOT_MODEL = 'anthropic/claude-haiku-4.5'
```

## Model ID Format Reference

| Model | OpenRouter Format | Anthropic Native Format |
|-------|-------------------|------------------------|
| Haiku 4.5 | `anthropic/claude-haiku-4.5` | `claude-haiku-4-5-20251001` |
| Sonnet 4.5 | `anthropic/claude-sonnet-4.5` | `claude-sonnet-4-5-20250514` |
| Grok (search) | `x-ai/grok-4.3:online` | N/A |

**Key difference**: OpenRouter uses `Major.Minor` versioning (dots, no date). Anthropic native uses full date stamps with dashes.

⚠ **Do not re-pin a literal from this table.** The Grok row read `x-ai/grok-4.1-fast:online` until xAI deprecated that model and OpenRouter began 404ing it — see `grok-search-model-deprecation-centralize-constant.md`. The live value is `GROK_SEARCH_MODEL` at `src/lib/ai/openrouter.ts:69`. This table teaches the *format*; the constants own the *values*.

## Prevention

- **This project uses OpenRouter for all AI calls** — always use OpenRouter model ID format
- **Check existing patterns**: The shared `callOpenRouter()` in `/src/lib/ai/openrouter.ts` already uses the correct format (`anthropic/claude-sonnet-4.5`)
- **Never copy model IDs from Anthropic docs** — they use the native format which won't work with OpenRouter
- **Verify on OpenRouter**: Check model pages at `https://openrouter.ai/[provider]/[model]` for the correct ID
- **Two docs in this tree still showed the violating form.** `b-roll-clip-selection-quality-framework.md` has been corrected; `docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md` still carries `model: 'anthropic/claude-haiku-4-5-20251001'` in a copyable fetch body. Neither snippet is runnable against this repo, but both read as examples. Correct it if you are in that file.

## Key Rule

**All OpenRouter model IDs use dot-separated versions without date suffixes: `anthropic/claude-haiku-4.5`, not `anthropic/claude-haiku-4-5-20251001`.**

Any new constant in `src/lib/ai/text-models.ts` or `src/lib/ai/openrouter.ts` must obey this, and a replacement id should be verified as routable against the live OpenRouter model list before shipping — an unroutable id fails the call, and a gate that fails closed reads as a catastrophic misconfiguration rather than as a typo.

## Related Documentation

- `docs/solutions/integration-issues/grok-search-model-deprecation-centralize-constant.md` — where a *shared* model id lives, so one deprecation is a one-line change
- `docs/solutions/conventions/a-model-swap-must-be-named-by-the-job-not-made-at-a-shared-site.md` — where a *per-job* model choice lives, and why that is a different question
- [Atomic credit system](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) — documents chatbot API route patterns
- [Next.js dynamic import fix](../build-errors/next-dynamic-ssr-false-server-component.md) — related FAQChatWidget deployment issue
