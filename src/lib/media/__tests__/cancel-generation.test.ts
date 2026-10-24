/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cancelOwnedGeneration, type CancelDeps } from '@/lib/media/cancel-generation'
import { SUBMIT_INDETERMINATE_KEY } from '@/lib/ai/submit-indeterminate'

const PUB = '11111111-1111-4111-8111-111111111111'
const VIDEO = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'
const NOW = Date.parse('2026-10-23T12:00:00.000Z')

type Row = Record<string, unknown> & { id: string; status: string }
type Filter = { op: 'eq' | 'in' | 'is'; column: string; value: unknown }

function match(row: Row, filters: Filter[]): boolean {
  return filters.every((filter) => {
    if (filter.op === 'eq') return row[filter.column] === filter.value
    if (filter.op === 'in') return (filter.value as unknown[]).includes(row[filter.column])
    return (row[filter.column] ?? null) === filter.value
  })
}

function memory(seed: Record<string, Row[]>) {
  const tables = seed
  function from(table: string) {
    const filters: Filter[] = []
    let patch: Record<string, unknown> | null = null
    const builder = {
      select() { return builder },
      update(next: Record<string, unknown>) { patch = next; return builder },
      eq(column: string, value: unknown) { filters.push({ op: 'eq', column, value }); return builder },
      in(column: string, value: unknown) { filters.push({ op: 'in', column, value }); return builder },
      is(column: string, value: unknown) { filters.push({ op: 'is', column, value }); return builder },
      order() { return builder },
      limit() { return builder },
      maybeSingle() {
        const rows = (tables[table] ?? []).filter((row) => match(row, filters))
        if (patch) {
          const row = rows[0]
          if (!row) return Promise.resolve({ data: null, error: null })
          Object.assign(row, patch)
          return Promise.resolve({ data: { id: row.id }, error: null })
        }
        return Promise.resolve({ data: rows[0] ? { ...rows[0] } : null, error: null })
      },
      then(resolve: (value: { data: Row[]; error: null }) => unknown, reject?: (reason: unknown) => unknown) {
        const rows = (tables[table] ?? []).filter((row) => match(row, filters)).map((row) => ({ ...row }))
        return Promise.resolve({ data: rows, error: null }).then(resolve, reject)
      },
    }
    return builder
  }
  return { tables, from, rpc: vi.fn(async () => ({ data: true, error: null })) }
}

function video(over: Partial<Row> = {}): Row {
  return {
    id: VIDEO,
    publisher_id: PUB,
    status: 'pending',
    provider: 'fal',
    external_task_id: null,
    storage_path: null,
    options: { duration: 3 },
    credit_cost: 62,
    credits_refunded: false,
    prompt: 'A quiet harbour',
    created_at: '2026-10-23T11:59:00.000Z',
    ...over,
  }
}

function deps(partial: Partial<CancelDeps> = {}): Partial<CancelDeps> {
  return {
    now: () => NOW,
    falPhase: vi.fn(async () => 'queued' as const),
    falCancel: vi.fn(async () => 'cancelled' as const),
    dashscope: vi.fn(async () => 'not_started' as const),
    byteplus: vi.fn(async () => 'not_started' as const),
    higgsfield: vi.fn(async () => true),
    refundVideo: vi.fn(async () => true),
    refundImage: vi.fn(async () => true),
    refundVoice: vi.fn(async () => true),
    refundSound: vi.fn(async () => true),
    drain: vi.fn(async () => undefined),
    ...partial,
  }
}

function once(store: ReturnType<typeof memory>, kind: 'refundVideo' | 'refundImage' | 'refundVoice' | 'refundSound') {
  const calls: string[] = []
  const fn = vi.fn(async (_client: unknown, id: string) => {
    const table = kind === 'refundVideo'
      ? 'ai_video_generations'
      : kind === 'refundImage'
        ? 'ai_image_generations'
        : kind === 'refundVoice'
          ? 'ai_voice_generations'
          : 'audio_scene_generations'
    const row = store.tables[table]?.find((item) => item.id === id)
    if (!row || row.credits_refunded === true) return false
    calls.push(id)
    row.credits_refunded = true
    return true
  })
  return { fn, calls }
}

