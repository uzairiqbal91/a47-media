---
title: "PR #96 Social Media Analysis — SSRF, Memory Exhaustion, DB Blob, and 6 Other Findings"
date: "2026-03-10"
status: resolved
severity: p1
category: code-review
modules:
  - src/lib/rag/extractors.ts
  - src/app/api/rag/process/route.ts
  - src/components/rag/DocumentAnalysisView.tsx
  - src/types/brand-rag.ts
  - src/lib/ai/index.ts
symptoms:
  - "OG image URLs from Instagram/Facebook fetched without SSRF validation"
  - "Image downloads via arrayBuffer() with no size limit — memory exhaustion"
  - "Base64 image blob persisted to database metadata column"
  - "Function named extractSocialViaGrok but using Gemini Flash model"
  - "Raw fetch() to OpenRouter instead of shared callOpenRouter() client"
  - "checkSocialMediaBlocklist() was a no-op despite TikTok being unsupported"
  - "as any cast for SocialPostVisualAnalysis instead of proper union type"
  - "Social media handles passed unsanitized into AI prompts"
  - "if/else chain for synthesis routing instead of lookup table"
root_cause_type: insufficient-input-validation
tags:
  - ssrf
  - memory-exhaustion
  - data-leak
  - naming-mismatch
  - shared-client-bypass
  - dead-code
  - type-safety
  - prompt-injection
  - code-simplification
  - social-media
  - rag
related_prs:
  - 96
  - 95
  - 92
  - 48
  - 55
---

# PR #96: Social Media Analysis — Multi-Category Security & Quality Review

## Summary

PR #96 added Instagram and Facebook social media extraction (posts + profiles) to the RAG brand knowledge pipeline. A multi-agent code review identified **9 findings** (3 P1, 5 P2, 1 P3) spanning security, code quality, and type safety. All were fixed before merge.

## P1 Security Findings

### 1. SSRF via Unvalidated OG Image URLs

**Problem:** `extractInstagramPost()` and `extractFacebookPost()` fetched OG image URLs from scraped HTML without passing them through `validateExternalURL()`. A crafted social post with `og:image` pointing to `http://169.254.169.254/latest/meta-data/` could make the server fetch cloud metadata.

**Before:**
```typescript
const imgRes = await fetch(imageUrl, { signal: AbortSignal.timeout(12000) })
if (imgRes.ok) {
  imageBase64 = Buffer.from(await imgRes.arrayBuffer()).toString('base64')
}
```

**After:** Created centralized `downloadImageAsBase64()` with SSRF validation + streaming size limit:
```typescript
const MAX_IMAGE_SIZE = 5 * 1024 * 1024 // 5 MB

async function downloadImageAsBase64(imageUrl: string): Promise<{ base64: string; mime: string } | null> {
  try { validateExternalURL(imageUrl) } catch { return null }
  try {
    const imgRes = await fetch(imageUrl, { signal: AbortSignal.timeout(12000) })
    if (!imgRes.ok) return null
    const reader = imgRes.body?.getReader()
    if (!reader) return null
    let totalSize = 0
    const chunks: Uint8Array[] = []
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalSize += value.length
      if (totalSize > MAX_IMAGE_SIZE) { reader.cancel(); return null }
      chunks.push(value)
    }
    const base64 = Buffer.concat(chunks).toString('base64')
    const mime = imgRes.headers.get('content-type')?.split(';')[0] || 'image/jpeg'
    return { base64, mime }
  } catch { return null }
}
```

### 2. Unbounded Image Download — Memory Exhaustion

**Problem:** `arrayBuffer()` loads the entire response into memory with no size check. A malicious OG image URL pointing to a multi-GB file would exhaust server memory.

**Fix:** The `downloadImageAsBase64()` helper (above) uses streaming reads with a 5MB cap. If exceeded, the reader is cancelled immediately.

### 3. Base64 Image Blob Persisted to Database

**Problem:** The extraction metadata cleanup deleted `image_base64` and `embedded_images` but missed `social_post_image_base64`. Multi-MB base64 strings were being stored in the JSONB `metadata` column.

**Before:**
```typescript
delete extractionMetadata.image_base64
delete extractionMetadata.embedded_images
// social_post_image_base64 NOT deleted
```

**After:**
```typescript
delete extractionMetadata.image_base64
delete extractionMetadata.embedded_images
delete extractionMetadata.social_post_image_base64
```

## P2 Quality Findings

### 4. Naming Mismatch — Grok vs Gemini

**Problem:** Function was named `extractSocialViaGrok` but used `google/gemini-2.0-flash-001`. Labels in logs and metadata also said "Grok".

**Fix:** Renamed to `extractSocialViaGemini`, updated all log messages and `extracted_via` metadata from `'grok_ai'` to `'gemini_ai'`.

### 5. Raw API Call Bypassing Shared Client

**Problem:** `extractSocialViaGrok()` made a ~70-line raw `fetch()` to OpenRouter API, duplicating auth headers, error handling, response parsing, and requiring an `eslint-disable` for the `any` type.

**Before:**
```typescript
const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
  method: 'POST',
  headers: { 'Authorization': `Bearer ${apiKey}`, ... },
  body: JSON.stringify({ model: 'google/gemini-2.0-flash-001', ... }),
})
const json: any = await res.json()
```

**After:**
```typescript
import { callOpenRouter, GEMINI_FLASH_MODEL } from '@/lib/ai/openrouter'

const content = await callOpenRouter(systemPrompt, userPrompt, {
  model: GEMINI_FLASH_MODEL,
  maxTokens: 2000,
  temperature: 0.3,
  timeout: 45000,
})
```

### 6. Social Media Blocklist Disabled

