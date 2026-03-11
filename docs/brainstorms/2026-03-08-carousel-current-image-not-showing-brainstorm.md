# Brainstorm: Carousel Editor "Current" Tab Shows No Image

**Date:** 2026-03-08
**Status:** Ready for fix

---

## What We're Building

A fix so that the **"Current" tab** in the Slide Image section of the Carousel Editor displays the AI-generated image that was delivered by the n8n webhook.

---

## Root Cause Diagnosis (CONFIRMED)

### The Symptom
The "Current" tab shows "No image assigned to this slide" even though n8n has run and delivered images via the webhook callback.

### Confirmed Root Cause: Missing `/public/` in `sourceImageUrls`

n8n sends `sourceImageUrls` like this:
```
https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/image_automation/1772980025
```

The correct public URL format requires `/public/` after `/object/`:
```
https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/image_automation/1772980025
```

**What happens:**
1. `isAllowedImageUrl()` passes them (contains `.supabase.co/storage/`) ✅
2. They get written to `carousel_copy.slides[i].content.image_url` ✅
3. Browser and VPS ComfyUI can't load them — unauthenticated private URL → broken image / 502 errors ❌

This also explains the console error: `"ComfyUI rendered a blank image (9624 bytes). The image_url may be unreachable from this server."`

### The Fix

**In n8n only:** Change URL construction to include `/public/`:

```
/storage/v1/object/image_automation/{id}       ← wrong
/storage/v1/object/public/image_automation/{id} ← correct
```

No code changes needed in the Next.js app.

---

## Why This Approach

The simplest fix is a **fallback**: when `slide.content?.image_url` is null, use `generatedImageUrls[slideIndex]` as the `currentImageUrl`. The baked renders are always present (they're the condition for the edit page to load at all — line 43 of `page.tsx`). This doesn't require any n8n changes.

A secondary fix: make the n8n workflow send `sourceImageUrls` per slide if it isn't already.

---

## Key Decisions

1. **Where to apply the fallback** — In `CarouselEditor.tsx` where `currentSlide` and `generatedImageUrls[selectedSlideIndex]` are both accessible, before passing to `PropertiesPanel`. Or directly in `PropertiesPanel` if `generatedImageUrls` is passed down.

2. **Approach A — Fallback in CarouselEditor (recommended)**
   In `CarouselEditor.tsx`, compute:
   ```ts
   const currentImageForPanel =
     currentSlide?.content?.image_url
     ?? currentSlide?.image_url
     ?? generatedImageUrls[selectedSlideIndex]
     ?? null
   ```
   Pass this as a new prop `currentImageUrl` to `PropertiesPanel` instead of having `PropertiesPanel` read directly from `slide.content.image_url`.

3. **Approach B — Fix n8n to send `sourceImageUrls`**
   Ensure n8n sends `sourceImageUrls` alongside `imageUrls`. This is the "correct" fix if the images are meant to be per-slide source images for live text rendering. But requires n8n workflow changes.

4. **Approach C — Both (belt + suspenders)**
   Fix n8n to send `sourceImageUrls` AND add the fallback. This ensures the "Current" tab always works even if n8n behavior changes.

---

## Open Questions

1. **Does n8n currently send `sourceImageUrls`?** — Check the actual n8n callback payload. The console shows `has image_url: true` for some slides, which means either n8n IS sending some `sourceImageUrls`, or those slides had their `image_url` set by some other means.

2. **What should "Current" show?** — The baked rendered slide (with text baked in) or the source background image (without text)? Currently the design intent is to show the **source/background image** (`sourceImageUrls`) so users can see what they're replacing when generating a new one.

---

## Resolved Questions

- **Where does `PropertiesPanel` read `currentImageUrl` from?** → `slide.content?.image_url ?? null` (line 342 of PropertiesPanel.tsx)
- **Does the edit page pass `generatedImageUrls` to `CarouselEditor`?** → Yes, as `generatedImageUrls` prop
- **Does `CarouselEditor` pass `generatedImageUrls` to `PropertiesPanel`?** → No, it is NOT passed to `PropertiesPanel`

---

## Proposed Fix (Minimal)

**File:** `src/components/carousel-editor/CarouselEditor.tsx`
**Change:** When passing `slide` to `PropertiesPanel`, add a `currentImageUrl` prop that falls back to `generatedImageUrls[selectedSlideIndex]` when `slide.content.image_url` is null.

**File:** `src/components/carousel-editor/PropertiesPanel.tsx`
**Change:** Accept optional `currentImageUrl` prop; use it in place of `slide.content?.image_url` when calling `SeedreamImageField`.

This is a 2-file, ~10-line change. No DB or n8n changes required.
