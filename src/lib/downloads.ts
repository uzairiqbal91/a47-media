/**
 * Centralized download utilities for all content formats.
 * Uses fetch+blob pattern to handle cross-origin URLs correctly.
 */

export async function downloadFile(url: string, filename: string) {
  if (url.startsWith('blob:') || url.startsWith('data:')) {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    return
  }

  try {
    const response = await fetch(url)
    if (response.ok) {
      const blob = await response.blob()
      const objectUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000)
      return
    }
  } catch {
    // Direct fetch failed (e.g. CORS restrictions)
  }

  const proxyUrl = `/api/media/download?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(filename)}`
  const link = document.createElement('a')
  link.href = proxyUrl
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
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

  // Fetch all images in parallel (concurrency limited to 4)
  const CONCURRENCY = 4
  const results: { index: number; blob: Blob }[] = []
  for (let i = 0; i < urls.length; i += CONCURRENCY) {
    const batch = urls.slice(i, i + CONCURRENCY).map(async (url, j) => {
      const blob = await (await fetch(url)).blob()
      return { index: i + j, blob }
    })
    results.push(...await Promise.all(batch))
  }

  for (const { index, blob } of results) {
    zip.file(`slide-${String(index + 1).padStart(2, '0')}.png`, blob)
  }

  const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' })
  const url = URL.createObjectURL(zipBlob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
