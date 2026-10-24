'use client'

/**
 * ENG-1624 (ENG-1620 piece 2) — "Ask @creator for permission" under a reposted clip's credit: a
 * ready-written message to copy (and edit), and the quickest way to reach them. The team sends it;
 * nothing is sent for them. Callers key it by creator and post, so a swapped clip starts a fresh message.
 */
import { useEffect, useId, useRef, useState } from 'react'

import { creatorName, permissionLink, permissionMessage } from '@/lib/clip-reel/creator-permission'

export function AskCreatorPermission({ handle, platform, postUrl, note }: { handle: string; platform: string; postUrl: string; note?: string | null }) {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState(() => permissionMessage({ handle, platform, postUrl }))
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null)
  const id = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open) box.current?.focus()
    else if (wasOpen.current) opener.current?.focus()
    wasOpen.current = open
  }, [open])

  if (!handle.trim()) return null
  const link = permissionLink(platform, handle, postUrl)
  const name = creatorName(handle)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message)
      setCopied('yes')
    } catch {
      setCopied('failed')
    }
  }

  if (!open) {
    return (
      <button ref={opener} type="button" onClick={() => setOpen(true)} className="inline-flex min-h-[44px] items-center text-[12px] font-semibold underline underline-offset-2">
        Ask {name} for permission
      </button>
    )
  }
  return (
    <div className="space-y-2 rounded-md border border-border p-3" data-testid="ask-creator-permission">
      <p className="text-[12px] text-muted-foreground">Copy this message (edit it if you like), then send it to {name}. Post the clip once they say yes.</p>
      {note && <p className="text-[12px] text-muted-foreground">{note}</p>}
      <label className="sr-only" htmlFor={id}>Message to {name}</label>
      <textarea
        ref={box}
        id={id}
        value={message}
        onChange={(e) => { setMessage(e.target.value); setCopied(null) }}
        rows={6}
        className="w-full rounded-sm border border-input bg-transparent px-2 py-1.5 text-[12px] focus-visible:border-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={copy} className="inline-flex min-h-[44px] items-center rounded-md bg-primary px-3 text-[12px] font-semibold text-primary-foreground">
          {copied === 'yes' ? 'Copied' : 'Copy message'}
        </button>
        {link && (
          <a href={link.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center rounded-md border border-border px-3 text-[12px] font-semibold">
            {link.label}
          </a>
        )}
        <button type="button" onClick={() => setOpen(false)} className="inline-flex min-h-[44px] items-center px-2 text-[12px] text-muted-foreground underline underline-offset-2">
          Close
        </button>
      </div>
      {copied === 'failed' && <p role="alert" className="text-[12px] text-amber-900">Could not copy. Select the message and copy it by hand.</p>}
    </div>
  )
}
