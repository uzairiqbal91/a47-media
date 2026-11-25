/**
 * The workspace-scoped own-storage reference guard (plan 2026-07-22-004, KTD3).
 *
 * ─── Why a NEW guard, not `isAllowedReferenceUrl` ───
 *
 * The studio's `isAllowedReferenceUrl` (`src/app/api/ai-images/route.ts`) is keyed to the acting
 * USER and pinned to the PUBLIC studio bucket (`/object/public/{STORAGE_BUCKET}/{userId}/`).
 * Reusing it for the agent path would neither scope to the workspace nor reject a SIBLING
 * workspace's URL — and keying uploads under `/{userId}/` to satisfy it would re-create the
 * publisher-keyed cross-client leak that killed Brand RAG (any staff member may act in any
 * client workspace; the first cross-staff chat would break or leak).
 *
 * So references for the agent path are validated HERE, against the RESOLVED workspace:
 *
 *   - the URL must point at one of OUR two reference buckets on OUR Supabase host
 *     (`brand-kit-assets` — durable kit assets; `agent-chat-attachments` — transient chat
 *     uploads), and
 *   - the FIRST path segment must be exactly the acting workspace's id
 *     (`{workspaceId}/…`). A sibling workspace's prefix is rejected.
 *
 * It runs only AFTER `resolveWorkspaceActor` — the workspaceId it checks against is the one the
 * actor was authorized for, never a client-supplied one.
 *
 * ─── What the guard RETURNS ───
 *
 * A normalized `{ bucket, path }` — never the input string. Downstream (the render-context
 * blend, the promote action) re-signs from that pair, so a signed URL's expiring token never
 * travels further than the guard, and the read-side re-validation of `runs.metadata
 * .ad_hoc_references` (client-writable under `runs_update_own` RLS) is this same function.
 *
 * ─── The transient bucket is provisioned BY HAND ───
 *
 * `supabase/migrations/` is public-schema-only (the baseline replay has no storage schema), so
 * the bucket is infrastructure, created once in the dashboard — the same precedent as
 * `brand-kit-assets` (see `20260715_brand_kit_ingest.sql`):
 *
 *     Storage → New bucket → name: agent-chat-attachments   public: OFF
 *
 * PRIVATE, with NO storage.objects policies: every read/write goes through the service-role
 * client behind a route check (upload Server Action, cleanup cron, render-time signing), and
 * previews are short-lived signed URLs minted server-side. Deny-by-default IS the RLS posture —
 * a non-service caller, same-workspace or not, gets nothing.
 */

import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import {
  TRANSIENT_ATTACHMENT_BUCKET,
  TRANSIENT_DOCUMENT_BUCKET,
  TRANSIENT_VIDEO_BUCKET,
  isDocumentAttachmentPath,
  isVideoAttachmentPath,
} from './storage-buckets'
import { plainStoragePath } from '@/lib/storage/owned-storage-path'

/**
 * The bucket names live in a leaf module (see its header): this file imports `node:crypto`
 * transitively through `mirror-images`, and the client composer needs the names too. Re-exported
 * here so every server caller keeps one import site.
 *
 * `agent-chat-attachments` holds transient chat IMAGE uploads, keyed `{workspaceId}/{uuid}.{ext}`;
 * objects expire via the `chat-attachments-cleanup` cron (Supabase Storage has no native TTL).
 */
export {
  TRANSIENT_ATTACHMENT_BUCKET,
  TRANSIENT_DOCUMENT_BUCKET,
  TRANSIENT_VIDEO_BUCKET,
  isDocumentAttachmentPath,
  isVideoAttachmentPath,
}

/**
 * ENG-566 — transient chat VIDEO uploads, in their own bucket rather than beside the images.
 *
 * The separation is the point, not tidiness. `OWN_REFERENCE_BUCKETS` below is what
 * `reference_images`, the brand-kit promote route and the image re-host all trust, and every one of
 * them assumes raster bytes: the promote route derives a content type from the blob and stores it as
 * a brand asset, and the generation path hands a reference straight to an image model. Admitting a
 * 200 MB MP4 into that set would make each of them wrong at once, silently. So the video bucket is
 * NOT own-reference storage — it is reachable only through {@link resolveWorkspaceVideoReference}
 * (what `watch_video` uses) and {@link resolveChatAttachmentReference} (what carries an attachment
 * from the composer to the turn).
 *
 * Provisioned by hand like the others — see the header note. PRIVATE, 200 MB, `video/mp4`,
 * `video/webm` and `video/quicktime` (an iPhone's `.mov`, ENG-840) — the list must match
 * `CHAT_VIDEO_TYPES` — zero storage.objects policies:
 *
 *     Storage → New bucket → name: agent-chat-video   public: OFF
 */

