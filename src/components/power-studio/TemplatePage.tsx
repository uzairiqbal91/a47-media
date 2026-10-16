'use client'

/** Power recipes retain their graph-owned prompt, inputs, and settings. */

import { useState } from 'react'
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
import { MediaCard } from '@/components/creation/media-card'

export type TemplatePageId = 'ugc' | 'product'

type TemplateInfo = {
  id: TemplatePageId
  title: string
  line: string
  src: string
  poster: string
  ratio: number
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
    ratio: 720 / 1280,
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
    ratio: 480 / 854,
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

function TemplateTile({ template, current, onOpen, onRecreate, paused }: {
  template: TemplateInfo
  current: boolean
  onOpen: () => void
  onRecreate?: () => void
  paused: boolean
}) {
  return (
    <MediaCard
      title={template.title}
      posterSrc={template.poster}
      videoSrc={template.src}
      kind="video"
      aspectRatio={template.ratio}
      templateId={template.id}
      selected={current}
      paused={paused}
      openLabel={`${template.title}. Open the recipe`}
      onOpen={onOpen}
      onRecreate={onRecreate}
    />
  )
}

/** Title band shared by every Power Studio template page: breadcrumb, title, Start blank, Use this template. */
export function TemplateTitleBand({
  title, line, backdropSrc, atmosphere = 'side', onBack, onUse, onStartBlank, busy = false,
}: {
  title: string
  line: string
  /** Blurred behind the title. */
  backdropSrc: string
  /** `side` glows behind the actions (UGC, Product hero). `full` is a faint wash across the band (Extend). */
  atmosphere?: 'side' | 'full'
  onBack: () => void
  onUse: () => void
  onStartBlank: () => void
  busy?: boolean
}) {
  return (
    <header className="relative isolate overflow-hidden rounded-2xl bg-stage-deep">
      <div
        aria-hidden="true"
        className={atmosphere === 'full'
          ? 'absolute inset-0 -z-10 bg-cover bg-center opacity-[0.22] blur-[32px]'
          : 'absolute -inset-y-[40%] left-[30%] -right-[10%] -z-10 bg-cover opacity-40 blur-[64px] saturate-[1.15] [background-position:center_30%] [mask-image:linear-gradient(90deg,transparent_0%,#000_45%,#000_80%,transparent_100%)]'}
        style={{ backgroundImage: `url("${backdropSrc}")` }}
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
          <p className="type-label-sm text-stage-accent">
            <button type="button" onClick={onBack} className="text-stage-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent">Power Studio</button>
            <span aria-hidden="true"> &nbsp;/&nbsp; </span>Templates
          </p>
          <h1 className="type-display-lg text-stage-foreground max-sm:!text-[40px] max-sm:!leading-[44px]">{title}</h1>
          <p className="type-body-lg text-stage-muted">{line}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <Button type="button" onClick={onStartBlank} disabled={busy} className={cn(a47Button({ type: 'outline' }), 'h-11 border-transparent')}>
            Start blank
          </Button>
          <Button type="button" onClick={onUse} disabled={busy} className={a47Button({ type: 'primary' })}>
            Use this template
          </Button>
        </div>
      </div>
    </header>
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
      <TemplateTitleBand
        title={page.title}
        line={page.line}
        backdropSrc={page.poster}
        onBack={onBack}
        onUse={() => onUse(page.id)}
        onStartBlank={onStartBlank}
        busy={busy}
      />
      {error && <p role="alert" className="type-body-sm mt-3 text-destructive">{error}</p>}

      <h2 className="type-label-md mt-6 font-semibold text-stage-foreground">Templates</h2>
      <ul aria-label="Power Studio recipes" className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {PAGE_TEMPLATES.map(template => (
          <li key={template.id}><TemplateTile
            template={template}
            current={template.id === page.id}
            onOpen={() => setOpenId(template.id)}
            onRecreate={busy ? undefined : () => onUse(template.id)}
            paused={Boolean(open)}
          /></li>
        ))}
      </ul>

      {open && (
        <RecipeDialog
          open
          onOpenChange={next => { if (!next) setOpenId(null) }}
          returnFocus={() => document.querySelector<HTMLElement>(`[data-template-id="${open.id}"]`)}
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
