/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { loadAdReviewBrand } from '@/lib/ads/ad-review-brand'
import { extractWebsiteBrand } from '@/lib/ingest/website'
import { applyBrandToAdBrief } from '@/lib/brand/load-personal-brand'
import { myBrandEdits, runMyBrand, setupBrandFromStoreForActor } from '@/lib/mcp/my-brand'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'

vi.mock('@/lib/ads/ad-review-brand', () => ({
  loadAdReviewBrand: vi.fn(),
}))

vi.mock('@/lib/ingest/website', () => ({
  extractWebsiteBrand: vi.fn(),
}))

vi.mock('@/lib/workspace/mc-capability-gates', () => ({
  forbidIfLimited: vi.fn(),
}))

const STYLE_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_STYLE = '22222222-2222-4222-8222-222222222222'

type Kit = {
  id: string
  client_workspace_id: string | null
  publisher_id: string | null
  colors: Record<string, string>
  avatar_url: string | null
  guidelines: string | null
  visual_identity: Record<string, unknown> | null
}

const EMPTY_REVIEW = {
  name: 'Brand',
  hasSavedLook: true,
  colors: { background: '#ffffff', foreground: '#111111', accent: '#222222', surface: null },
  fonts: { heading: null, body: null },
  lookName: null,
  tone: null,
}

