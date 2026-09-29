'use client'

/**
 * A47 New Direction · Stage header (Figma 26:367: Tab = Creations / Template Library) + the stage's
 * tab panels and grid.
 * Goes to: src/components/creation/stage-header.tsx
 * Replaces: src/components/creation/CreationResultsToolbar.tsx (and ImageResultsToolbar.tsx, which wraps it)
 *           on desktop. Reuses: ui/tabs (Radix tablist), ui/select (sort), its CreationResultSort/View types.
 *
 * Layout: 64 high, padding x 24, bottom hairline border/on-stage.
 *   Tabs (title/lg, gap 24): active = text/on-stage + 2 px bar; inactive = text/on-stage-muted.
 *   Count badge (Fish): right after the Creations tab, accent/on-stage pill, text/primary digits, label/sm,
 *     padding 4 / 12. Hidden at 0. It sits INSIDE the Creations tab so screen readers hear
 *     "Creations, 6 images"; the bar stays under the label only, as drawn.
 *   Tools (only on Creations): Sort select (stage outline, 40 high) + View toggle (radiogroup, 2 × 40).
 *
 * TBC (Fish): the bar colour. The Figma variable is `accent/brand` (--primary, #973126 in A47); the Stage
 *   tab description says `accent/on-stage` (#D9735F). This follows the variable, i.e. what's drawn.
 * TBC: hover on the inactive tab (none drawn). List view layout (the toggle exists; the list isn't drawn).
 * TBC: the open Sort menu on the stage (not drawn): it uses the app's popover styles for now.
 *
 * Usage:
 *   <Tabs value={tab} onValueChange={(v) => setTab(v as StageTab)} className="flex min-h-0 flex-1 flex-col">
 *     <StageHeader tab={tab} count={images.length} noun="image" sort={sort} onSortChange={setSort} view={view} onViewChange={setView} />
 *     <StagePanel value="creations"><StageGrid>{cards}</StageGrid></StagePanel>
 *     <StagePanel value="templates">…</StagePanel>
 *   </Tabs>
 */

