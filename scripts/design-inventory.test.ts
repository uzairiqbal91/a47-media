import { describe, expect, it } from 'vitest'
import { cvaAxes, exportedComponents, redirectOnly, routeOf, scopeOfRoute } from './design-inventory'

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
})
