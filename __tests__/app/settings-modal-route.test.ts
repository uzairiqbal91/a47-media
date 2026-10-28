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

  it('renders the canonical Settings page and fails closed when its publisher query fails', () => {
    const canonicalRoute = readSource('src/app/dashboard/settings/page.tsx')
    const routeContent = fromRoot('src/components/settings/SettingsRouteContent.tsx')

    expect(canonicalRoute).toContain('<SettingsRouteContent />')
    expect(existsSync(routeContent)).toBe(true)
    expect(readFileSync(routeContent, 'utf8')).toMatch(/if \(error \|\| !publisher\)[\s\S]*throw new Error/)
    expect(readFileSync(routeContent, 'utf8')).not.toContain('ReloadIntoSettingsPage')
    expect(readFileSync(routeContent, 'utf8')).not.toContain('window.location.replace')
  })

  it('renders the modal slot after main and before the credit provider closes', () => {
    // ENG-1716: the layout hands the slot to the A47 frame inside the provider; the frame renders it
    // after the shell (and so after <main>).
    const layout = readSource('src/app/dashboard/layout.tsx')
    const frame = readSource('src/components/dashboard/CreatorNewDirectionFrame.tsx')
    const modalPropAt = layout.indexOf('modal={modal}')
    const providerCloseAt = layout.indexOf('</CreditBalanceProvider>')

    expect(modalPropAt).toBeGreaterThan(layout.indexOf('<CreditBalanceProvider'))
    expect(providerCloseAt).toBeGreaterThan(modalPropAt)
    expect(frame.indexOf('{modal}')).toBeGreaterThan(frame.indexOf('</AppShell>'))
  })

  it('uses a theme-independent dark dialog backdrop', () => {
    const dialog = readSource('src/components/ui/dialog.tsx')

    expect(dialog).toContain('bg-black/60')
  })
})
