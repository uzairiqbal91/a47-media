const HTTP_URL = /^https?:\/\//i
const VIDEO_EXT = /\.(?:mp4|webm|mov|m4v)(?:$|[?#])/i

function httpUrl(value: unknown): string | null {
  return typeof value === 'string' && HTTP_URL.test(value) ? value : null
}

function imageUrl(value: unknown): string | null {
  const url = httpUrl(value)
  if (!url || VIDEO_EXT.test(url)) return null
  return url
}

/** A saved still for a video row. A reference clip is not a poster. */
export function videoStillFromOptions(options: unknown): string | null {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return null
  const record = options as Record<string, unknown>
  for (const key of ['firstFrameUrl', 'referenceImageUrl', 'motionImageUrl', 'imageUrl', 'lastFrameUrl']) {
    const url = imageUrl(record[key])
    if (url) return url
  }
  for (const key of ['referenceImageUrls', 'imageUrls']) {
    const list = record[key]
    if (!Array.isArray(list)) continue
    for (const item of list) {
      const url = imageUrl(item)
      if (url) return url
    }
  }
  if (Array.isArray(record.media)) {
    for (const item of record.media) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const row = item as Record<string, unknown>
      const kind = `${typeof row.type === 'string' ? row.type : ''} ${typeof row.role === 'string' ? row.role : ''}`
      if (kind.includes('video') || kind.includes('audio')) continue
      const url = imageUrl(row.url)
      if (url) return url
    }
  }
  if (!Array.isArray(record.references)) return null
  for (const ref of record.references) {
    if (!ref || typeof ref !== 'object' || Array.isArray(ref)) continue
    const row = ref as Record<string, unknown>
    if (row.type === 'video' || row.role === 'reference_video') continue
    const url = imageUrl(row.url) ?? imageUrl(row.previewUrl)
    if (url) return url
  }
  return null
}