/** Buckets the agent path may source reference IMAGES from. Anything else is not own-storage. */
const OWN_REFERENCE_BUCKETS: readonly string[] = [BRAND_KIT_BUCKET, TRANSIENT_ATTACHMENT_BUCKET]

/**
 * Buckets a chat attachment may live in: the image buckets, plus transient video and (ENG-978)
 * transient documents. A document is NOT own-reference storage either, for the video bucket's reason:
 * nothing that expects raster bytes may ever be handed a PDF.
 */
const CHAT_ATTACHMENT_BUCKETS: readonly string[] = [...OWN_REFERENCE_BUCKETS, TRANSIENT_VIDEO_BUCKET, TRANSIENT_DOCUMENT_BUCKET]

/** A normalized own-storage reference: the bucket + object path, token-free. */
export interface OwnStorageReference {
  bucket: string
  /** Object path inside the bucket, always `{workspaceId}/…` once guard-checked. */
  path: string
}

export type WorkspaceReferenceRejection = 'malformed' | 'not_own_storage' | 'wrong_workspace'

export type WorkspaceReferenceResult =
  | { ok: true; ref: OwnStorageReference }
  | { ok: false; reason: WorkspaceReferenceRejection }

/** The configured Supabase host, read per call (tests set the env without a module reload). */
export function supabaseHost(): string | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!url) return null
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

/**
 * Parse an own-storage reference — a full Supabase Storage URL (public or signed) or a
 * `{bucket}/{path}` pair — into a normalized `{ bucket, path }`. Returns null when the input is
 * neither, or points at a bucket/host that is not ours. Never returns the raw input: callers
 * re-sign from the pair, so an expiring token dies here.
 */
export function normalizeOwnStorageReference(
  input: string,
  /** Which buckets count as ours for THIS call. Defaults to the reference-image buckets, so every
   *  caller that predates ENG-566 keeps exactly the surface it had. */
  allowedBuckets: readonly string[] = OWN_REFERENCE_BUCKETS,
): OwnStorageReference | null {
  const raw = input.trim()
  if (!raw || raw.length > 2048) return null

  let bucket: string
  let path: string

  if (/^https?:\/\//i.test(raw)) {
    let u: URL
    try {
      u = new URL(raw)
    } catch {
      return null
    }
    const host = supabaseHost()
    if (!host || u.hostname !== host) return null
    // /storage/v1/object/public/{bucket}/{path…}  ·  /storage/v1/object/sign/{bucket}/{path…}?token=…
    // (the authenticated `/object/{bucket}/{path}` form is accepted too — same trust boundary)
    const m = u.pathname.match(/^\/storage\/v1\/object\/(?:public\/|sign\/)?([^/]+)\/(.+)$/)
    if (!m) return null
    bucket = m[1]
    path = m[2]
  } else {
    const slash = raw.indexOf('/')
    if (slash <= 0) return null
    bucket = raw.slice(0, slash)
    path = raw.slice(slash + 1)
  }

  if (!allowedBuckets.includes(bucket)) return null

  // Signed/public URLs may percent-encode the path; normalize once, and fail closed on junk.
  try {
    path = decodeURIComponent(path)
  } catch {
    return null
  }
  const segments = path.split('/').filter(Boolean)
  // A reference is always `{workspaceId}/{file…}` — at least two real segments, no traversal.
  if (segments.length < 2) return null
  if (segments.some((s) => s === '.' || s === '..')) return null
  // ENG-2367: one decode can leave `%2e%2e`, which a storage URL folds into `..`.
  const plain = plainStoragePath(segments.join('/'))
  return plain ? { bucket, path: plain } : null
}

/**
 * The guard. True own-storage + workspace-scoped, or a typed rejection:
 *   - `malformed`       — not parseable as a reference at all
 *   - `not_own_storage` — external URL, wrong host, or a bucket we do not source references from
 *   - `wrong_workspace` — ours, but the `{workspaceId}/` prefix is a sibling workspace's
 */
