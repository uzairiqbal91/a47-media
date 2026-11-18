/**
 * ENG-2142 — `/dashboard/brands`: every non-staff person reaches it; with no brands it says how to create the
 * first one in ChatGPT or Claude. Invited (review-only) clients are no longer sent away, and are not promised
 * a brand they cannot add. Staff still go to Mission Control.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => { throw new Error(`redirect:${url}`) }),
  getRequestAuth: vi.fn(),
  getMcCapabilities: vi.fn(),
  listOwnBrands: vi.fn(),
}))
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }))
vi.mock('@/lib/auth/request-auth', () => ({ getRequestAuth: mocks.getRequestAuth }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => ({}) }))
vi.mock('@/lib/workspace/mc-capabilities', () => ({ getMcCapabilities: mocks.getMcCapabilities }))
vi.mock('@/lib/workspace/own-brands', () => ({ listOwnBrands: mocks.listOwnBrands }))

import BrandsPage from './page'

const USER = { id: 'user-1' }
const KETTLE = { id: 'ws-1', name: 'Kettle & Co', live: true, href: '/w/ws-1/approvals', origin: 'chat' }

async function html(): Promise<string> {
  return renderToStaticMarkup((await BrandsPage()) as ReactElement)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getRequestAuth.mockResolvedValue({ user: USER })
  mocks.getMcCapabilities.mockResolvedValue({ kind: 'none' })
  mocks.listOwnBrands.mockResolvedValue({ brands: [], total: 0 })
})
afterEach(() => vi.unstubAllEnvs())

describe('the Brands page (ENG-2142)', () => {
  it('with no brands, a customer is told how to create the first one in ChatGPT or Claude, with no create button', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    const page = await html()
    expect(page).toContain('Create your first brand in ChatGPT or Claude')
    expect(page).toContain('href="/dashboard/settings?tab=api"')
    expect(page).toContain('href="/mcp"')
    expect(page).toContain('Add my brand from my website')
    expect(page.match(/<li>/g)).toHaveLength(3)
    expect(page).toContain('<ol')
    expect(page).not.toMatch(/<button/i)
    expect(mocks.listOwnBrands).toHaveBeenCalledWith({}, 'user-1', { openableOnly: true })
  })

  it('before the brands launch, the prompt does not promise it works today', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    const page = await html()
    expect(page).toContain('Create your first brand in ChatGPT or Claude')
    expect(page).toContain('opens to every account soon')
  })

  it('lists the brands when there are some', async () => {
    mocks.listOwnBrands.mockResolvedValue({ brands: [KETTLE], total: 1 })
    const page = await html()
    expect(page).toContain('Kettle &amp; Co')
    expect(page).toContain('href="/w/ws-1/approvals"')
    expect(page).not.toContain('Create your first brand')
  })

  it('an invited (review-only) client stays on the page, and is not promised a brand they cannot add', async () => {
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'external' })
    const page = await html()
    expect(mocks.redirect).not.toHaveBeenCalled()
    expect(page).toContain('review-only, so it cannot create brands')
    expect(page).toContain('href="/mission-control"')
    expect(page).not.toContain('Create your first brand')
  })

  it('staff are still sent to Mission Control, and an unknown role fails closed', async () => {
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'staff' })
    await expect(BrandsPage()).rejects.toThrow('redirect:/mission-control')
    expect(mocks.listOwnBrands).not.toHaveBeenCalled()
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'unknown' })
    await expect(BrandsPage()).rejects.toThrow('Unable to verify access')
  })
})
