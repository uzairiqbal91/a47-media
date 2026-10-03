/**
 * The storage bucket names, and the one question a browser is allowed to ask about a path.
 *
 * ─── Why this is its own module ───
 *
 * `workspace-references.ts` is the guard, and it imports `mirror-images.ts` for `BRAND_KIT_BUCKET`
 * — which imports `node:crypto`. `chat-attachments.ts` holds the intake rules the CLIENT composer
 * shares with the server, and `ChatPanel.tsx` is a `'use client'` component. So a single import
 * edge from `chat-attachments` to `workspace-references` would drag a Node built-in into the
 * browser bundle: `tsc` stays clean, every test stays green, and only `npm run build` fails — the
 * exact shape that has broken this repo's deploys before.
 *
 * A leaf module with NO imports cannot do that to anyone. The guard re-exports these names so
 * server callers keep one import site.
 */

/** Transient chat-upload bucket for IMAGES. Keys are `{workspaceId}/{uuid}.{ext}`. */
export const TRANSIENT_ATTACHMENT_BUCKET = 'agent-chat-attachments'

/** Transient chat-upload bucket for VIDEO (ENG-566). Same key shape, separate limits and MIME set. */
export const TRANSIENT_VIDEO_BUCKET = 'agent-chat-video'

/**
 * ENG-978 — transient chat-upload bucket for DOCUMENTS (a PDF or Word report). Same key shape. Each
 * upload is two objects: the operator's file, and `{file}.json` — the text we extracted from it once,
 * at upload, so nothing downstream ever parses a document again.
 */
export const TRANSIENT_DOCUMENT_BUCKET = 'agent-chat-documents'

/**
 * The bucket a reference names, or null. Accepts the normalized `{bucket}/{path}` form and a full
 * Supabase Storage URL (public, signed, or authenticated). Pure string work — no host check, no
 * workspace check: this answers "which kind of thing is this", never "may you have it". Those
 * remain `resolveWorkspaceReference` and friends.
 */
export function bucketOfReference(input: string): string | null {
  const raw = (input ?? '').trim()
  if (!raw || raw.length > 2048) return null
  if (/^https?:\/\//i.test(raw)) {
    let parsed: URL
    try {
      parsed = new URL(raw)
    } catch {
      return null
    }
    const m = parsed.pathname.match(/^\/storage\/v1\/object\/(?:public\/|sign\/)?([^/]+)\/(.+)$/)
    return m ? m[1] : null
  }
  const slash = raw.indexOf('/')
  if (slash <= 0) return null
  return raw.slice(0, slash)
}

/** True when a reference names the transient video bucket. */
export function isVideoAttachmentPath(input: string): boolean {
  return bucketOfReference(input) === TRANSIENT_VIDEO_BUCKET
}

/** ENG-978 — true when a reference names the transient document bucket. */
export function isDocumentAttachmentPath(input: string): boolean {
  return bucketOfReference(input) === TRANSIENT_DOCUMENT_BUCKET
}
