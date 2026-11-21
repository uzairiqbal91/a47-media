import { describe, expect, it } from 'vitest'
import { countFile, countSource, emptyCounts, folderOf, isScanned, rises, stripComments } from './check-design-drift'

describe('design drift counter', () => {
  it('counts raw hex, skips social brand colours and comments', () => {
    const src = `
      // PR #1860 moved this, see #242424 in the plan
      /* #DE5216 was the old orange */
      const a = '#973126'
      const b = "#fff"
      const yt = '#FF0000'
      const url = 'https://a47media.com/#top'
    `
    expect(countSource(src, false).hex).toBe(2)
  })

  it('counts numeric rgb()/rgba() but not token-driven rgb(var(--x))', () => {
    const src = `.a { color: rgba(0, 0, 0, .5); background: rgb(var(--stage)); border-color: rgb(12 12 12); }`
    expect(countSource(src, true).rgb).toBe(2)
  })

  it('keeps // inside CSS values, which are not comments there', () => {
    const src = `.a { background: url(//cdn.example.com/x.png); color: #242424; }`
    expect(stripComments(src, true)).toContain('#242424')
    expect(countSource(src, true).hex).toBe(1)
  })

  it('counts arbitrary text sizes, radii and shadows', () => {
    const src = `<div className="text-[13px] text-[0.8rem] text-[#973126] rounded-[14px] rounded-t-[10px] rounded-lg shadow-[0_0_0_1px_red] shadow-sm" />`
    const c = countSource(src, false)
    expect(c.textPx).toBe(2)
    expect(c.rounded).toBe(2)
    expect(c.shadow).toBe(1)
  })

  it('flags a file once when a portal Content has no theme class', () => {
    const themed = `<DropdownMenuContent className="theme-creator w-56" align="end">x</DropdownMenuContent>`
    const unthemed = `
      <DialogContent className={cn('max-w-lg', open && 'p-4')}>a</DialogContent>
      <SelectContent>b</SelectContent>`
    const tabs = `<TabsContent value="a">not a portal</TabsContent>`
    expect(countSource(themed, false).portals).toBe(0)
    expect(countSource(unthemed, false).portals).toBe(1)
    expect(countSource(tabs, false).portals).toBe(0)
  })

  it('groups by two folder levels under src', () => {
    expect(folderOf('components/studio/Foo.tsx')).toBe('components/studio')
    expect(folderOf('components/studio/deep/Bar.tsx')).toBe('components/studio')
    expect(folderOf('app/page.tsx')).toBe('app')
    expect(folderOf('middleware.ts')).toBe('(src)')
  })

  it('skips tests, the token source and the template allowlist, but scans Mission Control studio (D10)', () => {
    expect(isScanned('components/ui/button.tsx')).toBe(true)
    expect(isScanned('components/studio/Panel.tsx')).toBe(true)
    expect(isScanned('components/x/__tests__/a.test.tsx')).toBe(false)
    expect(isScanned('lib/foo.test.ts')).toBe(false)
    expect(isScanned('app/globals.css')).toBe(false)
    expect(isScanned('lib/email/welcome.tsx')).toBe(false)
    expect(isScanned('lib/content/carousel.ts')).toBe(false)
    expect(isScanned('public/logo.svg')).toBe(false)
  })

  it('ratchets: only rises fail, a new folder counts from zero', () => {
    const baseline = { 'components/a': { ...emptyCounts(), hex: 3 } }
    const lower = { 'components/a': { ...emptyCounts(), hex: 2 } }
    const higher = { 'components/a': { ...emptyCounts(), hex: 4 } }
    const fresh = { 'components/b': { ...emptyCounts(), textPx: 1 } }
    expect(rises(lower, baseline)).toEqual([])
    expect(rises(higher, baseline)).toEqual([{ folder: 'components/a', metric: 'hex', baseline: 3, current: 4 }])
    expect(rises(fresh, baseline)).toEqual([{ folder: 'components/b', metric: 'textPx', baseline: 0, current: 1 }])
  })

  it('counts Tailwind palette colours, but not tokens or look-alike words (ENG-1459)', () => {
    const src = `<p className="bg-red-500 text-amber-600/80 hover:border-emerald-200 border-t-gray-100 text-destructive bg-stage-card text-red-tint" />`
    expect(countSource(src, false).palette).toBe(4)
  })

  it('counts @radix-ui imports and raw <button> outside components/ui only', () => {
    const src = `import * as DialogPrimitive from '@radix-ui/react-dialog'\nimport { Slot } from "@radix-ui/react-slot"\nconst a = <button type="button">x</button>; const b = <Button>y</Button>; const c = <button>z</button>`
    const outside = countSource(src, false, 'components/studio/Panel.tsx')
    expect(outside.radix).toBe(2)
    expect(outside.rawButton).toBe(2)
    const inside = countSource(src, false, 'components/ui/dialog.tsx')
    expect(inside.radix).toBe(0)
    expect(inside.rawButton).toBe(0)
  })

  it('does not fail a metric the baseline has not recorded yet', () => {
    const baseline = { 'components/a': { ...emptyCounts() } }
    const current = { 'components/a': { ...emptyCounts(), palette: 5, hex: 1 } }
    expect(rises(current, baseline, ['hex', 'rgb', 'textPx', 'rounded', 'shadow', 'portals'])).toEqual([
      { folder: 'components/a', metric: 'hex', baseline: 0, current: 1 },
    ])
  })

  it('skips the generated token file', () => {
    expect(isScanned('styles/tokens.css')).toBe(false)
  })
})

describe('ENG-2234 — the /mcp film page keeps its own palette, nothing else', () => {
  const source = `export const X = () => <button style={{ color: '#ff3c51', background: 'rgb(7 7 8 / .55)' }} className="bg-red-500">Play</button>`
  it('its colours are not counted, its raw buttons still are', () => {
    const counts = countFile(source, 'components/mcp-landing/McpClient.tsx')
    expect([counts.hex, counts.rgb, counts.palette]).toEqual([0, 0, 0])
    expect(counts.rawButton).toBe(1)
  })
  it('the same code anywhere else counts its colours', () => {
    const counts = countFile(source, 'components/workspace/Thing.tsx')
    expect(counts.hex).toBe(1)
    expect(counts.rgb).toBe(1)
    expect(counts.palette).toBe(1)
  })
})
