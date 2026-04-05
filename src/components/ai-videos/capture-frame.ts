/**
 * Client-side video frame capture utilities.
 *
 * Captures frames from a video URL using an offscreen <video> + <canvas>
 * (no server-side ffmpeg needed — Vercel serverless has no ffmpeg binaries).
 *
 * See: docs/solutions/integration-issues/analyze-video-client-side-frame-capture.md
 */

const SUPABASE_HOST = process.env.NEXT_PUBLIC_SUPABASE_URL || ''

/**
 * Returns a CORS-safe video URL. Supabase URLs are already same-origin-friendly.
 * BytePlus CDN URLs lack CORS headers, so we proxy them through our API.
 */
function getCorsVideoUrl(videoUrl: string): string {
  if (SUPABASE_HOST && videoUrl.includes(SUPABASE_HOST)) return videoUrl
  // CDN URL — proxy through our server to get same-origin response
  return `/api/ai-videos/proxy-video?url=${encodeURIComponent(videoUrl)}`
}

/**
 * Captures 3–4 frames from a video URL using an offscreen video + canvas.
 * Returns array of raw base64 JPEG strings (no data-URL prefix).
 * Automatically proxies CDN URLs to avoid CORS issues.
 */
export async function captureFrames(videoUrl: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const vid = document.createElement('video')
    vid.crossOrigin = 'anonymous'
    vid.muted = true
    vid.preload = 'auto'
    let settled = false

    function cleanup() {
      vid.onseeked = null
      vid.onloadedmetadata = null
      vid.onerror = null
      vid.src = ''
      vid.load()
    }

    vid.onloadedmetadata = () => {
      const duration = vid.duration
      if (!isFinite(duration) || duration <= 0 || vid.videoWidth === 0) {
        if (settled) return
        settled = true
        clearTimeout(timer)
        cleanup()
        reject(new Error('Video has invalid duration or dimensions'))
        return
      }
      const pcts = duration < 6 ? [0.25, 0.5, 0.75] : [0.25, 0.4, 0.6, 0.8]
      const timestamps = pcts.map(p => Math.max(0.1, p * duration))
      const frames: string[] = []
      let idx = 0

      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        if (settled) return
        settled = true
        clearTimeout(timer)
        cleanup()
        reject(new Error('Canvas 2D context unavailable'))
        return
      }
      const scale = Math.min(1, 720 / vid.videoWidth)
      canvas.width = vid.videoWidth * scale
      canvas.height = vid.videoHeight * scale

      vid.onseeked = () => {
        if (settled) return
        ctx.drawImage(vid, 0, 0, canvas.width, canvas.height)
        const dataUrl = canvas.toDataURL('image/jpeg', 0.8)
        frames.push(dataUrl.split(',')[1]) // strip data:image/jpeg;base64,
        idx++
        if (idx < timestamps.length) {
          vid.currentTime = timestamps[idx]
        } else {
          settled = true
          clearTimeout(timer)
          cleanup()
          resolve(frames)
        }
      }

      vid.currentTime = timestamps[0]
    }

    vid.onerror = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      cleanup()
      reject(new Error('Failed to load video for frame capture'))
    }
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error('Frame capture timeout'))
    }, 15000)
    vid.src = getCorsVideoUrl(videoUrl)
  })
}

/**
 * Converts a raw base64 string (no data-URL prefix) to a File object
 * suitable for multipart/form-data upload.
 */
export function base64ToFile(base64: string, filename: string, mimeType = 'image/jpeg'): File {
  const byteString = atob(base64)
  const arr = new Uint8Array(byteString.length)
  for (let i = 0; i < byteString.length; i++) {
    arr[i] = byteString.charCodeAt(i)
  }
  return new File([arr], filename, { type: mimeType })
}

/**
 * Captures the first available frame from a video URL, uploads it via
 * POST /api/ai-videos/upload-frame, and returns the Supabase public URL.
 *
 * Returns null on any error — callers should fail silently and generate
 * without a reference image if this returns null.
 */
export async function captureAndUploadFrame(videoUrl: string): Promise<string | null> {
  try {
    const frames = await captureFrames(videoUrl)
    if (!frames.length) return null

    const file = base64ToFile(frames[0], `ref-${Date.now()}.jpg`)
    const formData = new FormData()
    formData.append('file', file)

    const res = await fetch('/api/ai-videos/upload-frame', {
      method: 'POST',
      body: formData,
    })

    if (!res.ok) return null

    const data = await res.json() as { url?: string }
    return data.url ?? null
  } catch {
    return null
  }
}
