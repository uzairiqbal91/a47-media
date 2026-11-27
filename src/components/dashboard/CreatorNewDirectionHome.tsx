'use client'

import { useRef, useState, type CSSProperties } from 'react'
import { CardPlaybackLimit } from '@/components/creation/visible-card-video'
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
import { groupByUseCase, type UseCaseGroup } from '@/lib/dashboard/showcase-use-cases'
import type { PublishedShowcasePage } from '@/lib/dashboard/showcase-intake-store'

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

/**
 * ENG-1316 Part B: the light card copy of each hand-picked clip (480p, 4 s, silent, 81 to 239 KB;
 * the originals are 0.4 to 2 MB). The preview dialog still plays the original.
 */
const HOME_CARD_CLIPS: Record<string, string> = {
  '/power-studio/ugc/dry-hair-girl.mp4': '/home/cards/dry-hair-girl.mp4',
  '/power-studio/showreel/product-hero-tommy.mp4': '/home/cards/product-hero-tommy.mp4',
  '/video-studio/templates/fashion.mp4': '/home/cards/fashion.mp4',
  '/video-studio/templates/cinematic.mp4': '/home/cards/cinematic.mp4',
  '/home/ugc/froggy-prince.mp4': '/home/cards/froggy-prince.mp4',
  '/landing/serumreview.mp4': '/home/cards/serumreview.mp4',
}

function withHomeCard(item: VideoInspirationItem): VideoInspirationItem {
  const card = HOME_CARD_CLIPS[item.previewSrc]
  return card && !item.cardVideoSrc ? { ...item, cardVideoSrc: card } : item
}

const UGC_CLIPS: readonly VideoInspirationItem[] = [
  ...VIDEO_STUDIO_TEMPLATES.filter((template) => template.id === 'video-studio-ugc-ad'),
  FROGGY_PRINCE,
  landingClip('serumreview', 3),
].map(withHomeCard)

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

const STARTER_IDS = ['video-studio-ugc-ad', 'video-studio-product-hero', 'video-studio-fashion', 'video-studio-cinematic']
const STARTER_CLIPS = STARTER_IDS.flatMap((id) => {
  const item = VIDEO_STUDIO_TEMPLATES.find((template) => template.id === id)
  return item ? [withHomeCard(item)] : []
})

/** Card shapes Home uses. A card takes the nearest one, so odd sizes still line up. */
const CARD_RATIOS = [9 / 16, 4 / 5, 1, 16 / 9] as const

/** ENG-1316 Part B: the card's real shape (9:16, 4:5, 1:1 or 16:9), from the item's size. */
export function homeCardRatio(item: Pick<InspirationItem, 'width' | 'height'>): number {
  const own = item.width > 0 && item.height > 0 ? item.width / item.height : 16 / 9
  return CARD_RATIOS.reduce((best, ratio) => (Math.abs(Math.log(ratio / own)) < Math.abs(Math.log(best / own)) ? ratio : best))
}

/** Rows of up to four cards on a wide screen, two on a phone. */
export function homeCardRows<T>(items: readonly T[]): T[][] {
  const rows: T[][] = []
  for (let index = 0; index < items.length; index += 4) rows.push(items.slice(index, index + 4))
  return rows
}

/**
 * Column sizes for a row. A short row keeps empty columns at its own average shape, so a lone
 * card stays the size it would be in a full row instead of filling the width.
 */
export function homeRowColumns(ratios: readonly number[], slots: number): string {
  const average = ratios.reduce((sum, ratio) => sum + ratio, 0) / Math.max(ratios.length, 1)
  const columns = [...ratios, ...Array.from({ length: Math.max(slots - ratios.length, 0) }, () => average)]
  return columns.map((ratio) => `${ratio.toFixed(4)}fr`).join(' ')
}

/**
 * Fixed-ratio rows: each column is as wide as its card's ratio, so every card in a row has the
 * same height and keeps its real shape. A phone shows each pair as its own row (`sm:contents`).
 */
