function isSupabaseStorageHost(hostname: string): boolean {
  return hostname.endsWith('.supabase.co')
    || hostname.endsWith('.supabase.in')
    || hostname === 'localhost'
    || hostname === '127.0.0.1'
}

/**
 * Some stored object URLs were saved as `/object/public/...` on the project host, with
 * `/storage/v1` left out. That path 404s. Signed and public URLs that already include it
 * are unchanged. Other hosts are unchanged.
 */
export function repairSupabaseObjectUrl(url: string): string {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return url
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return url
  if (!isSupabaseStorageHost(parsed.hostname)) return url
  if (parsed.pathname.includes('/storage/v1/object/')) return url
  const marker = parsed.pathname.indexOf('/object/')
  if (marker < 0) return url
  const rest = parsed.pathname.slice(marker)
  if (!/^\/object\/(public|sign|authenticated)\//.test(rest)) return url
  parsed.pathname = `/storage/v1${rest}`
  return parsed.toString()
}

export function parseSupabaseVideoUrl(publicUrl: string): { bucket: string; path: string } {
  try {
    const url = new URL(publicUrl)

    const marker = '/storage/v1/object/'
    const idx = url.pathname.indexOf(marker)

    if (idx === -1) {
      return { bucket: 'videos', path: publicUrl }
    }

    const after = url.pathname.slice(idx + marker.length)
    const segments = after.split('/').filter(Boolean)

    if (segments.length < 2) {
      return { bucket: 'videos', path: publicUrl }
    }

    let bucket: string
    let pathStartIndex: number

    if (segments[0] === 'public' || segments[0] === 'sign' || segments[0] === 'authenticated') {
      bucket = segments[1]
      pathStartIndex = 2
    } else {
      bucket = segments[0]
      pathStartIndex = 1
    }

    const objectPath = segments.slice(pathStartIndex).join('/')

    return { bucket, path: objectPath }
  } catch {
    return { bucket: 'videos', path: publicUrl }
  }
}

