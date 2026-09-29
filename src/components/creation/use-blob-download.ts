'use client'

/**
 * Download a signed media URL under our own filename, one at a time, for the new-look audio rows.
 * Same approach as SoundSceneHistoryList's SceneDownload: fetch the file (no cookies), save it through a
 * blob URL so `download` names it (the attribute is ignored for cross-origin links), revoke it later
 * (Firefox can start the save after click() returns). Errors stay per row.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

export function useBlobDownload() {
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])

  const download = useCallback(async (key: string, url: string, filename: string) => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusyKey(key)
    setErrors((current) => {
      if (!(key in current)) return current
      const next = { ...current }
      delete next[key]
      return next
    })
    let blobUrl: string | null = null
    let anchor: HTMLAnchorElement | null = null
    try {
      const response = await fetch(url, { credentials: 'omit', cache: 'no-store', signal: controller.signal })
      if (!response.ok) throw new Error('Download failed')
      const blob = await response.blob()
      if (controller.signal.aborted) return
      blobUrl = URL.createObjectURL(blob)
      anchor = document.createElement('a')
      anchor.href = blobUrl
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
    } catch {
      if (!controller.signal.aborted) {
        setErrors((current) => ({ ...current, [key]: 'Could not download this audio. Refresh the page for a fresh link and try again.' }))
      }
    } finally {
      anchor?.remove()
      if (blobUrl) {
        const saved = blobUrl
        setTimeout(() => URL.revokeObjectURL(saved), 10_000)
      }
      request.current = null
      if (!controller.signal.aborted) setBusyKey(null)
    }
  }, [])

  return { download, busyKey, errors }
}
