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
  checkGuestWorkspace: vi.fn(),
}))
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }))
vi.mock('@/lib/auth/request-auth', () => ({ getRequestAuth: mocks.getRequestAuth }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => ({}) }))
vi.mock('@/lib/workspace/mc-capabilities', () => ({ getMcCapabilities: mocks.getMcCapabilities }))
vi.mock('@/lib/workspace/own-brands', () => ({ listOwnBrands: mocks.listOwnBrands }))

vi.mock('@/lib/workspace/guest-own-account', async (original) => ({
  ...(await original<typeof import('@/lib/workspace/guest-own-account')>()),
  checkGuestWorkspace: mocks.checkGuestWorkspace,
}))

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
    // Their header says what they can do, not "make posts and ads".
    expect(page).toContain('You review and approve your brands')
    expect(page).not.toContain('Make posts and ads')
  })

  it('an invited client who made chat brands sees them as plain text, never a link the client view would refuse', async () => {
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'external' })
    mocks.listOwnBrands.mockResolvedValue({ brands: [KETTLE], total: 1 })
    const page = await html()
    expect(page).toContain('Kettle &amp; Co')
    expect(page).not.toContain('href="/w/ws-1/approvals"')
    expect(page).toContain('Open these from a regular A47 account.')
    expect(page).toContain('href="/mission-control"')
  })

  it('a link is shown exactly when the client view would open the brand (the same rule)', async () => {
    const { isOwnBrandClientView } = await import('@/lib/workspace/client-view')
    for (const kind of ['none', 'external'] as const) {
      mocks.getMcCapabilities.mockResolvedValue({ kind })
      mocks.listOwnBrands.mockResolvedValue({ brands: [KETTLE], total: 1 })
      const linked = (await html()).includes('href="/w/ws-1/approvals"')
      expect(linked).toBe(isOwnBrandClientView({ kind }, { created_by: USER.id, is_personal: false, origin: 'chat' }, USER.id))
    }
  })

  describe('with the guest switch on (ENG-2365)', () => {
    const REVIEWED = { id: 'ws-2', name: 'Client Co', live: true, href: '/w/ws-2/approvals', origin: 'chat' }
    beforeEach(() => {
      vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', 'true')
      mocks.getMcCapabilities.mockResolvedValue({ kind: 'external' })
      mocks.checkGuestWorkspace.mockImplementation(async (_client: unknown, _user: string, id: string) => (id === 'ws-1' ? 'clear' : 'refused'))
    })
    it('names a guest\'s own brand as managed from chat, and links no brand at all', async () => {
      mocks.listOwnBrands.mockResolvedValue({ brands: [KETTLE, REVIEWED], total: 2 })
      const page = await html()
      expect(page).toContain('Kettle &amp; Co')
      expect(page).toContain('Manage these brands from Claude or ChatGPT.')
      expect(page).toContain('Client Co')
      expect(page).not.toContain('href="/w/')
      expect(page).toContain('The brands you were invited to are review-only')
      expect(page).toContain('href="/mission-control"')
      expect(page).not.toContain('cannot create brands')
      expect(page).not.toContain('Open these from a regular A47 account.')
    })
    it('with no brand of their own, it says how to make one', async () => {
      const page = await html()
      expect(page).toContain('Create your first brand in ChatGPT or Claude')
      expect(page).toContain('href="/mission-control"')
    })
    it('a failed check fails closed', async () => {
      mocks.listOwnBrands.mockResolvedValue({ brands: [KETTLE], total: 1 })
      mocks.checkGuestWorkspace.mockResolvedValue('unknown')
      await expect(BrandsPage()).rejects.toThrow('Unable to verify access')
    })
    it('a customer\'s page is the same on and off', async () => {
      mocks.getMcCapabilities.mockResolvedValue({ kind: 'none' })
      mocks.listOwnBrands.mockResolvedValue({ brands: [KETTLE], total: 1 })
      const on = await html()
      vi.stubEnv('GUEST_OWN_ACCOUNT_ENABLED', '')
      expect(await html()).toBe(on)
      expect(mocks.checkGuestWorkspace).not.toHaveBeenCalled()
    })
  })

  it('staff are still sent to Mission Control, and an unknown role fails closed', async () => {
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'staff' })
    await expect(BrandsPage()).rejects.toThrow('redirect:/mission-control')
    expect(mocks.listOwnBrands).not.toHaveBeenCalled()
    mocks.getMcCapabilities.mockResolvedValue({ kind: 'unknown' })
    await expect(BrandsPage()).rejects.toThrow('Unable to verify access')
  })
})
