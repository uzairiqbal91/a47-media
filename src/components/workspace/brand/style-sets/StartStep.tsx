'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Film, LayoutGrid, Loader2, Upload } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { StartRoundInput } from '@/lib/brand/style-set-generator'

/**
 * ENG-1544 step 1 — Start, round 2 (Fish, 23 Oct, after testing the preview): one question on the
 * screen. Carousel or Reel, nothing else. Picking Carousel reveals one row: paste a link (the main
 * field) or upload files (secondary). Reel goes to today's "Learn a look" on Styles until the reel
 * generator lands in Phase 3. No price here: it shows once, on the Paint button, before anything
 * is charged. The "Use as is" switch is gone; saving an example as-is stays in Sources & pictures.
 */
export function StartStep({
  reelHref,
  busy,
  onContinue,
}: {
  /** Where Reel goes today: Styles › Video styles › Learn a look, opened on reels. */
  reelHref: string
  busy: boolean
  onContinue: (input: StartRoundInput) => void
}) {
  const [format, setFormat] = useState<'carousel' | null>(null)
  const [link, setLink] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const linkInput = useRef<HTMLInputElement>(null)

  const previews = useMemo(
    () => files.map((file) => ({ name: file.name, url: file.type.startsWith('image/') && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null })),
    [files],
  )
  useEffect(() => () => { previews.forEach((p) => { if (p.url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(p.url) }) }, [previews])
  useEffect(() => { if (format === 'carousel') linkInput.current?.focus() }, [format])

  const ready = link.trim().length > 0 || files.length > 0

  function addFiles(list: FileList | null) {
    if (!list) return
    const picked = Array.from(list).filter((file) => file.type.startsWith('image/') || file.type === 'application/pdf')
    if (picked.length === 0) return
    setFiles((prev) => [...prev, ...picked].slice(0, 12))
    setLink('')
  }

  function submit() {
    if (!ready || busy) return
    onContinue({
      kind: 'image_carousel',
      mode: 'make_it_mine',
      source: files.length > 0 ? { files } : { instagramPostUrl: link.trim() },
    })
  }

  const choice = 'flex flex-col items-start gap-3 rounded-lg border bg-card p-6 text-left transition-colors'

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-6" data-testid="style-set-start">
      <h2 className="font-sans text-base font-semibold text-foreground">What are you making a style for?</h2>

      <div role="radiogroup" aria-label="Format" className="grid gap-4 md:grid-cols-2">
        <button
          type="button"
          role="radio"
          aria-checked={format === 'carousel'}
          onClick={() => setFormat('carousel')}
          className={cn(choice, format === 'carousel' ? 'border-primary ring-[3px] ring-primary/10' : 'border-border hover:border-foreground/40')}
          data-testid="start-carousel"
        >
          <span className={cn('flex h-11 w-11 items-center justify-center rounded-md', format === 'carousel' ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground')}>
            <LayoutGrid className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-sans text-lg font-semibold text-foreground">Carousel</span>
          <span className="font-sans text-sm text-muted-foreground">Slides for Instagram carousels and graphics.</span>
        </button>
        <Link
          href={reelHref}
          className={cn(choice, 'border-border text-foreground no-underline hover:border-foreground/40')}
          data-testid="start-reel"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-md bg-muted text-foreground">
            <Film className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-sans text-lg font-semibold">Reel</span>
          <span className="font-sans text-sm text-muted-foreground">One upright video. Learned from example reels you like.</span>
        </Link>
      </div>

      {format === 'carousel' && (
        <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-6" data-testid="start-source">
          <h3 className="font-sans text-base font-semibold text-foreground">Show us a carousel you like</h3>
          {files.length === 0 ? (
            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                ref={linkInput}
                type="url"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
                placeholder="Paste an Instagram post link"
                aria-label="Instagram post link"
                className="h-12 min-w-0 flex-1 rounded-md border border-border bg-card px-4 font-sans text-base text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
              />
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-md border border-border bg-card px-4 font-sans text-sm font-medium text-foreground hover:border-foreground"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                Upload files
              </button>
              <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,application/pdf,.pdf" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-1.5">
                {previews.map((preview, index) => (
                  <span key={`${preview.name}-${index}`} className="relative block h-28 w-[84px] overflow-hidden rounded border border-border bg-muted">
                    {preview.url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={preview.url} alt={`Example slide ${index + 1}`} className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center p-1 text-center font-sans text-xs text-muted-foreground">PDF</span>
                    )}
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-3 font-sans text-sm text-muted-foreground">
                <span>{files.length} file{files.length === 1 ? '' : 's'}</span>
                <button type="button" className="font-medium text-primary hover:underline" onClick={() => setFiles([])}>Remove</button>
              </div>
            </div>
          )}
          <div className="flex items-center justify-end border-t border-border pt-4">
            <button
              type="button"
              onClick={submit}
              disabled={!ready || busy}
              className="inline-flex h-11 items-center gap-2 rounded-md bg-primary px-5 font-sans text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              data-testid="start-continue"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Read my example
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