describe('cancelOwnedGeneration', () => {
  it('refunds a video that is still waiting and has no provider task', async () => {
    const store = memory({ ai_video_generations: [video()] })
    const refund = once(store, 'refundVideo')
    const used = deps({ refundVideo: refund.fn as CancelDeps['refundVideo'] })
    const result = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, {}, used)
    expect(result).toMatchObject({ kind: 'refunded', refunded: true })
    expect(result.text).toMatch(/had not started/)
    expect(store.tables.ai_video_generations[0].status).toBe('cancelled')
    expect(refund.calls).toEqual([VIDEO])
    expect(used.falPhase).not.toHaveBeenCalled()
  })

  it('refunds a fal job only after a second check still says it never started', async () => {
    const store = memory({
      ai_video_generations: [video({ status: 'processing', external_task_id: 'req-1', options: { duration: 3, falEndpointId: 'fal-ai/kling-video/v3/standard/text-to-video', transport: 'fal' } })],
    })
    const refund = once(store, 'refundVideo')
    const falPhase = vi.fn()
      .mockResolvedValueOnce('queued')
      .mockResolvedValueOnce('missing')
    const result = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
      falPhase,
    }))
    expect(result.refunded).toBe(true)
    expect(store.tables.ai_video_generations[0].status).toBe('cancelled')
  })

  it('stops a stuck fal job that is already running and does not refund it', async () => {
    const store = memory({
      ai_video_generations: [video({
        status: 'processing',
        external_task_id: 'req-1',
        created_at: '2026-10-23T11:00:00.000Z',
      })],
    })
    const refund = once(store, 'refundVideo')
    const falCancel = vi.fn(async () => 'cancelled' as const)
    const result = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
      falPhase: vi.fn(async () => 'running' as const),
      falCancel,
    }))
    expect(result).toMatchObject({ kind: 'stopped', refunded: false })
    expect(result.text).toMatch(/not returned/)
    expect(falCancel).toHaveBeenCalled()
    expect(store.tables.ai_video_generations[0].status).toBe('cancelled')
    const again = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
    }))
    expect(again.kind).toBe('finished')
    expect(refund.calls).toEqual([])
  })

  it('does not refund when fal accepts cancel but the job is already in progress', async () => {
    const store = memory({
      ai_video_generations: [video({ status: 'processing', external_task_id: 'req-1' })],
    })
    const refund = once(store, 'refundVideo')
    const falPhase = vi.fn()
      .mockResolvedValueOnce('queued')
      .mockResolvedValueOnce('running')
    const result = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
      falPhase,
    }))
    expect(result).toMatchObject({ kind: 'too_late', refunded: false })
    expect(result.text).toMatch(/too late/)
    expect(store.tables.ai_video_generations[0].status).toBe('processing')
    expect(refund.calls).toEqual([])
  })

  it('does not cancel a video that is already being saved', async () => {
    const store = memory({
      ai_video_generations: [video({ status: 'downloading', storage_path: 'pub/clip.mp4', external_task_id: 'req-1' })],
    })
    const refund = once(store, 'refundVideo')
    const result = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
    }))
    expect(result.kind).toBe('saving')
    expect(refund.calls).toEqual([])
    expect(store.tables.ai_video_generations[0].status).toBe('downloading')
  })

  it('loses the race when the row leaves the cancellable state before the write', async () => {
    const row = video({ status: 'processing', external_task_id: 'req-1' })
    const store = memory({ ai_video_generations: [row] })
    const refund = once(store, 'refundVideo')
    const falCancel = vi.fn(async () => {
      row.status = 'downloading'
      row.storage_path = 'pub/clip.mp4'
      return 'cancelled' as const
    })
    const result = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
      falPhase: vi.fn().mockResolvedValue('queued'),
      falCancel,
    }))
    expect(result.kind).toBe('too_late')
    expect(refund.calls).toEqual([])
    expect(row.status).toBe('downloading')
  })

  it('stops a stuck indeterminate job without a refund, and ignores a second cancel', async () => {
    const row = video({
      status: 'processing',
      external_task_id: null,
      created_at: '2026-10-23T11:00:00.000Z',
      options: { duration: 3, [SUBMIT_INDETERMINATE_KEY]: { provider: 'fal', at: '2026-10-23T11:00:00.000Z', accountIndex: null, reason: 'timeout' } },
    })
    const store = memory({ ai_video_generations: [row] })
    const refund = once(store, 'refundVideo')
    const used = deps({ refundVideo: refund.fn as CancelDeps['refundVideo'] })
    const first = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, used)
    const second = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, used)
    expect(first).toMatchObject({ kind: 'stopped', refunded: false })
    expect(first.text).toMatch(/not returned/)
    expect(second.kind).toBe('finished')
    expect(refund.calls).toEqual([])
    expect(row.status).toBe('cancelled')
  })

  it('still refunds a stuck job when the provider confirms it never started', async () => {
    const store = memory({
      ai_video_generations: [video({
        provider: 'dashscope',
        status: 'processing',
        external_task_id: 'task-1',
        created_at: '2026-10-23T11:00:00.000Z',
      })],
    })
    const refund = once(store, 'refundVideo')
    const result = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
      dashscope: vi.fn(async () => 'not_started' as const),
    }))
    expect(result).toMatchObject({ kind: 'refunded', refunded: true })
    expect(result.text).toMatch(/had not started/)
    expect(refund.calls).toEqual([VIDEO])
  })

  it('alerts when the cancel is saved but the refund does not land', async () => {
    const store = memory({ ai_video_generations: [video()] })
    const reportHeldRefund = vi.fn(async () => undefined)
    const result = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: vi.fn(async () => false) as CancelDeps['refundVideo'],
      reportHeldRefund,
    }))
    expect(result).toMatchObject({ kind: 'refunded', refunded: false })
    expect(result.text).toMatch(/could not be returned/)
    expect(reportHeldRefund).toHaveBeenCalledTimes(1)
    expect(store.tables.ai_video_generations[0].status).toBe('cancelled')
    expect(store.tables.ai_video_generations[0].credits_refunded).toBe(false)
  })

  it('leaves a fresh indeterminate video alone', async () => {
    const store = memory({
      ai_video_generations: [video({
        status: 'processing',
        options: { [SUBMIT_INDETERMINATE_KEY]: { provider: 'google', at: '2026-10-23T11:59:00.000Z', accountIndex: null, reason: 'timeout' } },
      })],
    })
    const refund = once(store, 'refundVideo')
    const result = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, {}, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
    }))
    expect(result.text).toMatch(/confirming this video/i)
    expect(refund.calls).toEqual([])
  })

  it('refunds DashScope only when the task is still pending', async () => {
    const waiting = memory({ ai_video_generations: [video({ provider: 'dashscope', status: 'processing', external_task_id: 'task-1' })] })
    const waitingRefund = once(waiting, 'refundVideo')
    const waitingResult = await cancelOwnedGeneration(waiting as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: waitingRefund.fn as CancelDeps['refundVideo'],
      dashscope: vi.fn(async () => 'not_started' as const),
    }))
    expect(waitingResult.refunded).toBe(true)

    const running = memory({ ai_video_generations: [video({ provider: 'dashscope', status: 'processing', external_task_id: 'task-1' })] })
    const runningRefund = once(running, 'refundVideo')
    const runningResult = await cancelOwnedGeneration(running as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: runningRefund.fn as CancelDeps['refundVideo'],
      dashscope: vi.fn(async () => 'running' as const),
    }))
    expect(runningResult.kind).toBe('too_late')
    expect(runningRefund.calls).toEqual([])
  })

  it('refunds BytePlus only when the delete confirms the task was queued', async () => {
    const store = memory({ ai_video_generations: [video({ provider: 'byteplus', status: 'processing', external_task_id: 'task-1' })] })
    const refund = once(store, 'refundVideo')
    const byteplus = vi.fn(async () => 'running' as const)
    const running = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
      byteplus,
    }))
    expect(running.kind).toBe('too_late')
    expect(byteplus).toHaveBeenCalled()
    expect(refund.calls).toEqual([])

    byteplus.mockResolvedValue('not_started')
    const queued = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
      byteplus,
    }))
    expect(queued.refunded).toBe(true)
  })

  it('refunds Higgsfield only when cancel returns true', async () => {
    const store = memory({ ai_video_generations: [video({ provider: 'higgsfield', status: 'processing', external_task_id: 'hf-1' })] })
    const refund = once(store, 'refundVideo')
    const higgsfield = vi.fn(async () => false)
    const started = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
      higgsfield,
    }))
    expect(started.kind).toBe('too_late')
    higgsfield.mockResolvedValue(true)
    const queued = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, { id: VIDEO }, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
      higgsfield,
    }))
    expect(queued.refunded).toBe(true)
  })

  it('does not refund a direct Kling job or an in-flight Gemini call', async () => {
    const kling = memory({ ai_video_generations: [video({ provider: 'kling', status: 'processing', external_task_id: 'kling-1', options: { duration: 3, transport: 'direct' } })] })
    const klingRefund = once(kling, 'refundVideo')
    const klingResult = await cancelOwnedGeneration(kling as unknown as SupabaseClient, PUB, {}, deps({
      refundVideo: klingRefund.fn as CancelDeps['refundVideo'],
    }))
    expect(klingResult.kind).toBe('too_late')
    expect(klingRefund.calls).toEqual([])

    const google = memory({ ai_video_generations: [video({ provider: 'google', status: 'pending', external_task_id: null })] })
    const googleRefund = once(google, 'refundVideo')
    const googleResult = await cancelOwnedGeneration(google as unknown as SupabaseClient, PUB, {}, deps({
      refundVideo: googleRefund.fn as CancelDeps['refundVideo'],
    }))
    expect(googleResult.kind).toBe('too_late')
    expect(googleRefund.calls).toEqual([])
  })

  it('names two unfinished jobs and cancels neither', async () => {
    const store = memory({
      ai_video_generations: [video({ prompt: 'Harbour' })],
      ai_image_generations: [{
        id: OTHER,
        publisher_id: PUB,
        status: 'processing',
        prompt: 'A red door',
        created_at: '2026-10-23T11:58:00.000Z',
        model: 'seedream',
        quality: null,
      }],
    })
    const refund = once(store, 'refundVideo')
    const result = await cancelOwnedGeneration(store as unknown as SupabaseClient, PUB, {}, deps({
      refundVideo: refund.fn as CancelDeps['refundVideo'],
    }))
    expect(result.kind).toBe('choose')
    expect(result.text).toMatch(/Harbour/)
    expect(result.text).toMatch(/red door/)
    expect(result.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/)
    expect(refund.calls).toEqual([])
    expect(store.tables.ai_video_generations[0].status).toBe('pending')
  })

  it('stops a stuck picture without a refund and leaves a fresh picture running', async () => {
    const fresh = memory({
      ai_image_generations: [{ id: OTHER, publisher_id: PUB, status: 'processing', prompt: 'Door', created_at: '2026-10-23T11:59:00.000Z', model: 'seedream', quality: null }],
    })
    const freshRefund = once(fresh, 'refundImage')
    const freshResult = await cancelOwnedGeneration(fresh as unknown as SupabaseClient, PUB, {}, deps({
      refundImage: freshRefund.fn as CancelDeps['refundImage'],
    }))
    expect(freshResult.kind).toBe('too_late')

    const stuck = memory({
      ai_image_generations: [{ id: OTHER, publisher_id: PUB, status: 'processing', prompt: 'Door', created_at: '2026-10-23T11:00:00.000Z', model: 'seedream', quality: null }],
    })
    const stuckRefund = once(stuck, 'refundImage')
    const first = await cancelOwnedGeneration(stuck as unknown as SupabaseClient, PUB, { id: OTHER }, deps({
      refundImage: stuckRefund.fn as CancelDeps['refundImage'],
    }))
    const second = await cancelOwnedGeneration(stuck as unknown as SupabaseClient, PUB, { id: OTHER }, deps({
      refundImage: stuckRefund.fn as CancelDeps['refundImage'],
    }))
    expect(first).toMatchObject({ kind: 'stopped', refunded: false })
    expect(first.text).toMatch(/not returned/)
    expect(second.kind).toBe('finished')
    expect(stuckRefund.fn).not.toHaveBeenCalled()
  })

  it('refunds a reading that has not been sent, stops a stuck one without a refund, and leaves a fresh one', async () => {
    const pending = memory({
      ai_voice_generations: [{ id: VIDEO, publisher_id: PUB, status: 'pending', input_text: 'Hello', created_at: '2026-10-23T11:59:00.000Z', credits_charged: 4, char_count: 5 }],
    })
    const pendingRefund = once(pending, 'refundVoice')
    const pendingResult = await cancelOwnedGeneration(pending as unknown as SupabaseClient, PUB, {}, deps({
      refundVoice: pendingRefund.fn as CancelDeps['refundVoice'],
    }))
    expect(pendingResult.refunded).toBe(true)

    const running = memory({
      ai_voice_generations: [{ id: VIDEO, publisher_id: PUB, status: 'processing', input_text: 'Hello', created_at: '2026-10-23T11:59:00.000Z', credits_charged: 4, char_count: 5 }],
    })
    const runningRefund = once(running, 'refundVoice')
    const runningResult = await cancelOwnedGeneration(running as unknown as SupabaseClient, PUB, {}, deps({
      refundVoice: runningRefund.fn as CancelDeps['refundVoice'],
    }))
    expect(runningResult.kind).toBe('too_late')

    const stuck = memory({
      ai_voice_generations: [{ id: VIDEO, publisher_id: PUB, status: 'processing', input_text: 'Hello', created_at: '2026-10-23T11:00:00.000Z', credits_charged: 4, char_count: 5 }],
    })
    const stuckRefund = once(stuck, 'refundVoice')
    const stuckResult = await cancelOwnedGeneration(stuck as unknown as SupabaseClient, PUB, {}, deps({
      refundVoice: stuckRefund.fn as CancelDeps['refundVoice'],
    }))
    expect(stuckResult).toMatchObject({ kind: 'stopped', refunded: false })
    expect(stuckRefund.calls).toEqual([])
    expect(stuck.tables.ai_voice_generations[0].status).toBe('cancelled')
  })

  it('refunds a queued sound scene, stops a stuck one without a refund, and leaves a fresh one', async () => {
    const queued = memory({
      audio_scene_generations: [{ id: VIDEO, publisher_id: PUB, status: 'queued', prompt: 'Rain', created_at: '2026-10-23T11:59:00.000Z', requested_duration_sec: 5 }],
    })
    const queuedRefund = once(queued, 'refundSound')
    expect((await cancelOwnedGeneration(queued as unknown as SupabaseClient, PUB, {}, deps({
      refundSound: queuedRefund.fn as CancelDeps['refundSound'],
    }))).refunded).toBe(true)

    const generating = memory({
      audio_scene_generations: [{ id: VIDEO, publisher_id: PUB, status: 'generating', prompt: 'Rain', created_at: '2026-10-23T11:59:00.000Z', requested_duration_sec: 5 }],
    })
    const generatingRefund = once(generating, 'refundSound')
    expect((await cancelOwnedGeneration(generating as unknown as SupabaseClient, PUB, {}, deps({
      refundSound: generatingRefund.fn as CancelDeps['refundSound'],
    }))).kind).toBe('too_late')

    const stuck = memory({
      audio_scene_generations: [{ id: VIDEO, publisher_id: PUB, status: 'generating', prompt: 'Rain', created_at: '2026-10-23T11:00:00.000Z', requested_duration_sec: 5 }],
    })
    const stuckRefund = once(stuck, 'refundSound')
    const stuckResult = await cancelOwnedGeneration(stuck as unknown as SupabaseClient, PUB, {}, deps({
      refundSound: stuckRefund.fn as CancelDeps['refundSound'],
    }))
    expect(stuckResult).toMatchObject({ kind: 'stopped', refunded: false })
    expect(stuckRefund.calls).toEqual([])
    expect(stuck.tables.audio_scene_generations[0].status).toBe('cancelled')
  })
})
