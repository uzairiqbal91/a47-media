/**
 * The storage path check used before any read of a caller's own object.
 * `check_ad` and `resize_ad` both use this. A `.` or `..` segment, a backslash,
 * or a `%` that will not decode is refused. The first segment must be the owner.
 */

/** Decode until the text stops changing. A broken escape or a leftover % is not a path. */
export function fullyDecodePath(raw: string): string | null {
  let current = raw
  for (let i = 0; i < 8; i += 1) {
    if (!current.includes('%')) return current
    let next: string
    try {
      next = decodeURIComponent(current)
    } catch {
      return null
    }
    if (next === current) return current.includes('%') ? null : current
    current = next
  }
  return current.includes('%') ? null : current
}

/** A decoded object path with no empty, `.`, or `..` segment. The owner is not checked. */
export function plainStoragePath(storagePath: string | null | undefined): string | null {
  if (!storagePath) return null
  const decoded = fullyDecodePath(storagePath)
  if (decoded == null) return null
  if (decoded.includes('%') || decoded.includes('\\') || decoded.includes('\0')) return null
  const trimmed = decoded.replace(/^\/+/, '').replace(/\/+$/, '')
  if (!trimmed) return null
  const segments = trimmed.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return null
  return segments.join('/')
}

/**
 * The only storage path a caller may read: their own prefix, after decoding and normalizing.
 * A `.` or `..` segment, a leftover `%`, a backslash, or any other first segment is refused.
 */
export function ownedStoragePath(publisherId: string, storagePath: string | null | undefined): string | null {
  const plain = plainStoragePath(storagePath)
  if (!plain) return null
  if (plain.split('/')[0] !== publisherId) return null
  return plain
}
