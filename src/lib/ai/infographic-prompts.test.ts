/**
 * U4 tests for the hardened infographic field prompt (R3): the prompt must carry the explicit
 * suppression clauses (text / logos / literal objects) and, when the layout's reserved text
 * zones are provided, render them as keep-calm regions. Model adherence is probabilistic —
 * these tests assert PROMPT CONTENT, never a guarantee about the generated image (the opaque
 * U2 masks are the under-text backstop).
 */
import { describe, it, expect } from 'vitest'
import {
  INFOGRAPHIC_COMPLETE_PROMPT,
  INFOGRAPHIC_FIELD_PROMPT,
  resolveInfographicPaletteLine,
} from './infographic-prompts'
import { computeInfographicLayout, reservedTextZones } from '@/lib/content/infographic-image'
import type { GraphicStructure } from '@/types/database'

const STRUCTURE: GraphicStructure = {
  visual_hierarchy: {
    entry_point: 'top headline',
    primary_focal_point: 'centre motif',
    flow_direction: 'top to bottom',
  },
  slides_or_sections: [
    {
      slide_number: 1,
      section_name: 'Lead',
      headline: 'Budget 2027',
      visual_description: 'rising bar chart icon',
      body_text: 'The finance ministry tabled the budget.',
    },
    {
      slide_number: 2,
      section_name: 'Detail',
      headline: 'Subsidies',
      visual_description: 'fuel pump icon',
      body_text: 'Fuel subsidies move to a two-tier system.',
    },
  ],
  design_specs: { color_palette: ['#1a1a2e', '#e94560', '#ffffff'], typography: 'Montserrat', icon_style: 'flat' },
}

describe('INFOGRAPHIC_FIELD_PROMPT hardening (U4)', () => {
  const prompt = INFOGRAPHIC_FIELD_PROMPT(STRUCTURE, 'Budget 2027', 'Summary.', '9:16')

  it('suppresses every junk class explicitly, not just "text"', () => {
    expect(prompt).toContain('NO text of any kind')
    expect(prompt).toContain('NO logos, brand marks, wordmarks')
    expect(prompt).toContain('NO photorealistic literal objects')
    expect(prompt).toContain('watermarks')
    expect(prompt).toContain('badges')
    expect(prompt).toContain('separate typesetting step')
  })

  it('steers motifs to flat abstract icons, not real-world objects', () => {
    expect(prompt).toContain('flat abstract ICON or geometric shape')
  })

  it('omits the reserved-zone section when no zones are given (backward compatible)', () => {
    expect(prompt).not.toContain('RESERVED TEXT ZONES')
  })

  it('renders reserved zones as keep-calm bands with canvas-relative percentages', () => {
    const withZones = INFOGRAPHIC_FIELD_PROMPT(STRUCTURE, 'Budget 2027', 'Summary.', '9:16', undefined, undefined, [
      { x: 0, y: 0, w: 1, h: 0.22 },
      { x: 0.06, y: 0.25, w: 0.88, h: 0.1 },
    ])
    expect(withZones).toContain('RESERVED TEXT ZONES')
    expect(withZones).toContain('Zone 1: vertical band y 0% to 22%, horizontal span x 0% to 100%')
    expect(withZones).toContain('Zone 2: vertical band y 25% to 35%, horizontal span x 6% to 94%')
    expect(withZones).toContain('gutters BETWEEN the bands')
  })
})

