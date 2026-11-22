'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { HeroPrompt, HomeHero, type HeroType } from '@/components/home/hero-prompt'
import { SectionHeader } from '@/components/home/section-header'
import { UseCaseCard } from '@/components/home/use-case-card'
import { GallerySkeleton, StreamedGallery } from '@/components/creation/streamed-gallery'
import type { InspirationVariation } from '@/components/dashboard/inspiration-variation'
import { HomeRecipeDialog, variationFor } from '@/components/home/home-recipe-dialog'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { VIDEO_STUDIO_TEMPLATES } from '@/lib/dashboard/video-studio-templates'
import {
  HomeGenerateError,
  generateHomeMedia,
  homeVideoChoice,
  type HomeGenerateMode,
  type HomeGenerateSuccess,
} from '@/lib/dashboard/home-generate'
import { useOptionalCreditBalance } from '@/components/credits/credit-balance-context'
import { freeVideoChoice, shareOfWeekLabel } from '@/lib/usage/free-first-video'
import { STARTER_IDEAS } from '@/lib/onboarding/starter-ideas'
import { PLAN_WEEKLY_LIMIT_CENTS } from '@/lib/usage/prices'
import { Chip } from '@/components/ui/chip'
import Link from 'next/link'
import { EXAMPLE_MEDIA, EXAMPLES } from '@/components/landing/landing-data'
import {
  type InspirationItem,
  type VideoInspirationItem,
} from '@/lib/dashboard/inspiration-catalog'

const STUDIO_ROUTES = {
  image: '/dashboard/ai-images',
  video: '/dashboard/ai-videos',
  voice: '/dashboard/ai-audio',
} as const

const HERO_TITLE_ID = 'creator-home-hero-title'

function coverFor(item: InspirationItem): string {
  if (item.type === 'image') return item.previewSrc
  return item.posterSrc
}

const MODE_NOUN: Record<HomeGenerateMode, string> = {
  image: 'image',
  video: 'video',
  voice: 'audio',
}

function homeMode(type: HeroType): HomeGenerateMode {
  if (type === 'audio') return 'voice'
  return type
}

function landingClip(id: string, rank: number): VideoInspirationItem {
  const example = EXAMPLES.find((item) => item.id === id)
  const media = EXAMPLE_MEDIA[id]
  if (!example || !media?.poster || !media.clip) throw new Error(`Missing landing clip ${id}`)
  return {
    id: `home-${id}`,
    title: example.title,
    alt: example.title,
    prompt: example.prompt,
    type: 'video',
    previewSrc: media.clip,
    posterSrc: media.poster,
    width: media.w,
    height: media.h,
    publishedAt: '2026-09-28T09:00:00.000Z',
    rank,
  }
}

// ENG-1316: Fish's UGC set (15 Oct). Froggy Prince is Fish's Seedance 2.5 output. Its prompt
// leaves out the product and avatar reference tokens, which point at Fish's own uploads.
const FROGGY_PRINCE: VideoInspirationItem = {
  id: 'home-froggy-prince',
  title: 'Froggy Prince',
  alt: 'Top-down ASMR unboxing of a Froggy Prince vinyl toy on a wooden desk, hands only',
  prompt: '10-second vertical (9:16) satisfying ASMR unboxing of "FROGGY PRINCE" by "MELON STUDIO × PLAY PALS". Product: a cute vinyl art toy figure — a chubby character wearing a green frog costume hoodie with a small red felt crown on top, big black sparkly eyes with white star highlights, rosy pink cheeks, open happy smile, orange bow tie, red heart on the belly, white boots with red heart details. Comes in a square pastel-yellow box with green lid, plus collectible art cards. Overhead top-down camera looking straight down at a light wooden desk. Only hands visible — female hands, short natural nails, cozy oversized sage-green sweater sleeves. Warm soft natural light from a window on the left. Slow, deliberate, ASMR-style movements. Fingers tap the box lid three times, lift the lid, peel the green sticker seal, pull the tissue apart, lift the figure out and rotate it slowly, stand it on the desk, then slide two art cards left and right. Hold the final beauty shot for 1.5 seconds. No music — pure ASMR sounds only: cardboard tap, sticker peel, tissue rustle, cards sliding on wood.',
  type: 'video',
  previewSrc: '/home/ugc/froggy-prince.mp4',
  posterSrc: '/home/ugc/froggy-prince.jpg',
  width: 480,
  height: 854,
  publishedAt: '2026-10-15T09:00:00.000Z',
  rank: 2,
}

