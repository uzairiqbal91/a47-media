'use client'

import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { ProviderMark } from '@/components/shared/ProviderMark'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { cn } from '@/lib/utils'
import {
  CATALOG_CATEGORY_LABEL,
  CATALOG_CATEGORY_SUBTITLE,
  catalogByCategory,
  createDataFromCatalogEntry,
  type CatalogCategory,
  type CatalogEntry,
} from './power-studio-catalog'
import { cardChipSets, catalogGroups } from './power-studio-catalog-card'
import { estimateRunCredits } from './power-studio-run-credits'

const fieldClass =
  'nodrag nopan w-full rounded-control border border-input bg-background px-2.5 py-2 text-sm text-foreground placeholder:text-placeholder'

/** What one Run costs at the block's starting settings: the same number its Run button shows when added. */
function entryCost(entry: CatalogEntry): string | null {
  if (entry.boxKind !== 'imageGen' && entry.boxKind !== 'videoGen') return null
  try {
    const estimate = estimateRunCredits({ ...createDataFromCatalogEntry(entry), kind: entry.boxKind })
    return estimate ? estimate.label : null
  } catch {
    return null
  }
}

function entryMatches(entry: CatalogEntry, q: string, familyName?: string): boolean {
  if (!q) return true
  return [entry.title, entry.subtitle, entry.provider, entry.card?.hint, entry.card?.sentence, familyName]
    .some(text => text?.toLowerCase().includes(q))
}

/**
 * The hover / focus card (ENG-1147). Fish's pick (10 Oct): one sentence, then the settings a person can
 * change as chips (filled = what the block starts on, dashed = a fixed range), then fixed limits.
 */
function CatalogCard({ entry, cost }: { entry: CatalogEntry; cost: string | null }) {
  const sets = cardChipSets(entry)
  const hasChoice = sets.some(set => set.chips.length > 1)
  const perRun = cost?.startsWith('$') ?? false
  return (
    <div className="grid gap-3.5" data-testid="catalog-card">
      <div className="flex items-center gap-2.5">
        {entry.provider ? <ProviderMark provider={entry.provider} className="h-7 w-7 shrink-0" /> : null}
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold leading-snug text-foreground">{entry.title}</p>
          <p className="text-xs text-muted-foreground">{entry.provider ?? 'Tool'}</p>
        </div>
        {cost ? (
          <div className="shrink-0 text-right">
            <p className={cn('tabular-nums', perRun ? 'text-sm font-semibold text-foreground' : 'text-xs text-muted-foreground')}>
              {cost}
            </p>
            {perRun ? <p className="text-[11px] text-muted-foreground">per Run</p> : null}
          </div>
        ) : null}
      </div>
      {entry.card ? <p className="text-sm leading-relaxed text-foreground">{entry.card.sentence}</p> : null}
      {sets.length > 0 ? (
        <dl className="grid grid-cols-[6.5em_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 text-[13px]">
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
        <p className="-mt-1.5 text-[11px] text-muted-foreground">Filled: what the block starts on. Change it on the block.</p>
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
  const cost = entryCost(entry)
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>
        <button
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
            <span className={cn('block truncate font-medium text-foreground', nested ? 'text-[13px]' : 'text-sm')}>
              {entry.title}
            </span>
            {nested ? (
              entry.card?.hint ? <span className="mt-0.5 block truncate text-xs text-muted-foreground">{entry.card.hint}</span> : null
            ) : entry.provider || entry.subtitle ? (
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">{entry.provider ?? entry.subtitle}</span>
            ) : null}
          </span>
          {cost ? <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{cost}</span> : null}
        </button>
      </TooltipPrimitive.Trigger>
      {/* No portal: the card stays inside the panel's theme (A47 or Live), so its colours match the list. */}
      <TooltipPrimitive.Content
        side="right"
        align="start"
        sideOffset={36}
        collisionPadding={12}
        className="z-50 w-[340px] max-w-[calc(100vw-32px)] rounded-card border border-border bg-background p-4 text-foreground shadow-lg animate-in fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 motion-reduce:animate-none"
      >
        <CatalogCard entry={entry} cost={cost} />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Root>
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
          <button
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
          </button>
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
        <TooltipPrimitive.Provider delayDuration={300} skipDelayDuration={400}>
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
                  <button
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
                    <span className="shrink-0 rounded-full border border-border px-1.5 text-[11px] font-medium leading-4 text-muted-foreground">
                      {group.entries.length}
                    </span>
                    <ChevronDown
                      aria-hidden
                      className={cn(
                        'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-out motion-reduce:transition-none',
                        open && 'rotate-180',
                      )}
                    />
                  </button>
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
        </TooltipPrimitive.Provider>
      </div>
    </aside>
  )
}
