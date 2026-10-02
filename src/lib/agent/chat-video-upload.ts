/**
 * ENG-566 — the pure decisions behind the direct-to-storage video upload.
 *
 * They live here rather than in the route because a Next.js route file may export only its handlers
 * and the framework's own config keys — a stray export breaks the build — and because the first of
 * these two functions is a security boundary worth testing on its own: it is what stops a caller
 * naming a SIBLING workspace's object in a request whose effect is a DELETE.
 */

/** Enough for any container header the sniffer reads, and small enough that the read is free. */
export const HEAD_BYTES = 64 * 1024

/**
 * The object path this workspace is allowed to finalize: `{workspaceId}/{uuid}.{mp4|webm|mov}` — exactly
 * the shape the upload route minted, and nothing else.
 *
 * The caller supplies this string, so every part of it is checked rather than trusted: the shape
 * (so it cannot be a traversal or a path into another bucket's folder), and the FIRST segment
 * against the workspace the actor was authorized for. Without that second check the route would
 * happily read back — and on a failed sniff, delete — another client's upload.
 */
export function parseUploadObjectPath(
  raw: unknown,
  workspaceId: string,
  /** ENG-978 — the extensions this upload may carry; the video set unless a caller names its own. */
  extensions: readonly string[] = ['mp4', 'webm', 'mov'],
): string | null {
  if (typeof raw !== 'string') return null
  const path = raw.trim()
  if (!path || path.length > 512) return null
  if (path.includes('..') || path.startsWith('/')) return null
  const match = /^([0-9a-fA-F-]{36})\/([0-9a-fA-F-]{36})\.([a-z0-9]{2,5})$/i.exec(path)
  if (!match || !extensions.includes(match[3].toLowerCase())) return null
  // The key the upload route minted is lowercase; the answer is that key, never the caller's casing.
  const canonical = path.toLowerCase()
  return match[1].toLowerCase() === workspaceId.toLowerCase() ? canonical : null
}

/**
 * The object's real length, from a range response's `content-range: bytes 0-65535/7384384`.
 *
 * This is the authoritative size — the `fileSize` the client declared before uploading was a claim,
 * and the cap has to be checked against what actually landed.
 */
export function totalBytesFromContentRange(header: string | null | undefined): number | null {
  const m = /\/(\d+)\s*$/.exec(header ?? '')
  if (!m) return null
  const total = Number(m[1])
  return Number.isFinite(total) && total > 0 ? total : null
}
