import { describe, expect, it } from 'vitest'
import { cn } from '@/lib/utils'
import { tabsListClassName, tabsTriggerClassName } from '../tabs'

/**
 * Phase 3 folded the stage header's tab strings (`creation/stage-header.tsx`, staging 45eb45163)
 * into `kind="stage"` on TabsList / TabsTrigger, and ENG-1310's segmented track (branch
 * `fish/eng-1310-inspirations` 483ea691c) into `kind="segmented"`. Each rendered `cn(<base>, <old>)`;
 * the new path must render the same class set.
 */
const listBase = 'inline-flex h-9 items-center justify-center rounded-sm bg-muted p-1 text-muted-foreground'
const triggerBase =
  'inline-flex items-center justify-center whitespace-nowrap rounded-sm px-3 py-1 text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:border data-[state=active]:border-border'
const stageFocus =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'

const oldStageList = '-mb-px h-16 gap-6 self-end rounded-none bg-transparent p-0 text-stage-muted'
const oldStageTrigger = cn(
  'group h-16 items-center rounded-none bg-transparent p-0 text-stage-muted',
  'data-[state=active]:border-0 data-[state=active]:bg-transparent data-[state=active]:text-stage-foreground',
  stageFocus,
)
const oldSegmentedList = 'h-auto gap-1 rounded-pill border border-stage-border bg-stage-card p-1 text-stage-muted'
const oldSegmentedTrigger = cn(
  'type-title-md h-10 gap-2 rounded-pill border border-transparent bg-transparent px-4 py-0 text-stage-muted hover-fine:text-stage-foreground',
  'data-[state=active]:border-stage-input data-[state=active]:bg-stage-control data-[state=active]:text-stage-foreground',
  stageFocus,
)

const classSet = (s: string) => new Set(s.split(/\s+/).filter(Boolean))

describe('Tabs kind = the old A47 tab strings', () => {
  it('stage list', () => {
    expect(classSet(tabsListClassName({ kind: 'stage' }))).toEqual(classSet(cn(listBase, oldStageList)))
  })
  it('stage trigger', () => {
    expect(classSet(tabsTriggerClassName({ kind: 'stage' }))).toEqual(classSet(cn(triggerBase, oldStageTrigger)))
  })
  it('segmented list (ENG-1310 option B)', () => {
    expect(classSet(tabsListClassName({ kind: 'segmented' }))).toEqual(classSet(cn(listBase, oldSegmentedList)))
  })
  it('segmented trigger (ENG-1310 option B)', () => {
    expect(classSet(tabsTriggerClassName({ kind: 'segmented' }))).toEqual(classSet(cn(triggerBase, oldSegmentedTrigger)))
  })
  it('extra classes still merge last', () => {
    expect(classSet(tabsListClassName({ kind: 'stage', className: 'w-full' }))).toEqual(classSet(cn(listBase, oldStageList, 'w-full')))
  })
  it('leaves the shadcn base alone when no kind is set', () => {
    expect(tabsListClassName({ className: 'grid w-full grid-cols-2' })).toBe(cn(listBase, 'grid w-full grid-cols-2'))
    expect(tabsTriggerClassName({})).toBe(triggerBase)
  })
})
