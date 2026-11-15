import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/mc-capabilities', () => ({ getMcCapabilities: vi.fn() }))

import { getMcCapabilities } from '@/lib/workspace/mc-capabilities'
import {
  addBrand,
  ASK_CLIENT_OR_TEST,
  BRAND_LIMIT,
  BRAND_LIMIT_TEXT,
  CUSTOMER_ADD_NOT_YET,
  normalizeWebsite,
  REVIEW_ONLY_CANNOT_ADD,
} from '../add-brand'

const USER = '11111111-1111-4111-8111-111111111111'
const NEW_ID = '22222222-2222-4222-8222-222222222222'
const ORIGIN = 'https://stg.a47media.com'

/** `claimed`: what claim_personal_workspace_as_brand returns (default: no personal workspace, null). */
function service(
  result: { data?: unknown; error?: { message: string } | null } = { data: NEW_ID, error: null },
  claimed: { data?: unknown; error?: { message: string } | null } = { data: null, error: null },
) {
  const rpc = vi.fn(async (fn: string) => {
    const r = fn === 'claim_personal_workspace_as_brand' ? claimed : result
    return { data: r.data ?? null, error: r.error ?? null }
  })
  return { client: { rpc } as unknown as SupabaseClient, rpc }
}

function as(kind: 'staff' | 'none' | 'external' | 'unknown') {
  vi.mocked(getMcCapabilities).mockResolvedValue({ kind, workspaceIds: [] } as never)
}

describe('normalizeWebsite', () => {
  it('adds https and keeps a real link', () => {
    expect(normalizeWebsite('kettleandco.com')).toBe('https://kettleandco.com/')
    expect(normalizeWebsite('https://shop.example.com/a')).toBe('https://shop.example.com/a')
  })
  it('treats no link as none, and a non-link as invalid', () => {
    expect(normalizeWebsite(undefined)).toBeNull()
    expect(normalizeWebsite('  ')).toBeNull()
    expect(normalizeWebsite('not a site')).toBe('invalid')
    expect(normalizeWebsite('ftp://example.com')).toBe('invalid')
    expect(normalizeWebsite('https://user:pw@example.com')).toBe('invalid')
  })
})

