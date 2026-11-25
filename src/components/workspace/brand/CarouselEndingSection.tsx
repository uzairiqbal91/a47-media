'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  CAROUSEL_ENDING_LINE_MAX_CHARS,
  isCarouselEnding,
  type CarouselEnding,
} from '@/lib/brand/carousel-ending-setting'
import { BrandTile } from './BrandTile'

/**
 * ENG-2330 — Brand Setup › Identity › how a product brand's carousels end. One choice of three; the follow card is
 * the follow switch itself (`always_end_card`, ENG-997), so there is no second switch to disagree with it. Saved
 * through the brand-kit route, which refuses it for any other brand. Only a product brand's Identity renders this tile.
 */

const CHOICES: ReadonlyArray<{ value: CarouselEnding; label: string; help: string }> = [
  {
    value: 'product',
    label: 'On the product',
    help: 'Your saved product photo and the product\'s name. When no saved photo shows exactly the one product the carousel is about, it ends on the last point.',
  },
  { value: 'last_point', label: 'On the last point', help: 'The last slide is the last tip or fact. No closing card.' },
  { value: 'follow', label: 'On a follow card', help: 'The last slide says "Follow (your brand) for more".' },
]

const SAVED: Record<CarouselEnding, string> = {
  product: 'New carousels end on the product.',
  last_point: 'New carousels end on the last point.',
  follow: 'New carousels end on a follow card.',
}

interface EndingState {
  ending: CarouselEnding
  line: string | null
}

function toState(raw: unknown): EndingState | null {
  const value = raw as { ending?: unknown; line?: unknown } | null | undefined
  return value && isCarouselEnding(value.ending)
    ? { ending: value.ending, line: typeof value.line === 'string' ? value.line : null }
    : null
}

/** The choice itself, with no reads or writes of its own. */
export function CarouselEndingChoice({
  state,
  line,
  canEdit,
  saving = false,
  onChoose,
  onLine,
  onSaveLine,
}: {
  state: EndingState
  line: string
  canEdit: boolean
  saving?: boolean
  onChoose?: (ending: CarouselEnding) => void
  onLine?: (line: string) => void
  onSaveLine?: () => void
}) {
  const typed = line.replace(/\s+/g, ' ').trim()
  return (
    <BrandTile
      title="How a carousel ends"
      note="The last slide of every new carousel. The call to action stays in the caption."
      testId="carousel-ending-tile"
      action={saving ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Saving" /> : undefined}
    >
      <fieldset className="space-y-2.5" disabled={!canEdit}>
        <legend className="sr-only">How a carousel ends</legend>
        {CHOICES.map((choice) => (
          <label key={choice.value} className="flex cursor-pointer items-start gap-3">
            <input
              type="radio"
              name="carousel-ending"
              value={choice.value}
              checked={state.ending === choice.value}
              onChange={() => onChoose?.(choice.value)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
            />
            <span className="space-y-0.5">
              <span className="block font-sans text-sm text-foreground">{choice.label}</span>
              <span className="block font-sans text-xs text-muted-foreground">{choice.help}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {state.ending === 'product' && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <label htmlFor="carousel-ending-line" className="block font-sans text-xs text-muted-foreground">
              A short line under the name (optional)
            </label>
            <Input
              id="carousel-ending-line"
              value={line}
              onChange={(event) => onLine?.(event.target.value)}
              disabled={!canEdit || saving}
              maxLength={CAROUSEL_ENDING_LINE_MAX_CHARS}
              placeholder="Baked fresh every morning"
            />
          </div>
          {canEdit && (
            <Button type="button" variant="outline" disabled={saving || typed === (state.line ?? '')} onClick={() => onSaveLine?.()}>
              Save line
            </Button>
          )}
        </div>
      )}
      <p className="font-sans text-xs text-muted-foreground">
        A request that says how the last slide ends wins for that carousel. Copy kept exactly as written is never changed, and carousels already made stay as they are.
      </p>
    </BrandTile>
  )
}

export function CarouselEndingSection({ workspaceId, canEdit = true }: { workspaceId: string; canEdit?: boolean }) {
  const [state, setState] = useState<EndingState | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const saved = useRef<EndingState | null>(null)
  /** Saves run one after another: the last choice made is the one kept, however fast they come. */
  const queue = useRef<Promise<void>>(Promise.resolve())
  const waiting = useRef(0)
  const [line, setLine] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const response = await fetch(`/api/w/${workspaceId}/brand-kit`)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const read = toState((await response.json())?.carouselEnding)
        if (cancelled || !read) return
        saved.current = read
        setState(read)
        setLine(read.line ?? '')
      } catch (error) {
        console.error('[CarouselEndingSection] load error:', error)
        if (!cancelled) setLoadFailed(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  if (loadFailed) {
    return (
      <BrandTile title="How a carousel ends" testId="carousel-ending-tile">
        <p className="font-sans text-xs text-destructive">This setting could not be loaded. Reload the page to see or change it.</p>
      </BrandTile>
    )
  }
  // Not read yet (or a server that says this is no product brand).
  if (!state) return null

  function save(body: { carousel_ending?: CarouselEnding; carousel_ending_line?: string | null }, success: string) {
    waiting.current += 1
    setSaving(true)
    queue.current = queue.current.then(() => saveNow(body, success))
  }

  async function saveNow(body: { carousel_ending?: CarouselEnding; carousel_ending_line?: string | null }, success: string) {
    const before = saved.current
    try {
      const response = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const payload = await response.json().catch(() => ({}))
      const stored = toState(payload.carouselEnding)
      if (!response.ok || !stored) throw new Error(payload.error ?? 'Could not save how carousels end')
      saved.current = stored
      if (waiting.current === 1) setState(stored)
      // Choosing an ending never throws away a line typed but not yet saved.
      if (body.carousel_ending_line !== undefined) setLine(stored.line ?? '')
      toast.success(success)
    } catch (error) {
      // What is on screen is what is saved.
      if (body.carousel_ending && before && waiting.current === 1) setState(before)
      toast.error(error instanceof Error ? error.message : 'Could not save how carousels end')
    } finally {
      waiting.current -= 1
      if (waiting.current === 0) setSaving(false)
    }
  }

  const typed = line.replace(/\s+/g, ' ').trim()
  return (
    <CarouselEndingChoice
      state={state}
      line={line}
      canEdit={canEdit}
      saving={saving}
      onChoose={(ending) => {
        setState({ ...state, ending })
        save({ carousel_ending: ending }, SAVED[ending])
      }}
      onLine={setLine}
      onSaveLine={() => save({ carousel_ending_line: typed || null }, typed ? 'The line will show on the last slide.' : 'The last slide shows the name only.')}
    />
  )
}
