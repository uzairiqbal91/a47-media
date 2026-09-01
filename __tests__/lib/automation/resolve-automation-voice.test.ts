/**
 * #343 — the headline leak regression pin: a CLIENT audio run must resolve the CLIENT workspace's
 * voice (or stock), NEVER the triggering staffer's personal clone.
 *
 * `resolveAutomationVoice(workspaceId, publisherId, client)`:
 *   - workspace arm → the workspace kit's cloned voice, else stock. The publisher-keyed personal kit
 *     is NEVER queried on this arm (asserted).
 *   - personal arm (null workspace) → today's behavior verbatim (the publisher's own kit / stock).
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveAutomationVoice } from '@/lib/automation/pipeline'

interface MockConfig {
  workspace?: { brand_kit_id?: string | null } | null
  /** brand_kits keyed by id (workspace arm) */
  kitById?: Record<string, { cloned_voice_id?: string | null }>
  /** brand_kits keyed by publisher_id (personal arm) */
  kitByPublisher?: Record<string, { cloned_voice_id?: string | null }>
  clonedVoices?: Record<string, {
    dashscope_voice_id?: string
    dashscope_model?: string
    provider_adapter?: string
    status?: string
  }>
}

function makeClient(config: MockConfig) {
  const calls: Array<{ table: string; filters: Record<string, unknown> }> = []
  const from = (table: string) => {
    const filters: Record<string, unknown> = {}
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {}
    b.select = () => b
    b.eq = (c: string, v: unknown) => {
      filters[c] = v
      return b
    }
    b.is = (c: string, v: unknown) => {
      filters[c] = v
      return b
    }
    const resolve = () => {
      calls.push({ table, filters })
      if (table === 'client_workspaces') return { data: config.workspace ?? null, error: null }
      if (table === 'brand_kits') {
        if ('id' in filters) return { data: config.kitById?.[filters.id as string] ?? null, error: null }
        if ('publisher_id' in filters) return { data: config.kitByPublisher?.[filters.publisher_id as string] ?? null, error: null }
        return { data: null, error: null }
      }
      if (table === 'cloned_voices') {
        const row = config.clonedVoices?.[filters.id as string]
        if (row && 'status' in filters && row.status !== filters.status) return { data: null, error: null }
        return { data: row ?? null, error: null }
      }
      return { data: null, error: null }
    }
    b.maybeSingle = async () => resolve()
    b.single = async () => resolve()
    return b
  }
  return { client: { from } as unknown as SupabaseClient, calls }
}

const queriedPublisherKit = (calls: Array<{ table: string; filters: Record<string, unknown> }>) =>
  calls.some((c) => c.table === 'brand_kits' && 'publisher_id' in c.filters)

describe('resolveAutomationVoice — workspace arm (#343)', () => {
  it('resolves the WORKSPACE kit’s ready cloned voice', async () => {
    const { client, calls } = makeClient({
      workspace: { brand_kit_id: 'kit-ws' },
      kitById: { 'kit-ws': { cloned_voice_id: 'cv-1' } },
      clonedVoices: {
        'cv-1': {
          dashscope_voice_id: 'ds-client',
          dashscope_model: 'qwen-audio-3.0-tts-flash',
          provider_adapter: 'qwen_audio',
          status: 'ready',
        },
      },
    })
    const cfg = await resolveAutomationVoice('ws-1', 'staff-99', client)
    expect(cfg).toEqual({
      type: 'clone',
      dashscopeVoiceId: 'ds-client',
      model: 'qwen-audio-3.0-tts-flash',
      providerAdapter: 'qwen_audio',
    })
    expect(queriedPublisherKit(calls)).toBe(false) // NEVER the triggerer's personal kit
  })

  it('falls back to STOCK when the workspace kit has no cloned voice — and never reads the personal kit', async () => {
    const { client, calls } = makeClient({
      workspace: { brand_kit_id: 'kit-ws' },
      kitById: { 'kit-ws': { cloned_voice_id: null } },
      // A personal kit for the triggerer EXISTS with a clone — it must NOT be used.
      kitByPublisher: { 'staff-99': { cloned_voice_id: 'cv-personal' } },
      clonedVoices: { 'cv-personal': { dashscope_voice_id: 'ds-staff', status: 'ready' } },
    })
    const cfg = await resolveAutomationVoice('ws-1', 'staff-99', client)
    expect(cfg).toEqual({ type: 'stock', voiceId: 'Aiden' })
    expect(queriedPublisherKit(calls)).toBe(false)
  })

  it('falls back to STOCK when the linked voice is not ready', async () => {
    const { client } = makeClient({
      workspace: { brand_kit_id: 'kit-ws' },
      kitById: { 'kit-ws': { cloned_voice_id: 'cv-1' } },
      clonedVoices: { 'cv-1': { dashscope_voice_id: 'ds-x', status: 'pending' } },
    })
    const cfg = await resolveAutomationVoice('ws-1', 'staff-99', client)
    expect(cfg).toEqual({ type: 'stock', voiceId: 'Aiden' })
  })

  it('falls back to STOCK when the workspace clone adapter and model do not match', async () => {
    const { client } = makeClient({
      workspace: { brand_kit_id: 'kit-ws' },
      kitById: { 'kit-ws': { cloned_voice_id: 'cv-1' } },
      clonedVoices: {
        'cv-1': {
          dashscope_voice_id: 'ds-x',
          dashscope_model: 'qwen3-tts-vc-2026-01-22',
          provider_adapter: 'qwen_audio',
          status: 'ready',
        },
      },
    })

    await expect(resolveAutomationVoice('ws-1', 'staff-99', client))
      .resolves.toEqual({ type: 'stock', voiceId: 'Aiden' })
  })

  it('falls back to STOCK when the workspace has no brand kit', async () => {
    const { client } = makeClient({ workspace: { brand_kit_id: null } })
    const cfg = await resolveAutomationVoice('ws-1', 'staff-99', client)
    expect(cfg).toEqual({ type: 'stock', voiceId: 'Aiden' })
  })
})

describe('resolveAutomationVoice — personal arm (legacy, unchanged)', () => {
  it('resolves the PUBLISHER’s own kit clone on a personal run (null workspace)', async () => {
    const { client, calls } = makeClient({
      kitByPublisher: { 'user-1': { cloned_voice_id: 'cv-own' } },
      clonedVoices: {
        'cv-own': {
          dashscope_voice_id: 'ds-own',
          dashscope_model: 'qwen3-tts-vc-2026-01-22',
          provider_adapter: 'qwen_tts_legacy',
          status: 'ready',
        },
      },
    })
    const cfg = await resolveAutomationVoice(null, 'user-1', client)
    expect(cfg).toEqual({
      type: 'clone',
      dashscopeVoiceId: 'ds-own',
      model: 'qwen3-tts-vc-2026-01-22',
      providerAdapter: 'qwen_tts_legacy',
    })
    expect(queriedPublisherKit(calls)).toBe(true) // personal arm DOES use the publisher kit
  })

  it('falls back to STOCK on a personal run with no kit', async () => {
    const { client } = makeClient({})
    const cfg = await resolveAutomationVoice(null, 'user-1', client)
    expect(cfg).toEqual({ type: 'stock', voiceId: 'Aiden' })
  })
})
