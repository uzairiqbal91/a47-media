/** Shared utilities for AI video components */

export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
}

export async function copyToClipboard(text: string): Promise<void> {
  return navigator.clipboard.writeText(text)
}

/** Download a file by fetching as blob — works for cross-origin URLs where <a download> fails */
export async function downloadFile(url: string, filename: string): Promise<void> {
  try {
    const res = await fetch(url)
    const blob = await res.blob()
    const blobUrl = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = blobUrl
    a.download = filename
    a.click()
    URL.revokeObjectURL(blobUrl)
  } catch {
    // Fallback: open in new tab if fetch fails
    window.open(url, '_blank')
  }
}
