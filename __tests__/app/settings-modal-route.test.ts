import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const fromRoot = (...path: string[]) => resolve(process.cwd(), ...path)
const readSource = (...path: string[]) => readFileSync(fromRoot(...path), 'utf8')

describe('dashboard settings modal route', () => {
  it('provides null parallel-route root and default routes plus an intercepted Settings route', () => {
    const modalRootRoute = fromRoot('src/app/dashboard/@modal/page.tsx')
    const defaultRoute = fromRoot('src/app/dashboard/@modal/default.tsx')
    const interceptedRoute = fromRoot('src/app/dashboard/@modal/(.)settings/page.tsx')

    expect(existsSync(modalRootRoute)).toBe(true)
    expect(readFileSync(modalRootRoute, 'utf8')).toMatch(/return null/)
    expect(existsSync(defaultRoute)).toBe(true)
    expect(readFileSync(defaultRoute, 'utf8')).toMatch(/return null/)
    expect(existsSync(interceptedRoute)).toBe(true)
    expect(readFileSync(interceptedRoute, 'utf8')).toContain('closeMode="back"')
  })

  it('uses dashboard close for canonical Settings and fails closed when its publisher query fails', () => {
    const canonicalRoute = readSource('src/app/dashboard/settings/page.tsx')
    const routeContent = fromRoot('src/components/settings/SettingsRouteContent.tsx')

    expect(canonicalRoute).toContain('closeMode="dashboard"')
    expect(existsSync(routeContent)).toBe(true)
    expect(readFileSync(routeContent, 'utf8')).toMatch(/if \(error \|\| !publisher\)[\s\S]*throw new Error/)
  })

  it('renders the modal after main and before the credit provider closes', () => {
    const layout = readSource('src/app/dashboard/layout.tsx')
    const mainCloseAt = layout.indexOf('</main>')
    const modalAt = layout.indexOf('{modal}')
    const providerCloseAt = layout.indexOf('</CreditBalanceProvider>')

    expect(mainCloseAt).toBeGreaterThan(-1)
    expect(modalAt).toBeGreaterThan(mainCloseAt)
    expect(providerCloseAt).toBeGreaterThan(modalAt)
  })

  it('uses a theme-independent dark dialog backdrop', () => {
    const dialog = readSource('src/components/ui/dialog.tsx')

    expect(dialog).toContain('bg-black/60')
  })
})
