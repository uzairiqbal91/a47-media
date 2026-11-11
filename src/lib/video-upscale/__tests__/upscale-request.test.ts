import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseUpscaleBody, quoteUsageLeftCents } from '@/lib/video-upscale/upscale-request'

describe('parseUpscaleBody', () => {
  const id = '11111111-1111-4111-8111-111111111111'

  it('takes a generation or an upload, a target, and a shown price', () => {
    expect(parseUpscaleBody({ generationId: id, target: '4k', shownCents: 219 })).toEqual({ source: { generationId: id }, target: '4k', choice: { modelId: 'prob-4', settings: {} }, shownCents: 219, upscaleId: null })
    expect(parseUpscaleBody({ uploadUrl: 'https://x.test/a.mp4', target: '1080p' })).toEqual({ source: { uploadUrl: 'https://x.test/a.mp4' }, target: '1080p', choice: { modelId: 'prob-4', settings: {} }, shownCents: null, upscaleId: null })
  })

  it('takes a Topaz model and keeps only the settings that model uses', () => {
    const parsed = parseUpscaleBody({ generationId: id, target: '4k', model: 'ast-2', settings: { creativity: 3, prompt: ' sharp ', sharpness: 2 } })
    expect(parsed?.choice).toEqual({ modelId: 'ast-2', settings: { creativity: 1, prompt: 'sharp' } })
  })

  it('refuses a model that is not on the list', () => {
    expect(parseUpscaleBody({ generationId: id, target: '4k', model: 'nyx-3' })).toBeNull()
  })

  it('reads the job id the browser picked, and drops a bad one (ENG-1984)', () => {
    expect(parseUpscaleBody({ generationId: id, target: '4k', upscaleId: id })?.upscaleId).toBe(id)
    expect(parseUpscaleBody({ generationId: id, target: '4k', upscaleId: 'x' })?.upscaleId).toBeNull()
  })

  it('refuses anything else', () => {
    expect(parseUpscaleBody(null)).toBeNull()
    expect(parseUpscaleBody({ generationId: id, target: '8k' })).toBeNull()
    expect(parseUpscaleBody({ generationId: 'not-a-uuid', target: '4k' })).toBeNull()
    expect(parseUpscaleBody({ generationId: id, target: '4k', shownCents: -5 })?.shownCents).toBeNull()
    expect(parseUpscaleBody({ generationId: id, target: '4k', shownCents: 1.5 })?.shownCents).toBeNull()
  })
})

describe('quoteUsageLeftCents', () => {
  // $5 extra usage + a $10 week with $4 used = 1100 cents left.
  function fakeService(publisher: { is_staff: boolean; unlimited_usage: boolean } | 'error') {
    const tables: Record<string, unknown> = {
      credits: { data: { balance: 500 }, error: null },
      usage_allowances: { data: { weekly_limit_cents: 1000, used_cents: 400, period_start: new Date().toISOString() }, error: null },
      publishers: publisher === 'error'
        ? { data: null, error: { message: 'boom' } }
        : { data: [{ id: 'user-1', ...publisher }], error: null },
    }
    return {
      from: (table: string) => {
        const result = tables[table]
        const chain = { select: () => chain, eq: () => chain, in: async () => result, maybeSingle: async () => result }
        return chain
      },
    } as unknown as SupabaseClient
  }

  it('hides the figure only for unlimited usage', async () => {
    expect(await quoteUsageLeftCents(fakeService({ is_staff: true, unlimited_usage: true }), 'user-1')).toBeNull()
  })

  it('shows it to staff without unlimited usage, who are charged', async () => {
    expect(await quoteUsageLeftCents(fakeService({ is_staff: true, unlimited_usage: false }), 'user-1')).toBe(1100)
    expect(await quoteUsageLeftCents(fakeService({ is_staff: false, unlimited_usage: false }), 'user-1')).toBe(1100)
  })

  it('shows it when the unlimited lookup fails', async () => {
    expect(await quoteUsageLeftCents(fakeService('error'), 'user-1')).toBe(1100)
  })
})
