import { describe, expect, it } from 'vitest'
import { applyProductHeroEdits, planProductHero, starterProductHeroPlan } from '@/lib/ai/product-hero-brief'

const RAYBAN_PAGE = `
RAY BAN SP 3016 W0365 size:51 Sunglasses
Frame Shape: Square
Color: Gold
Lens Color: Green/ Grey
Material: Plastic
Frame Material: Plastic
Type Of Usage: Sunglasses
`

describe('planProductHero', () => {
  it('plans one pack shot from a sunglasses page', () => {
    const plan = planProductHero({ pageText: RAYBAN_PAGE })
    expect('error' in plan).toBe(false)
    if ('error' in plan) return
    expect(plan.surface).toBe('dark velvet')
    expect(plan.light).toBe('One light from the upper left')
    expect(plan.cameraMove).toBe('slow orbit')
    expect(plan.hand).toBe(false)
    expect(plan.ratio).toBe('9:16')
    expect(plan.durationSeconds).toBe(5)
    expect(plan.marks.join(' ')).toMatch(/Gold/)
    expect(plan.prompt).toContain('@Image 1')
    expect(plan.prompt).toContain('No speech')
    expect(plan.prompt).toContain('No hands')
    expect(plan.prompt).not.toMatch(/case/i)
    expect(plan.prompt.match(/0–/g)).toHaveLength(1)
  })

  it('uses a plinth for a shirt and does not invent glasses parts', () => {
    const plan = planProductHero({
      pageText: 'Tommy sweatshirt. Material: knit cotton. Color: navy. A garment.',
    })
    expect('error' in plan).toBe(false)
    if ('error' in plan) return
    expect(plan.surface).toBe('a low plinth')
    expect(plan.cameraMove).toBe('slow push-in')
    expect(plan.prompt).not.toMatch(/hinge/)
  })

  it('does not treat the word address as a garment', () => {
    const plan = planProductHero({
      pageText: 'Casio G-Shock watch. Shipping address calculated at checkout. Water resistant.',
    })
    expect('error' in plan).toBe(false)
    if ('error' in plan) return
    expect(plan.surface).toBe('a dark studio surface')
  })

  it('starts from a pack-shot template when there is no page', () => {
    const plan = starterProductHeroPlan()
    expect(plan.productName).toBe('the product')
    expect(plan.prompt).toContain('Vertical 9:16')
    expect(plan.prompt).toContain('@Image 1')
    expect(plan.prompt).toContain('No hands')
  })

  it('refuses a page that has nothing to read', () => {
    expect(planProductHero({ pageText: '   ' })).toEqual({ error: 'This page could not be read.' })
  })

  it('rebuilds the prompt when the person edits the plan', () => {
    const plan = planProductHero({ pageText: RAYBAN_PAGE })
    if ('error' in plan) throw new Error(plan.error)
    const edited = applyProductHeroEdits(plan, {
      surface: 'black marble',
      cameraMove: 'locked macro',
      hand: true,
      ratio: '1:1',
    })
    expect(edited.prompt).toContain('Square 1:1')
    expect(edited.prompt).toContain('black marble')
    expect(edited.prompt).toContain('one locked macro')
    expect(edited.prompt).toContain('A hand enters to place the product, then leaves.')
    expect(edited.prompt).not.toContain('No hands')
    expect(edited.durationSeconds).toBe(5)
  })
})
