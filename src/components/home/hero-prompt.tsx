'use client'

/**
 * A47 New Direction · Hero prompt (Figma 48:1573: State = Filled / Empty), Home's generate bar. Ticket 726.
 * + HomeHero, the inset card it sits in (Figma 31:1148).
 * Goes to: src/components/home/hero-prompt.tsx
 * Replaces: the fixed "Quick creator" bar at the bottom of src/components/dashboard/DashboardCreatorHome.tsx
 *           (desktop). Keeps its hand-off: saveCreationPrefill() + router.push() to the picked studio.
 *
 * Box: surface/field, radius/card, padding 24 / 16 / 16 / 24, gap 32, max 856 wide.
 *   prompt: textarea, body/lg, text/primary; placeholder in text/placeholder ("Describe your idea, or add a
 *     reference…"). Grows with the text (ui/growing-textarea), then scrolls. Focus = text/primary border on
 *     the box, no ring (States board: "Text fields show focus by a text/primary border").
 *   toolbar: type chips (Video / Image / Audio: radiogroup, 40 high, pill, label/md, 18 px icon)
 *     + Create (Button › Primary pill, 44 high, arrow).
 *     Chip picked = accent/wash fill + accent/brand border and label (Fish 25 Sep: same as the studio media tabs).
 * Helper line under the box (body/sm, text/on-stage-muted, gap 12): "Continue in Video Studio to choose
 *   settings and generate." It carries the key behaviour, so Create points at it with aria-describedby.
 *
 * Create NEVER generates. It hands { type, prompt } to `onCreate`; the page stores the prefill and routes to
 * the studio, which opens with the prompt filled in (README › States).
 * Empty (prompt blank after trim): Create disabled, 40%, no hover.
 * Keyboard: chips = one tab stop, arrows move, Space/Enter picks (hooks/use-radio-group).
 *   ⌘/Ctrl + Enter in the prompt = Create, as ImagePromptBar does for Generate (TBC: not in the spec).
 *
 * TBC: max rows before the prompt scrolls (6 here); the "add a reference" in the placeholder has no control
 *   drawn on Home; the default type (Video, as drawn; today's Home defaults to Image); "Audio Studio" in the
 *   helper line for Audio; chip hover (surface/field, borrowed from "Option · hover").
 * Open question 3: does the prompt survive sign-up? Not this component's job, but the prefill TTL is 10 min.
 */

import { useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowRight, Image as ImageIcon, Music, SquarePlay, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { GrowingTextarea } from '@/components/ui/growing-textarea'
import { a47Button } from '@/components/creation/button-types'
import { useRadioGroup } from '@/hooks/use-radio-group'
import { cn } from '@/lib/utils'
import { StageMesh } from '@/components/shell/stage-mesh'

export type HeroType = 'video' | 'image' | 'audio'

const TYPES = ['video', 'image', 'audio'] as const satisfies readonly HeroType[]

const TYPE_META: Record<HeroType, { label: string; studio: string; icon: LucideIcon }> = {
  video: { label: 'Video', studio: 'Video Studio', icon: SquarePlay },
  image: { label: 'Image', studio: 'Image Studio', icon: ImageIcon },
  audio: { label: 'Audio', studio: 'Audio Studio', icon: Music },
}

export interface HeroPromptProps {
  /** Controlled prompt. Omit for uncontrolled (defaultValue). */
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  /** Controlled type. Omit for uncontrolled (defaultType, Video as drawn). */
  type?: HeroType
  defaultType?: HeroType
  onTypeChange?: (type: HeroType) => void
  /** Hand-off only. See CODE.md › Home for the saveCreationPrefill + router.push body. */
  onCreate: (handoff: { type: HeroType; prompt: string }) => void
  placeholder?: string
  /** id of the hero heading, so the prompt is labelled "What are we making today?". */
  labelledBy?: string
  /** Replaces the "continue in studio" line when Create generates in place. */
  helperText?: string
  /** Disables Create while a Home generate is in flight. */
  busy?: boolean
  className?: string
}

export function HeroPrompt({
  value,
  defaultValue = '',
  onValueChange,
  type,
  defaultType = 'video',
  onTypeChange,
  onCreate,
  placeholder = 'Describe your idea, or add a reference…',
  labelledBy,
  helperText,
  busy = false,
  className,
}: HeroPromptProps) {
  const [innerValue, setInnerValue] = useState(defaultValue)
  const [innerType, setInnerType] = useState<HeroType>(defaultType)
  const prompt = value ?? innerValue
  const picked = type ?? innerType
  const helperId = useId()
  const fallbackLabelId = useId()

  const setPrompt = (next: string) => {
    if (value === undefined) setInnerValue(next)
    onValueChange?.(next)
  }
  const setType = (next: HeroType) => {
    if (type === undefined) setInnerType(next)
    onTypeChange?.(next)
  }

  const { getRadioProps } = useRadioGroup({ options: TYPES, value: picked, onChange: setType })
  const canCreate = prompt.trim().length > 0 && !busy
  const create = () => {
    if (canCreate) onCreate({ type: picked, prompt: prompt.trim() })
  }

  const onPromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      create()
    }
  }

  return (
    <div className={cn('flex w-full max-w-[856px] flex-col gap-3', className)}>
      <div className="flex flex-col gap-8 rounded-card border border-transparent bg-muted pb-4 pl-6 pr-4 pt-6 transition-colors duration-150 has-[textarea:focus]:border-foreground">
        {!labelledBy && (
          <span id={fallbackLabelId} className="sr-only">
            What do you want to make?
          </span>
        )}
        <GrowingTextarea
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={onPromptKeyDown}
          placeholder={placeholder}
          aria-labelledby={labelledBy ?? fallbackLabelId}
          minRows={1}
          maxRows={6}
          expandable={false}
          className="type-body-lg w-full border-0 bg-transparent p-0 text-foreground placeholder:text-placeholder focus-visible:outline-none"
        />

        <div className="flex items-center justify-between gap-3">
          <div role="radiogroup" aria-label="Create in" className="flex gap-3">
            {TYPES.map((option) => {
              const meta = TYPE_META[option]
              const Icon = meta.icon
              const on = option === picked
              return (
                <button
                  key={option}
                  {...getRadioProps(option)}
                  className={cn(
                    'a47-press type-label-md flex h-10 items-center gap-2 rounded-pill border px-4',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-muted',
                    on ? 'border-primary bg-accent text-primary' : 'border-input bg-card text-foreground hover-fine:bg-muted',
                  )}
                >
                  <Icon aria-hidden="true" className="size-[18px]" strokeWidth={1.75} />
                  {meta.label}
                </button>
              )
            })}
          </div>

          <Button
            type="button"
            disabled={!canCreate}
            onClick={create}
            aria-describedby={helperId}
            className={cn(a47Button({ type: 'primaryPill' }), 'focus-visible:ring-offset-muted')}
          >
            {busy ? 'Creating…' : 'Create'}
            {busy ? null : <ArrowRight strokeWidth={1.75} aria-hidden="true" />}
          </Button>
        </div>
      </div>

      <p id={helperId} className="type-body-sm text-stage-muted">
        {helperText ?? `Continue in ${TYPE_META[picked].studio} to choose settings and generate.`}
      </p>
    </div>
  )
}

/**
 * The Home hero card: surface/stage-deep + the shared mesh layer (<StageMesh>), 488 high at 1440, content
 * centred with gap 32: headline (display/lg, text/on-stage) → HeroPrompt → quick actions.
 * Pass `titleId` to HeroPrompt's `labelledBy`.
 * The mesh is composed for each stage's own size.
 */
export function HomeHero({
  title = 'What are we making today?',
  titleId,
  children,
  className,
  showCopy = true,
}: {
  title?: string
  titleId: string
  children: ReactNode
  className?: string
  /** Keep the hero shell up, but hide the headline and prompt until cover images are ready. */
  showCopy?: boolean
}) {
  return (
    <section
      {...(showCopy
        ? { 'aria-labelledby': titleId }
        : { 'aria-busy': true, 'aria-label': 'Loading covers' })}
      className={cn('stage-deep-surface flex min-h-[488px] flex-col items-center justify-center gap-8 px-6 py-12', className)}
    >
      <StageMesh />
      {showCopy && (
        <>
          <h1 id={titleId} className="type-display-lg text-center text-stage-foreground">
            {title}
          </h1>
          {children}
        </>
      )}
    </section>
  )
}