describe('addBrand (ENG-2105)', () => {
  beforeEach(() => vi.mocked(getMcCapabilities).mockReset())

  it('a customer is refused until customers can add brands, and nothing is created', async () => {
    as('none')
    const { client, rpc } = service()
    await expect(addBrand(client, USER, { name: 'Kettle & Co' }, ORIGIN)).resolves.toEqual({ ok: false, text: CUSTOMER_ADD_NOT_YET, isError: false })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('once open, a customer brand is capped at 5 and locked until its voice is set up', async () => {
    as('none')
    const { client, rpc } = service()
    const outcome = await addBrand(client, USER, { name: '  Kettle   & Co ', website: 'kettleandco.com' }, ORIGIN, { customersCanAdd: true })
    expect(rpc).toHaveBeenCalledWith('create_brand_workspace', {
      p_owner: USER,
      p_name: 'Kettle & Co',
      p_slug_base: 'kettle-co',
      p_website: 'https://kettleandco.com/',
      p_is_test: false,
      p_limit: BRAND_LIMIT,
    })
    expect(outcome).toMatchObject({ ok: true, workspaceId: NEW_ID })
    expect(outcome.text).toContain('Created the brand Kettle & Co.')
    expect(outcome.text).toContain('cannot make anything until its voice is set up and approved')
    expect(outcome.text).toContain(`${ORIGIN}/w/${NEW_ID}`)
  })

  it('staff without kind are asked "client or test?" and nothing is created', async () => {
    as('staff')
    const { client, rpc } = service()
    await expect(addBrand(client, USER, { name: 'Kettle & Co' }, ORIGIN)).resolves.toEqual({ ok: false, text: ASK_CLIENT_OR_TEST, isError: false })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('a staff test brand is is_test, A47 pays, no limit', async () => {
    as('staff')
    const { client, rpc } = service()
    const outcome = await addBrand(client, USER, { name: 'Test shoes', kind: 'test' }, ORIGIN)
    expect(rpc).toHaveBeenCalledWith('create_brand_workspace', expect.objectContaining({ p_is_test: true, p_limit: null, p_website: null }))
    expect(outcome.text).toContain('test brand, so A47 pays')
  })

  it('a staff client brand is not a test and has no billing account yet', async () => {
    as('staff')
    const { client, rpc } = service()
    await addBrand(client, USER, { name: 'Real client', kind: 'client' }, ORIGIN)
    expect(rpc).toHaveBeenCalledWith('create_brand_workspace', expect.objectContaining({ p_is_test: false, p_limit: null }))
  })

  it('a review-only account cannot add a brand', async () => {
    as('external')
    const { client, rpc } = service()
    await expect(addBrand(client, USER, { name: 'Kettle & Co' }, ORIGIN)).resolves.toEqual({ ok: false, text: REVIEW_ONLY_CANNOT_ADD, isError: false })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('a failed capability lookup creates nothing and says try again', async () => {
    as('unknown')
    const { client, rpc } = service()
    await expect(addBrand(client, USER, { name: 'Kettle & Co' }, ORIGIN)).resolves.toMatchObject({ ok: false, isError: true })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('the 6th brand is refused politely', async () => {
    as('none')
    const { client } = service({ error: { message: 'brand_limit' } })
    await expect(addBrand(client, USER, { name: 'Sixth' }, ORIGIN, { customersCanAdd: true })).resolves.toEqual({ ok: false, text: BRAND_LIMIT_TEXT, isError: false })
  })

  it('a second brand with the same name is refused', async () => {
    as('none')
    const { client } = service({ error: { message: 'brand_exists' } })
    const outcome = await addBrand(client, USER, { name: 'Kettle & Co' }, ORIGIN, { customersCanAdd: true })
    expect(outcome).toMatchObject({ ok: false, isError: false })
    expect(outcome.text).toContain('already has a brand called Kettle & Co')
  })

  it('a bad website or empty name asks again and calls nothing', async () => {
    as('none')
    const { client, rpc } = service()
    await expect(addBrand(client, USER, { name: 'Kettle', website: 'not a site' }, ORIGIN)).resolves.toMatchObject({ ok: false, isError: false })
    await expect(addBrand(client, USER, { name: '   ' }, ORIGIN)).resolves.toMatchObject({ ok: false, isError: false })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('any other database error says try again', async () => {
    as('none')
    const { client } = service({ error: { message: 'connection reset' } })
    await expect(addBrand(client, USER, { name: 'Kettle' }, ORIGIN, { customersCanAdd: true })).resolves.toMatchObject({ ok: false, isError: true })
  })
})

describe('addBrand from an old personal workspace (ENG-2119)', () => {
  beforeEach(() => vi.mocked(getMcCapabilities).mockReset())
  const PERSONAL = '33333333-3333-4333-8333-333333333333'

  it('turns the personal workspace into the brand, with its saved look and voice, and makes no new one', async () => {
    as('none')
    const { client, rpc } = service({ data: NEW_ID }, { data: PERSONAL })
    const outcome = await addBrand(client, USER, { name: 'Kettle & Co', website: 'kettleandco.com' }, ORIGIN, { customersCanAdd: true })
    expect(rpc).toHaveBeenCalledWith('claim_personal_workspace_as_brand', expect.objectContaining({ p_owner: USER, p_name: 'Kettle & Co', p_limit: BRAND_LIMIT }))
    expect(rpc).not.toHaveBeenCalledWith('create_brand_workspace', expect.anything())
    expect(outcome).toMatchObject({ ok: true, workspaceId: PERSONAL })
    expect((outcome as { text: string }).text).toContain("from this account's saved brand: its colours, logo and saved voice came with it.")
  })

  it('with no personal workspace, makes a new brand as before', async () => {
    as('none')
    const { client, rpc } = service({ data: NEW_ID }, { data: null })
    const outcome = await addBrand(client, USER, { name: 'Kettle & Co' }, ORIGIN, { customersCanAdd: true })
    expect(rpc).toHaveBeenCalledWith('create_brand_workspace', expect.objectContaining({ p_name: 'Kettle & Co' }))
    expect(outcome).toMatchObject({ ok: true, workspaceId: NEW_ID })
    expect((outcome as { text: string }).text).not.toContain('saved brand')
  })

  it('a name clash or the 5-brand limit while converting is refused like a new brand, and nothing else is tried', async () => {
    as('none')
    const clash = service({ data: NEW_ID }, { error: { message: 'brand_exists' } })
    expect(await addBrand(clash.client, USER, { name: 'Kettle & Co' }, ORIGIN, { customersCanAdd: true })).toMatchObject({ ok: false })
    expect(clash.rpc).not.toHaveBeenCalledWith('create_brand_workspace', expect.anything())
    const full = service({ data: NEW_ID }, { error: { message: 'brand_limit' } })
    expect(await addBrand(full.client, USER, { name: 'Kettle & Co' }, ORIGIN, { customersCanAdd: true })).toEqual({ ok: false, text: BRAND_LIMIT_TEXT, isError: false })
  })

  it('customers are still refused while the launch switch is off', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    as('none')
    const { client, rpc } = service()
    expect(await addBrand(client, USER, { name: 'Kettle & Co' }, ORIGIN)).toEqual({ ok: false, text: CUSTOMER_ADD_NOT_YET, isError: false })
    expect(rpc).not.toHaveBeenCalled()
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    await addBrand(client, USER, { name: 'Kettle & Co' }, ORIGIN)
    expect(rpc).toHaveBeenCalled()
    vi.unstubAllEnvs()
  })

  it('never converts for staff: a staff brand is always new', async () => {
    as('staff')
    const { client, rpc } = service({ data: NEW_ID }, { data: PERSONAL })
    const outcome = await addBrand(client, USER, { name: 'Acme', kind: 'client' }, ORIGIN)
    expect(rpc).not.toHaveBeenCalledWith('claim_personal_workspace_as_brand', expect.anything())
    expect(rpc).toHaveBeenCalledWith('create_brand_workspace', expect.objectContaining({ p_name: 'Acme' }))
    expect(outcome).toMatchObject({ ok: true, workspaceId: NEW_ID })
  })

  it('if the claim function is not deployed yet, makes a new brand as before', async () => {
    as('none')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client, rpc } = service({ data: NEW_ID }, { error: { message: 'Could not find the function public.claim_personal_workspace_as_brand' } })
    const outcome = await addBrand(client, USER, { name: 'Kettle & Co' }, ORIGIN, { customersCanAdd: true })
    expect(rpc).toHaveBeenCalledWith('create_brand_workspace', expect.objectContaining({ p_name: 'Kettle & Co' }))
    expect(outcome).toMatchObject({ ok: true, workspaceId: NEW_ID })
  })
})
