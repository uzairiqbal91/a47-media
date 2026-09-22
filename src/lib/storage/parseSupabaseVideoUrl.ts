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

