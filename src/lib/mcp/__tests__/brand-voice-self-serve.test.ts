import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BRAND_LIMIT } from '../add-brand'
import { claimFreeDraft, draftLimitText, FREE_DRAFTS_PER_DAY, notifyStaffOfSelfApprovedVoice } from '../brand-voice-self-serve'

const WS = '22222222-2222-4222-8222-222222222222'

describe('claimFreeDraft (ENG-2115)', () => {
  const rpcClient = (result: { data: unknown; error: unknown }) => {
    const rpc = vi.fn(async () => result)
    return { client: { rpc } as unknown as SupabaseClient, rpc }
  }

  it('claims one slot for this brand and person, with the daily limit', async () => {
    const { client, rpc } = rpcClient({ data: true, error: null })
    await expect(claimFreeDraft(client, WS, 'user-1')).resolves.toBe(true)
    expect(rpc).toHaveBeenCalledWith('claim_brand_voice_draft', { p_workspace_id: WS, p_publisher_id: 'user-1', p_limit: FREE_DRAFTS_PER_DAY })
  })

  it('false when the brand or the person used their drafts; an error or odd answer is "error", never a pass', async () => {
    await expect(claimFreeDraft(rpcClient({ data: false, error: null }).client, WS, 'u')).resolves.toBe(false)
    await expect(claimFreeDraft(rpcClient({ data: null, error: { message: 'down' } }).client, WS, 'u')).resolves.toBe('error')
    await expect(claimFreeDraft(rpcClient({ data: null, error: null }).client, WS, 'u')).resolves.toBe('error')
  })
})

describe('notifyStaffOfSelfApprovedVoice (ENG-2115)', () => {
  function db(staff: { data: unknown; error: unknown }, insertError: unknown = null) {
    const inserted: unknown[] = []
    const from = vi.fn((table: string) => {
      if (table === 'publishers') return { select: () => ({ eq: async () => staff }) }
      return { insert: async (rows: unknown) => { inserted.push(rows); return { error: insertError } } }
    })
    return { client: { from } as unknown as SupabaseClient, inserted }
  }

  it('rings the bell for every staff account, linking the brand', async () => {
    const { client, inserted } = db({ data: [{ id: 's1' }, { id: 's2' }], error: null })
    await notifyStaffOfSelfApprovedVoice(client, { id: WS, name: 'Kettle & Co' })
    const rows = inserted[0] as Array<Record<string, unknown>>
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ publisher_id: 's1', type: 'system', preview_data: { href: `/w/${WS}` } })
    expect(String(rows[0].message)).toContain('Kettle & Co approved its own brand voice')
  })

  it('never throws when the read or the insert fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(notifyStaffOfSelfApprovedVoice(db({ data: null, error: { message: 'down' } }).client, { id: WS, name: 'K' })).resolves.toBeUndefined()
    await expect(notifyStaffOfSelfApprovedVoice(db({ data: [{ id: 's1' }], error: null }, { message: 'fk' }).client, { id: WS, name: 'K' })).resolves.toBeUndefined()
  })
})

it('the limit text names the number and says nothing was charged', () => {
  expect(draftLimitText('Kettle & Co', false)).toContain(`gets ${FREE_DRAFTS_PER_DAY} in 24 hours`)
  expect(draftLimitText('Kettle & Co', false)).toContain('Nothing was charged')
})

it('ENG-2384: the most brands the database counts is the most a customer can have', () => {
  const sql = readFileSync('supabase/migrations/20261125_06_brand_voice_drafts_per_person.sql', 'utf8')
  expect(sql).toContain(`p_limit * LEAST(v_live_brands, ${BRAND_LIMIT})`)
})
