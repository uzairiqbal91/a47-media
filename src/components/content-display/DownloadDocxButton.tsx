'use client'

import { useState } from 'react'
import { AlertCircle, FileDown, Loader2 } from 'lucide-react'
import { articleDocxFilename, buildArticleDocx, DOCX_MIME_TYPE } from '@/lib/export/docx'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'

/**
 * Per-article "Download as .docx" (ENG-31, R5/R6). Builds the Word document client-side (the
 * `docx` dep dynamic-imports on first use, so a slow first click is a real state, not a hang),
 * then hands it to the browser via a blob anchor — mirroring `downloadText`'s mechanics.
 *
 * `heroImageUrl` is separate from `markdown` because the hero IS separate: it lives on the output
 * row, not in the body text, so a caller that renders one on screen must hand it in or the
 * download silently loses the article's main picture. In-body images need no such argument — they
 * are `![](…)` tokens the builder finds for itself.
 */
export function DownloadDocxButton({
  markdown,
  title,
  heroImageUrl,
  waitingReason,
  className = '',
}: {
  markdown: string
  title?: string
  heroImageUrl?: string
  /**
   * ENG-859 — set while the article's pictures are still being made. The file is built from what is
   * on screen, so exporting now would ship a document without the cover and in-body pictures that
   * are about to land (the ENG-309 defect, by timing instead of by wiring).
   */
  waitingReason?: string
  className?: string
}) {
  const [state, setState] = useState<'idle' | 'working' | 'failed'>('idle')

  async function handleDownload() {
    if (state === 'working' || waitingReason) return
    setState('working')
    try {
      // ENG-588 — pictures are fetched from their stored links, not the screen's hour-long signed
      // ones (a panel left open past the hour would otherwise export without them). The builder
      // fetches each stored link through `/api/media/download`, which redirects to a short-lived
      // signed link after its access check, so this keeps working when the buckets go private (step 2).
      const blob = await buildArticleDocx(durableDisplayLinks(markdown), title, {
        heroImageUrl: heroImageUrl ? durableDisplayLinks(heroImageUrl) : heroImageUrl,
      })
      const file = new Blob([blob], { type: DOCX_MIME_TYPE })
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = url
      link.download = articleDocxFilename(title)
      link.click()
      // Defer the revoke: some browsers (notably Firefox) start the download fetch asynchronously
      // after click(), and revoking synchronously can cancel it. A short delay lets it start.
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      setState('idle')
    } catch (error) {
      console.error('Failed to build .docx:', error)
      setState('failed')
      setTimeout(() => setState('idle'), 3000)
    }
  }

  return (
    <button
      type="button"
      onClick={handleDownload}
      disabled={state === 'working' || Boolean(waitingReason)}
      title={waitingReason}
      className={`inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground hover:text-foreground transition-colors disabled:opacity-60 ${className}`}
    >
      {waitingReason ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          Waiting for pictures
        </>
      ) : state === 'working' ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          Preparing…
        </>
      ) : state === 'failed' ? (
        <>
          <AlertCircle className="h-4 w-4" />
          Export failed
        </>
      ) : (
        <>
          <FileDown className="h-4 w-4" />
          Download .docx
        </>
      )}
    </button>
  )
}
