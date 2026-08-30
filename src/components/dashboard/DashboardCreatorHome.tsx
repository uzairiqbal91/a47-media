'use client'

import { useMemo, useState } from 'react'
import { ImageIcon, Search, Video } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { InspirationGallery } from '@/components/dashboard/InspirationGallery'
import { InspirationVariationSheet, type InspirationVariation } from '@/components/dashboard/InspirationVariationSheet'
import { Button } from '@/components/ui/button'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { inspirationCatalog, type InspirationItem } from '@/lib/dashboard/inspiration-catalog'
import { cn } from '@/lib/utils'

const STUDIO_ROUTES = { image: '/dashboard/ai-images', video: '/dashboard/ai-videos' } as const
type Tab = 'For you' | 'Trending' | 'New'

function itemsFor(tab: Tab, query: string): InspirationItem[] {
  const search = query.trim().toLowerCase()
  const tabItems = tab === 'For you'
    ? inspirationCatalog.filter((item) => item.featured)
    : tab === 'Trending'
      ? inspirationCatalog.filter((item) => item.rank <= 3)
      : [...inspirationCatalog].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, 3)

  return tabItems.filter((item) => !search || `${item.title} ${item.prompt}`.toLowerCase().includes(search))
}

export function DashboardCreatorHome() {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>('For you')
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<'image' | 'video'>('image')
  const [prompt, setPrompt] = useState('')
  const [selectedItem, setSelectedItem] = useState<InspirationItem | null>(null)
  const items = useMemo(() => itemsFor(tab, query), [tab, query])
  const create = (variation: InspirationVariation) => { saveCreationPrefill({ mode: variation.mode, prompt: variation.prompt }); router.push(STUDIO_ROUTES[variation.mode]) }
  return <div className="mx-auto max-w-6xl pb-44 pt-2 lg:pb-32 lg:pt-10"><header className="max-w-2xl"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Creator home</p><h1 className="mt-2 font-display text-3xl font-semibold leading-tight text-foreground sm:text-4xl lg:text-5xl">Find a starting point</h1><p className="mt-2 text-sm leading-6 text-muted-foreground sm:text-base">Browse a curated collection, then make it yours.</p></header>
    <div className="mt-6 flex items-center gap-2 border border-input bg-card px-3"><Search className="h-4 w-4 text-muted-foreground" aria-hidden="true" /><input type="search" aria-label="Search inspiration" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search inspiration" className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" /></div>
    <div role="tablist" aria-label="Inspiration filters" className="mt-4 flex gap-4 border-b border-border">{(['For you', 'Trending', 'New'] as const).map((option) => <button key={option} role="tab" aria-selected={tab === option} type="button" onClick={() => setTab(option)} className={cn('min-h-11 border-b-2 px-1 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', tab === option ? 'border-primary text-primary' : 'border-transparent text-muted-foreground')}>{option}</button>)}</div>
    <section className="mt-5" aria-label="Curated inspiration"><InspirationGallery items={items} onSelect={setSelectedItem} /></section>
    <section aria-label="Quick creator" className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 border-y border-border bg-card px-4 py-3 lg:bottom-0 lg:left-36 lg:px-8 xl:left-40"><div className="mx-auto flex max-w-4xl items-center gap-2"><div className="flex shrink-0 border border-border">{([{ mode: 'image' as const, label: 'Image', icon: ImageIcon }, { mode: 'video' as const, label: 'Video', icon: Video }]).map(({ mode: option, label, icon: Icon }) => <button key={option} type="button" aria-pressed={mode === option} onClick={() => setMode(option)} className={cn('flex min-h-11 items-center gap-1 px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', mode === option ? 'bg-accent text-primary' : 'text-muted-foreground')}><Icon className="h-4 w-4" aria-hidden="true" />{label}</button>)}</div><label className="sr-only" htmlFor="quick-creator-prompt">What do you want to make?</label><input id="quick-creator-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="What do you want to make?" className="h-11 min-w-0 flex-1 border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" /><Button className="min-h-11 shrink-0" onClick={() => create({ mode, prompt, shape: mode === 'image' ? '1:1' : '16:9', count: 1 })}>Create {mode}</Button></div></section>
    <InspirationVariationSheet item={selectedItem} open={selectedItem !== null} onOpenChange={(open) => !open && setSelectedItem(null)} onCreate={create} onStartFromScratch={(nextMode) => router.push(STUDIO_ROUTES[nextMode])} />
  </div>
}
