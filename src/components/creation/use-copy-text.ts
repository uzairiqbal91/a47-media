'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

/**
 * Copy text with one feedback pattern for every studio: the button shows a check for 1.6 s and a toast
 * confirms it. Falls back to a hidden textarea where the Clipboard API isn't available (http previews).
 * ENG-1064.
 */
export function useCopyText({ toastLabel = 'Copied', resetMs = 1600 }: { toastLabel?: string; resetMs?: number } = {}) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const copy = useCallback(async (text: string) => {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text)
      else copyWithTextarea(text)
    } catch {
      try {
        copyWithTextarea(text)
      } catch {
        toast.error("Couldn't copy. Select the text and copy it instead.")
        return false
      }
    }
    setCopied(true)
    toast.success(toastLabel)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), resetMs)
    return true
  }, [resetMs, toastLabel])

  return { copied, copy }
}

function copyWithTextarea(text: string) {
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.appendChild(field)
  field.select()
  const ok = document.execCommand('copy')
  field.remove()
  if (!ok) throw new Error('copy failed')
}
