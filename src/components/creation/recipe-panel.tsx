'use client'

/**
 * A47 New Direction · Recipe panel. ENG-1064.
 * Design: the example dialog on the UGC template options page (Option A, Fish, 5 Oct).
 *   https://claude.ai/artifact/AwSywjqMupRBZufJMtSvC2 · source 04_Design/prototypes/source/ugc-template/
 *
 * One way to show how something was made, in every studio:
 *   RecipePrompt   the prompt in a box, copy icon in the top-right corner, 4 lines then "See more".
 *   RecipeInputs   "You add": the photos or clips the recipe needs, as labelled thumbnails.
 *   RecipeSettings settings as chips (model, length, ratio, resolution), not label/value rows.
 *   RecipePanel    all of the above in order, with tags + a Fraunces title on top and the actions in a
 *                  footer that stays put while the body scrolls. RecipeDialog puts it next to the media.
 *
 * Two tones. `stage` is the dark panel (Home recipes, Video templates, Power Studio). `light` is the
 * white side panel of the Image / Video / Audio previews, which keep their own header and actions and use
 * the pieces only. A section with no data is left out: no placeholders, no "TBC" in the product.
 * On the stage nothing has a white outline (Fish, 6 Oct): boxes, tags, slots and the footer are soft fills,
 * as in Claude's dark mode. No cost line either: the studio's Run / Generate button already shows it.
 */

