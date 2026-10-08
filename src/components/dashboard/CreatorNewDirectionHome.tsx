'use client'

import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { HeroPrompt, HomeHero, type HeroType } from '@/components/home/hero-prompt'
import { SectionHeader } from '@/components/home/section-header'
import { UseCaseCard } from '@/components/home/use-case-card'
import { GallerySkeleton, StreamedGallery } from '@/components/creation/streamed-gallery'
import { a47Button } from '@/components/creation/button-types'
import type { InspirationVariation } from '@/components/dashboard/InspirationVariationSheet'
import { HomeRecipeDialog } from '@/components/home/home-recipe-dialog'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'
import {
  HOME_VIDEO_MODEL,
  HomeGenerateError,
  generateHomeMedia,
  type HomeGenerateMode,
  type HomeGenerateSuccess,
} from '@/lib/dashboard/home-generate'
import { getDefaultOptions } from '@/lib/ai/ai-video-models'
import { EXAMPLE_MEDIA, EXAMPLES } from '@/components/landing/landing-data'
import {
  inspirationCatalog,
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

function SeedanceRail({
  cards,
  onOpen,
}: {
  cards: readonly InspirationItem[]
  onOpen: (item: InspirationItem) => void
}) {
  if (cards.length === 0) return null
  return (
    <section aria-labelledby="home-seedance-heading">
      <SectionHeader id="home-seedance-heading" title="Seedance 2.5" />
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((item) => (
          <UseCaseCard
            key={item.id}
            title={item.title}
            line={item.prompt}
            coverSrc={coverFor(item)}
            videoSrc={item.type === 'video' ? item.previewSrc : undefined}
            coverLoading="eager"
            onOpen={() => onOpen(item)}
          />
        ))}
      </div>
    </section>
  )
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

const UGC_CLIPS: readonly VideoInspirationItem[] = [
  landingClip('plateddish', 1),
  landingClip('terracedoor', 2),
  landingClip('gallerywalk', 3),
  {
    id: 'home-cafe',
    title: 'Café rush',
    alt: 'A handheld sweep through a busy café, with a barista and people at the tables',
    prompt: 'Handheld-style sweeping move through a buzzing specialty café — barista working the machine, people laughing at tables, sunlight streaming through large windows, warm film tone, natural fast movement, lively and authentic atmosphere.',
    type: 'video',
    previewSrc: '/landing/caferush.mp4',
    posterSrc: '/landing/caferush.jpg',
    width: 960,
    height: 540,
    publishedAt: '2026-09-28T09:00:00.000Z',
    rank: 4,
  },
]

export function CreatorNewDirectionHome({
  publishedCards = [],
  publishedCardsPromise,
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
  const [result, setResult] = useState<HomeGenerateSuccess | null>(null)
  const submittingRef = useRef(false)
  const images = useMemo(
    () => inspirationCatalog.filter((item) => item.type === 'image'),
    [],
  )
  const starters = images.slice(0, 4)
  const ugc = UGC_CLIPS

  const createFromHero = ({ type, prompt }: { type: HeroType; prompt: string }) => {
    if (submittingRef.current) return
    const mode = homeMode(type)
    setActiveMode(mode)
    submittingRef.current = true
    setSubmitting(true)
    setError('')
    setResult(null)
    void generateHomeMedia(mode, prompt)
      .then((job) => setResult(job))
      .catch((cause: unknown) => {
        setError(cause instanceof HomeGenerateError ? cause.message : 'Could not generate that. Try again.')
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
        model: HOME_VIDEO_MODEL,
        options: getDefaultOptions(HOME_VIDEO_MODEL),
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
    <div className="theme-creator theme-a47 min-h-full bg-stage text-stage-foreground">
      <HomeHero titleId={HERO_TITLE_ID} showCopy>
        <HeroPrompt
          labelledBy={HERO_TITLE_ID}
          onCreate={createFromHero}
          busy={submitting}
          helperText="Create saves it to Library. You stay on Home."
        />
      </HomeHero>

      {(submitting || error || result) && (
        <div role="status" aria-live="polite" className="mx-auto mt-6 w-full max-w-[856px] rounded-card border border-stage-border bg-stage-card px-6 py-4">
          {submitting && <p className="type-body-md text-stage-foreground">Making your {MODE_NOUN[activeMode]}… It will land in Library.</p>}
          {error && <p className="type-body-md text-destructive">{error}</p>}
          {result && !submitting && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="type-body-md text-stage-foreground">Saved to Library.</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" className={a47Button({ type: 'outline' })} onClick={() => router.push(result.libraryHref)}>
                  Open Library
                </Button>
                <Button type="button" className={a47Button({ type: 'primary' })} onClick={() => openStudio(result)}>
                  {result.studioLabel}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-10 px-4 py-8 sm:px-6">
        {starters.length > 0 && (
          <section aria-labelledby="home-start-heading">
            <SectionHeader id="home-start-heading" title="A good place to start" />
            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {starters.map((item) => (
                <UseCaseCard
                  key={item.id}
                  title={item.title}
                  line={item.prompt}
                  coverSrc={coverFor(item)}
                  coverLoading="eager"
                  onOpen={() => setSelectedItem(item)}
                />
              ))}
            </div>
          </section>
        )}

        {ugc.length > 0 && (
          <section aria-labelledby="home-ugc-heading">
            <SectionHeader id="home-ugc-heading" title="UGC" />
            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {ugc.map((item) => (
                <UseCaseCard
                  key={item.id}
                  title={item.title}
                  line={item.prompt}
                  coverSrc={coverFor(item)}
                  coverLoading="eager"
                  onOpen={() => setSelectedItem(item)}
                />
              ))}
            </div>
          </section>
        )}

        {publishedCardsPromise ? (
          <StreamedGallery promise={publishedCardsPromise} fallback={<GallerySkeleton label="Loading Seedance 2.5" />}>
            {(cards) => <SeedanceRail cards={cards} onOpen={setSelectedItem} />}
          </StreamedGallery>
        ) : (
          <SeedanceRail cards={publishedCards} onOpen={setSelectedItem} />
        )}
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
