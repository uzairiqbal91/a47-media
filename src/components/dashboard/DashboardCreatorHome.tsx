'use client'

import { useState } from 'react'
import { ArrowUp, ImageIcon, Mic2, Video } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { InspirationGallery } from '@/components/dashboard/InspirationGallery'
import { GallerySkeleton, StreamedGallery } from '@/components/creation/streamed-gallery'
import {
  InspirationVariationSheet,
  type InspirationVariation,
} from '@/components/dashboard/InspirationVariationSheet'
import { Button } from '@/components/ui/button'
import { CreatorPageHeader } from '@/components/dashboard/CreatorPageHeader'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'
import {
  inspirationCatalog,
  type InspirationItem,
} from '@/lib/dashboard/inspiration-catalog'
import { cn } from '@/lib/utils'

type CreatorMode = 'image' | 'video' | 'voice'
const STUDIO_ROUTES: Record<CreatorMode, string> = {
  image: '/dashboard/ai-images',
  video: '/dashboard/ai-videos',
  voice: '/dashboard/ai-audio',
}

const MODE_OPTIONS = [
  { mode: 'image' as const, label: 'Image', icon: ImageIcon },
  { mode: 'video' as const, label: 'Video', icon: Video },
  { mode: 'voice' as const, label: 'Audio', icon: Mic2 },
]

function scatterAudioInspirations(items: readonly InspirationItem[]): InspirationItem[] {
  const visualItems = items.filter((item) => item.type !== 'audio')
  const audioItems = items.filter((item) => item.type === 'audio')
  if (audioItems.length === 0) return [...visualItems]

  const visualInterval = Math.ceil(visualItems.length / audioItems.length)
  const scattered: InspirationItem[] = []
  visualItems.forEach((item, index) => {
    scattered.push(item)
    if ((index + 1) % visualInterval === 0) {
      const audioItem = audioItems.shift()
      if (audioItem) scattered.push(audioItem)
    }
  })
  return [...scattered, ...audioItems]
}

const scatteredInspirationCatalog = scatterAudioInspirations(inspirationCatalog)

export function DashboardCreatorHome({ soundSceneEnabled = false, soundSceneTimingEnabled = false, publishedCards = [], publishedCardsPromise }: { soundSceneEnabled?: boolean; soundSceneTimingEnabled?: boolean; publishedCards?: InspirationItem[]; publishedCardsPromise?: Promise<InspirationItem[]> }) {
  const router = useRouter()
  const [mode, setMode] = useState<CreatorMode>('image')
  const [modeMenuOpen, setModeMenuOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [selectedItem, setSelectedItem] = useState<InspirationItem | null>(null)
  const selectedMode = MODE_OPTIONS.find((option) => option.mode === mode) ?? MODE_OPTIONS[0]
  const SelectedModeIcon = selectedMode.icon
  const starterItems = soundSceneEnabled && soundSceneTimingEnabled
    ? scatteredInspirationCatalog
    : inspirationCatalog.filter((item) => item.type !== 'audio')
  const inspirationItems = [...publishedCards, ...starterItems]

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

  const createQuick = () => {
    if (mode === 'voice') {
      saveCreationPrefill(soundSceneEnabled ? { mode: 'sound-scene', prompt } : { mode: 'voice', script: prompt })
    } else {
      saveCreationPrefill({ mode, prompt })
    }
    router.push(STUDIO_ROUTES[mode])
  }

  return (
    <div className="mx-auto max-w-[1600px] pb-48 lg:pb-36">
      <CreatorPageHeader title="Home" />

      <section aria-label="Inspiration">
        {publishedCardsPromise ? (
          <StreamedGallery promise={publishedCardsPromise} fallback={<GallerySkeleton label="Loading inspiration" />}>
            {(cards) => (
              <InspirationGallery items={[...cards, ...starterItems]} onSelect={setSelectedItem} />
            )}
          </StreamedGallery>
        ) : (
          <InspirationGallery items={inspirationItems} onSelect={setSelectedItem} />
        )}
      </section>

      <section
        aria-label="Quick creator"
        className="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 rounded-full border border-border/80 bg-card/95 p-1.5 shadow-[0_12px_40px_rgba(20,20,20,0.14)] backdrop-blur-md lg:bottom-5 lg:left-[calc(var(--dashboard-sidebar-width,12rem)+1.25rem)] lg:right-5 lg:mx-auto lg:max-w-4xl"
      >
        <div className="flex items-center gap-1.5">
          <div className="hidden shrink-0 rounded-full bg-muted p-1 sm:flex">
            {MODE_OPTIONS.map(({ mode: option, label, icon: Icon }) => (
              <button
                key={option}
                type="button"
                aria-pressed={mode === option}
                onClick={() => setMode(option)}
                className={cn(
                  'flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-none',
                  mode === option
                    ? 'bg-card text-primary shadow-[0_1px_3px_rgba(20,20,20,0.08)]'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>

          <div className="relative sm:hidden">
            <button
              type="button"
              aria-label="Choose creation type"
              aria-expanded={modeMenuOpen}
              onClick={() => setModeMenuOpen((open) => !open)}
              className="inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full bg-muted px-3 text-xs font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <SelectedModeIcon className="h-4 w-4" aria-hidden="true" />
              <span className="hidden min-[360px]:inline">{selectedMode.label}</span>
            </button>
            {modeMenuOpen && <div className="absolute bottom-full left-0 mb-2 grid min-w-32 gap-1 rounded-[16px] border border-border bg-card p-1.5 shadow-lg">
              {MODE_OPTIONS.map(({ mode: option, label, icon: Icon }) => <button key={option} type="button" aria-pressed={mode === option} onClick={() => { setMode(option); setModeMenuOpen(false) }} className={cn('flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', mode === option ? 'bg-primary/10 text-primary' : 'text-foreground hover:bg-muted')}><Icon className="h-4 w-4" aria-hidden="true" />{label}</button>)}
            </div>}
          </div>

          <label className="sr-only" htmlFor="quick-creator-prompt">
            What do you want to make?
          </label>
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <input
              id="quick-creator-prompt"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={mode === 'voice' ? (soundSceneEnabled ? 'Describe your sound scene...' : 'Write your voiceover script...') : `Describe a ${mode}...`}
              className="h-11 min-w-0 flex-1 rounded-full border border-transparent bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 sm:px-4"
            />
            <Button
              className="h-11 w-11 shrink-0 rounded-full p-0 sm:w-auto sm:px-5"
              onClick={createQuick}
              aria-label={`Create ${mode === 'voice' ? 'audio' : mode}`}
            >
              <ArrowUp className="h-5 w-5 sm:hidden" aria-hidden="true" />
              <span className="hidden sm:inline">Create {mode === 'voice' ? 'audio' : mode}</span>
            </Button>
          </div>
        </div>
      </section>

      <InspirationVariationSheet
        item={selectedItem}
        open={selectedItem !== null}
        onOpenChange={(open) => !open && setSelectedItem(null)}
        onCreate={createVariation}
        onStartFromScratch={(nextMode) => router.push(nextMode === 'sound-scene' ? '/dashboard/ai-audio?mode=sound-scene' : STUDIO_ROUTES[nextMode])}
      />
    </div>
  )
}