function brandClient(kits: Kit[], workspaceByUser: Record<string, string>) {
  const updates: Array<{ id: string; vals: Record<string, unknown> }> = []
  const inserts: Array<{ table: string; vals: Record<string, unknown> }> = []
  const from = (table: string) => {
    const filters: Record<string, unknown> = {}
    let op: 'select' | 'insert' | 'update' = 'select'
    let vals: Record<string, unknown> = {}
    const run = () => {
      if (op === 'insert') {
        inserts.push({ table, vals: { ...vals } })
        return { data: null, error: null }
      }
      // ENG-2119: the brand list (`listOwnBrands`, non-personal workspaces): these users have no brands.
      if (table === 'client_workspaces' && filters.is_personal === false) return { data: [], error: null }
      if (table === 'client_workspaces') {
        const id = workspaceByUser[String(filters.created_by)]
        return { data: id ? { id, lens_id: null } : null, error: null }
      }
      if (table === 'brand_kits' && op === 'update') {
        const kit = kits.find((row) => row.id === filters.id)
        if (kit) Object.assign(kit, vals)
        updates.push({ id: String(filters.id), vals: { ...vals } })
        return { data: kit ?? null, error: null }
      }
      if (table === 'brand_kits') {
        const kit = kits.find((row) => {
          if ('client_workspace_id' in filters) return row.client_workspace_id === filters.client_workspace_id
          if ('publisher_id' in filters) return row.publisher_id === filters.publisher_id
          if ('id' in filters) return row.id === filters.id
          return false
        })
        return { data: kit ? { ...kit } : null, error: null }
      }
      return { data: null, error: null }
    }
    const chain: Record<string, unknown> = {}
    const self = () => chain
    chain.select = self
    chain.insert = (next: Record<string, unknown>) => {
      op = 'insert'
      vals = next
      return chain
    }
    chain.update = (next: Record<string, unknown>) => {
      op = 'update'
      vals = next
      return chain
    }
    chain.eq = (column: string, value: unknown) => {
      filters[column] = value
      return chain
    }
    chain.is = (column: string, value: unknown) => {
      filters[column] = value
      return chain
    }
    chain.order = self
    chain.limit = self
    chain.maybeSingle = async () => run()
    chain.single = async () => run()
    chain.then = (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
      Promise.resolve(run()).then(onFulfilled, onRejected)
    return chain
  }
  // ENG-2111: the is_staff RPC. user-staff is staff; everyone else is a customer.
  const rpc = async (fn: string, args: { uid?: string }) => ({ data: fn === 'is_staff' ? args.uid === 'user-staff' : null, error: null })
  return {
    client: { from, rpc } as unknown as SupabaseClient,
    updates,
    inserts,
  }
}

function fixture() {
  const kits: Kit[] = [
    {
      id: 'kit-a',
      client_workspace_id: 'ws-a',
      publisher_id: 'user-a',
      colors: {
        primary: '#111111',
        secondary: '#654321',
        accent: '#abcdef',
        background: '#ffffff',
        text: '#101010',
      },
      avatar_url: 'https://cdn.example/a.png',
      guidelines: 'Warm and short.',
      visual_identity: {
        style_reference_set_id: STYLE_ID,
        style_reference_set_name: 'Stored name',
        website_signal: { fonts: ['Old Font'], logoUrl: 'https://cdn.example/scraped.png' },
      },
    },
    {
      id: 'kit-legacy-a',
      client_workspace_id: null,
      publisher_id: 'user-a',
      colors: { primary: '#999999', secondary: '#000000', accent: '#000000', background: '#ffffff', text: '#111111' },
      avatar_url: 'https://cdn.example/legacy-a.png',
      guidelines: 'Legacy voice',
      visual_identity: null,
    },
    {
      id: 'kit-b',
      client_workspace_id: 'ws-b',
      publisher_id: null,
      colors: { primary: '#222222', secondary: '#333333', accent: '#444444', background: '#ffffff', text: '#000000' },
      avatar_url: 'https://cdn.example/b.png',
      guidelines: null,
      visual_identity: null,
    },
    {
      id: 'kit-c',
      client_workspace_id: null,
      publisher_id: 'user-c',
      colors: { primary: '#333333', secondary: '#000000', accent: '#000000', background: '#ffffff', text: '#111111' },
      avatar_url: null,
      guidelines: null,
      visual_identity: null,
    },
  ]
  return brandClient(kits, { 'user-a': 'ws-a', 'user-b': 'ws-b' })
}

describe('my_brand', () => {
  afterEach(() => vi.unstubAllEnvs())

  beforeEach(() => {
    vi.mocked(loadAdReviewBrand).mockReset()
    vi.mocked(loadAdReviewBrand).mockResolvedValue(EMPTY_REVIEW)
    vi.mocked(extractWebsiteBrand).mockReset()
    vi.mocked(forbidIfLimited).mockReset()
    vi.mocked(forbidIfLimited).mockResolvedValue(null)
  })

  it('reads only the caller’s own kit, workspace before a legacy row', async () => {
    const { client, inserts } = fixture()
    const own = JSON.parse((await runMyBrand(client, 'user-a', {})).text)
    const other = JSON.parse((await runMyBrand(client, 'user-b', {})).text)
    const legacy = JSON.parse((await runMyBrand(client, 'user-c', {})).text)
    const missing = JSON.parse((await runMyBrand(client, 'user-none', {})).text)

    expect(own.colors.primary).toBe('#111111')
    expect(own.logoUrl).toBe('https://cdn.example/a.png')
    expect(own.voice).toBe('Warm and short.')
    expect(own.saved).toBe(true)
    expect(other.colors.primary).toBe('#222222')
    expect(other.logoUrl).toBe('https://cdn.example/b.png')
    expect(other.colors.primary).not.toBe(own.colors.primary)
    expect(legacy.colors.primary).toBe('#333333')
    expect(missing.saved).toBe(false)
    expect(missing.colors).toBeNull()
    expect(inserts).toEqual([])
    expect(forbidIfLimited).not.toHaveBeenCalled()
    expect(loadAdReviewBrand).toHaveBeenCalledWith(client, 'ws-a')
    expect(loadAdReviewBrand).not.toHaveBeenCalledWith(client, 'user-c')
  })

  it('reads saved fonts and the chosen style through the one brand lookup', async () => {
    vi.mocked(loadAdReviewBrand).mockResolvedValue({
      ...EMPTY_REVIEW,
      fonts: { heading: 'Fraunces', body: 'Fraunces' },
      lookName: 'Signal',
    })
    const { client } = fixture()
    const brand = JSON.parse((await runMyBrand(client, 'user-a', {})).text)
    expect(brand.fonts).toEqual(['Fraunces'])
    expect(brand.chosenStyle).toEqual({ id: STYLE_ID, name: 'Signal' })
    expect(applyBrandToAdBrief({ styleSetId: undefined }, {
      saved: true,
      colors: brand.colors,
      logoUrl: brand.logoUrl,
      fonts: brand.fonts,
      voice: brand.voice,
      chosenStyle: 'Signal',
      chosenStyleId: STYLE_ID,
    }).styleSetId).toBe(STYLE_ID)
    expect(applyBrandToAdBrief({ styleSetId: OTHER_STYLE }, {
      saved: true,
      colors: null,
      logoUrl: null,
      fonts: [],
      voice: null,
      chosenStyle: 'Signal',
      chosenStyleId: STYLE_ID,
    }).styleSetId).toBe(OTHER_STYLE)
  })

  it('edits only the caller’s colours, logo and voice', async () => {
    const { client, updates } = fixture()
    const edited = await runMyBrand(client, 'user-a', {
      colors: { primary: '#aabbcc' },
      logoUrl: 'https://cdn.example/new.png',
      voice: 'Calm.',
    })
    expect(edited.ok).toBe(true)
    expect(updates).toHaveLength(1)
    expect(updates[0]?.id).toBe('kit-a')
    expect(updates[0]?.vals.colors).toMatchObject({ primary: '#aabbcc', secondary: '#654321' })
    expect(updates[0]?.vals.avatar_url).toBe('https://cdn.example/new.png')
    expect(updates[0]?.vals.guidelines).toBe('Calm.')
    expect(updates[0]?.vals.visual_identity).toBeUndefined()
    expect(updates.some((update) => update.id === 'kit-b')).toBe(false)
    const body = JSON.parse(edited.text)
    expect(body.colors.primary).toBe('#aabbcc')
    expect(body.logoUrl).toBe('https://cdn.example/new.png')
    expect(body.voice).toBe('Calm.')
  })

  it('ENG-2180: staff with no brand and no personal workspace read their own brand', async () => {
    const { client, updates, inserts } = fixture()
    const read = await runMyBrand(client, 'user-staff', {})
    expect(read.ok).toBe(true)
    expect(read.text).not.toContain('This account has no brand yet')
    expect(JSON.parse(read.text)).toEqual({
      saved: false,
      colors: null,
      logoUrl: null,
      fonts: [],
      voice: null,
      chosenStyle: null,
    })
    expect(updates).toEqual([])
    expect(inserts).toEqual([])
  })

  it('ENG-2119: staff (own brand retired) with no brand are told to add one, and nothing is written', async () => {
    const { client, updates, inserts } = fixture()
    const edited = await runMyBrand(client, 'user-staff', { voice: 'Calm.' })
    expect(edited.ok).toBe(false)
    expect(edited.text).toContain('This account has no brand yet')
    expect(edited.text).toContain('add_brand')
    expect(edited.text).toContain('Nothing was changed.')
    expect(updates).toEqual([])
    expect(inserts).toEqual([])
  })

  it('ENG-2119: with the launch switch on, a customer reading my_brand gets their brands, not the old own brand', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    const { client, updates } = fixture()
    const read = await runMyBrand(client, 'user-a', {})
    expect(read.ok).toBe(true)
    expect(read.text).not.toContain('Warm and short.')
    expect(updates).toEqual([])
  })

  it('refuses a bad colour or logo without writing', async () => {
    const { client, updates } = fixture()
    const color = await runMyBrand(client, 'user-a', { colors: { primary: 'red' } })
    const logo = await runMyBrand(client, 'user-a', { logoUrl: 'javascript:alert(1)' })
    expect(color.ok).toBe(false)
    expect(logo.ok).toBe(false)
    expect(updates).toEqual([])
  })

  it('refuses a limited account before it writes', async () => {
    vi.mocked(forbidIfLimited).mockResolvedValue(NextResponse.json({ error: 'no' }, { status: 403 }))
    const { client, updates } = fixture()
    const edited = await runMyBrand(client, 'user-a', { voice: 'Nope.' })
    expect(edited.ok).toBe(false)
    expect(edited.text).toBe('This account cannot change its brand.')
    expect(updates).toEqual([])
  })

  it('refuses store setup for B2C before any fetch', async () => {
    const { client, updates } = fixture()
    const refused = await setupBrandFromStoreForActor(
      { role: 'b2c' },
      client,
      'user-a',
      'https://shop.example',
    )
    expect(refused.ok).toBe(false)
    expect(refused.text).toBe('setup_brand_from_store is only available to A47 staff.')
    expect(extractWebsiteBrand).not.toHaveBeenCalled()
    expect(forbidIfLimited).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })

  it('sets the caller’s brand from a store page for staff', async () => {
    vi.mocked(extractWebsiteBrand).mockResolvedValue({
      url: 'https://shop.example/',
      title: 'Shop',
      description: 'A shop',
      colors: ['#112233', '#445566'],
      fonts: ['Fraunces', 'Inter'],
      logoUrl: 'https://cdn.example/logo.png',
      tokens: { '--brand': '#112233' },
      extracted_at: '2026-11-06T00:00:00.000Z',
    })
    const { client, updates } = fixture()
    const setup = await setupBrandFromStoreForActor(
      { role: 'staff' },
      client,
      'user-a',
      'https://shop.example',
    )
    expect(setup.ok).toBe(true)
    expect(updates[0]?.id).toBe('kit-a')
    expect(updates[0]?.vals.colors).toMatchObject({ primary: '#112233', secondary: '#445566' })
    expect(updates[0]?.vals.avatar_url).toBe('https://cdn.example/logo.png')
    const identity = updates[0]?.vals.visual_identity as {
      style_reference_set_id?: string
      website_signal?: { fonts?: string[] }
    }
    expect(identity.style_reference_set_id).toBe(STYLE_ID)
    expect(identity.website_signal?.fonts).toEqual(['Fraunces', 'Inter'])
    expect(updates.some((update) => update.id === 'kit-b')).toBe(false)
    const body = JSON.parse(setup.text)
    expect(body.colors.primary).toBe('#112233')
    expect(body.logoUrl).toBe('https://cdn.example/logo.png')
  })

  it('does not write when the store page has no brand signal', async () => {
    vi.mocked(extractWebsiteBrand).mockResolvedValue({
      url: 'https://shop.example/',
      title: null,
      description: null,
      colors: [],
      fonts: [],
      logoUrl: null,
      tokens: {},
      extracted_at: '2026-11-06T00:00:00.000Z',
    })
    const { client, updates } = fixture()
    const setup = await setupBrandFromStoreForActor(
      { role: 'staff' },
      client,
      'user-a',
      'https://shop.example',
    )
    expect(setup.ok).toBe(false)
    expect(updates).toEqual([])
  })
})

describe('ENG-1987: a view-only connection may read the brand, never change it', () => {
  it('only colours, logo or voice count as a change', () => {
    expect(myBrandEdits({})).toBe(false)
    expect(myBrandEdits({ colors: {} })).toBe(false)
    expect(myBrandEdits({ colors: { primary: '#000000' } })).toBe(true)
    expect(myBrandEdits({ logoUrl: 'https://cdn.example/a.png' })).toBe(true)
    expect(myBrandEdits({ voice: 'Calm.' })).toBe(true)
  })
})
