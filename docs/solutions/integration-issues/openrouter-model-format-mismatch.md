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
| Grok (search) | `x-ai/grok-4.1-fast:online` | N/A |

**Key difference**: OpenRouter uses `Major.Minor` versioning (dots, no date). Anthropic native uses full date stamps with dashes.

## Prevention

- **This project uses OpenRouter for all AI calls** — always use OpenRouter model ID format
- **Check existing patterns**: The shared `callOpenRouter()` in `/src/lib/ai/openrouter.ts` already uses the correct format (`anthropic/claude-sonnet-4.5`)
- **Never copy model IDs from Anthropic docs** — they use the native format which won't work with OpenRouter
- **Verify on OpenRouter**: Check model pages at `https://openrouter.ai/[provider]/[model]` for the correct ID

## Key Rule

**All OpenRouter model IDs use dot-separated versions without date suffixes: `anthropic/claude-haiku-4.5`, not `anthropic/claude-haiku-4-5-20251001`.**

## Related Documentation

- [Help chatbot reliability plan](../../plans/2026-02-23-fix-help-chatbot-reliability-and-ux-plan.md)
- [Atomic credit system](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) — documents chatbot API route patterns
- [Next.js dynamic import fix](../build-errors/next-dynamic-ssr-false-server-component.md) — related FAQChatWidget deployment issue
