/**
 * The storage path check used before any read, sign, copy or removal of a person's own object (ENG-2367).
 * After decoding until nothing changes: an empty, `.` or `..` segment, a backslash, a control character,
 * a `?` or `#`, or a `%` that will not decode is refused. The first segment must be the owner.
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
  // A query, a fragment or a control character would end or change the path once it is in a URL (ENG-2367).
  if (/[%\\?#\u0000-\u001f\u007f]/.test(decoded)) return null
  const segments = decoded.split('/')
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
