'use client'

import Link from 'next/link'
import { useMemo, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import {
  ArrowRight,
  ChevronDown,
  FolderOpen,
  ImageIcon,
  LockKeyhole,
  Network,
  Plug,
  Search,
  Video,
  Volume2,
  WalletCards,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  FAQ_ENTRIES,
  GETTING_STARTED_STEPS,
  HELP_TOPICS,
  type FaqEntry,
  type HelpTopic,
} from '@/lib/help/faq-entries'

const topicIcons: Record<HelpTopic, ComponentType<{ className?: string }>> = {
  images: ImageIcon,
  videos: Video,
  voice: Volume2,
  'power-studio': Network,
  mcp: Plug,
  library: FolderOpen,
  credits: WalletCards,
  security: LockKeyhole,
}

const gettingStartedIcons = [ImageIcon, Video, Volume2, FolderOpen, WalletCards] as const


/** Today's classes, string for string (flag off renders exactly as before), and the A47 look (Figma H1). */
const LIVE_LOOK = {
  searchCard: 'rounded-2xl border border-border bg-card p-3 shadow-[0_12px_36px_rgba(20,20,20,0.05)] sm:p-4',
  searchField: 'flex min-h-14 items-center gap-3 rounded-xl border border-border bg-background px-4 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15',
  searchInput: 'min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground',
  sectionHeading: 'text-xl font-semibold tracking-tight text-foreground',
  sectionLine: 'mt-1 text-sm text-muted-foreground',
  startCard: 'group flex min-h-32 items-start gap-4 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  startIcon: 'flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary',
  cardTitle: 'flex items-center justify-between gap-3 font-semibold text-foreground',
  cardLine: 'mt-2 block text-sm leading-5 text-muted-foreground',
  topicTile: 'group flex min-h-28 items-start gap-4 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  topicLine: 'mt-1 block text-sm leading-5 text-muted-foreground',
  topicCount: 'mt-2 block text-xs font-medium text-muted-foreground',
  allTopics: 'min-h-11 shrink-0 rounded-lg px-3 text-sm font-semibold text-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  empty: 'rounded-xl border border-dashed border-border bg-card px-5 py-10 text-center',
  results: 'overflow-hidden rounded-xl border border-border bg-card',
  resultButton: 'flex w-full items-start gap-4 px-4 py-4 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5',
  question: 'block font-semibold text-foreground',
  answer: 'px-4 pb-5 pr-12 text-sm leading-6 text-muted-foreground sm:px-5 sm:pr-16',
  action: 'mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm font-semibold text-foreground hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
}

const A47_LOOK: typeof LIVE_LOOK = {
  searchCard: 'rounded-card border border-border bg-card p-2',
  searchField: 'flex min-h-14 items-center gap-3 rounded-control bg-muted px-4 focus-within:ring-2 focus-within:ring-ring',
  searchInput: 'type-body-md min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-placeholder',
  sectionHeading: 'type-heading-md text-foreground',
  sectionLine: 'type-body-sm mt-1 text-muted-foreground',
  startCard: 'a47-press group flex min-h-32 items-start gap-4 rounded-card border border-border bg-card p-4 hover-fine:border-input focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  startIcon: 'flex size-10 shrink-0 items-center justify-center rounded-control bg-accent text-primary',
  cardTitle: 'type-title-md flex items-center justify-between gap-3 text-foreground',
  cardLine: 'type-body-sm mt-2 block text-muted-foreground',
  topicTile: 'a47-press group flex min-h-28 items-start gap-4 rounded-card border border-border bg-card p-4 text-left hover-fine:border-input focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  topicLine: 'type-body-sm mt-1 block text-muted-foreground',
  topicCount: 'type-caption mt-2 block text-muted-foreground',
  allTopics: 'a47-press type-label-md min-h-11 shrink-0 rounded-control px-3 text-primary hover-fine:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  empty: 'rounded-card border border-dashed border-input bg-card px-5 py-10 text-center',
  results: 'overflow-hidden rounded-card border border-border bg-card',
  resultButton: 'flex w-full items-start gap-4 px-5 py-4 text-left hover-fine:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
  question: 'type-title-md block text-foreground',
  answer: 'type-body-md px-5 pb-5 pr-16 text-muted-foreground',
  action: 'a47-press type-label-md mt-4 inline-flex min-h-11 items-center gap-2 rounded-control border border-input px-3 text-foreground hover-fine:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
}

function matches(entry: FaqEntry, query: string) {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return true
  return [entry.question, entry.summary, entry.answer, ...(entry.bullets ?? []), entry.guide?.label]
    .join(' ')
    .toLocaleLowerCase()
    .includes(needle)
}

export function HelpSearch({ entries = FAQ_ENTRIES, appearance = 'live' }: { entries?: readonly FaqEntry[]; appearance?: 'live' | 'new-direction' }) {
  const look = appearance === 'new-direction' ? A47_LOOK : LIVE_LOOK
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

  const selectedTopic = topic ? HELP_TOPICS.find((item) => item.id === topic) : null
  const heading = selectedTopic?.label ?? (query.trim() ? 'Search results' : 'Popular help')
  const showingOverview = !query.trim() && !topic

  const focusResult = (index: number) => {
    resultRefs.current[index]?.focus()
  }

  const clearTopic = () => {
    setTopic(null)
    setExpandedId(null)
  }

  return (
    <div className="space-y-10">
      <div className={look.searchCard}>
        <label className="sr-only" htmlFor="help-search">
          Search guides and answers
        </label>
        <div className={look.searchField}>
          <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            id="help-search"
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              clearTopic()
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' && visibleEntries.length) {
                event.preventDefault()
                focusResult(0)
              }
            }}
            placeholder="Search by task, feature, or problem"
            className={look.searchInput}
          />
        </div>
      </div>

      {showingOverview && (
        <>
          <section aria-labelledby="getting-started-heading">
            <div className="mb-4">
              <h2 id="getting-started-heading" className={look.sectionHeading}>
                Get started
              </h2>
              <p className={look.sectionLine}>Jump straight to the task you want to complete.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {GETTING_STARTED_STEPS.map((step, index) => {
                const Icon = gettingStartedIcons[index]
                return (
                  <Link
                    key={step.link}
                    href={step.link}
                    className={look.startCard}
                  >
                    <span className={look.startIcon}>
                      <Icon className="size-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={look.cardTitle}>
                        {step.title}
                        <ArrowRight className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                      </span>
                      <span className={look.cardLine}>{step.description}</span>
                    </span>
                  </Link>
                )
              })}
            </div>
          </section>

          <section aria-labelledby="browse-by-topic">
            <div className="mb-4">
              <h2 id="browse-by-topic" className={look.sectionHeading}>
                Browse by topic
              </h2>
              <p className={look.sectionLine}>Explore focused answers for each part of the product.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {HELP_TOPICS.map((item) => {
                const Icon = topicIcons[item.id]
                const articleCount = entries.filter((entry) => entry.topic === item.id).length
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={item.label}
                    onClick={() => {
                      setTopic(item.id)
                      setExpandedId(null)
                    }}
                    className={look.topicTile}
                  >
                    <Icon className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className={look.cardTitle}>
                        {item.label}
                        <ArrowRight className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                      </span>
                      <span className={look.topicLine}>{item.description}</span>
                      <span className={look.topicCount}>
                        {articleCount} {articleCount === 1 ? 'guide' : 'guides'}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </section>
        </>
      )}

      <section aria-labelledby="help-results-heading">
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <h2 id="help-results-heading" className={look.sectionHeading}>
              {heading}
            </h2>
            {selectedTopic && <p className={look.sectionLine}>{selectedTopic.description}</p>}
          </div>
          {topic && (
            <button
              type="button"
              className={look.allTopics}
              onClick={clearTopic}
            >
              All topics
            </button>
          )}
        </div>

        {visibleEntries.length === 0 ? (
          <div className={look.empty}>
            <p className="font-medium text-foreground">No help articles match that search.</p>
            <p className={look.sectionLine}>Try a shorter search or browse a topic instead.</p>
          </div>
        ) : (
          <div className={look.results}>
            {visibleEntries.map((entry, index) => {
              const expanded = expandedId === entry.id
              const answerId = `help-answer-${entry.id}`
              return (
                <article key={entry.id} className="border-b border-border last:border-b-0">
                  <button
                    ref={(element) => {
                      resultRefs.current[index] = element
                    }}
                    type="button"
                    className={look.resultButton}
                    aria-expanded={expanded}
                    aria-controls={answerId}
                    onClick={() => setExpandedId(expanded ? null : entry.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowDown' && index < visibleEntries.length - 1) {
                        event.preventDefault()
                        focusResult(index + 1)
                      }
                      if (event.key === 'ArrowUp') {
                        event.preventDefault()
                        index ? focusResult(index - 1) : document.getElementById('help-search')?.focus()
                      }
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className={look.question}>{entry.question}</span>
                      <span className={look.topicLine}>{entry.summary}</span>
                    </span>
                    <ChevronDown
                      className={cn('mt-1 size-5 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-180')}
                      aria-hidden="true"
                    />
                  </button>
                  <div
                    id={answerId}
                    hidden={!expanded}
                    className={look.answer}
                  >
                    <p>{entry.answer}</p>
                    {entry.bullets?.length ? (
                      <ul className="mt-3 list-disc space-y-1.5 pl-5">
                        {entry.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}
                      </ul>
                    ) : null}
                    {entry.action && (
                      <Link
                        href={entry.action.href}
                        className={look.action}
                      >
                        {entry.action.label}
                        <ArrowRight className="size-4" aria-hidden="true" />
                      </Link>
                    )}
                    {entry.guide && (
                      <a href={entry.guide.href} target="_blank" rel="noopener noreferrer" className="mt-4 ml-3 inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-2">
                        {entry.guide.label} ↗
                      </a>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
