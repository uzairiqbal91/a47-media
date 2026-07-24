'use client'

import { useState } from 'react'
import { Check, Copy, AlertCircle } from 'lucide-react'
import { marked } from 'marked'

/**
 * Per-article Copy (ENG-31, R4/R6): places the article on the clipboard as formatted rich text
 * (`text/html`, rendered from the markdown body) so a paste into Google Docs/Word keeps
 * headings/lists/emphasis, with a `text/plain` flavor carrying the source markdown for plain
 * targets. Falls back to `writeText(markdown)` where `ClipboardItem` is unavailable.
 *
 * The "Copied!" affordance shows only after the clipboard write resolves; a rejection shows a
 * brief failure state instead of a false success.
 */
export function CopyArticleButton({ markdown, className = '' }: { markdown: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')

  async function handleCopy() {
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        // Synchronous generation inside the click handler (marked is sync), and Promise-valued
        // flavors — both preserve the user-activation the async clipboard write needs.
        const html = marked.parse(markdown, { async: false, gfm: true })
        const item = new ClipboardItem({
          'text/html': Promise.resolve(new Blob([html], { type: 'text/html' })),
          'text/plain': Promise.resolve(new Blob([markdown], { type: 'text/plain' })),
        })
        await navigator.clipboard.write([item])
      } else {
        await navigator.clipboard.writeText(markdown)
      }
      setState('copied')
      setTimeout(() => setState('idle'), 2000)
    } catch (error) {
      console.error('Failed to copy article:', error)
      setState('failed')
      setTimeout(() => setState('idle'), 2500)
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground hover:text-foreground transition-colors ${className}`}
    >
      {state === 'copied' ? (
        <>
          <Check className="h-4 w-4" />
          Copied!
        </>
      ) : state === 'failed' ? (
        <>
          <AlertCircle className="h-4 w-4" />
          Copy failed
        </>
      ) : (
        <>
          <Copy className="h-4 w-4" />
          Copy
        </>
      )}
    </button>
  )
}
