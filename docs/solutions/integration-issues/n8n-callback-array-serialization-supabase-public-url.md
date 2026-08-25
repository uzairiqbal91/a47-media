---
title: "n8n Callback: Array Serialization & Supabase Public URL"
date: 2026-03-08
category: integration-issues
severity: high
status: resolved
tags:
  - n8n
  - supabase
  - carousel
  - webhook
  - array-serialization
  - image-url
components:
  - n8n-callback
  - carousel-editor
  - SeedreamImageField
symptoms:
  - "Carousel editor 'Current' tab shows 'No image assigned to this slide'"
  - "n8n callback returns success:true but image_url is null in DB"
  - "400 'Missing runId or imageUrls' error in n8n callback"
  - "Image upload fails for files near 4.8MB despite 5MB limit displayed"
related_files:
  - src/app/api/webhook/n8n-callback/route.ts
  - src/components/carousel-editor/PropertiesPanel.tsx
  - src/components/carousel/SeedreamImageField.tsx
  - src/app/api/carousel/upload-image/route.ts
  - docs/brainstorms/2026-03-08-carousel-current-image-not-showing-brainstorm.md
---

# n8n Callback: Array Serialization & Supabase Public URL

## Problem Summary

The carousel editor "Current" image tab showed "No image assigned to this slide" for every slide, even after n8n ran and returned `success: true`. Three separate root causes were discovered and fixed.

---

## Root Cause 1: Missing `/public/` in Supabase Storage URL

### Symptom
The callback appeared to succeed, but the browser and VPS ComfyUI could not load images from the stored `image_url`.

### Explanation
Supabase has two URL formats for storage objects:

| Format | Use |
|--------|-----|
| `/storage/v1/object/{bucket}/{path}` | **Private/signed** — requires auth header |
| `/storage/v1/object/public/{bucket}/{path}` | **Public** — readable by browser/VPS without auth |

n8n's upload node constructed the URL without `/public/`:
```
# Wrong (private URL — browser can't load this)
https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/image_automation/1772980025

# Correct (public URL)
https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/image_automation/1772980025
```

The `isAllowedImageUrl()` validator in `n8n-callback/route.ts` passes any URL containing `.supabase.co/storage/` — it does **not** check for `/public/`. So the URL was written to the DB without error, but was unreachable.

### Fix
In n8n's upload node, construct the `sourceImageUrls` array using the public URL path:
```
/storage/v1/object/public/image_automation/{{ $json.id }}
```

**Do NOT add `/public/` to the upload endpoint** — only to read/reference URLs.

---

## Root Cause 2: n8n Array Template Serialization

### Symptom
n8n callback returned `400 "Missing runId or imageUrls"` even though the payload visually looked correct in n8n's expression editor.

### Explanation
When you reference an array in an n8n HTTP node body using a template expression like:

```json
{
  "imageUrls": "{{ $json.imageUrls }}"
}
```

n8n serializes the array as a **comma-joined string**, not a JSON array:

```
# What n8n sends (wrong):
"imageUrls": "url1,url2,url3"

# What the route expects:
"imageUrls": ["url1", "url2", "url3"]
```

The callback route's guard is:
```typescript
if (!Array.isArray(sourceImageUrls)) {
  // injection skipped silently
}
```

And the `imageUrls` check:
```typescript
if (!runId || !imageUrls?.length) {
  return NextResponse.json({ error: 'Missing runId or imageUrls' }, { status: 400 })
}
```

`"url1,url2".length` is truthy, so the 400 only fires sometimes. When the string has 0 length (empty array edge case) it 400s. Either way, `Array.isArray()` on a string is always `false`, so `sourceImageUrls` injection always silently fails.

### Fix
In n8n HTTP node body, explicitly serialize arrays with `JSON.stringify()`:

```json
{
  "runId": "{{ $json.runId }}",
  "imageUrls": "={{ JSON.stringify(Array.isArray($json.imageUrls) ? $json.imageUrls : $json.imageUrls.split(',')) }}",
  "sourceImageUrls": "={{ JSON.stringify(Array.isArray($json.sourceImageUrls) ? $json.sourceImageUrls : $json.sourceImageUrls.split(',')) }}"
}
```

The `Array.isArray(x) ? x : x.split(',')` pattern handles both:
- Properly formed arrays (pass through)
- Comma-joined strings (split them back)

---

## Root Cause 3: Upload Size vs. Vercel Body Limit

### Symptom
Image upload failed for files ~4.8MB despite the UI showing "max 5 MB".

