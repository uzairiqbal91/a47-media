'use client'

import { useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { USAGE_GUIDE_MARKDOWN, ONBOARDING_HANDBOOK_MARKDOWN } from '@/lib/templates/manifest-data'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import { VideoTemplateCatalog } from '@/components/video-templates/VideoTemplateCatalog'
import { BookOpen, Search, X } from 'lucide-react'

/** Split markdown into top-level sections (split on ## headings) */
function splitSections(markdown: string): string[] {
  const parts = markdown.split(/(?=^## )/m)
  return parts.filter(Boolean)
}

/** Filter sections that contain the query (case-insensitive), return joined markdown */
function filterMarkdown(markdown: string, query: string): string {
  if (!query.trim()) return markdown
  const q = query.toLowerCase()
  const sections = splitSections(markdown)
  const matched = sections.filter((s) => s.toLowerCase().includes(q))
  return matched.length ? matched.join('\n') : ''
}

function DocTab({ markdown, query }: { markdown: string | null; query: string }) {
  if (!markdown) {
    return <p className="text-sm text-muted-foreground">Guide unavailable — will reload on next build.</p>
  }
  const filtered = filterMarkdown(markdown, query)
  if (query.trim() && !filtered) {
    return (
      <p className="text-sm text-muted-foreground py-8">
        No sections found for <span className="font-medium text-foreground">&ldquo;{query}&rdquo;</span>.
      </p>
    )
  }
  return <GuideRenderer markdown={filtered} />
}

/**
 * Staff-only Template Handbook + Video Templates catalog (dashboard-consolidation, Jul 2026 — R10).
 * The interactive UI moved here from the retired `/dashboard/templates` page; the parent server
 * component gates the whole route on `is_staff` (the catalog hosts licensed `.aep` files).
 */
export function HandbookClient({ userId, isAdmin }: { userId: string; isAdmin: boolean }) {
  const [query, setQuery] = useState('')

  const suggestions = [
    'Daily Highlight', 'Weekly Replay', 'News Presenter',
    'B-Roll', 'cost', 'script review', 'checkpoint', 'voice', 'presenter', 'tips', 'FAQ',
  ]

  return (
    <div className="p-8">
      {/* Header */}
      <div className="mb-4 flex items-start justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10">
            <BookOpen className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-foreground">Video Template Handbook</h1>
            <p className="text-sm text-muted-foreground">Reference guides + the downloadable video-template catalog.</p>
          </div>
        </div>

        {/* Search */}
        <div className="relative w-64 shrink-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            placeholder="Search…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-lg border border-border bg-background pl-9 pr-8 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Suggested searches */}
      <div className="mb-6 flex flex-wrap gap-2">
        {suggestions.map((s) => (
          <button
            key={s}
            onClick={() => setQuery(s === query ? '' : s)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              query === s
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border bg-muted/40 text-muted-foreground hover:border-muted-foreground/40 hover:text-foreground'
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      <Tabs defaultValue="usage">
        <TabsList className="mb-8 bg-muted/50 p-1">
          <TabsTrigger value="usage" className="rounded-md data-[state=active]:bg-background data-[state=active]:shadow-sm">
            Usage Guide
          </TabsTrigger>
          <TabsTrigger value="onboarding" className="rounded-md data-[state=active]:bg-background data-[state=active]:shadow-sm">
            Onboarding Handbook
          </TabsTrigger>
          <TabsTrigger value="video-templates" className="rounded-md data-[state=active]:bg-background data-[state=active]:shadow-sm">
            Video Templates
          </TabsTrigger>
        </TabsList>

        <TabsContent value="usage">
          <div className="max-w-3xl">
            <DocTab markdown={USAGE_GUIDE_MARKDOWN} query={query} />
          </div>
        </TabsContent>

        <TabsContent value="onboarding">
          <div className="max-w-3xl">
            <DocTab markdown={ONBOARDING_HANDBOOK_MARKDOWN} query={query} />
          </div>
        </TabsContent>

        <TabsContent value="video-templates">
          <VideoTemplateCatalog userId={userId} isAdmin={isAdmin} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
