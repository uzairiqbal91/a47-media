'use client'

import { useMemo, useRef, useState } from 'react'
import { ChevronRight, FolderOpen, ImageIcon, LockKeyhole, Search, Sparkles, Video, Volume2, WalletCards } from 'lucide-react'
import type { ComponentType } from 'react'
import { cn } from '@/lib/utils'
import { FAQ_ENTRIES, HELP_TOPICS, type FaqEntry, type HelpTopic } from '@/lib/help/faq-entries'

const topicIcons: Record<HelpTopic, ComponentType<{ className?: string }>> = {
  images: ImageIcon,
  videos: Video,
  voice: Volume2,
  library: FolderOpen,
  credits: WalletCards,
  security: LockKeyhole,
}

function matches(entry: FaqEntry, query: string) {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return true
  return [entry.question, entry.answer, ...(entry.bullets ?? [])]
    .join(' ')
    .toLocaleLowerCase()
    .includes(needle)
}

export function HelpSearch({ entries = FAQ_ENTRIES }: { entries?: readonly FaqEntry[] }) {
  const [query, setQuery] = useState('')
  const [topic, setTopic] = useState<HelpTopic | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const resultRefs = useRef<Array<HTMLButtonElement | null>>([])

  const visibleEntries = useMemo(() => {
    const scoped = topic ? entries.filter((entry) => entry.topic === topic) : entries
    const filtered = scoped.filter((entry) => matches(entry, query))
    if (query.trim() || topic) return filtered
    return filtered.filter((entry) => entry.popular)
  }, [entries, query, topic])

  const heading = topic ? HELP_TOPICS.find((item) => item.id === topic)?.label : query.trim() ? 'Search results' : 'Popular help'

  const focusResult = (index: number) => {
    resultRefs.current[index]?.focus()
  }

  return (
    <div className="space-y-10">
      <div className="max-w-3xl">
        <label className="sr-only" htmlFor="help-search">Search guides and answers</label>
        <div className="flex items-center gap-3 border-2 border-primary rounded-lg bg-card px-4 py-3 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
          <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            id="help-search"
            type="search"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setTopic(null); setExpandedId(null) }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' && visibleEntries.length) {
                event.preventDefault()
                focusResult(0)
              }
            }}
            placeholder="Search guides and answers"
            className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>
        <a
          className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-editorial-teal hover:underline"
          href="https://status.openai.com/"
          target="_blank"
          rel="noreferrer"
        >
          <span className="size-2 rounded-full bg-emerald-500" aria-hidden="true" />
          All systems operational
        </a>
      </div>

      <section aria-labelledby="help-results-heading">
        <div className="mb-2 flex items-center justify-between gap-4">
          <h2 id="help-results-heading" className="font-display text-2xl font-medium text-foreground">{heading}</h2>
          {topic && (
            <button type="button" className="text-sm font-medium text-primary hover:underline" onClick={() => { setTopic(null); setExpandedId(null) }}>
              View popular help
            </button>
          )}
        </div>
        {visibleEntries.length === 0 ? (
          <p className="border-y py-5 text-sm text-muted-foreground">No help articles match that search.</p>
        ) : (
          <div className="border-y">
            {visibleEntries.map((entry, index) => {
              const expanded = expandedId === entry.id
              return (
                <article key={entry.id} className="border-b last:border-b-0">
                  <button
                    ref={(element) => { resultRefs.current[index] = element }}
                    type="button"
                    className="flex w-full items-center gap-4 py-4 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    aria-expanded={expanded}
                    onClick={() => setExpandedId(expanded ? null : entry.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowDown' && index < visibleEntries.length - 1) { event.preventDefault(); focusResult(index + 1) }
                      if (event.key === 'ArrowUp') { event.preventDefault(); index ? focusResult(index - 1) : document.getElementById('help-search')?.focus() }
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-medium text-foreground">{entry.question}</span>
                      {!expanded && <span className="mt-1 block text-sm text-muted-foreground">{entry.answer}</span>}
                    </span>
                    <ChevronRight className={cn('size-5 shrink-0 text-foreground transition-transform', expanded && 'rotate-90')} aria-hidden="true" />
                  </button>
                  {expanded && (
                    <div className="max-w-3xl pb-4 pr-10 text-sm leading-6 text-muted-foreground">
                      <p>{entry.answer}</p>
                      {entry.bullets?.length ? <ul className="mt-3 list-disc space-y-1 pl-5">{entry.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}</ul> : null}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>

      {!query.trim() && !topic && (
        <section aria-labelledby="browse-by-topic">
          <h2 id="browse-by-topic" className="mb-3 font-display text-2xl font-medium text-foreground">Browse by topic</h2>
          <div className="grid border-t sm:grid-cols-2">
            {HELP_TOPICS.map((item) => {
              const Icon = topicIcons[item.id]
              return (
                <a
                  key={item.id}
                  href={`#topic-${item.id}`}
                  aria-label={item.label}
                  onClick={(event) => { event.preventDefault(); setTopic(item.id); setExpandedId(null) }}
                  className="flex items-center gap-4 border-b py-4 sm:[&:nth-child(odd)]:pr-8 sm:[&:nth-child(even)]:pl-8 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <Icon className="size-6 shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 flex-1"><span className="block font-medium text-foreground">{item.label}</span><span className="block text-sm text-muted-foreground">{item.description}</span></span>
                  <ChevronRight className="size-5 shrink-0 text-foreground" aria-hidden="true" />
                </a>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}