### Explanation
Vercel's API route body size limit is **4.5MB**. `multipart/form-data` encoding adds overhead (~5-10%) on top of the file size. A 4.8MB JPEG after client-side compression could still exceed 4.5MB including multipart boundary bytes.

The original constants were:
```typescript
const MAX_FILE_SIZE = 5 * 1024 * 1024   // 5MB — client-side validation
const UPLOAD_LIMIT = 4 * 1024 * 1024    // 4MB — compress before upload
```

But 4MB compressed + multipart overhead ≈ 4.2–4.4MB, still too close to the 4.5MB limit.

### Fix
Lower `UPLOAD_LIMIT` to 3.5MB; raise `MAX_FILE_SIZE` to 10MB so large originals are accepted and then compressed aggressively:

```typescript
// SeedreamImageField.tsx
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB — client-side compression handles reduction to ~3.5MB before upload
const UPLOAD_LIMIT = 3.5 * 1024 * 1024  // 3.5MB — compress before hitting Vercel's 4.5MB API route limit

// upload-image/route.ts
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB — client compresses to ~3.5MB before upload
```

This gives 1MB of headroom below the Vercel limit.

---

## Data Flow Reference

Understanding the full path helps debug future issues:

```
n8n workflow
  └─ uploads images to Supabase (image_automation bucket)
  └─ sends POST /api/webhook/n8n-callback
       { runId, imageUrls: [...], sourceImageUrls: [...] }
         │
         ▼
n8n-callback/route.ts
  ├─ validates: Array.isArray(imageUrls) && Array.isArray(sourceImageUrls)
  ├─ writes generated_image_urls to content_outputs
  └─ injects sourceImageUrls[i] → carousel_copy.slides[i].content.image_url
         │
         ▼
edit/page.tsx (server component)
  └─ reads carousel_copy from content_outputs
         │
         ▼
CarouselEditor.tsx
  └─ passes slide to PropertiesPanel
         │
         ▼
PropertiesPanel.tsx
  └─ currentImageUrl = slide.content?.image_url ?? null
  └─ passes to SeedreamImageField
         │
         ▼
SeedreamImageField.tsx "Current" tab
  └─ shows image if currentImageUrl is non-null
```

---

## Key Invariants

1. **Supabase public URLs must contain `/public/`** — `/storage/v1/object/public/{bucket}/{path}`. Any URL without `/public/` is a private URL that requires an auth token.

2. **n8n arrays must be explicitly JSON.stringify'd** — Template expressions serialize arrays as comma-joined strings by default.

3. **Upload target is `UPLOAD_LIMIT`, not `MAX_FILE_SIZE`** — `MAX_FILE_SIZE` is the client-side accept limit; `UPLOAD_LIMIT` is the compress-to target. Keep `UPLOAD_LIMIT` ≤ 3.5MB to stay under Vercel's 4.5MB body limit including multipart overhead.

4. **`Array.isArray()` is the guard** — The callback route silently skips `sourceImageUrls` injection if it receives a string. Always verify n8n payloads with the actual raw HTTP body, not just the expression preview.

---

## Debugging Checklist

When "Current" tab shows no image after n8n runs:

- [ ] Check n8n callback HTTP node raw body — are `imageUrls` and `sourceImageUrls` JSON arrays or strings?
- [ ] Check actual DB state: `SELECT carousel_copy FROM content_outputs WHERE run_id = '...'` — are `slides[i].content.image_url` values set?
- [ ] If URLs are present but image doesn't load: does the URL contain `/public/`?
- [ ] Check n8n callback response — is it `200` with `success: true`, or a `400`?
- [ ] In n8n HTTP node, switch Body Content Type to "JSON" and use `={{ JSON.stringify(...) }}` for array fields.

---

## Prevention

- **Code**: Add a URL validation step in `isAllowedImageUrl()` that warns (logs) when a Supabase storage URL is missing `/public/`. Don't block — just log. This helps catch misconfigured n8n workflows faster.
- **n8n template**: Always use `JSON.stringify()` for any array field in HTTP node bodies.
- **Documentation**: Added to CLAUDE.md under "n8n callback gotchas".

---

## Related

- [Brainstorm document](../../../docs/brainstorms/2026-03-08-carousel-current-image-not-showing-brainstorm.md)
- [n8n-callback route](../../../src/app/api/webhook/n8n-callback/route.ts)
- [SeedreamImageField](../../../src/components/carousel/SeedreamImageField.tsx)
- [Carousel webhook fix](../integration-issues/carousel-render-slide-wrong-vps-endpoint.md)
