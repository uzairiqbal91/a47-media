import { describe, expect, it } from 'vitest'
import { applyStatusFamilies, cvaAxes, exportedComponents, redirectOnly, routeOf, scopeOfRoute, type Row, type StatusFamilies } from './design-inventory'

describe('design inventory', () => {
  it('turns a page path into a route, dropping route groups and skipping parallel slots', () => {
    expect(routeOf('app/(site)/about-us/page.tsx')).toEqual({ route: '/about-us', group: '(site)' })
    expect(routeOf('app/(landing)/page.tsx')).toEqual({ route: '/', group: '(landing)' })
    expect(routeOf('app/w/[workspaceId]/approvals/page.tsx')).toEqual({ route: '/w/[workspaceId]/approvals', group: '' })
    expect(routeOf('app/dashboard/@modal/page.tsx')).toBeNull()
  })

  it('scopes routes by D10', () => {
    expect(scopeOfRoute('/', '(landing)')).toBe('Site')
    expect(scopeOfRoute('/for-business', '(marketing)')).toBe('Legacy')
    expect(scopeOfRoute('/dashboard/ai-images', '')).toBe('Product')
    expect(scopeOfRoute('/dashboard/clients/[workspaceId]/approvals', '')).toBe('Legacy')
    expect(scopeOfRoute('/w/[workspaceId]/brand', '')).toBe('Product (MC)')
    expect(scopeOfRoute('/mission-control/studio', '')).toBe('Product (MC)')
    expect(scopeOfRoute('/mission-control/demo', '')).toBe('Site')
  })

  it('lists exported components, not constants or sub-parts in all caps', () => {
    const src = `
      export const AGENTS = ['a']
      export function MediaCard() { return null }
      export const PreviewDialog = () => null
      export { Foo as Bar, baz }
    `
    expect(exportedComponents(src)).toEqual(['Bar', 'MediaCard', 'PreviewDialog'])
  })

  it('reads cva variant axes past comments and template strings', () => {
    const src = `
      export const a47Button = cva('base', {
        variants: {
          type: {
            /** Main action: Create variation. Figma's own note. */
            primary: \`h-11 \${focus} hover:bg-x\`,
            ghost: 'bg-transparent',
          },
          size: { sm: 'h-8', lg: cn('h-10', 'px-4') },
        },
        defaultVariants: { type: 'primary' },
      })
    `
    expect(cvaAxes(src)).toEqual([{ name: 'a47Button', axes: { type: ['primary', 'ghost'], size: ['sm', 'lg'] } }])
  })

  it('spots a page that only redirects', () => {
    expect(redirectOnly(`import { redirect } from 'next/navigation'\nexport default function P() { redirect('/dashboard') }`)).toBe('/dashboard')
    expect(redirectOnly(`export default function P() { if (!user) redirect('/auth/login'); return <Home /> }`)).toBeNull()
  })

  it('gives TBC rows the first matching family and leaves decided rows alone', () => {
    const row = (r: Partial<Row>): Row => ({ item: '', type: 'component', path: '', figma: '', scope: 'Product', used: '', status: 'TBC', owner: 'TBC', replaces: '', ...r })
    const rows = [
      row({ path: 'src/components/feed/FeedBoard.tsx', scope: 'unreached' }),
      row({ path: 'src/components/ui/button.tsx' }),
      row({ path: 'src/components/old/Thing.tsx', status: 'Legacy', scope: 'Legacy' }),
      row({ type: 'variant', item: 'buttonVariants · variant = default | link' }),
      row({ type: 'token', item: '--x' }),
    ]
    const file: StatusFamilies = {
      confirmed: null,
      families: [
        { id: 'dead', label: 'Dead', status: 'Deprecated', match: { type: 'component', scope: '^unreached$' }, reason: '' },
        { id: 'live', label: 'Live', status: 'Approved', match: { type: 'component' }, reason: '' },
        { id: 'axis', label: 'Axis', status: 'Deprecated', replaces: '→ kind', match: { type: 'variant', item: '^buttonVariants · variant' }, reason: '' },
      ],
    }
    const counts = applyStatusFamilies(rows, file)
    expect(rows.map((r) => r.status)).toEqual(['Deprecated (proposed)', 'Approved (proposed)', 'Legacy', 'Deprecated (proposed)', 'TBC'])
    expect(rows[3].replaces).toBe('→ kind')
    expect(rows[0].meta?.family).toBe('dead')
    expect(counts.map((c) => c.rows)).toEqual([1, 1, 1])

    const again = [row({ path: 'src/components/ui/button.tsx' })]
    applyStatusFamilies(again, { ...file, confirmed: '2026-10-26' })
    expect(again[0].status).toBe('Approved')
  })
})
