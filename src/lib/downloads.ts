/**
 * Centralized download utilities for all content formats.
 * Uses fetch+blob pattern to handle cross-origin URLs correctly.
 */

export async function downloadFile(url: string, filename: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Download failed: ${response.statusText}`)
  const blob = await response.blob()
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(objectUrl), 100)
}

export function downloadText(content: string, filename: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

export async function downloadAsZip(urls: string[], filename: string) {
  const JSZip = (await import('jszip')).default
  const zip = new JSZip()
  for (let i = 0; i < urls.length; i++) {
    const blob = await (await fetch(urls[i])).blob()
    zip.file(`slide-${String(i + 1).padStart(2, '0')}.png`, blob)
  }
  const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' })
  const url = URL.createObjectURL(zipBlob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