function HomeBento({ items, onSelectItem, onRecreateItem, paused, eagerFirstRow = false }: {
  items: readonly InspirationItem[]
  onSelectItem: (item: InspirationItem) => void
  onRecreateItem: (item: InspirationItem) => void
  paused: boolean
  eagerFirstRow?: boolean
}) {
  return (
    <div className="mt-4 flex flex-col gap-3">
      {homeCardRows(items).map((row, rowIndex) => {
        const ratios = row.map(homeCardRatio)
        const pairs = [row.slice(0, 2), row.slice(2)].filter((pair) => pair.length > 0)
        return (
          <div
            key={row[0].id}
            data-home-row
            className="grid grid-cols-1 gap-3 sm:[grid-template-columns:var(--home-row)]"
            style={{ '--home-row': homeRowColumns(ratios, 4) } as CSSProperties}
          >
            {pairs.map((pair, pairIndex) => {
              const pairRatios = ratios.slice(pairIndex * 2, pairIndex * 2 + pair.length)
              const card = (item: InspirationItem, ratio: number) => (
                <UseCaseCard
                  key={item.id}
                  title={item.title}
                  line={item.prompt}
                  coverSrc={item.type === 'video' ? item.cardPosterSrc ?? coverFor(item) : coverFor(item)}
                  videoSrc={item.type === 'video' ? item.cardVideoSrc ?? item.previewSrc : undefined}
                  kind={item.type}
                  aspectRatio={ratio}
                  coverLoading={eagerFirstRow && rowIndex === 0 ? 'eager' : 'visible'}
                  paused={paused}
                  onOpen={() => onSelectItem(item)}
                  onRecreate={() => onRecreateItem(item)}
                />
              )
              // On a phone a tall card beside a wide one would shrink to a sliver, so each takes its own row.
              if (pairRatios.length === 2 && (pairRatios[0] >= 1) !== (pairRatios[1] >= 1)) {
                return (
                  <div key={pair[0].id} className="flex flex-col gap-3 sm:contents">
                    {pair.map((item, index) => (
                      <div key={item.id} className="grid gap-3 sm:contents" style={{ gridTemplateColumns: homeRowColumns([pairRatios[index]], pairRatios[index] >= 1 ? 1 : 2) }}>
                        {card(item, pairRatios[index])}
                      </div>
                    ))}
                  </div>
                )
              }
              return (
                <div key={pair[0].id} className="grid gap-3 sm:contents" style={{ gridTemplateColumns: homeRowColumns(pairRatios, 2) }}>
                  {pair.map((item, index) => card(item, pairRatios[index]))}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

type HomeGroup = UseCaseGroup<InspirationItem>

const START_GROUP: HomeGroup = {
  key: 'start',
  title: 'A good place to start',
  detail: 'Explore UGC ads, product showcases, fashion and cinematic scenes.',
  items: STARTER_CLIPS,
}

/**
 * ENG-1316: one section per use-case label, in Fish's order (15 Oct), then "More from A47" for
 * published videos with no label (Andre, 26 Nov). The hand-picked UGC clips lead the UGC section.
 */
export function homeUseCaseGroups(publishedCards: readonly InspirationItem[]): HomeGroup[] {
  return groupByUseCase(publishedCards, { ugc: UGC_CLIPS })
}

function HomeSections({ groups, onSelectItem, onRecreateItem, paused, eagerFirstRow = false }: {
  groups: readonly HomeGroup[]
  onSelectItem: (item: InspirationItem) => void
  onRecreateItem: (item: InspirationItem) => void
  paused: boolean
  /** Only the top of Home loads its stills straight away (ENG-1316 Part B). */
  eagerFirstRow?: boolean
}) {
  return groups.map((group, groupIndex) => (
    <section key={group.key} aria-labelledby={`home-${group.key}-heading`} className="rounded-card border border-stage-border bg-stage-card p-3 sm:p-5">
      <SectionHeader id={`home-${group.key}-heading`} title={group.title} />
      <p className="type-body-sm mt-1 text-stage-muted">{group.detail}</p>
      <HomeBento items={group.items} onSelectItem={onSelectItem} onRecreateItem={onRecreateItem} paused={paused} eagerFirstRow={eagerFirstRow && groupIndex === 0} />
    </section>
  ))
}

type SectionProps = {
  onSelectItem: (item: InspirationItem) => void
  onRecreateItem: (item: InspirationItem) => void
  paused: boolean
}

/**
 * ENG-1316 Part B: the published sections from the first page of 16 cards. "Show more videos"
 * fetches the next 16 and regroups, so a card always sits in its own section.
 */
function PublishedSections({ first, ...sectionProps }: { first: PublishedShowcasePage } & SectionProps) {
  const [cards, setCards] = useState<InspirationItem[]>(first.cards)
  const [hasMore, setHasMore] = useState(first.hasMore)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const showMore = async () => {
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`/api/showcase/cards?page=${page}`)
      const next = await response.json().catch(() => null) as (PublishedShowcasePage & { error?: string }) | null
      if (!response.ok || !next || !Array.isArray(next.cards)) throw new Error(next?.error ?? 'Could not load more videos. Try again.')
      setCards((current) => {
        const seen = new Set(current.map((card) => card.id))
        return [...current, ...next.cards.filter((card) => !seen.has(card.id))]
      })
      setHasMore(next.hasMore)
      setPage((current) => current + 1)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load more videos. Try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <HomeSections groups={homeUseCaseGroups(cards)} {...sectionProps} />
      {(hasMore || error) && (
        <div className="flex flex-col items-center gap-2">
          {hasMore && (
            <Button type="button" kind="outline" onClick={() => void showMore()} disabled={loading} aria-busy={loading || undefined}>
              {loading ? 'Loading videos…' : 'Show more videos'}
            </Button>
          )}
          {error && <p role="alert" className="type-body-sm text-destructive">{error}</p>}
        </div>
      )}
    </>
  )
}

export function CreatorNewDirectionHome({
  publishedCards = [],
  publishedPagePromise,
  soundSceneEnabled = false,
}: {
  soundSceneEnabled?: boolean
  soundSceneTimingEnabled?: boolean
  publishedCards?: InspirationItem[]
  /** First page of published cards, streamed in after the top of Home (ENG-1316 Part B). */
  publishedPagePromise?: Promise<PublishedShowcasePage>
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

  const sectionProps: SectionProps = {
    onSelectItem: setSelectedItem,
    onRecreateItem: (item: InspirationItem) => createVariation(variationFor(item)),
    paused: selectedItem !== null,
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

      {/* ENG-1316 Part B: at most four cards load and play at once; Data Saver shows stills. */}
      <CardPlaybackLimit max={4}>
        <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-10 px-4 py-8 sm:px-6">
          <HomeSections groups={[START_GROUP]} {...sectionProps} eagerFirstRow />
          {publishedPagePromise ? (
            <StreamedGallery
              promise={publishedPagePromise}
              fallback={(
                <>
                  <HomeSections groups={homeUseCaseGroups([])} {...sectionProps} />
                  <GallerySkeleton label="Loading more videos" />
                </>
              )}
            >
              {(first) => (
                <PublishedSections
                  first={first && Array.isArray(first.cards) ? first : { cards: [], hasMore: false }}
                  {...sectionProps}
                />
              )}
            </StreamedGallery>
          ) : (
            <HomeSections groups={homeUseCaseGroups(publishedCards)} {...sectionProps} />
          )}
        </div>
      </CardPlaybackLimit>

      <HomeRecipeDialog
        item={selectedItem}
        open={selectedItem !== null}
        onOpenChange={(open) => { if (!open) setSelectedItem(null) }}
        onCreate={createVariation}
      />
    </div>
  )
}
