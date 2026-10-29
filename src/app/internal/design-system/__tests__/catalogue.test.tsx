import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'

import { CATALOGUE_SECTIONS, DesignSystemCatalogue } from '../catalogue'
import { colourGroups, motion, radii, readTokens, typeStyles } from '../tokens'
import source from '../../../../../tokens/a47.tokens.json'

describe('design-system catalogue (ENG-1715)', () => {
  it('renders a heading for every section', () => {
    render(<DesignSystemCatalogue />)
    for (const section of CATALOGUE_SECTIONS) {
      expect(screen.getByRole('heading', { level: 2, name: section.title })).toBeInTheDocument()
    }
    expect(CATALOGUE_SECTIONS.map((s) => s.title)).toEqual([
      'Tokens',
      'Button',
      'Input and Textarea',
      'Select',
      'Tabs',
      'Dialog',
      'SearchField',
      'Badge',
      'Tooltip',
      'Shipped, not drawn here yet',
    ])
  })

  it('shows every Button kind, each with a disabled twin', () => {
    render(<DesignSystemCatalogue />)
    const section = within(document.getElementById('button')!)
    for (const kind of ['primary', 'primary-pill', 'secondary', 'outline', 'outline-pill', 'link', 'destructive', 'ghost', 'icon-light', 'icon-stage', 'icon-ghost', 'icon-ghost-stage']) {
      expect(section.getByText(new RegExp(`^kind="${kind}" · disabled`))).toBeInTheDocument()
    }
  })

  it('links each section to its ticket', () => {
    render(<DesignSystemCatalogue />)
    for (const [id, ticket] of [
      ['tokens', 'ENG-1459'],
      ['button', 'ENG-1592'],
      ['input', 'ENG-1604'],
      ['select', 'ENG-1613'],
      ['tabs', 'ENG-1614'],
      ['dialog', 'ENG-1615'],
      ['search-field', 'ENG-1616'],
    ]) {
      const link = within(document.getElementById(id)!).getByRole('link', { name: ticket })
      expect(link).toHaveAttribute('href', `https://linear.app/a47-media/issue/${ticket}`)
    }
  })
})

describe('catalogue tokens come from tokens/a47.tokens.json', () => {
  it('lists every colour token with its CSS variable', () => {
    const json = source as unknown as {
      base: { color: Record<string, { $value?: string } & Record<string, { $value?: string }>> }
    }
    const colourNames = (node: Record<string, { $value?: string }>) =>
      Object.entries(node)
        .filter(([, child]) => child && typeof child === 'object' && '$value' in child)
        .map(([name]) => name)
    const baseNames = colourNames(json.base.color)
    const base = colourGroups().find((g) => g.id === 'base.color')!
    expect(base.tokens.map((t) => t.name)).toEqual(baseNames)
    expect(base.tokens.find((t) => t.name === 'rust')).toMatchObject({ cssVar: '--color-rust', hex: json.base.color.rust.$value })
    const site = colourGroups().find((g) => g.id === 'base.color.site')!
    expect(site.title).toBe('Site colours')
    expect(site.tokens.map((t) => t.name)).toEqual(colourNames(json.base.color.site))
    expect(site.tokens.every((t) => t.cssVar === `--color-${t.name}` && t.swatch === `var(--color-${t.name})`)).toBe(true)
    expect(colourGroups().find((g) => g.id === 'semantic.chart')!.tokens.find((t) => t.name === '1')).toMatchObject({
      cssVar: '--chart-1',
      swatch: 'hsl(var(--chart-1))',
    })

    const stage = colourGroups().find((g) => g.id === 'semantic.surface')!.tokens.find((t) => t.name === 'stage')!
    expect(stage).toMatchObject({ cssVar: '--stage', ref: 'base.color.charcoal', swatch: 'hsl(var(--stage))' })
    const wash = colourGroups().find((g) => g.id === 'semantic.accent')!.tokens.find((t) => t.name === 'wash')!
    expect(wash.swatch).toBe(`hsl(var(--accent) / ${wash.alpha})`)
  })

  it('reads the type scale, radii and motion', () => {
    const tokens = readTokens()
    expect(typeStyles(tokens).map((s) => s.className)).toContain('type-micro')
    expect(typeStyles(tokens).find((s) => s.name === 'heading-sm')).toMatchObject({ fontFamily: 'Fraunces', fontSize: '24', lineHeight: '30' })
    expect(radii(tokens).map((r) => r.tailwind)).toEqual(['rounded-card', 'rounded-control', 'rounded-pill'])
    expect(motion(tokens).durations.map((d) => d.css)).toEqual(['--motion-fast', '--motion-base', '--motion-slow'])
  })
})

const { getUser, rpc, redirect } = vi.hoisted(() => ({
  getUser: vi.fn(),
  rpc: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`)
  }),
}))
vi.mock('next/navigation', () => ({ redirect }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser }, rpc }) }))

describe('staff gate', () => {
  beforeEach(() => {
    getUser.mockReset()
    rpc.mockReset()
  })

  it('sends signed-out visitors to log in and back', async () => {
    const { requireStaffPage } = await import('../../staff-gate')
    getUser.mockResolvedValue({ data: { user: null } })
    await expect(requireStaffPage('/internal/design-system')).rejects.toThrow('REDIRECT /auth/login?next=%2Finternal%2Fdesign-system')
  })

  it('sends signed-in non-staff to the dashboard', async () => {
    const { requireStaffPage } = await import('../../staff-gate')
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    rpc.mockResolvedValue({ data: false, error: null })
    await expect(requireStaffPage('/internal/design-system')).rejects.toThrow('REDIRECT /dashboard')
    expect(rpc).toHaveBeenCalledWith('is_staff', { uid: 'u1' })
  })

  it('fails closed when the staff check errors', async () => {
    const { requireStaffPage } = await import('../../staff-gate')
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
    await expect(requireStaffPage('/internal/design-system')).rejects.toThrow('Unable to verify')
  })

  it('lets staff through', async () => {
    const { requireStaffPage } = await import('../../staff-gate')
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    rpc.mockResolvedValue({ data: true, error: null })
    await expect(requireStaffPage('/internal/design-system')).resolves.toBeUndefined()
  })
})
