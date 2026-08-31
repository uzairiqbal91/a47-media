'use client'

import { useMemo, useState } from 'react'
import { ImageIcon, Mic2, Search, Video } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { InspirationGallery } from '@/components/dashboard/InspirationGallery'
import {
  InspirationVariationSheet,
  type InspirationVariation,
} from '@/components/dashboard/InspirationVariationSheet'
import { Button } from '@/components/ui/button'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'
import {
  inspirationCatalog,
  type InspirationItem,
} from '@/lib/dashboard/inspiration-catalog'
import { cn } from '@/lib/utils'

type CreatorMode = 'image' | 'video' | 'voice'
type Tab = 'For you' | 'Trending' | 'New'

const STUDIO_ROUTES: Record<CreatorMode, string> = {
  image: '/dashboard/ai-images',
  video: '/dashboard/ai-videos',
  voice: '/dashboard/ai-voice',
}

const MODE_OPTIONS = [
  { mode: 'image' as const, label: 'Image', icon: ImageIcon },
  { mode: 'video' as const, label: 'Video', icon: Video },
  { mode: 'voice' as const, label: 'Voice', icon: Mic2 },
]

function itemsFor(tab: Tab, query: string): InspirationItem[] {
  const search = query.trim().toLowerCase()
  const tabItems = tab === 'For you'
    ? inspirationCatalog.filter((item) => item.featured)
    : tab === 'Trending'
      ? inspirationCatalog.filter((item) => item.rank <= 3)
      : [...inspirationCatalog]
        .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
        .slice(0, 3)

  return tabItems.filter((item) => (
    !search || `${item.title} ${item.prompt}`.toLowerCase().includes(search)
  ))
}

export function DashboardCreatorHome() {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>('For you')
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<CreatorMode>('image')
  const [prompt, setPrompt] = useState('')
  const [selectedItem, setSelectedItem] = useState<InspirationItem | null>(null)
  const items = useMemo(() => itemsFor(tab, query), [tab, query])

  const createVariation = (variation: InspirationVariation) => {
    saveCreationPrefill({ mode: variation.mode, prompt: variation.prompt })
    router.push(STUDIO_ROUTES[variation.mode])
  }

  const createQuick = () => {
    if (mode === 'voice') {
      saveCreationPrefill({ mode: 'voice', script: prompt })
    } else {
      saveCreationPrefill({ mode, prompt })
    }
    router.push(STUDIO_ROUTES[mode])
  }

  return (
    <div className="mx-auto max-w-[1500px] pb-48 lg:pb-36">
      <header className="pt-2 lg:hidden">
        <h1 className="max-w-[18rem] !font-editorial-serif text-[2rem] font-semibold leading-[1.05] tracking-[-0.03em] text-foreground">
          What will you create?
        </h1>
      </header>

      <div className="mt-5 flex h-12 items-center gap-3 rounded-full border border-border bg-card px-4 shadow-[0_1px_2px_rgba(20,20,20,0.04)] lg:mt-0 lg:max-w-xl">
        <Search className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          aria-label="Search inspiration"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search inspiration"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>

      <div
        role="tablist"
        aria-label="Inspiration filters"
        className="mt-4 flex gap-5 border-b border-border"
      >
        {(['For you', 'Trending', 'New'] as const).map((option) => (
          <button
            key={option}
            role="tab"
            aria-selected={tab === option}
            type="button"
            onClick={() => setTab(option)}
            className={cn(
              'min-h-11 border-b-2 px-0.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              tab === option
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {option}
          </button>
        ))}
      </div>

      <section className="mt-4" aria-label="Curated inspiration">
        <InspirationGallery items={items} onSelect={setSelectedItem} />
      </section>

      <section
        aria-label="Quick creator"
        className="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 rounded-[22px] border border-border/80 bg-card/95 p-2 shadow-[0_12px_40px_rgba(20,20,20,0.14)] backdrop-blur-md lg:bottom-5 lg:left-40 lg:right-5 lg:mx-auto lg:max-w-4xl lg:rounded-full"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex shrink-0 rounded-full bg-muted p-1">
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

          <label className="sr-only" htmlFor="quick-creator-prompt">
            What do you want to make?
          </label>
          <div className="flex min-w-0 flex-1 gap-2">
            <input
              id="quick-creator-prompt"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={mode === 'voice' ? 'What should the voice say?' : `Describe a ${mode}...`}
              className="h-11 min-w-0 flex-1 rounded-full border border-transparent bg-background px-4 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 lg:bg-transparent"
            />
            <Button
              className="min-h-11 shrink-0 rounded-full px-5"
              onClick={createQuick}
            >
              Create {mode}
            </Button>
          </div>
        </div>
      </section>

      <InspirationVariationSheet
        item={selectedItem}
        open={selectedItem !== null}
        onOpenChange={(open) => !open && setSelectedItem(null)}
        onCreate={createVariation}
        onStartFromScratch={(nextMode) => router.push(STUDIO_ROUTES[nextMode])}
      />
    </div>
  )
}
