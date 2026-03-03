# Debug: Carousel Slide 6 Text Truncation

**Run ID:** `d4c00a72-0eba-4384-a875-bfdcb6d3bf0f`
**Content Output ID:** `5ef72fdd-7792-4b0b-a930-fee00196f1e1`
**Template:** `instagram_post_9` | **Format:** `carousel_7` | **Slide:** 6 of 7
**Date:** 2026-03-02

## The Problem

Rendered slide shows:
> "Airspace closed because it was the battlefield. Ground infrastructure stayed operational because it was never the."

Should be:
> "Airspace closed because it was the battlefield. Ground infrastructure stayed operational because it was never the **target**."

---

## Pipeline Trace

### 1. Database (Supabase) — Text is COMPLETE ✅

Both `carousel_structure` and `carousel_copy` in `content_outputs` contain the full text with "target":

```
subtitle: "Airspace closed because it was the battlefield. Ground infrastructure stayed operational because it was never the target."
```

- 121 characters / 17 words

**Verdict:** Not truncated in DB. Text stored correctly.

---

### 2. AI Generation — Text EXCEEDS template limits ⚠️ (Bug #1)

Template `instagram_post_9` subtitle limits:

| Constraint | Limit | Actual | Over? |
|-----------|-------|--------|-------|
| max_characters | 94 | 121 | +27 chars ❌ |
| max_words | 13 | 17 | +4 words ❌ |

The AI (Claude Sonnet 4.5 via OpenRouter) ignored the limits despite the prompt explicitly saying "Character limits take priority over word counts."

**No server-side enforcement exists** — the content route stores AI output as-is with zero validation.

**Files:**
- `src/app/api/runs/[id]/content/route.ts` (~line 523) — no validation after AI response
- `src/lib/ai/carousel-prompts.ts` (lines 112-225) — GENERATE_CAROUSEL_COPY prompt

---

### 3. Content Route — No validation, passes through ✅ (but should catch it)

`src/app/api/runs/[id]/content/route.ts` stores `carouselCopy` directly to DB:

```typescript
const carouselCopy = parseAIResponse(copyResponse)
// ... inserted directly, no limit check
```

**Verdict:** No truncation here. But this is where server-side validation SHOULD live.

---

### 4. Webhook Trigger — Just passes runId ✅

`src/lib/webhooks/n8n.ts` sends a fire-and-forget payload with `runId` to n8n. No text processing.

**Verdict:** Clean passthrough, not the source.

---

### 5. n8n Workflow — TRUNCATION HAPPENS HERE ❌ (Bug #2)

The n8n workflow (external, at `n8n.srv1078519.hstgr.cloud`) reads from Supabase, then applies text processing before passing to ComfyUI.

**Proof from PNG metadata** — the ComfyUI prompt embedded in the rendered image shows:

```json
{
  "class_type": "FigmaTextWrapper",
  "inputs": {
    "text": "Airspace closed because it was the battlefield. Ground infrastructure stayed operational because it was never the."
  }
}
```

The word "target" was stripped but the period was preserved → **"was never the."** — grammatically incomplete.

The truncation went from 121 → 114 chars (removed 7 chars = "target"). This doesn't match a clean 94-char trim OR a clean 13-word trim (result has 16 words). Suggests n8n has a custom/buggy truncation heuristic.

**Verdict:** n8n strips words from the end but keeps the period, producing broken sentences.

---

### 6. ComfyUI Rendering — Renders faithfully ✅

`FigmaTextWrapper` renders the text it receives at `max_width: 796` with dynamic height (no max_height). The visible text box has room for "target." — ComfyUI is not the bottleneck.

---

## Root Cause Summary

```
AI generates 121 chars / 17 words (exceeds 94 chars / 13 words limit)
        ↓
Content route stores to DB with no validation
        ↓
n8n reads full text from Supabase
        ↓
n8n detects over-limit text → strips "target" from end → keeps period
        ↓
ComfyUI renders "...was never the." — truncated and nonsensical
```

**Two bugs working together:**

| Bug | Where | What |
|-----|-------|------|
| **#1 (Primary)** | AI generation + no server-side validation | AI ignores max_characters/max_words; no enforcement in content route |
| **#2 (Secondary)** | n8n workflow | Naive word-stripping truncation produces grammatically broken text |

---

## Recommended Fixes

### Fix 1: Server-side validation in content route (highest impact)

Add post-AI validation in `src/app/api/runs/[id]/content/route.ts` after parsing AI response:

```typescript
// After parsing carouselCopy
for (const slide of carouselCopy.slides) {
  const limits = templateLimitsLookup[slide.template_id];
  if (!limits) continue;

  for (const [field, value] of Object.entries(slide)) {
    const fieldLimit = limits[field];
    if (!fieldLimit?.max_characters || typeof value !== 'string') continue;

    if (value.length > fieldLimit.max_characters) {
      // Option A: Re-prompt AI for just this field
      // Option B: Smart truncation at sentence boundary
      // Option C: Log warning + continue (at minimum)
    }
  }
}
```

### Fix 2: Fix n8n truncation logic

Either:
- **(a) Remove n8n truncation entirely** — ComfyUI handles wrapping natively
- **(b) Improve truncation** — find last complete sentence within limit, don't just strip words

### Fix 3: Review template limits

`instagram_post_9` subtitle limit of 94 chars may be too restrictive. The rendered image shows 5 lines of text fitting comfortably. The old n8n prompt (in `docs/archive/technical/carousel-gen.md`) had 10-20 words with no character cap.

---

## Key Files

| File | Role |
|------|------|
| `src/app/api/runs/[id]/content/route.ts` | Content generation — needs validation |
| `src/lib/ai/carousel-prompts.ts` | AI prompt with limit instructions |
| `src/lib/templates/formatTemplatesForPrompt.ts` | Formats template limits for AI |
| `src/lib/webhooks/n8n.ts` | Webhook trigger (passthrough) |
| `src/app/api/webhook/n8n-images/route.ts` | n8n proxy (passthrough) |
| `docs/archive/technical/carousel-gen.md` | Old n8n prompt (different limits) |
| n8n workflow (external) | Where truncation actually happens |