import { useLayoutEffect, useRef, useState, type ElementType, type ReactNode } from 'react'
import { Check, Copy, Image as ImageIcon, Package, User, Video, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { a47Button } from '@/components/creation/button-types'
import { useCopyText } from '@/components/creation/use-copy-text'
import { cn } from '@/lib/utils'

export type RecipeTone = 'stage' | 'light'

/** Secondary actions on the dark panel: a soft fill, no outline (Fish, 6 Oct). Goes on a47Button({ type: 'outline' }). */
export const RECIPE_STAGE_SECONDARY = 'border-transparent bg-stage-foreground/[0.08] hover:bg-stage-foreground/[0.08] hover-fine:bg-stage-foreground/[0.12]'

const TONE = {
  stage: {
    text: 'text-stage-foreground',
    muted: 'text-stage-muted',
    box: 'bg-stage-foreground/[0.06]',
    chip: 'bg-stage-foreground/[0.08] text-stage-foreground',
    tag: 'bg-stage-foreground/[0.08] text-stage-foreground',
    link: 'text-stage-accent hover-fine:text-stage-foreground',
    icon: 'text-stage-muted hover:bg-transparent hover:text-stage-muted hover-fine:bg-stage-control hover-fine:text-stage-foreground focus-visible:ring-stage-accent focus-visible:ring-offset-0',
    thumb: 'bg-stage-foreground/[0.06] text-stage-muted',
    footer: 'bg-stage-card',
    secondary: RECIPE_STAGE_SECONDARY,
  },
  light: {
    text: 'text-foreground',
    muted: 'text-muted-foreground',
    box: 'border border-border bg-muted',
    chip: 'bg-muted text-foreground',
    tag: 'border border-input text-foreground',
    link: 'text-primary hover-fine:text-foreground',
    icon: 'text-muted-foreground hover:bg-transparent hover:text-muted-foreground hover-fine:bg-card hover-fine:text-foreground focus-visible:ring-ring focus-visible:ring-offset-0',
    thumb: 'border border-border bg-muted text-muted-foreground',
    footer: 'border-t border-border bg-card',
    secondary: '',
  },
} satisfies Record<RecipeTone, Record<string, string>>

/** Section label: "Prompt", "You add", "Settings". Sentence case, 13 px, semibold. */
export function RecipeSectionLabel({ tone = 'stage', children, hint }: { tone?: RecipeTone; children: ReactNode; hint?: ReactNode }) {
  return (
    <h3 className={cn('type-label-sm mb-2.5 flex items-center justify-between gap-2 font-semibold', TONE[tone].text)}>
      {children}
      {hint && <span className={cn('type-caption font-normal', TONE[tone].muted)}>{hint}</span>}
    </h3>
  )
}

export function RecipePrompt({ prompt, tone = 'stage', label = 'Prompt', lines = 4 }: { prompt: string; tone?: RecipeTone; label?: string; lines?: number }) {
  const t = TONE[tone]
  const text = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const { copied, copy } = useCopyText({ toastLabel: `${label} copied` })

  // Collapse again whenever the prompt changes (← → between items), then measure.
  useLayoutEffect(() => setExpanded(false), [prompt])
  useLayoutEffect(() => {
    const node = text.current
    if (!node || expanded) return
    const measure = () => setOverflows(node.scrollHeight > node.clientHeight + 2)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [prompt, expanded])

  return (
    <section data-recipe="prompt">
      <RecipeSectionLabel tone={tone}>{label}</RecipeSectionLabel>
      <div className={cn('relative grid justify-items-start gap-1 rounded-card py-3 pl-3.5 pr-11', t.box)}>
        <Button
          type="button"
          size="icon"
          onClick={() => void copy(prompt)}
          aria-label={copied ? `${label} copied` : `Copy ${label.toLowerCase()}`}
          title={copied ? 'Copied' : `Copy ${label.toLowerCase()}`}
          className={cn('a47-press-icon absolute right-1.5 top-1.5 size-8 rounded-control bg-transparent p-0 [&_svg]:size-4', t.icon)}
        >
          {copied ? <Check strokeWidth={1.75} aria-hidden="true" /> : <Copy strokeWidth={1.75} aria-hidden="true" />}
        </Button>
        <p
          ref={text}
          className={cn('type-body-sm whitespace-pre-wrap break-words', t.text)}
          style={expanded ? undefined : { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines, overflow: 'hidden' }}
        >
          {prompt}
        </p>
        {(overflows || expanded) && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
            className={cn('type-label-sm mt-1.5 rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', t.link)}
          >
            {expanded ? 'See less' : 'See more'}
          </button>
        )}
      </div>
    </section>
  )
}

export type RecipeInput = {
  label: string
  /** The photo or poster. Null draws an empty, dashed slot with the kind's icon. */
  src?: string | null
  kind?: 'person' | 'product' | 'image' | 'video'
}

const INPUT_ICON: Record<NonNullable<RecipeInput['kind']>, LucideIcon> = { person: User, product: Package, image: ImageIcon, video: Video }

export function RecipeInputs({ inputs, tone = 'stage', label = 'You add', hint }: { inputs: RecipeInput[]; tone?: RecipeTone; label?: string; hint?: ReactNode }) {
  const t = TONE[tone]
  if (inputs.length === 0) return null
  return (
    <section data-recipe="inputs">
      <RecipeSectionLabel tone={tone} hint={hint}>{label}</RecipeSectionLabel>
      <ul className="flex flex-wrap gap-3">
        {inputs.map((input) => {
          const Icon = INPUT_ICON[input.kind ?? 'image']
          return (
            <li key={input.label} className="w-[88px]">
              <div className={cn('grid size-[88px] place-items-center overflow-hidden rounded-card', t.thumb, !input.src && tone === 'light' && 'border-dashed')}>
                {input.src
                  ? <img src={input.src} alt={input.label} className="size-full object-cover" />
                  : <Icon strokeWidth={1.5} className="size-5" aria-hidden="true" />}
              </div>
              <span className={cn('type-caption mt-1.5 block', t.muted)}>{input.label}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export type RecipeSetting = { label: string; value: string }

/** Labels whose value reads on its own ("5 s", "9:16", "720p", "Seedance 2.0"): the chip shows the value only. */
const SELF_EXPLANATORY = new Set(['model', 'length', 'duration', 'ratio', 'aspect ratio', 'resolution', 'size', 'format', 'quality', 'shape'])

export function RecipeSettings({ settings, tone = 'stage', label = 'Settings' }: { settings: RecipeSetting[]; tone?: RecipeTone; label?: string }) {
  const t = TONE[tone]
  const rows = settings.filter((row) => row.value.trim() !== '')
  if (rows.length === 0) return null
  return (
    <section data-recipe="settings">
      <RecipeSectionLabel tone={tone}>{label}</RecipeSectionLabel>
      <ul className="flex flex-wrap gap-2">
        {rows.map((row, index) => {
          const valueOnly = SELF_EXPLANATORY.has(row.label.toLowerCase())
          return (
            <li
              key={`${row.label}-${index}`}
              title={`${row.label}: ${row.value}`}
              className={cn('type-caption inline-flex h-7 max-w-full items-center gap-1.5 truncate rounded-pill px-3', t.chip)}
            >
              {valueOnly ? <span className="sr-only">{row.label}: </span> : <span className={t.muted}>{row.label}</span>}
              <span className="truncate">{row.value}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export type RecipeAction = { label: string; icon?: LucideIcon; onSelect: () => void; disabled?: boolean }

export interface RecipePanelProps {
  tone?: RecipeTone
  /** "Talking head", "UGC ad template". Small outline chips above the title. */
  tags?: string[]
  title: ReactNode
  /** The element the title renders as. RecipeDialog passes Radix's DialogTitle. */
  titleAs?: ElementType
  /** One line under the title (body/sm, muted). */
  description?: ReactNode
  descriptionAs?: ElementType
  prompt?: string | null
  inputs?: RecipeInput[]
  inputsHint?: ReactNode
  settings?: RecipeSetting[]
  /** Anything after Settings: "More from this template", audio references. */
  children?: ReactNode
  primary: RecipeAction
  secondary?: RecipeAction[]
  /** One line of help under the actions. */
  footnote?: ReactNode
  className?: string
}

export function RecipePanel({
  tone = 'stage', tags = [], title, titleAs: Title = 'h2', description, descriptionAs: Description = 'p',
  prompt, inputs = [], inputsHint, settings = [], children, primary, secondary = [], footnote, className,
}: RecipePanelProps) {
  const t = TONE[tone]
  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', className)}>
      <div className="flex flex-col gap-6 px-6 pb-4 pt-7 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain">
        <header className="flex flex-col gap-2">
          {tags.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {tags.map((tag) => (
                <li key={tag} className={cn('type-caption inline-flex h-6 items-center rounded-pill px-2.5', t.tag)}>{tag}</li>
              ))}
            </ul>
          )}
          <Title className={cn('type-heading-md', t.text)}>{title}</Title>
          {description && <Description className={cn('type-body-sm', t.muted)}>{description}</Description>}
        </header>
        {prompt && <RecipePrompt prompt={prompt} tone={tone} />}
        <RecipeInputs inputs={inputs} tone={tone} hint={inputsHint} />
        <RecipeSettings settings={settings} tone={tone} />
        {children}
      </div>
      <footer className={cn('sticky bottom-0 flex shrink-0 flex-col gap-2.5 px-6 pb-6 pt-4', t.footer)}>
        <Button type="button" disabled={primary.disabled} onClick={primary.onSelect} className={cn(a47Button({ type: 'primary' }), 'w-full')}>
          {primary.icon && <primary.icon strokeWidth={1.75} aria-hidden="true" />}
          {primary.label}
        </Button>
        {secondary.map((action) => (
          <Button
            key={action.label}
            type="button"
            disabled={action.disabled}
            onClick={action.onSelect}
            className={cn(a47Button({ type: tone === 'stage' ? 'outline' : 'secondary' }), 'h-11 w-full', t.secondary)}
          >
            {action.icon && <action.icon strokeWidth={1.75} aria-hidden="true" />}
            {action.label}
          </Button>
        ))}
        {footnote && <p className={cn('type-caption text-center', t.muted)}>{footnote}</p>}
      </footer>
    </div>
  )
}
