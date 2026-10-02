import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const fromRoot = (...path: string[]) => resolve(process.cwd(), ...path)
const readSource = (...path: string[]) => readFileSync(fromRoot(...path), 'utf8')

describe('dashboard settings route', () => {
  it('does not intercept Settings so soft navigation stays on the canonical page', () => {
    const interceptedRoute = fromRoot('src/app/dashboard/@modal/(.)settings/page.tsx')

    expect(existsSync(interceptedRoute)).toBe(false)
  })

  it('uses dashboard close for canonical Settings and fails closed when its publisher query fails', () => {
    const canonicalRoute = readSource('src/app/dashboard/settings/page.tsx')
    const routeContent = fromRoot('src/components/settings/SettingsRouteContent.tsx')

    expect(canonicalRoute).toContain('closeMode="dashboard"')
    expect(existsSync(routeContent)).toBe(true)
    expect(readFileSync(routeContent, 'utf8')).toMatch(/if \(error \|\| !publisher\)[\s\S]*throw new Error/)
    expect(readFileSync(routeContent, 'utf8')).not.toContain('ReloadIntoSettingsPage')
    expect(readFileSync(routeContent, 'utf8')).not.toContain('window.location.replace')
  })

  it('renders the modal slot after main and before the credit provider closes', () => {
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
