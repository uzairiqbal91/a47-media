/** Shared utilities for AI video components */

export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
}

export async function copyToClipboard(text: string): Promise<void> {
  return navigator.clipboard.writeText(text)
}
