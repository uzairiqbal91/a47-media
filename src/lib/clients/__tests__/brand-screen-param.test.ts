import { describe, expect, it } from 'vitest'

import { brandSetupHref, parseBrandScreen } from '@/lib/clients/brand-screen-param'

describe('parseBrandScreen — the overview unless a real screen is named', () => {
  it.each(['voice', 'rules', 'identity', 'styles', 'knowledge'] as const)('accepts %s', (screen) => {
    expect(parseBrandScreen(screen)).toBe(screen)
  })

  it('ENG-1332 — sends the old Look and Sound links to Identity', () => {
    expect(parseBrandScreen('look')).toBe('identity')
    expect(parseBrandScreen('sound')).toBe('identity')
    expect(parseBrandScreen('toString')).toBeNull()
  })

  it('treats an unknown value, an array, and nothing as the overview — never an error', () => {
    expect(parseBrandScreen('sound-and-video')).toBeNull()
    expect(parseBrandScreen(['voice'])).toBeNull()
    expect(parseBrandScreen(undefined)).toBeNull()
    expect(parseBrandScreen('')).toBeNull()
  })
})

describe('brandSetupHref — the only place the URL shape is spelled', () => {
  it('is the bare route for the overview', () => {
    expect(brandSetupHref('ws-1')).toBe('/w/ws-1/brand')
    expect(brandSetupHref('ws-1', null)).toBe('/w/ws-1/brand')
  })

  it('carries the screen as a query param, so a save-triggered refresh keeps it', () => {
    expect(brandSetupHref('ws-1', 'voice')).toBe('/w/ws-1/brand?screen=voice')
  })
})