import { Children, isValidElement, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { LayoutGrid, List } from 'lucide-react'
import { TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { CreationResultSort, CreationResultView } from '@/components/creation/CreationResultsToolbar'
import { useRadioGroup } from '@/hooks/use-radio-group'
import { cn } from '@/lib/utils'

export type StageTab = 'creations' | 'templates'
export type StageNoun = 'image' | 'video' | 'voiceover' | 'sound scene' | 'track'

const stageFocus =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'

export interface StageHeaderProps {
  /** The current tab (same state as the surrounding <Tabs value>). Tools show on Creations only. */
  tab: StageTab
  /** Items in this studio's Creations. The badge hides at 0. */
  count: number
  noun: StageNoun
  /** Omit (with `onSortChange`) to hide the sort select, e.g. sound scenes, which have no sort today. */
  sort?: CreationResultSort
  onSortChange?: (sort: CreationResultSort) => void
  /** Omit (with `onViewChange`) to hide the grid/list toggle, e.g. audio, which only lists rows. */
  view?: CreationResultView
  onViewChange?: (view: CreationResultView) => void
  /** The second tab's label: "Template Library" (default), "Inspirations" (sound scene), or null for none (voiceover). */
  templatesLabel?: string | null
  className?: string
}

export function StageHeader({ tab, count, noun, sort, onSortChange, view, onViewChange, templatesLabel = 'Template Library', className }: StageHeaderProps) {
  return (
    <div className={cn('flex h-16 shrink-0 items-center justify-between gap-4 border-b border-stage-border px-6', className)}>
      <TabsList className="-mb-px h-16 gap-6 self-end rounded-none bg-transparent p-0 text-stage-muted">
        <StageTabTrigger value="creations" label="Creations">
          {count > 0 && (
            <span className="type-label-sm ml-6 rounded-pill bg-stage-accent px-3 py-1 text-foreground">
              <span className="sr-only">, </span>
              {count}
              <span className="sr-only"> {count === 1 ? noun : `${noun}s`}</span>
            </span>
          )}
        </StageTabTrigger>
        {templatesLabel && <StageTabTrigger value="templates" label={templatesLabel} />}
      </TabsList>

      {tab === 'creations' && ((sort && onSortChange) || (view && onViewChange)) && (
        <div className="flex items-center gap-4">
          {sort && onSortChange && <StageSortSelect sort={sort} onSortChange={onSortChange} label={`Sort ${noun}s`} />}
          {view && onViewChange && <StageViewToggle view={view} onViewChange={onViewChange} />}
        </div>
      )}
    </div>
  )
}

function StageTabTrigger({ value, label, children }: { value: StageTab; label: string; children?: ReactNode }) {
  return (
    <TabsTrigger
      value={value}
      className={cn(
        'group h-16 items-center rounded-none bg-transparent p-0 text-stage-muted',
        'data-[state=active]:border-0 data-[state=active]:bg-transparent data-[state=active]:text-stage-foreground',
        stageFocus,
      )}
    >
      <span className="flex h-16 flex-col justify-end gap-4">
        <span className="type-title-lg whitespace-nowrap">{label}</span>
        <span aria-hidden="true" className="h-0.5 w-full group-data-[state=active]:bg-primary" />
      </span>
      {children}
    </TabsTrigger>
  )
}

/** Newest / Oldest on the stage. Also used by the Library toolbar ("Sort library"). */
export function StageSortSelect({ sort, onSortChange, label }: { sort: CreationResultSort; onSortChange: (sort: CreationResultSort) => void; label: string }) {
  return (
    <Select value={sort} onValueChange={(value) => onSortChange(value as CreationResultSort)}>
      <SelectTrigger
        aria-label={label}
        className={cn(
          'a47-press type-label-md h-10 w-auto gap-2 rounded-control border-stage-input bg-transparent py-0 pl-4 pr-3 text-stage-foreground',
          'hover-fine:bg-stage-control focus:border-stage-input focus:ring-0 [&>svg]:size-[18px] [&>svg]:opacity-100',
          stageFocus,
        )}
      >
        <SelectValue />
      </SelectTrigger>
      {/* Portalled: carries `theme-creator` so the tokens (and the A47 switch) reach it. */}
      <SelectContent align="end" className="theme-creator theme-a47">
        <SelectItem value="newest">Newest</SelectItem>
        <SelectItem value="oldest">Oldest</SelectItem>
      </SelectContent>
    </Select>
  )
}

const VIEWS = ['grid', 'list'] as const satisfies readonly CreationResultView[]

/** View toggle (Figma 21:121). Picked: surface/stage-control + 1 px border/on-stage-control (3.6:1),
 *  full-white icon; unpicked icon text/on-stage-muted (critique fix: fill alone was 1.4:1). */
export function StageViewToggle({ view, onViewChange }: { view: CreationResultView; onViewChange: (view: CreationResultView) => void }) {
  const { getRadioProps } = useRadioGroup({ options: VIEWS, value: view, onChange: onViewChange })
  return (
    <div role="radiogroup" aria-label="Layout" className="flex gap-1">
      {VIEWS.map((option) => {
        const Icon = option === 'grid' ? LayoutGrid : List
        const picked = option === view
        return (
          <button
            key={option}
            {...getRadioProps(option)}
            aria-label={option === 'grid' ? 'Grid view' : 'List view'}
            className={cn(
              'a47-press-icon flex size-10 items-center justify-center rounded-control border',
              picked ? 'border-stage-input bg-stage-control text-stage-foreground' : 'border-transparent text-stage-muted',
              stageFocus,
            )}
          >
            <Icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
          </button>
        )
      })}
    </div>
  )
}

/** A stage tab panel: scrolls on its own below the header; content padding 24 (README › Layout). */
export function StagePanel({ className, ...props }: ComponentPropsWithoutRef<typeof TabsContent>) {
  return (
    <TabsContent
      className={cn('mt-0 min-h-0 flex-1 overflow-y-auto p-6 ring-offset-stage focus-visible:ring-stage-accent', className)}
      {...props}
    />
  )
}

/**
 * The stage grid (06 templates, 07 creations): cards min 240, then they wrap (README › Layout).
 * 1440 → 3-up, 1024–1279 → 2-up, from the widths alone. Gap 24.
 * TBC: above 1440 this keeps adding columns (4-up at ~1600, 5-up at 1920). Cap at 3 if Fish wants
 * bigger cards on big screens (`xl:grid-cols-3` instead of auto-fill).
 */
export function StageGrid({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <ul role="list" aria-label={label} className={cn('grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-6', className)}>
      {/* Keys come from the children (Children.toArray keeps them), so a pending card that becomes its
          result keeps its <li> when the job reuses the id. */}
      {Children.toArray(children).map((child, index) => (
        <li key={isValidElement(child) && child.key != null ? child.key : index} className="min-w-0">
          {child}
        </li>
      ))}
    </ul>
  )
}
