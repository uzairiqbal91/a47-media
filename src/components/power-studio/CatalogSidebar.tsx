'use client'

import { PlainButton } from '@/components/ui/plain-button'
import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { ProviderMark } from '@/components/shared/ProviderMark'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import {
  CATALOG_CATEGORY_LABEL,
  CATALOG_CATEGORY_SUBTITLE,
  catalogByCategory,
  type CatalogCategory,
  type CatalogEntry,
} from './power-studio-catalog'
import { cardChipSets, catalogGroups } from './power-studio-catalog-card'

const fieldClass =
  'nodrag nopan w-full rounded-control border border-input bg-background px-2.5 py-2 text-sm text-foreground placeholder:text-placeholder'

function entryMatches(entry: CatalogEntry, q: string, familyName?: string): boolean {
  if (!q) return true
  return [entry.title, entry.subtitle, entry.provider, entry.card?.hint, entry.card?.sentence, familyName]
    .some(text => text?.toLowerCase().includes(q))
}

/**
 * The hover / focus card (ENG-1147). Fish's pick (10 Oct): one sentence, then the settings a person can
 * change as chips (filled = what the block starts on, dashed = a fixed range), then fixed limits.
 */
function CatalogCard({ entry }: { entry: CatalogEntry }) {
  const sets = cardChipSets(entry)
  const hasChoice = sets.some(set => set.chips.length > 1)
  return (
    <div className="grid gap-3.5" data-testid="catalog-card">
      <div className="flex items-center gap-2.5">
        {entry.provider ? <ProviderMark provider={entry.provider} className="h-7 w-7 shrink-0" /> : null}
        <div className="min-w-0 flex-1">
          <p className="type-title-md text-foreground">{entry.title}</p>
          <p className="text-xs text-muted-foreground">{entry.provider ?? 'Tool'}</p>
        </div>
      </div>
      {entry.card ? <p className="text-sm leading-relaxed text-foreground">{entry.card.sentence}</p> : null}
      {sets.length > 0 ? (
        <dl className="grid grid-cols-[6.5em_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 type-label-sm">
          {sets.map(set => (
            <div key={set.label} className="contents">
              <dt className="text-muted-foreground">{set.label}</dt>
              <dd className="flex flex-wrap gap-1.5">
                {set.chips.map(chip => (
                  <span
                    key={chip}
                    className={cn(
                      'whitespace-nowrap rounded-full border px-2 py-1 text-xs font-medium leading-none',
                      set.chips.length === 1
                        ? 'border-dashed border-input text-muted-foreground'
                        : chip === set.start
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-input text-foreground',
                    )}
                  >
                    {chip}
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {hasChoice ? (
        <p className="-mt-1.5 type-micro text-muted-foreground">Filled: what the block starts on. Change it on the block.</p>
      ) : null}
      {entry.card?.limits ? (
        <p className="border-t border-border pt-2.5 text-xs leading-relaxed text-muted-foreground">{entry.card.limits}</p>
      ) : null}
    </div>
  )
}

/** One model row. The card opens to the right of the panel on hover (after 300 ms) or at once on keyboard focus. */
function ModelButton({
  entry,
  nested = false,
  onAdd,
}: {
  entry: CatalogEntry
  nested?: boolean
  onAdd: (entry: CatalogEntry) => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <PlainButton
          type="button"
          className={cn(
            'flex w-full items-center text-left',
            nested
              ? 'gap-2.5 bg-muted/50 py-2 pl-12 pr-3 hover:bg-muted focus-visible:bg-muted'
              : 'gap-3 rounded-card border border-border bg-background px-3 py-2.5 hover:bg-muted',
          )}
          onClick={() => onAdd(entry)}
        >
          {!nested && entry.provider ? <ProviderMark provider={entry.provider} className="h-6 w-6 shrink-0" /> : null}
          <span className="min-w-0 flex-1">
            <span className={cn('block truncate font-medium text-foreground', nested ? 'type-label-sm' : 'text-sm')}>
              {entry.title}
            </span>
            {nested ? (
              entry.card?.hint ? <span className="mt-0.5 block truncate text-xs text-muted-foreground">{entry.card.hint}</span> : null
            ) : entry.provider || entry.subtitle ? (
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">{entry.provider ?? entry.subtitle}</span>
            ) : null}
          </span>
        </PlainButton>
      </TooltipTrigger>
      {/* ui/tooltip portals to <body>, so the card carries the panel's theme classes itself. */}
      <TooltipContent
        side="right"
        align="start"
        sideOffset={36}
        collisionPadding={12}
        className="theme-creator theme-a47 z-50 w-[340px] max-w-[calc(100vw-32px)] overflow-visible rounded-card border border-border bg-background p-4 text-foreground shadow-lg animate-in fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 motion-reduce:animate-none"
      >
        <CatalogCard entry={entry} />
      </TooltipContent>
    </Tooltip>
  )
}

export function CatalogSidebar({
  category,
  onCategoryChange,
  onAdd,
  bare = false,
}: {
  category: CatalogCategory
  onCategoryChange: (category: CatalogCategory) => void
  onAdd: (entry: CatalogEntry) => void
  bare?: boolean
}) {
  const [query, setQuery] = useState('')
  const [openFamilies, setOpenFamilies] = useState<Set<string>>(() => new Set())
  const idBase = useId()
  const q = query.trim().toLowerCase()
  const categoryEntries = catalogByCategory(category)
  // ENG-1191 — "Keep it consistent" blocks sit in their own section above the model families.
  const consistent = categoryEntries.filter(entry => entry.group === 'consistent' && entryMatches(entry, q))
  const groups = catalogGroups(category, categoryEntries.filter(entry => entry.group !== 'consistent'))
    .map(group => ({
      ...group,
      entries: group.entries.filter(entry => entryMatches(entry, q, group.family?.name)),
    }))
    .filter(group => group.entries.length > 0)

  function toggle(familyId: string) {
    // Search forces every match open. A click must not flip the remembered state, or clearing
    // the search would leave the family on the opposite of what the person just saw.
    if (q) return
    setOpenFamilies(current => {
      const next = new Set(current)
      if (next.has(familyId)) next.delete(familyId)
      else next.add(familyId)
      return next
    })
  }

  return (
    <aside
      className={cn(
        'flex w-full min-w-0 shrink-0 flex-col gap-3',
        bare ? 'min-h-0 flex-1 overflow-y-auto' : 'order-3 max-h-52 overflow-y-auto border-border bg-card lg:order-none lg:max-h-none lg:min-h-0 lg:w-[312px] lg:border-r',
      )}
      aria-label="Power Studio catalog"
    >
      <div className="flex gap-6 border-b border-border px-6 pt-3" role="tablist" aria-label="Catalog categories">
        {(['tools', 'image', 'video'] as CatalogCategory[]).map(item => (
          <PlainButton
            key={item}
            type="button"
            role="tab"
            aria-selected={category === item}
            className={cn(
              'type-label-sm -mb-px border-b-2 pb-2',
              category === item ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
            onClick={() => onCategoryChange(item)}
          >
            {CATALOG_CATEGORY_LABEL[item]}
          </PlainButton>
        ))}
      </div>
      <div className="grid gap-3 px-6 pt-1">
        <input
          aria-label="Search catalog"
          className={fieldClass}
          placeholder="Search"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-4">
        <TooltipProvider delayDuration={300} skipDelayDuration={400}>
          {consistent.length ? (
            <section className="mb-4" aria-label="Keep it consistent">
              <h2 className="text-sm font-semibold text-foreground">Keep it consistent</h2>
              <p className="mb-2 text-xs text-muted-foreground">Keep people and products the same in the video</p>
              <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
                {consistent.map(entry => (
                  <li key={entry.id}>
                    <ModelButton entry={entry} onAdd={onAdd} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <h2 className="text-sm font-semibold text-foreground">
            {category === 'tools' ? 'Tools' : category === 'image' ? 'Image models' : 'Video models'}
          </h2>
          <p className="mb-2 text-xs text-muted-foreground">{CATALOG_CATEGORY_SUBTITLE[category]}</p>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
            {groups.map(group => {
              if (!group.family) {
                return group.entries.map(entry => (
                  <li key={entry.id}>
                    <ModelButton entry={entry} onAdd={onAdd} />
                  </li>
                ))
              }
              const family = group.family
              // A search opens every family it matches, so nothing found stays hidden.
              const open = q ? true : openFamilies.has(family.id)
              const listId = `${idBase}-${family.id}`
              const provider = group.entries[0]?.provider
              return (
                <li key={family.id} className="overflow-hidden rounded-card border border-border bg-background" data-family={family.id}>
                  <PlainButton
                    type="button"
                    aria-expanded={open}
                    aria-controls={listId}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted"
                    onClick={() => toggle(family.id)}
                  >
                    {provider ? <ProviderMark provider={provider} className="h-6 w-6 shrink-0" /> : null}
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-foreground">{family.name}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{family.line}</span>
                    </span>
                    <span className="shrink-0 rounded-full border border-border px-1.5 type-micro text-muted-foreground">
                      {group.entries.length}
                    </span>
                    <ChevronDown
                      aria-hidden
                      className={cn(
                        'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-out motion-reduce:transition-none',
                        open && 'rotate-180',
                      )}
                    />
                  </PlainButton>
                  {/* Closed families keep their models in the DOM (hidden), so search and tests can still reach them. */}
                  <ul id={listId} hidden={!open} className="divide-y divide-border border-t border-border">
                    {group.entries.map(entry => (
                      <li key={entry.id}>
                        <ModelButton entry={entry} nested onAdd={onAdd} />
                      </li>
                    ))}
                  </ul>
                </li>
              )
            })}
          </ul>
        </TooltipProvider>
      </div>
    </aside>
  )
}
