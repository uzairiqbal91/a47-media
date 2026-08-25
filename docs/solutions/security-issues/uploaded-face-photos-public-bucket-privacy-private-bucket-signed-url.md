---
title: "Consent-gated face uploads must use a private bucket — not a public one with a guessable URL"
date: 2026-06-24
pr: 272
category: security-issues
tags:
  - storage
  - supabase
  - privacy
  - ssrf
  - consent
  - signed-url
  - ai-avatars
problem_type: security_issue
components:
  - src/app/api/ai-avatars/upload-photo/route.ts
  - src/app/api/ai-avatars/route.ts
  - src/app/api/ai-avatars/[id]/route.ts
  - src/app/api/cron/ai-avatar-reupload/route.ts
  - supabase/migrations/20260623_ai_avatar_uploads_private_bucket.sql
severity_fixed: p1
related:
  - docs/solutions/integration-issues/signed-url-uploads-server-side-invariants-pr-review.md
  - docs/solutions/security-issues/ssrf-redirect-bypass-proxy-video-allowlist.md
---

# Consent-gated face uploads belong in a private bucket

## Problem

The AI Avatar Studio (PR #263 → #272) lets a user upload a real photo of a person to animate into a talking-avatar video — a **consent-gated likeness** feature. The original implementation wrote those uploads to the **public** `ai_avatars` bucket (the same bucket used for AI-generated portraits and final videos) at `{userId}/uploads/{timestamp}.jpg`, then returned a permanent `getPublicUrl`.

## Symptoms

- A real person's uploaded face photo was downloadable by anyone with the URL, permanently, with no authentication.
- The path is only weakly unguessable (`userId` is a UUID, but the timestamp narrows the search and the `userId` leaks via other public URLs).
- The submit route also `fetch()`ed that public URL server-side to forward the image to HeyGen, adding an SSRF-shaped surface (a user-supplied URL string passed to a server-side fetch, validated only by a `startsWith` prefix check rather than a parsed-host check).

For a feature whose entire premise is *consent to use a likeness*, permanently public storage of the likeness is a privacy contradiction — even though it was technically consistent with how AI-generated images are stored (those are not real people, so public is acceptable for them).

## Solution

Split the storage by sensitivity. Keep generated portraits + final videos public; move **real uploaded photos to a dedicated private bucket** and never hand out a public URL for them.

1. **New private bucket** (`ai_avatar_uploads`, `public = false`), service-role only — no storage RLS read policy.

   ```sql
   INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
   VALUES ('ai_avatar_uploads', 'ai_avatar_uploads', false, 5242880,
           ARRAY['image/jpeg','image/png','image/webp'])
   ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public, ...;
   ```

2. **Upload route** writes to the private bucket and returns a **short-lived signed URL** for the in-form preview plus the storage **path** — never a public URL:

   ```ts
   const { error } = await serviceClient.storage.from('ai_avatar_uploads').upload(path, buffer, ...)
   const { data: signed } = await serviceClient.storage
     .from('ai_avatar_uploads').createSignedUrl(path, 60 * 60) // 1h preview
   return NextResponse.json({ uploadPath: path, previewUrl: signed.signedUrl })
   ```

3. **Submit route** resolves the upload **server-side by path via the service role** — no public URL, no outbound `fetch`, so the SSRF surface for uploads disappears entirely:

   ```ts
   const { data: blob } = await serviceClient.storage.from('ai_avatar_uploads').download(uploadPath)
   const imgBuf = await blob.arrayBuffer()
   ```

   The generated-portrait path (public bucket, AI face) keeps its `fetch`, but now host-pinned (`new URL(url).hostname === supabaseHost`), `redirect: 'error'`, timed, with an allowlisted forwarded content-type.

4. **No public poster for uploads.** The row stores the private path in `portrait_url` and a `null` card thumbnail; the history card shows a placeholder until HeyGen returns a thumbnail, and the lightbox only opens for completed videos — so the private photo is never surfaced in the UI.

5. **GC + DELETE are bucket-aware**: the cron sweeps both buckets for orphans (paged reference set), and DELETE removes the upload from the private bucket by its stored path.

## Why This Works

The likeness photo is only needed in two moments — a brief preview before submit, and the server-to-HeyGen handoff at submit. Neither requires a *public* URL. A signed URL covers the preview with a short TTL; a service-role `download(path)` covers the handoff without any URL leaving the server. The photo is therefore never reachable by an unauthenticated party, and the upload source contributes zero SSRF surface because there is no user-influenced URL in a server-side fetch anymore.

## Prevention

- **Classify storage by sensitivity, not by convenience.** Public buckets are fine for synthetic/derived assets (AI images, rendered videos that must stream to a `<video>`). Real-person media, anything consent-gated, or anything PII-adjacent goes in a **private** bucket from day one — retrofitting a public bucket needs a migration and code changes across upload/submit/display/GC/delete.
- **Hand the client a signed URL + a path, never a public URL, for private media.** Preview via `createSignedUrl(path, ttl)`; do server-side work via `download(path)`.
- **Prefer server-side `download(path)` over `fetch(publicUrl)`** when the server already has service-role access — it removes the SSRF surface instead of guarding it.
- **If a fetch is unavoidable** (cross-bucket public asset), parse the URL and assert the host (`new URL(u).hostname === expected`), set `redirect: 'error'`, add a timeout, and forward only an allowlisted content-type — a `startsWith` string prefix check is not a host check.
- Bucket privacy + the size/MIME caps belong in the **bucket policy** (`file_size_limit`, `allowed_mime_types`), not just the route — see [signed-url-uploads-server-side-invariants](../integration-issues/signed-url-uploads-server-side-invariants-pr-review.md).
