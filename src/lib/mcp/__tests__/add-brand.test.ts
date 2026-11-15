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

function service(result: { data?: unknown; error?: { message: string } | null } = { data: NEW_ID, error: null }) {
  const rpc = vi.fn(async () => ({ data: result.data ?? null, error: result.error ?? null }))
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
