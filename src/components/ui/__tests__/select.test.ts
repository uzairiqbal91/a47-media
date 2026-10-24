import { describe, expect, it } from 'vitest'
import { cn } from '@/lib/utils'
import { selectTriggerClassName } from '../select'

/**
 * Phase 3 folded the stage sort select's trigger string (`creation/stage-header.tsx`, staging
 * 45eb45163) into `<SelectTrigger kind="stage">`. It rendered `cn(<base>, <old string>)`; the new
 * path must render the same class set, so nothing changes on screen.
 */
const base =
  'flex h-9 w-full items-center justify-between whitespace-nowrap rounded-sm border border-input bg-transparent px-3 py-2 text-sm ring-offset-background data-[placeholder]:text-muted-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1'
const stageFocus =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'
const oldStage = cn(
  'a47-press type-label-md h-10 w-auto gap-2 rounded-control border-stage-input bg-transparent py-0 pl-4 pr-3 text-stage-foreground',
  'hover-fine:bg-stage-control focus:border-stage-input focus:ring-0 [&>svg]:size-[18px] [&>svg]:opacity-100',
  stageFocus,
)

const classSet = (s: string) => new Set(s.split(/\s+/).filter(Boolean))

describe('SelectTrigger kind = the old stage sort string', () => {
  it('stage renders what StageSortSelect rendered', () => {
    expect(classSet(selectTriggerClassName({ kind: 'stage' }))).toEqual(classSet(cn(base, oldStage)))
  })

  it('stage keeps extra layout classes last', () => {
    expect(classSet(selectTriggerClassName({ kind: 'stage', className: 'ml-auto' }))).toEqual(classSet(cn(base, oldStage, 'ml-auto')))
  })

  it('field is the Figma Surface=Field look: filled, no outline, same size as stage', () => {
    const c = classSet(selectTriggerClassName({ kind: 'field' }))
    for (const k of ['h-10', 'rounded-control', 'bg-muted', 'border-0', 'type-label-md', 'text-foreground']) expect(c).toContain(k)
    expect(c).not.toContain('border-stage-input')
  })

  it('leaves the shadcn base alone when no kind is set', () => {
    expect(selectTriggerClassName({ className: 'w-40' })).toBe(cn(base, 'w-40'))
  })
})