const UGC_CLIPS: readonly VideoInspirationItem[] = [
  ...VIDEO_STUDIO_TEMPLATES.filter((template) => template.id === 'video-studio-ugc-ad'),
  FROGGY_PRINCE,
  landingClip('serumreview', 3),
]

export function modelDisplayTitle(model?: string | null): string {
  if (!model) return 'Seedance 2.5'
  const key = model.toLowerCase()
  if (key.includes('seedance-2-5-flash')) return 'Seedance 2.5 Flash'
  if (key.includes('seedance-2-5')) return 'Seedance 2.5'
  if (key.includes('seedance-2-0-fast')) return 'Seedance 2.0 Fast'
  if (key.includes('seedance-2-0-mini')) return 'Seedance 2.0 Mini'
  if (key.includes('seedance-2-0')) return 'Seedance 2.0'
  if (key.includes('seedance-1-5')) return 'Seedance 1.5'
  if (key.includes('genjutsu')) return 'Genjutsu'
  if (key.includes('kling-3-0-turbo')) return 'Kling 3.0 Turbo'
  if (key.includes('kling-3-0')) return 'Kling 3.0'
  if (key.includes('gemini-omni')) return 'Gemini Omni Flash'
  return model.split(/[-_]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}

export type ModelGroup = {
  key: string
  title: string
  items: readonly InspirationItem[]
}

export function groupCardsByModel(cards: readonly InspirationItem[]): ModelGroup[] {
  const map = new Map<string, InspirationItem[]>()
  for (const card of cards) {
    const model = card.videoPrefill?.model || 'seedance-2-5'
    const title = modelDisplayTitle(model)
    if (!map.has(title)) map.set(title, [])
    map.get(title)!.push(card)
  }
  const titles = Array.from(map.keys()).sort((a, b) => {
    if (a === 'Seedance 2.5') return -1
    if (b === 'Seedance 2.5') return 1
    if (a === 'Genjutsu') return -1
    if (b === 'Genjutsu') return 1
    return a.localeCompare(b)
  })
  return titles.map((title) => ({
    key: title === 'Seedance 2.5' ? 'seedance' : title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    title,
    items: map.get(title)!,
  }))
}

const STARTER_IDS = ['video-studio-ugc-ad', 'video-studio-product-hero', 'video-studio-fashion', 'video-studio-cinematic']
const STARTER_CLIPS = STARTER_IDS.flatMap((id) => {
  const item = VIDEO_STUDIO_TEMPLATES.find((template) => template.id === id)
  return item ? [item] : []
})

function HomeBento({ items, onSelectItem, onRecreateItem, paused }: {
  items: readonly InspirationItem[]
  onSelectItem: (item: InspirationItem) => void
  onRecreateItem: (item: InspirationItem) => void
  paused: boolean
}) {
  const rows: InspirationItem[][] = []
  for (let index = 0; index < items.length; index += 8) {
    const group = items.slice(index, index + 8)
    if (group.length === 8) rows.push([...group])
    else {
      rows.push([...group.slice(0, 4)])
      if (group.length > 4) rows.push([...group.slice(4)])
    }
  }
  return (
    <div className="mt-4 flex flex-col gap-3">
      {rows.map((row) => (
        <div
          key={row[0].id}
          className={row.length === 8
            ? 'grid grid-flow-row-dense grid-cols-2 gap-3 lg:grid-cols-8'
            : `grid grid-flow-row-dense gap-3 ${row.length === 1 ? 'grid-cols-1' : row.length === 2 ? 'grid-cols-2' : row.length === 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2 lg:grid-cols-4'}`}
        >
          {row.map((item, index) => {
            const narrow = row.length === 8 && index >= 6
            return (
              <UseCaseCard
                key={item.id}
                title={item.title}
                line={item.prompt}
                coverSrc={coverFor(item)}
                videoSrc={item.type === 'video' ? item.previewSrc : undefined}
                kind={item.type}
                aspectRatio={narrow ? 3 / 4 : 16 / 9}
                coverLoading="eager"
                paused={paused}
                onOpen={() => onSelectItem(item)}
                onRecreate={() => onRecreateItem(item)}
                className={row.length === 8
                  ? index < 4 ? 'h-full lg:col-span-2' : index < 6 ? 'h-full lg:col-span-3' : 'h-full lg:col-span-1 lg:!aspect-auto'
                  : undefined}
              />
            )
          })}
        </div>
      ))}
    </div>
  )
}

function HomeSections({ starters, ugc, publishedCards, onSelectItem, onRecreateItem, paused }: {
  starters: readonly InspirationItem[]
  ugc: readonly InspirationItem[]
  publishedCards: readonly InspirationItem[]
  onSelectItem: (item: InspirationItem) => void
  onRecreateItem: (item: InspirationItem) => void
  paused: boolean
}) {
  const groups = [
    ...(starters.length ? [{ key: 'start', title: 'A good place to start', detail: 'Explore UGC ads, product showcases, fashion and cinematic scenes.', items: starters }] : []),
    ...(ugc.length ? [{ key: 'ugc', title: 'UGC', detail: 'Find a starting point for your next video.', items: ugc }] : []),
    ...groupCardsByModel(publishedCards).map((group) => ({ ...group, detail: 'Explore videos made with A47.' })),
  ]
  return groups.map((group) => (
    <section key={group.key} aria-labelledby={`home-${group.key}-heading`} className="rounded-card border border-stage-border bg-stage-card p-3 sm:p-5">
      <SectionHeader id={`home-${group.key}-heading`} title={group.title} />
      <p className="type-body-sm mt-1 text-stage-muted">{group.detail}</p>
      <HomeBento items={group.items} onSelectItem={onSelectItem} onRecreateItem={onRecreateItem} paused={paused} />
    </section>
  ))
}

export function CreatorNewDirectionHome({
  publishedCards = [],
  publishedCardsPromise,
  soundSceneEnabled = false,
}: {
  soundSceneEnabled?: boolean
  soundSceneTimingEnabled?: boolean
  publishedCards?: InspirationItem[]
  publishedCardsPromise?: Promise<InspirationItem[]>
}) {
  const router = useRouter()
  const [selectedItem, setSelectedItem] = useState<InspirationItem | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [activeMode, setActiveMode] = useState<HomeGenerateMode>('image')
  const [error, setError] = useState('')
  const [outOfUsage, setOutOfUsage] = useState(false)
  const [result, setResult] = useState<HomeGenerateSuccess | null>(null)
  const [heroType, setHeroType] = useState<HeroType>('video')
  const [heroPrompt, setHeroPrompt] = useState('')
  // ENG-2249: a free user's video is one their week can pay for, and they see its share first.
  const usage = useOptionalCreditBalance()?.usage ?? null
  const freeVideo = freeVideoChoice(usage)
  const videoChoice = homeVideoChoice(freeVideo)
  const videoShare = freeVideo && usage ? shareOfWeekLabel(freeVideo.cents, usage) : null
  // ENG-2250: one-tap ideas that fill the prompt, for a new free user who hasn't made anything.
  // "New" = still in the first-week allowance (ENG-2254: a bigger limit than a normal free week);
  // this week's spend alone resets every week, so it would show returning users the ideas again.
  const isNewFreeUser = Boolean(usage && !usage.isStaff && usage.plan === 'free'
    && usage.usedCents === 0 && usage.weeklyLimitCents > PLAN_WEEKLY_LIMIT_CENTS.free)
  const ideasMode = heroType === 'audio' ? 'voice' : heroType
  const starterIdeas = isNewFreeUser && !result && (ideasMode !== 'voice' || soundSceneEnabled)
    ? STARTER_IDEAS[ideasMode]
    : []
  const submittingRef = useRef(false)
  const starters = STARTER_CLIPS
  const ugc = UGC_CLIPS

  const createFromHero = ({ type, prompt }: { type: HeroType; prompt: string }) => {
    if (submittingRef.current) return
    const mode = homeMode(type)
    setActiveMode(mode)
    submittingRef.current = true
    setSubmitting(true)
    setError('')
    setOutOfUsage(false)
    setResult(null)
    void generateHomeMedia(mode, prompt, videoChoice)
      .then((job) => setResult(job))
      .catch((cause: unknown) => {
        setError(cause instanceof HomeGenerateError ? cause.message : 'Could not generate that. Try again.')
        setOutOfUsage(cause instanceof HomeGenerateError && cause.code === 'usage')
      })
      .finally(() => {
        submittingRef.current = false
        setSubmitting(false)
      })
  }

  const openStudio = (job: HomeGenerateSuccess) => {
    if (job.mode === 'voice') {
      saveCreationPrefill({ mode: 'sound-scene', prompt: job.prompt })
    } else if (job.mode === 'video') {
      saveCreationPrefill({
        mode: 'video',
        prompt: job.prompt,
        model: videoChoice.model,
        options: videoChoice.options,
      })
    } else {
      saveCreationPrefill({ mode: 'image', prompt: job.prompt, sourceImageId: job.id })
    }
    router.push(job.studioHref)
  }

  const createVariation = (variation: InspirationVariation) => {
    if (variation.mode === 'sound-scene') {
      saveCreationPrefill(variation)
      router.push('/dashboard/ai-audio?mode=sound-scene')
      return
    }
    saveCreationPrefill({
      mode: variation.mode,
      prompt: variation.prompt,
      referenceUrl: variation.referenceUrl,
      ...(variation.mode === 'video' && variation.model ? { model: variation.model, options: variation.options } : {}),
    })
    router.push(STUDIO_ROUTES[variation.mode])
  }

  return (
    <div className="theme-creator min-h-full bg-stage text-stage-foreground">
      <HomeHero titleId={HERO_TITLE_ID} showCopy>
        <HeroPrompt
          labelledBy={HERO_TITLE_ID}
          onCreate={createFromHero}
          busy={submitting}
          value={heroPrompt}
          onValueChange={setHeroPrompt}
          type={heroType}
          onTypeChange={setHeroType}
          helperText={heroType === 'video' && videoShare
            ? `${videoShare}. Create saves it to Library. You stay on Home.`
            : 'Create saves it to Library. You stay on Home.'}
        />
        {starterIdeas.length > 0 && (
          <div className="mx-auto mt-4 flex w-full max-w-[856px] flex-wrap items-center gap-2">
            <span id="home-starter-ideas" className="type-label-md text-stage-muted">Try one of these</span>
            <ul role="list" aria-labelledby="home-starter-ideas" className="flex flex-wrap gap-2">
              {starterIdeas.map((idea) => (
                <li key={idea.label}>
                  <Chip kind="filter-stage" title={idea.prompt} onClick={() => setHeroPrompt(idea.prompt)}>
                    {idea.label}
                  </Chip>
                </li>
              ))}
            </ul>
          </div>
        )}
      </HomeHero>

      {(submitting || error || result) && (
        <div role="status" aria-live="polite" className="mx-auto mt-6 w-full max-w-[856px] rounded-card border border-stage-border bg-stage-card px-6 py-4">
          {submitting && <p className="type-body-md text-stage-foreground">Making your {MODE_NOUN[activeMode]}… It will land in Library.</p>}
          {error && (
            <p className="type-body-md text-destructive">
              {error}
              {outOfUsage && (
                <> <Link href="/dashboard/settings?tab=billing" className="font-semibold underline">See plans</Link></>
              )}
            </p>
          )}
          {result && !submitting && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="type-body-md text-stage-foreground">Saved to Library.</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" kind="outline" onClick={() => router.push(result.libraryHref)}>
                  Open Library
                </Button>
                <Button type="button" kind="primary" onClick={() => openStudio(result)}>
                  {result.studioLabel}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-10 px-4 py-8 sm:px-6">
        <HomeSections
          starters={starters}
          ugc={ugc}
          publishedCards={publishedCardsPromise ? [] : publishedCards}
          onSelectItem={setSelectedItem}
          onRecreateItem={(item) => createVariation(variationFor(item))}
          paused={selectedItem !== null}
        />
        {publishedCardsPromise ? (
          <StreamedGallery promise={publishedCardsPromise} fallback={<GallerySkeleton label="Loading Seedance 2.5" />}>
            {(cards) => (
              <HomeSections
                starters={[]}
                ugc={[]}
                publishedCards={Array.isArray(cards) ? cards : []}
                onSelectItem={setSelectedItem}
                onRecreateItem={(item) => createVariation(variationFor(item))}
                paused={selectedItem !== null}
              />
            )}
          </StreamedGallery>
        ) : null}
      </div>

      <HomeRecipeDialog
        item={selectedItem}
        open={selectedItem !== null}
        onOpenChange={(open) => { if (!open) setSelectedItem(null) }}
        onCreate={createVariation}
      />
    </div>
  )
}
