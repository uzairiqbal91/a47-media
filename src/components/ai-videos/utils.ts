export function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

export function formatElapsed(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const secs = Math.floor(diff / 1_000)
  const mins = Math.floor(secs / 60)
  const remainSecs = secs % 60
  return mins > 0 ? `${mins}m ${remainSecs}s` : `${secs}s`
}

export type UserMessage = { role: 'user'; content: string }
export type AssistantMessage = { role: 'assistant'; content: string; refinedPrompt?: string }
export type ChatMessage = UserMessage | AssistantMessage

export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
}

export async function copyToClipboard(text: string): Promise<void> {
  return navigator.clipboard.writeText(text)
}

/** Download a file by fetching as blob — falls back to authenticated media proxy when cross-origin CDN blocks client fetch */
export async function downloadFile(url: string, filename: string): Promise<void> {
  if (url.startsWith('blob:') || url.startsWith('data:')) {
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    return
  }

  try {
    const res = await fetch(url)
    if (res.ok) {
      const blob = await res.blob()
      const blobUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000)
      return
    }
  } catch {
    // Direct fetch failed (e.g. CORS/preflight blocks on external CDNs like CloudFront)
  }

  // Robust fallback: fetch through our server-side media proxy which sets Content-Disposition: attachment
  try {
    const proxyUrl = `/api/media/download?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(filename)}`
    const a = document.createElement('a')
    a.href = proxyUrl
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
  } catch {
    // Ultimate fallback if DOM/navigation blocked
    window.open(url, '_blank')
  }
}