**Problem:** `checkSocialMediaBlocklist()` was a no-op — empty function body. TikTok URLs would silently pass through.

**After:**
```typescript
const BLOCKED_SOCIAL_HOSTNAMES = ['tiktok.com']

export function checkSocialMediaBlocklist(url: string): void {
  try {
    const hostname = new URL(url).hostname.toLowerCase().replace(/^www\./, '')
    if (BLOCKED_SOCIAL_HOSTNAMES.some(h => hostname === h || hostname.endsWith('.' + h))) {
      throw new Error(`${hostname} is not supported for brand knowledge extraction`)
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('not supported')) throw err
  }
}
```

### 7. Prompt Injection via Social Media Handles

**Problem:** Social media handles from URLs were interpolated directly into AI prompts without sanitization. A handle containing newlines or instruction-like text could manipulate the AI.

**Fix:** Added `sanitizeHandle()` and XML content delimiters:
```typescript
function sanitizeHandle(handle: string): string {
  return handle.replace(/[^a-zA-Z0-9._]/g, '').slice(0, 30)
}

// Prompt uses structured tags:
const userPrompt = `Analyze the ${platform} account:
<user_data>
Handle: ${handle}
Profile URL: ${url}
</user_data>
...`
```

### 8. Type Safety — `as any` for Social Post Visual Analysis

**Problem:** `DocumentAnalysis.visual_analysis` was typed as `DocumentVisualAnalysis | null`, but social posts return a different schema. The frontend used `as any` cast.

**Fix:** Added `SocialPostVisualAnalysis` interface, made `visual_analysis` a union type, and replaced `as any` with proper type-narrowed casts:
```typescript
// brand-rag.ts
visual_analysis: DocumentVisualAnalysis | SocialPostVisualAnalysis | null

// DocumentAnalysisView.tsx — social post branch
const va = visual_analysis as SocialPostVisualAnalysis
// Standard branch
const va = visual_analysis as DocumentVisualAnalysis
```

## P3 Refactor

### 9. Synthesis Routing — Lookup Table

**Problem:** if/else chain for selecting synthesis prompt/model by site type. Adding a new site type required modifying control flow.

**After:**
```typescript
const SYNTHESIS_CONFIG: Record<string, { prompt: string; model: string }> = {
  social_media_post: { prompt: SOCIAL_POST_SYNTHESIS_PROMPT, model: GEMINI_FLASH_MODEL },
  social_media:      { prompt: SOCIAL_MEDIA_SYNTHESIS_PROMPT, model: GEMINI_FLASH_MODEL },
  website:           { prompt: WEB_PAGE_SYNTHESIS_PROMPT, model: GEMINI_FLASH_MODEL },
  ecommerce:         { prompt: WEB_PAGE_SYNTHESIS_PROMPT, model: GEMINI_FLASH_MODEL },
  // ... all site types mapped
}
const synthConfig = siteType ? SYNTHESIS_CONFIG[siteType] : undefined
const synthesisPrompt = synthConfig?.prompt || DOCUMENT_SYNTHESIS_PROMPT
```

Also added `SiteType` union type and barrel exports for `WEB_PAGE_SYNTHESIS_PROMPT`, `SOCIAL_MEDIA_SYNTHESIS_PROMPT`, `SOCIAL_POST_VISION_PROMPT`, `SOCIAL_POST_SYNTHESIS_PROMPT`, and `GEMINI_FLASH_MODEL`.

## Prevention Strategies

### Security Checklist
- [ ] Every external URL fetched server-side passes through `validateExternalURL()` — including URLs from scraped HTML
- [ ] All HTTP response body reads have a streaming size cap — never trust Content-Length alone
- [ ] No base64/binary data persisted to database columns — use Supabase Storage URLs
- [ ] Security functions (blocklists, validators) must contain real logic — no-op stubs are forbidden
- [ ] User-controlled strings are sanitized before interpolation into AI prompts

### Code Quality Checklist
- [ ] All AI model calls go through `callOpenRouter()` — no raw `fetch()` to AI APIs
- [ ] Function names match the actual model/service used
- [ ] 3+ similar conditional branches use a lookup table, not if/else
- [ ] No `as any` in new code — use proper union types and type narrowing

### Reviewer Grep Patterns
```bash
# Raw AI API calls outside shared client
grep -rn "fetch.*openrouter\|fetch.*x-ai" src/ --include="*.ts" | grep -v "openrouter.ts"

# as any casts
grep -rn "as any" src/ --include="*.ts" --include="*.tsx"

# Base64 in database metadata
grep -rn "base64.*metadata\|metadata.*base64" src/ --include="*.ts"
```

## Cross-References

- [PR #95 RAG Feature Restore Review](./pr95-rag-feature-restore-multi-issue-review.md) — immediate predecessor, same branch
- [PR #92 RAG Brand Knowledge Review](../architecture-decisions/rag-brand-knowledge-restore-code-review-multi-issue.md) — prior SSRF hardening in same `extractors.ts`
- [PR #48 Brand Knowledge Security](../security-issues/brand-knowledge-rag-code-review-fixes.md) — original `validateExternalURL()` creation
- [RAG Vector DB Integration](../integration-issues/rag-vector-db-disconnected-from-content-generation.md) — social media blocklist, prompt injection defense
- [Clip Acquirer Review](./clip-acquirer-multi-agent-review.md) — parallel SSRF patterns (`.endsWith()` subdomain bypass)

## Key Insight

**SSRF protection has been hardened across 4 PRs** (#48, #92, #96, clip-acquirer). The pattern recurs because each new feature that fetches external URLs introduces a new attack surface. The lesson: `validateExternalURL()` must be called at every fetch call site, not just the API boundary. Scraped HTML (OG tags, social media mirrors) is an indirect SSRF vector that's easy to miss.
