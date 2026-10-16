'use client'

/**
 * Download a signed media URL under our own filename (ENG-1062: the one card download helper).
 * Fetch the file (no cookies), save it through a blob URL so `download` names it (the attribute is ignored
 * for cross-origin links), revoke it later (Firefox can start the save after click() returns). When the
 * direct fetch fails, ask once for a fresh owned Studio link (image links last 10 minutes), then try that
 * file. If it still fails, save through `/api/media/download`, which sets Content-Disposition. Each key
 * has its own lock, so two cards can download at once. A failure is a toast, never a box over the card.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

export const DOWNLOAD_ERROR = 'Couldn’t download this file. Try again.'

function save(href: string, filename: string) {
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}

function proxyHref(url: string, filename: string) {
  return `/api/media/download?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(filename)}`
}

/** Owned image and video files are re-signed by the existing Studio route. Other hosts are left alone. */
function isStudioStorageUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.pathname.includes('/storage/v1/object/')
      && (parsed.hostname.endsWith('.supabase.co') || parsed.hostname.endsWith('.supabase.in'))
  } catch {
    return false
  }
}

function aborted(signal: AbortSignal, error: unknown): boolean {
  return signal.aborted || (error instanceof DOMException && error.name === 'AbortError')
}

async function fetchBlob(url: string, signal: AbortSignal): Promise<Blob | null> {
  try {
    const response = await fetch(url, { credentials: 'omit', cache: 'no-store', signal })
    if (!response.ok) return null
    const blob = await response.blob()
    if (signal.aborted) return null
    return blob
  } catch (error) {
    if (aborted(signal, error)) throw error
    return null
  }
}

/** One refresh. The route returns a URL only for an object this user owns. */
async function refreshOwnedUrl(url: string, signal: AbortSignal): Promise<string | null> {
  if (!isStudioStorageUrl(url)) return null
  try {
    const response = await fetch('/api/power-studio/resign-previews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [url] }),
      signal,
    })
    if (!response.ok) return null
    const body = await response.json() as { urls?: Record<string, string> }
    const next = body.urls?.[url]
    return typeof next === 'string' && next !== url ? next : null
  } catch (error) {
    if (aborted(signal, error)) throw error
    return null
  }
}

export function useBlobDownload() {
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(() => new Set())
  const requests = useRef(new Map<string, AbortController>())

  useEffect(() => {
    const active = requests.current
    return () => active.forEach(controller => controller.abort())
  }, [])

  const setBusy = useCallback((key: string, busy: boolean) => {
    setBusyKeys((current) => {
      if (current.has(key) === busy) return current
      const next = new Set(current)
      if (busy) next.add(key)
      else next.delete(key)
      return next
    })
  }, [])

  const download = useCallback(async (key: string, url: string, filename: string) => {
    if (requests.current.has(key)) return
    const controller = new AbortController()
    requests.current.set(key, controller)
    setBusy(key, true)
    const keep = (blob: Blob) => {
      const blobUrl = URL.createObjectURL(blob)
      save(blobUrl, filename)
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000)
    }
    try {
      const blob = await fetchBlob(url, controller.signal)
      if (controller.signal.aborted) return
      if (blob) { keep(blob); return }
      const fresh = await refreshOwnedUrl(url, controller.signal)
      if (controller.signal.aborted) return
      if (fresh) {
        const again = await fetchBlob(fresh, controller.signal)
        if (controller.signal.aborted) return
        if (again) { keep(again); return }
      }
      save(proxyHref(fresh ?? url, filename), filename)
    } catch (error) {
      if (aborted(controller.signal, error)) return
      toast.error(DOWNLOAD_ERROR)
    } finally {
      requests.current.delete(key)
      if (!controller.signal.aborted) setBusy(key, false)
    }
  }, [setBusy])

  return { download, busyKeys }
}

/** `ai-image-1a2b3c4d.webp`: the extension comes from the URL's path, PNG when it has none. */
export function imageDownloadName(id: string, url: string): string {
  let extension = 'png'
  try {
    const match = /\.([a-z0-9]{3,4})$/i.exec(new URL(url, 'https://a47.invalid').pathname)
    if (match) extension = match[1].toLowerCase()
  } catch {
    // Keep PNG for an unparsable URL.
  }
  return `ai-image-${id.slice(0, 8)}.${extension}`
}

export const videoDownloadName = (id: string) => `ai-video-${id.slice(0, 8)}.mp4`
