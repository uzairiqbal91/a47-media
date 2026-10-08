'use client'

/**
 * Power Studio · template page, Option A "Inspiration wall" (Fish, 5 Oct), on Ken's wired templates (6 Oct).
 * Design: https://claude.ai/artifact/AwSywjqMupRBZufJMtSvC2 · 04_Design/prototypes/source/ugc-template/
 *
 * Opened from a UGC ad or Product hero card. Title band (back, crumb, Fraunces title, one line,
 * Start blank + Use this template) over a blurred wash of the template's clip, no border. Then
 * "Templates": Ken's two templates as 9:16 tiles, the open one marked.
 *   Hover / focus: the clip plays muted (not with reduced motion), a small rust Recreate pill shows and
 *   the edge glows rust (`.ugc-tile` in globals.css).
 *   Click: the recipe dialog (creation/recipe-dialog, ENG-1064). Its prompt, inputs and settings all come
 *   from the template's own graph, so they match what the canvas opens with. No cost line: Run shows it.
 */

import { useRef, useState } from 'react'
import { ArrowLeft, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { a47Button } from '@/components/creation/button-types'
import { RecipeDialog } from '@/components/creation/recipe-dialog'
import type { RecipeInput, RecipeSetting } from '@/components/creation/recipe-panel'
import type { PowerNodeData } from '@/components/power-studio/power-studio-graph'
import type { PowerGraphState } from '@/lib/power-studio/graph-state'
import { UGC_AD_GRAPH_STATE, ugcAdStarterPromptText } from '@/lib/power-studio/templates/ugc-ad'
import { PRODUCT_HERO_GRAPH_STATE, productHeroStarterPromptText } from '@/lib/power-studio/templates/product-hero'
import { cn } from '@/lib/utils'

export type TemplatePageId = 'ugc' | 'product'

type TemplateInfo = {
  id: TemplatePageId
  title: string
  line: string
  src: string
  poster: string
  inputs: RecipeInput[]
  graph: PowerGraphState
  prompt: () => string
}

export const PAGE_TEMPLATES: TemplateInfo[] = [
  {
    id: 'ugc',
    title: 'UGC ad',
    line: 'Engaging brand content created by real people.',
    src: '/power-studio/ugc/dry-hair-girl.mp4',
    poster: '/power-studio/ugc/dry-hair-girl.jpg',
    inputs: [
      { label: 'Your person', kind: 'person' },
      { label: 'Your product', kind: 'product' },
    ],
    graph: UGC_AD_GRAPH_STATE,
    prompt: () => ugcAdStarterPromptText(),
  },
  {
    id: 'product',
    title: 'Product hero',
    line: 'Your product only, in soft light. A slow push-in.',
    src: '/power-studio/showreel/product-hero-tommy.mp4',
    poster: '/power-studio/showreel/product-hero-tommy.jpg',
    inputs: [{ label: 'Your product', kind: 'product' }],
    graph: PRODUCT_HERO_GRAPH_STATE,
    prompt: () => productHeroStarterPromptText(),
  },
]

type VideoOptions = { duration?: number; resolution?: string; ratio?: string; generateAudio?: boolean }

function videoNode(graph: PowerGraphState) {
  const node = graph.nodes.find(item => (item.data as PowerNodeData | undefined)?.kind === 'videoGen')
  return node ? (node.data as PowerNodeData & { label?: string; options?: VideoOptions }) : null
}

/** Settings as the template opens on the canvas. */
function templateSettings(graph: PowerGraphState): RecipeSetting[] {
  const video = videoNode(graph)
  if (!video) return []
  const opts = video.options ?? {}
  return [
    ...(video.label ? [{ label: 'Model', value: video.label }] : []),
    ...(opts.duration ? [{ label: 'Length', value: `${opts.duration} s` }] : []),
    ...(opts.ratio ? [{ label: 'Ratio', value: opts.ratio }] : []),
    ...(opts.resolution ? [{ label: 'Resolution', value: opts.resolution }] : []),
    ...(typeof opts.generateAudio === 'boolean' ? [{ label: 'Sound', value: opts.generateAudio ? 'On' : 'Off' }] : []),
  ]
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

function TemplateTile({ template, current, onOpen }: { template: TemplateInfo; current: boolean; onOpen: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [ready, setReady] = useState(false)

  const start = () => {
    if (prefersReducedMotion()) return
    setPlaying(true)
    const clip = video.current
    if (!clip) return
    clip.currentTime = 0
    clip.play()?.catch(() => {})
  }
  const stop = () => {
    setPlaying(false)
    video.current?.pause()
  }

  return (
    <button
      type="button"
      data-template-tile={template.id}
      aria-label={`${template.title}. Open the recipe`}
      aria-current={current ? 'true' : undefined}
      onClick={onOpen}
      onPointerEnter={start}
      onPointerLeave={stop}
      onFocus={start}
      onBlur={stop}
      className={cn(
        'ugc-tile group relative block aspect-[9/16] w-full overflow-hidden rounded-card bg-stage-deep text-left',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage',
        current && 'ring-2 ring-primary ring-offset-2 ring-offset-stage',
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={template.poster} alt="" loading="lazy" className="absolute inset-0 size-full object-cover motion-safe:transition-transform motion-safe:duration-[400ms] motion-safe:group-hover:scale-[1.015]" />
      <video
        ref={video}
        src={template.src}
        muted
        loop
        playsInline
        preload="none"
        aria-hidden="true"
        onPlaying={() => setReady(true)}
        className={cn('absolute inset-0 size-full object-cover opacity-0 transition-opacity duration-200', playing && ready && 'opacity-100')}
      />
      <span
        aria-hidden="true"
        className={cn(
          'type-caption absolute right-2.5 top-2.5 z-[3] inline-flex h-7 items-center gap-1.5 rounded-pill bg-primary pl-2.5 pr-3 font-semibold text-primary-foreground opacity-0',
          'motion-safe:-translate-y-1 motion-safe:transition-[opacity,transform] motion-safe:duration-[180ms] motion-safe:ease-out',
          'group-hover:translate-y-0 group-hover:bg-primary-dark group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100',
        )}
      >
        <Sparkles strokeWidth={1.75} className="size-3.5" />
        Recreate
      </span>
      <span aria-hidden="true" className="absolute inset-x-0 bottom-0 z-[2] flex items-end bg-gradient-to-t from-black/80 to-transparent px-3.5 pb-3.5 pt-12">
        <span className="type-label-md text-white">{template.title}</span>
      </span>
    </button>
  )
}

export function TemplatePage({
  templateId, onBack, onUse, onStartBlank, busy = false, error = null,
}: {
  templateId: TemplatePageId
  onBack: () => void
  /** Opens the template's canvas (UGC) or its intake (Product hero), as the landing card does. */
  onUse: (id: TemplatePageId) => void
  onStartBlank: () => void
  busy?: boolean
  /** Couldn't open the canvas, project limit reached. */
  error?: string | null
}) {
  const [openId, setOpenId] = useState<TemplatePageId | null>(null)
  const page = PAGE_TEMPLATES.find(item => item.id === templateId) ?? PAGE_TEMPLATES[0]
  const open = PAGE_TEMPLATES.find(item => item.id === openId) ?? null

  return (
    <div className="flex w-full max-w-6xl flex-col">
      <header className="relative isolate overflow-hidden rounded-2xl bg-stage-deep">
        <div
          aria-hidden="true"
          className="absolute -inset-y-[40%] left-[30%] -right-[10%] -z-10 bg-cover opacity-40 blur-[64px] saturate-[1.15] [background-position:center_30%] [mask-image:linear-gradient(90deg,transparent_0%,#000_45%,#000_80%,transparent_100%)]"
          style={{ backgroundImage: `url("${page.poster}")` }}
        />
        <div className="grid items-end gap-x-4 gap-y-4 px-5 py-6 sm:grid-cols-[40px_minmax(0,1fr)_auto] sm:py-7 sm:pl-6 sm:pr-8">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Power Studio"
            className="a47-press-icon -mt-1.5 grid size-10 place-items-center self-start rounded-control text-stage-foreground hover-fine:bg-stage-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent"
          >
            <ArrowLeft strokeWidth={1.75} className="size-5" aria-hidden="true" />
          </button>
          <div className="flex min-w-0 flex-col gap-2.5">
            <p className="type-label-sm text-stage-muted">
              <button type="button" onClick={onBack} className="text-stage-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent">Power Studio</button>
              <span aria-hidden="true"> &nbsp;/&nbsp; </span>Templates
            </p>
            <h1 className="type-display-lg text-stage-foreground max-sm:!text-[40px] max-sm:!leading-[44px]">{page.title}</h1>
            <p className="type-body-lg text-stage-muted">{page.line}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <Button type="button" onClick={onStartBlank} disabled={busy} className={cn(a47Button({ type: 'outline' }), 'h-11 border-transparent')}>
              Start blank
            </Button>
            <Button type="button" onClick={() => onUse(page.id)} disabled={busy} className={a47Button({ type: 'primary' })}>
              Use this template
            </Button>
          </div>
        </div>
      </header>
      {error && <p role="alert" className="type-body-sm mt-3 text-destructive">{error}</p>}

      <h2 className="type-label-md mt-6 font-semibold text-stage-foreground">Templates</h2>
      <ul className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {PAGE_TEMPLATES.map(template => (
          <li key={template.id}>
            <TemplateTile template={template} current={template.id === page.id} onOpen={() => setOpenId(template.id)} />
          </li>
        ))}
      </ul>

      {open && (
        <RecipeDialog
          open
          onOpenChange={next => { if (!next) setOpenId(null) }}
          returnFocus={() => document.querySelector<HTMLElement>(`[data-template-tile="${open.id}"]`)}
          mediaLabel={`${open.title} example`}
          media={(
            <video
              key={open.id}
              src={open.src}
              poster={open.poster}
              controls
              playsInline
              preload="metadata"
              aria-label={open.title}
              className="aspect-[9/16] h-full max-h-full max-w-full rounded-card bg-black object-cover"
            />
          )}
          backdropSrc={open.poster}
          tags={['Template']}
          title={open.title}
          prompt={open.prompt()}
          inputs={open.inputs}
          settings={templateSettings(open.graph)}
          primary={{ label: 'Use this template', icon: Sparkles, onSelect: () => onUse(open.id), disabled: busy }}
        />
      )}
    </div>
  )
}
