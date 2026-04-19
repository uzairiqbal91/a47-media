---
date: 2026-04-17
topic: AI video error messaging — clear, actionable errors for editors
status: ready for planning
next: /workflows:plan
---

# AI Video Error Messaging

## What We're Building

Improve error messages across the AI video generation flow so editors understand **what went wrong** and **what to change**. Currently: generic "Generation failed" messages, silent failures, and technical jargon that doesn't help editors self-serve.

## Problem Areas

### 1. File Size Rejections — No Clear Feedback
- **Supabase 413**: Reference video >50MB uploaded via signed URL → Supabase rejects → user sees generic error
- **Vercel 413**: Image >4.5MB sent directly to API route → Vercel rejects with 413 → user sees nothing useful
- **Fix**: Catch 413 responses and show "File too large. Maximum: Xmb. Your file: Ymb."

### 2. BytePlus Face Rejection — Misleading Message
- `InputImageSensitiveContentDetected` / `PrivacyInformation` → currently shows "Content policy violation"
- Editors think their content is inappropriate — but the real issue is "real faces not supported in reference mode"
- **Fix**: More specific message: "Real person faces detected. Use first & last frame mode instead, or use illustrated/non-photorealistic images."

### 3. Generic "Generation Failed" Catch-All
- When `categorizeVideoError()` doesn't match any pattern → shows "Generation failed" with "Try again or simplify your prompt"
- Doesn't help editors understand what went wrong
- **Fix**: Pass through the raw provider error as a collapsible detail so editors (and Ken) can diagnose

### 4. Silent Failures
- Some upload errors don't trigger a toast (e.g., signed URL upload failures)
- Polling timeout might not always show an error if the component unmounts
- **Fix**: Ensure every error path has a visible toast or inline error state

### 5. Action-Unclear Messages
- "Download error" → user doesn't know what was downloaded or what to do
- "Model unavailable" → user doesn't know which model to pick instead
- **Fix**: Every error message should include a concrete next step

## Why This Approach

- **Not a rewrite** — the error handling infrastructure exists. We're improving the messages and catching missed paths.
- **User-centric** — every message answers: "What happened? What do I do now?"
- **Incremental** — fix the worst gaps first (file size + face rejection), then improve the rest

## Key Decisions

1. **Error message format**: `{title} — {description with action}` (matches existing toast pattern)
2. **File size**: Show actual file size vs limit in the error (e.g., "Your file is 62MB. Maximum is 50MB.")
3. **Face rejection**: Separate from generic "content policy" — specific message about real faces + alternative mode
4. **Raw error detail**: Add collapsible "Technical details" to the failed video card for debugging
5. **No new dependencies** — use existing `toast.error()` and `categorizeVideoError()` patterns
6. **Client-side validation first** — catch file size issues before upload, not after server rejection

## Scope

### In v1
- Catch Supabase 413 on signed URL uploads → clear "file too large" toast with sizes
- Catch Vercel 413 on direct image uploads → clear "file too large" toast
- Separate face rejection from generic content policy → specific "real faces" message
- Add raw provider error as collapsible detail on failed video cards
- Audit all upload paths for missing error toasts (silent failures)
- Improve `categorizeVideoError()` suggestions to be more actionable

### Not in v1
- Retry logic for transient errors
- Error analytics/tracking
- Localized error messages
- Pre-upload server-side validation (checking with BytePlus before submitting)

## Open Questions

None — straightforward improvement to existing patterns.

## References

- Error categorization: `src/lib/ai/video-error-categories.ts`
- Studio error handling: `src/components/ai-videos/AiVideoStudio.tsx`
- Upload validation: `src/components/ai-videos/VideoGeneratorForm.tsx`, `ReferenceUploadZone.tsx`
- Provider errors: `src/app/api/ai-videos/route.ts` (lines 574-580), `src/lib/ai/dashscope-video-provider.ts`
- Signed URL upload: `src/app/api/ai-videos/upload-video/route.ts`