describe('reservedTextZones (U4 layout → prompt bridge)', () => {
  it('normalizes the title band, cards and credit strip to canvas fractions', () => {
    const width = 1080
    const height = 1920
    const layout = computeInfographicLayout({ graphicStructure: STRUCTURE, width, height, credit: 'Test Desk' })
    const zones = reservedTextZones(layout, width, height)

    // Title band first, then one zone per card, then the credit strip.
    expect(zones.length).toBe(1 + layout.cards.length + 1)
    expect(zones[0]).toEqual({ x: 0, y: 0, w: 1, h: Math.round((layout.scrimBottom / height) * 1000) / 1000 })
    for (const z of zones) {
      expect(z.x).toBeGreaterThanOrEqual(0)
      expect(z.y).toBeGreaterThanOrEqual(0)
      expect(z.x + z.w).toBeLessThanOrEqual(1)
      expect(z.y + z.h).toBeLessThanOrEqual(1)
    }
    // Zones are ordered top-to-bottom.
    for (let i = 1; i < zones.length; i++) {
      expect(zones[i].y).toBeGreaterThanOrEqual(zones[i - 1].y)
    }
  })

  it('returns no zones when there are no sections', () => {
    const empty: GraphicStructure = { ...STRUCTURE, slides_or_sections: [] }
    const layout = computeInfographicLayout({ graphicStructure: empty, width: 1080, height: 1920 })
    expect(reservedTextZones(layout, 1080, 1920)).toEqual([])
  })
})

describe('INFOGRAPHIC_COMPLETE_PROMPT palette precedence (ENG-636)', () => {
  const invented = ['#1a1a2e', '#e94560', '#ffffff']

  it('uses paletteDirective and drops the storyboard-invented palette', () => {
    const prompt = INFOGRAPHIC_COMPLETE_PROMPT(
      STRUCTURE,
      'Budget 2027',
      'Summary.',
      '9:16',
      'BRAND LOOK: #c45c26 #111111',
    )
    expect(prompt).toContain('Brand palette: BRAND LOOK: #c45c26 #111111')
    expect(prompt).not.toContain('#1a1a2e')
    expect(prompt).not.toMatch(/\nPalette: /)
  })

  it('uses hand-set color_overrides when paletteDirective is empty', () => {
    const prompt = INFOGRAPHIC_COMPLETE_PROMPT(
      STRUCTURE,
      'Budget 2027',
      'Summary.',
      '9:16',
      '',
      undefined,
      { accent: '#c45c26', background: '#111111' },
    )
    expect(prompt).toContain('#c45c26')
    expect(prompt).toContain('#111111')
    expect(prompt).not.toContain('#1a1a2e')
    expect(prompt).not.toContain('#e94560')
  })

  it('hand-set color_overrides beat a style-ref paletteDirective', () => {
    const prompt = INFOGRAPHIC_COMPLETE_PROMPT(
      STRUCTURE,
      'Budget 2027',
      'Summary.',
      '9:16',
      'BRAND LOOK (match this client): #768050 olive, #ede6dd cream.',
      undefined,
      { accent: '#e85d04', background: '#fff3e0' },
    )
    expect(prompt).toContain('#e85d04')
    expect(prompt).toContain('#fff3e0')
    expect(prompt).not.toContain('#768050')
    expect(prompt).not.toContain('#1a1a2e')
  })

  it('falls back to design_specs only when no operator palette exists', () => {
    const prompt = INFOGRAPHIC_COMPLETE_PROMPT(STRUCTURE, 'Budget 2027', 'Summary.', '9:16')
    expect(prompt).toContain('Palette: #1a1a2e, #e94560, #ffffff')
  })

  it('resolveInfographicPaletteLine never returns design_specs once an operator palette exists', () => {
    expect(
      resolveInfographicPaletteLine({
        paletteDirective: '',
        colorOverrides: { primary: '#112233' },
        designSpecsPalette: invented,
      }),
    ).toBe('\nBrand palette: #112233')
    expect(
      resolveInfographicPaletteLine({
        paletteDirective: 'BRAND LOOK: #aabbcc',
        colorOverrides: { primary: '#112233' },
        designSpecsPalette: invented,
      }),
    ).toBe('\nBrand palette: #112233')
    expect(
      resolveInfographicPaletteLine({
        paletteDirective: '',
        colorOverrides: { primary: '#112233' },
        designSpecsPalette: invented,
      }),
    ).not.toContain('#1a1a2e')
    expect(
      resolveInfographicPaletteLine({
        designSpecsPalette: invented,
      }),
    ).toBe('\nPalette: #1a1a2e, #e94560, #ffffff')
  })
})