export function resolveWorkspaceReference(
  input: string,
  workspaceId: string,
  /** ENG-566 — narrow or widen the bucket set. Omitted keeps the reference-image buckets. */
  allowedBuckets: readonly string[] = OWN_REFERENCE_BUCKETS,
): WorkspaceReferenceResult {
  if (!input || typeof input !== 'string') return { ok: false, reason: 'malformed' }
  const ref = normalizeOwnStorageReference(input, allowedBuckets)
  if (!ref) {
    // Distinguish "not a reference" from "a reference, but not ours" for the operator-facing
    // error message; both are refusals either way.
    const looksLikeReference = /^https?:\/\//i.test(input.trim()) || input.trim().includes('/')
    return { ok: false, reason: looksLikeReference ? 'not_own_storage' : 'malformed' }
  }
  if (ref.path.split('/')[0] !== workspaceId) {
    return { ok: false, reason: 'wrong_workspace' }
  }
  return { ok: true, ref }
}

/**
 * ENG-566 — the guard for a chat attachment of ANY kind: an image in the reference buckets, or a
 * video in the transient video bucket. Used where an attachment travels as an attachment (the chat
 * route's intake, the message re-signing) rather than as a reference image.
 */
export function resolveChatAttachmentReference(
  input: string,
  workspaceId: string,
): WorkspaceReferenceResult {
  return resolveWorkspaceReference(input, workspaceId, CHAT_ATTACHMENT_BUCKETS)
}

/**
 * ENG-566 — the guard for a chat VIDEO, and only that. `watch_video` resolves an operator's
 * uploaded clip through this, so an image path (or a brand-kit asset) is refused with a message
 * that names the right tool rather than being signed and handed to a video model.
 */
export function resolveWorkspaceVideoReference(
  input: string,
  workspaceId: string,
): WorkspaceReferenceResult {
  return resolveWorkspaceReference(input, workspaceId, [TRANSIENT_VIDEO_BUCKET])
}

/** ENG-978 — the guard for a chat DOCUMENT, and only that (what `read_attachment` reads a report through). */
export function resolveWorkspaceDocumentReference(
  input: string,
  workspaceId: string,
): WorkspaceReferenceResult {
  return resolveWorkspaceReference(input, workspaceId, [TRANSIENT_DOCUMENT_BUCKET])
}

/** Batch form for the tool executor: every entry must pass, or the whole call is refused. */
export function resolveWorkspaceReferences(
  inputs: string[],
  workspaceId: string,
): { ok: true; refs: OwnStorageReference[] } | { ok: false; reason: WorkspaceReferenceRejection; bad: string } {
  const refs: OwnStorageReference[] = []
  for (const input of inputs) {
    const r = resolveWorkspaceReference(input, workspaceId)
    if (!r.ok) return { ok: false, reason: r.reason, bad: input.slice(0, 120) }
    refs.push(r.ref)
  }
  return { ok: true, refs }
}

/** The storage path for a new transient chat attachment: `{workspaceId}/{uuid}.{ext}`. */
export function transientAttachmentPath(workspaceId: string, extension: string): string {
  const ext = extension.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin'
  return `${workspaceId}/${crypto.randomUUID()}.${ext}`
}

/**
 * Read-side re-validation for paths persisted on `runs.metadata.ad_hoc_references`. That
 * metadata is client-writable under `runs_update_own` RLS, so a forged entry naming a SIBLING
 * workspace's prefix must never reach the signer. Same boundary as the guard, applied to the
 * `{bucket}/{path}` form we ourselves stamp — anything else is dropped, not thrown: a poisoned
 * run degrades to brand-only references rather than failing an otherwise-valid generation.
 */
/** Hard cap on how many persisted ad-hoc entries the read side will even inspect. `runs.metadata`
 *  is client-writable (runs_update_own RLS has no WITH CHECK), so a forged giant `ad_hoc_references`
 *  array must not make every render burn CPU (a regex per entry) before the downstream slice discards
 *  all but a few. Well above the intake cap (6) so a legitimate run is never truncated. */
const MAX_AD_HOC_REFERENCE_ENTRIES = 8

export function sanitizeAdHocReferencePaths(
  raw: unknown,
  workspaceId: string,
): OwnStorageReference[] {
  if (!Array.isArray(raw)) return []
  const out: OwnStorageReference[] = []
  for (const entry of raw.slice(0, MAX_AD_HOC_REFERENCE_ENTRIES)) {
    if (typeof entry !== 'string') continue
    const r = resolveWorkspaceReference(entry, workspaceId)
    if (r.ok) out.push(r.ref)
  }
  return out
}
