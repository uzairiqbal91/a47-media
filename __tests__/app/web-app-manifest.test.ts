/**
 * ENG-303 U14 — the web app manifest (R16, R17, R18).
 *
 * `Test expectation`: install and session behaviour cannot be asserted in this suite —
 * jsdom has no install prompt and no standalone browsing context. AE4 and AE9 are verified
 * on a real device, per the Verification Contract's device check. What is assertable is
 * the declaration those behaviours depend on.
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import manifest from '@/app/manifest'
import { BACKGROUND_COLOR, THEME_COLOR } from '@/lib/constants/theme-color'

const m = manifest()

describe('web app manifest', () => {
  it('installs standalone under the product name', () => {
    expect(m.name).toBe('A47 Media Workbench')
    expect(m.short_name).toBeTruthy()
    expect((m.short_name as string).length).toBeLessThanOrEqual(12)
    expect(m.display).toBe('standalone')
  })

  it('starts on an authenticated dashboard page, not the marketing site (R17)', () => {
    // `/` is the marketing page and `/dashboard` is a redirect stub — either would fail
    // AE4, which asks for an authenticated dashboard page with no sign-in prompt.
    expect(m.start_url).toBe('/dashboard/ai-videos')
  })

  it('scopes to the whole origin so sign-in stays inside the window (R18)', () => {
    // The auth routes are at `/auth/*`. A `/dashboard` scope would push an expired
    // session out to the browser mid-sign-in — AE9's failure mode exactly.
    expect(m.scope).toBe('/')
  })

  it('declares the theme colour the viewport export declares', () => {
    expect(m.theme_color).toBe(THEME_COLOR)
    expect(m.background_color).toBe(BACKGROUND_COLOR)
  })

  it('ships both standard install sizes plus a maskable variant', () => {
    const sizes = (m.icons ?? []).map(i => i.sizes)
    expect(sizes).toContain('192x192')
    expect(sizes).toContain('512x512')
    expect((m.icons ?? []).some(i => i.purpose === 'maskable')).toBe(true)
  })

  it('points every icon at a file that exists, at the size it claims', () => {
    for (const icon of m.icons ?? []) {
      const path = resolve(process.cwd(), 'public', String(icon.src).replace(/^\//, ''))
      expect(existsSync(path), `${icon.src} is declared but missing`).toBe(true)

      // PNG IHDR: width at byte 16, height at byte 20. A manifest that claims 512 and
      // ships a 180px upscale installs a blurry icon and nothing warns about it.
      const bytes = readFileSync(path)
      const [declaredW, declaredH] = String(icon.sizes).split('x').map(Number)
      expect(bytes.readUInt32BE(16), `${icon.src} width`).toBe(declaredW)
      expect(bytes.readUInt32BE(20), `${icon.src} height`).toBe(declaredH)
    }
  })

  it('keeps the iOS touch icon square and at the size iOS asks for', () => {
    // iOS ignores the manifest's icons for a home-screen install and reads
    // `apple-touch-icon` instead — Next serves it from `src/app/apple-icon.png`.
    const bytes = readFileSync(resolve(process.cwd(), 'src/app/apple-icon.png'))
    expect(bytes.readUInt32BE(16)).toBe(180)
    expect(bytes.readUInt32BE(20)).toBe(180)
  })
})
