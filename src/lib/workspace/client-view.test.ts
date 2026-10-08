import { describe, expect, it } from 'vitest'
import { clientViewRedirect, isClientView } from './client-view'

const WS = '04cc1ba2-822d-4435-91e5-c1bec04dcf87'
const base = `/w/${WS}`

describe('isClientView', () => {
  it('is true only for allowlisted external users', () => {
    expect(isClientView({ kind: 'external' })).toBe(true)
    expect(isClientView({ kind: 'staff' })).toBe(false)
    expect(isClientView({ kind: 'none' })).toBe(false)
    expect(isClientView({ kind: 'unknown' })).toBe(false)
  })
})

describe('clientViewRedirect', () => {
  it('lets the four client pages through', () => {
    for (const segment of ['approvals', 'calendar', 'channels', 'brand']) {
      expect(clientViewRedirect(`${base}/${segment}`, WS)).toBeNull()
    }
    expect(clientViewRedirect(`${base}/approvals/piece-1`, WS)).toBeNull()
    expect(clientViewRedirect(`${base}/brand/print`, WS)).toBeNull()
  })

  it('sends staff-only pages to Approvals', () => {
    for (const path of [base, `${base}/library`, `${base}/today`, `${base}/today/setup`, `${base}/automations`, `${base}/config`, `${base}/video/v1`]) {
      expect(clientViewRedirect(path, WS)).toBe(`${base}/approvals`)
    }
  })

  it('maps connectors to channels and keeps the OAuth result in the query', () => {
    expect(clientViewRedirect(`${base}/connectors`, WS, '?instagram=connected')).toBe(`${base}/channels?instagram=connected`)
    expect(clientViewRedirect(`${base}/connectors`, WS, 'error=denied')).toBe(`${base}/channels?error=denied`)
    expect(clientViewRedirect(`${base}/connectors`, WS)).toBe(`${base}/channels`)
  })

  it('does not trust a path for another workspace', () => {
    expect(clientViewRedirect('/w/other-workspace/approvals', WS)).toBe(`${base}/approvals`)
  })
})
