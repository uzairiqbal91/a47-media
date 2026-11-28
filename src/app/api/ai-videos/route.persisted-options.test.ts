/**
 * What POST /api/ai-videos writes into `ai_video_generations.options`.
 *
 * The row's `options` is not an internal detail: `GET /api/ai-videos` selects `*` and strips
 * only `account_index`/`provider`, so every key here is returned to the browser, and
 * `DELETE /api/ai-videos/[id]` walks it to reclaim uploads. That makes the stored object the
 * subject of two opposite failures — a secret that must never appear in it, and media URLs that
 * must always appear in it — neither of which any status-code assertion can see.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const USER_ID = 'user-1'
const OWN = (name: string) =>
  `https://projectref.supabase.co/storage/v1/object/public/ai_videos/${USER_ID}/uploads/${name}`

const { state, mockCreateServiceClient } = vi.hoisted(() => {
  // byteplus-accounts parses ARK_API_KEYS into a module-level `keys` array at import time, and
  // an empty roster makes every submit fall through to "all accounts full" — so this has to be
  // set before the route's import graph is evaluated, not in beforeEach.
  process.env.ARK_API_KEYS = 'ark-key-1'
  return {
    state: {
      inserted: [] as Array<Record<string, unknown>>,
      mediaRequests: [] as Array<Record<string, unknown>>,
      submitted: [] as unknown[],
      submittedKeys: [] as Array<string | undefined>,
      missingUpload: false,
      storagePaths: [] as string[],
      tablesTouched: [] as string[],
      staleRows: [] as Array<Record<string, unknown>>,
      updates: [] as Array<Record<string, unknown>>,
      wanSubmits: 0,
      claimLost: false,
      storeLost: false,
      updateFilters: [] as Array<{ patch: Record<string, unknown>; filters: Array<[string, unknown]> }>,
      rpc: vi.fn(async (name: string, args?: Record<string, unknown>): Promise<{ data?: unknown; error: null }> => {
        if (name !== 'claim_media_generation_request') return { error: null }
        // ENG-1781 — the request row is written by the cap + key claim RPC.
        state.mediaRequests.push({ prompt: args?.p_prompt, settings: args?.p_settings, id: 'media-request-1' })
        return { data: { outcome: 'claimed', request_id: 'media-request-1' }, error: null }
      }),
    },
    mockCreateServiceClient: vi.fn(),
  }
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
  }),
  createServiceClient: mockCreateServiceClient,
}))

vi.mock('@/lib/storage/upload-video', () => ({
  deleteVideoFromStorage: vi.fn(),
  uploadVideoToStorage: vi.fn(),
}))

vi.mock('@/lib/ai/ai-video-providers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  submitSeedanceJob: vi.fn(async (_p: unknown, opts: unknown, _n: unknown, apiKey: string | undefined) => {
    state.submitted.push(opts)
    state.submittedKeys.push(apiKey)
    return 'task-1'
  }),
  submitSeedance2Job: vi.fn(async (_m: unknown, _p: unknown, opts: unknown) => { state.submitted.push(opts); return 'task-2' }),
}))

// ENG-730 (#1127) face-scans every Seedance 2.x likeness reference, for customers too. The
// scan needs real pixels (ffmpeg + a vision call) and these fixtures are header-only uploads, so
// they are declared face-free here; the face path is pinned in src/lib/ai/__tests__/seedance-face-*.
vi.mock('@/lib/ai/seedance-face-portrait', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  registerDetectedFacePortraits: vi.fn(async (_client: unknown, _publisherId: string, references: Array<{ url: string }>) => ({
    rejected: null,
    scans: references.map(reference => ({ url: reference.url, verdict: 'clear' as const })),
  })),
}))

vi.mock('@/lib/ai/submit-indeterminate', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  markSubmitIndeterminate: vi.fn(async () => true),
}))

vi.mock('@/lib/ai/dashscope-video-provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/dashscope-video-provider')>()),
  submitWanJob: vi.fn(async () => { state.wanSubmits++; return 'ds-task-1' }),
}))
vi.mock('@/lib/ai/gemini-video-provider', () => ({
  generateGeminiVideo: vi.fn(async () => ({ videoUrl: 'https://gemini.test/out.mp4', outputSeconds: 10 })),
  reconcileGeminiCredit: vi.fn(async () => undefined),
}))

import { POST } from './route'
import { submitWanJob } from '@/lib/ai/dashscope-video-provider'
import { markSubmitIndeterminate, SubmitOutcomeUnknownError } from '@/lib/ai/submit-indeterminate'
import { submitSeedance2Job } from '@/lib/ai/ai-video-providers'
import { generateGeminiVideo } from '@/lib/ai/gemini-video-provider'
import { autoVideoInputFingerprint, normalizeAutoVideoCandidate, submissionDraftFromAutoPlan } from '@/lib/ai/ai-video-auto-plan'
import { normalizeVideoSubmission } from '@/lib/ai/normalize-video-submission'
import type { AutoVideoInputs } from '@/lib/ai/ai-video-auto-contracts'

vi.mock('server-only', () => ({}))

function serviceClient() {
  const countChain = {
    eq: () => countChain,
    in: () => countChain,
    like: () => countChain,
    gte: () => countChain,
    neq: () => countChain,
    not: () => countChain,
    then: (resolve: (v: { count: number }) => unknown) => resolve({ count: 0 }),
  }
  return {
    from(table: string) {
      state.tablesTouched.push(table)
      return {
        select(_cols: string, opts?: { count?: string; head?: boolean }) {
          if (opts?.head) return countChain
          const chain = {
            eq: () => chain,
            in: () => chain,
            not: () => chain,
            gte: () => chain,
            limit: () => chain,
            lt: () => Promise.resolve({ data: state.staleRows }),
            single: () => Promise.resolve({ data: null }),
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
            then: (resolve: (v: { data: unknown[]; error: null }) => unknown) => resolve({ data: [], error: null }),
          }
          return chain
        },
        insert(rows: Record<string, unknown> | Array<Record<string, unknown>>) {
          if (table === 'media_generation_requests') {
            const request = { ...(rows as Record<string, unknown>), id: 'media-request-1' }
            state.mediaRequests.push(request)
            return { select: () => ({ single: () => Promise.resolve({ data: request, error: null }) }) }
          }
          const generationRows = rows as Array<Record<string, unknown>>
          const withIds = generationRows.map((r, i) => ({ ...r, id: `row-${i}` }))
          state.inserted.push(...withIds)
          return { select: () => Promise.resolve({ data: withIds.map(r => ({ id: r.id })), error: null }) }
        },
        update(patch: Record<string, unknown>) {
          state.updates.push(patch)
          const filters: Array<[string, unknown]> = []
          const chain: Record<string, unknown> = {
            eq: (column: string, value: unknown) => {
              filters.push([column, value])
              return chain
            },
            is: (column: string, value: unknown) => {
              filters.push([column, value])
              return chain
            },
            in: () => chain,
            select: () => chain,
            maybeSingle: () => {
              state.updateFilters.push({ patch, filters: filters.map(pair => [pair[0], pair[1]]) })
              const claim = patch.status === 'processing' && 'processing_started_at' in patch
              const store = typeof patch.external_task_id === 'string' && !patch.status
              if ((state.claimLost && claim) || (state.storeLost && store)) {
                return Promise.resolve({ data: null, error: null })
              }
              return Promise.resolve({ data: { id: 'row-0' }, error: null })
            },
            then: (resolve: (v: { error: null }) => unknown) => resolve({ error: null }),
          }
          return chain
        },
      }
    },
    rpc: state.rpc,
    storage: { from: () => ({
      remove: async () => ({ error: null }),
      info: async (path: string) => {
        state.storagePaths.push(path)
        return state.missingUpload ? { data: null, error: new Error('Missing object') } : {
          data: { name: path, bucketId: 'ai_videos', size: 20, contentType: path.endsWith('.mp4') ? 'video/mp4' : 'image/png' }, error: null,
        }
      },
      download: () => ({ asStream: async () => ({ error: null, data: new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('000000146674797069736f6d0000000069736f6d', 'hex'))
          controller.close()
        },
      }) }) }),
    }) },
  }
}

function request(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/ai-videos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'A newsroom establishing shot', ...body }),
  })
}

async function storedOptions(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await POST(request(body))
  expect(response.status).toBeLessThan(400)
  expect(state.inserted).toHaveLength(1)
  return state.inserted[0].options as Record<string, unknown>
}

describe('POST /api/ai-videos persisted options', () => {
  afterEach(() => vi.unstubAllEnvs())
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    process.env.NEXT_PUBLIC_SITE_URL = 'https://app.test'
    process.env.BYTEPLUS_WEBHOOK_SECRET = 'byteplus-shared-secret'
    process.env.ARK_API_KEYS = 'ark-key-1'
    // Above 0, or the provider queue admits nothing and the row 202s before any submit.
    process.env.MAX_GLOBAL_CONCURRENT_JOBS = '10'
    state.inserted.length = 0
    state.mediaRequests.length = 0
    state.submitted.length = 0
    state.submittedKeys.length = 0
    state.missingUpload = false
    state.storagePaths.length = 0
    state.tablesTouched.length = 0
    state.staleRows.length = 0
    state.wanSubmits = 0
    state.claimLost = false
    state.storeLost = false
    state.updateFilters.length = 0
    state.updates.length = 0
    state.rpc.mockClear()
    mockCreateServiceClient.mockReset()
    mockCreateServiceClient.mockImplementation(async () => serviceClient())
  })

  it.each(['seedance-2-0'])(
    'never stores the shared webhook secret on a %s row',
    async (model) => {
      const options = await storedOptions({ model, options: {} })

      // The list endpoint hands `options` back to the browser, and the byteplus webhook
      // authenticates on this token alone — it resolves the row from the request body with no
      // ownership check — so one stored callbackUrl lets any signed-in user complete, fail or
      // refund another user's in-flight generation.
      expect(options.callbackUrl).toBeUndefined()
      expect(JSON.stringify(options)).not.toContain('byteplus-shared-secret')
    },
  )

  it('never times out a video whose submit got no answer, but still reaps a stuck one (ENG-1335)', async () => {
    const longAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
    state.staleRows.push(
      {
        id: 'unknown-outcome', credit_cost: 120, status: 'processing', external_task_id: null, provider: 'byteplus',
        created_at: longAgo, processing_started_at: longAgo,
        options: { submitIndeterminate: { provider: 'byteplus', at: longAgo, accountIndex: 0, reason: 'timeout' } },
      },
      {
        id: 'legacy-fal', credit_cost: 80, status: 'processing', external_task_id: null, provider: 'fal',
        created_at: longAgo, processing_started_at: longAgo, options: { falSubmissionIndeterminate: true },
      },
    )
    await storedOptions({ model: 'seedance-2-0', options: {} })
    expect(state.updates.filter(patch => patch.error_message === 'Generation timed out')).toEqual([])

    state.inserted.length = 0
    state.staleRows.length = 0
    state.updates.length = 0
    state.staleRows.push({
      id: 'stuck', credit_cost: 120, status: 'processing', external_task_id: 'task-9', provider: 'byteplus',
      created_at: longAgo, processing_started_at: longAgo, options: {},
    })
    await storedOptions({ model: 'seedance-2-0', options: {} })
    expect(state.updates.filter(patch => patch.error_message === 'Generation timed out')).toHaveLength(1)
  })

  it('never times out a video held for a missing charge (ENG-2374)', async () => {
    const longAgo = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString()
    state.staleRows.push({
      id: 'held', credit_cost: 99999, status: 'pending', external_task_id: null, provider: 'byteplus',
      created_at: longAgo, processing_started_at: null, options: { chargeHeldAt: longAgo },
    })
    await storedOptions({ model: 'seedance-2-0', options: {} })
    expect(state.updates.filter(patch => patch.error_message === 'Generation timed out')).toEqual([])
  })

  it('never times out a DashScope task that may still be rendering (ENG-1533)', async () => {
    const longAgo = new Date(Date.now() - 35 * 60 * 1000).toISOString()
    state.staleRows.push({
      id: 'wan-rendering', credit_cost: 1458, status: 'processing', external_task_id: 'ds-task-1', provider: 'dashscope',
      created_at: longAgo, processing_started_at: longAgo, options: {},
    })
    await storedOptions({ model: 'seedance-2-0', options: {} })
    expect(state.updates.filter(patch => patch.error_message === 'Generation timed out')).toEqual([])
  })

  it('claims a DashScope row before sending it, and never sends one the queue already took (ENG-1533)', async () => {
    await storedOptions({ model: 'wan3.0-t2v', options: { duration: 30 } })
    expect(state.wanSubmits).toBe(1)
    expect(state.updates).toContainEqual(expect.objectContaining({ status: 'processing', processing_started_at: expect.any(String) }))
    expect(state.updates).toContainEqual({ external_task_id: 'ds-task-1' })

    state.inserted.length = 0
    state.updates.length = 0
    state.wanSubmits = 0
    state.claimLost = true
    await storedOptions({ model: 'wan3.0-t2v', options: { duration: 30 } })
    expect(state.wanSubmits).toBe(0)
    expect(state.updates).not.toContainEqual(expect.objectContaining({ status: 'failed' }))
  })

  it('refunds a DashScope submit DashScope refused, after the row was claimed (ENG-1533)', async () => {
    vi.mocked(submitWanJob).mockRejectedValueOnce(new Error('DashScope submit failed: 400 InvalidParameter'))
    await storedOptions({ model: 'wan3.0-t2v', options: { duration: 5 } })
    const failure = state.updateFilters.find(entry => entry.patch.status === 'failed')
    expect(failure?.filters).toEqual(expect.arrayContaining([['status', 'processing'], ['external_task_id', null]]))
    expect(state.rpc.mock.calls.some(call => (call as unknown[])[0] === 'refund_credits')).toBe(true)
  })

  it('does not refund when a cancel wins before the DashScope task id is stored (ENG-1533)', async () => {
    vi.stubEnv('DASHSCOPE_API_KEY', '')
    state.storeLost = true
    await storedOptions({ model: 'wan3.0-t2v', options: { duration: 5 } })
    expect(state.wanSubmits).toBe(1)
    expect(state.updates.some(patch => patch.status === 'failed')).toBe(false)
    expect(state.rpc.mock.calls.some(call => (call as unknown[])[0] === 'refund_credits')).toBe(false)
  })

  it('holds a Seedance or Gemini video whose submit got no answer instead of failing and refunding it (ENG-1335)', async () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    const refundCalls = () => state.rpc.mock.calls.filter(call => (call as unknown[])[0] === 'refund_credits')
    vi.mocked(markSubmitIndeterminate).mockClear()

    vi.mocked(submitSeedance2Job).mockRejectedValueOnce(new SubmitOutcomeUnknownError('byteplus', timeout))
    await storedOptions({ model: 'seedance-2-0', options: {} })
    expect(markSubmitIndeterminate).toHaveBeenCalledWith(expect.anything(), 'row-0', expect.objectContaining({ provider: 'byteplus', accountIndex: 0 }))
    expect(state.updates.some(patch => patch.status === 'failed')).toBe(false)
    expect(refundCalls()).toEqual([])

    state.inserted.length = 0
    vi.mocked(generateGeminiVideo).mockRejectedValueOnce(new SubmitOutcomeUnknownError('google', timeout))
    await storedOptions({ model: 'gemini-omni-flash', options: {} })
    expect(markSubmitIndeterminate).toHaveBeenLastCalledWith(expect.anything(), 'row-0', expect.objectContaining({ provider: 'google', fromStatuses: ['pending'] }))
    expect(state.updates.some(patch => patch.status === 'failed')).toBe(false)
    expect(refundCalls()).toEqual([])
  })

  it('still fails and refunds a Seedance refusal BytePlus actually returned', async () => {
    vi.mocked(markSubmitIndeterminate).mockClear()
    vi.mocked(submitSeedance2Job).mockRejectedValueOnce(new Error('Seedance 2.0 submit failed: 400 InvalidParameter'))
    await storedOptions({ model: 'seedance-2-0', options: {} })
    expect(markSubmitIndeterminate).not.toHaveBeenCalled()
    expect(state.updates.some(patch => patch.status === 'failed')).toBe(true)
    expect(state.rpc.mock.calls.some(call => (call as unknown[])[0] === 'refund_credits')).toBe(true)
  })

  it('still tells BytePlus where to call back', async () => {
    // Dropping it from the ROW must not drop it from the SUBMIT: without a callback the job can
    // only ever finish via the poll cron.
    await storedOptions({ model: 'seedance-2-0', options: {} })

    expect(state.submitted).toHaveLength(1)
    expect((state.submitted[0] as Record<string, unknown>).callbackUrl)
      .toBe('https://app.test/api/webhook/byteplus-video?token=byteplus-shared-secret&row=row-0')
    expect((state.submitted[0] as Record<string, unknown>).safetyIdentifier).toBe('user1')
  })

  it('does not persist Seedance safety metadata', async () => {
    const options = await storedOptions({ model: 'seedance-2-0', options: {} })

    expect(options.safetyIdentifier).toBeUndefined()
  })

  it('rejects a Seedance 1.5 submit instead of routing a new job', async () => {
    const response = await POST(new NextRequest('http://localhost/api/ai-videos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'A newsroom establishing shot', model: 'seedance-1-5', options: {} }),
    }))
    expect(response.status).toBe(400)
    expect(state.inserted).toHaveLength(0)
    expect(state.submitted).toHaveLength(0)
  })

  it('persists validated reference-video duration as estimate metadata', async () => {
    const options = await storedOptions({
      model: 'seedance-2-0',
      options: {
        resolution: '720p',
        references: [{
          type: 'video',
          role: 'reference_video',
          url: OWN('reference.mp4'),
          durationSec: 8.25,
        }],
      },
    })

    expect(options.references).toEqual([{
      type: 'video',
      role: 'reference_video',
      url: OWN('reference.mp4'),
      durationSec: 8.25,
    }])
  })

  it('persists every Gemini media input the dispatch reads', async () => {
    const options = await storedOptions({
      model: 'gemini-omni-flash',
      options: { firstFrameUrl: OWN('first.png'), referenceUrls: [OWN('ref.png')] },
    })

    // A field that reaches the provider but not the row is an upload DELETE can never reclaim
    // and a Try Again that silently degrades to pure text-to-video.
    expect(options.firstFrameUrl).toBe(OWN('first.png'))
    expect(options.referenceUrls).toEqual([OWN('ref.png')])
  })

  it('stores the strict-frame ratio that actually went to the provider', async () => {
    const options = await storedOptions({
      model: 'seedance-2-5',
      options: {
        ratio: '9:16',
        references: [
          { type: 'image', role: 'first_frame', url: OWN('first.png') },
          { type: 'image', role: 'last_frame', url: OWN('last.png') },
        ],
      },
    })

    // BytePlus rejects an explicit ratio on a frame-pinned request, so `adaptive` is what gets
    // submitted. Persisting the caller's 9:16 would make the row describe a request that was
    // never sent — the history badge renders options.ratio verbatim and Try Again prefills it.
    expect(options.ratio).toBe('adaptive')
    expect((state.submitted[0] as Record<string, unknown>).ratio).toBe('adaptive')
  })

  it('keeps the caller ratio when no frame is pinned', async () => {
    const options = await storedOptions({
      model: 'seedance-2-5',
      options: {
        ratio: '9:16',
        references: [{ type: 'image', role: 'reference_image', url: OWN('ref.png') }],
      },
    })

    expect(options.ratio).toBe('9:16')
    expect((state.submitted[0] as Record<string, unknown>).ratio).toBe('9:16')
  })

  it('translates a legacy I2V image alias into the canonical first frame', async () => {
    const options = await storedOptions({
      model: 'wan3.0-i2v',
      options: { imgUrl: OWN('checked.png'), img_url: 'https://attacker.example/probe.jpg' },
    })

    expect(options.imgUrl).toBe(OWN('checked.png'))
    expect(JSON.stringify(options)).not.toContain('attacker.example')
  })

  // ENG-1743: before this, the last frame was dropped twice without an error and the job was charged.
  it('persists and sends a Wan 3.0 last frame, and no custom soundtrack', async () => {
    const options = await storedOptions({
      model: 'wan3.0-i2v',
      options: { imgUrl: OWN('start.png'), lastFrameUrl: OWN('end.png'), audioUrl: OWN('ignored.mp3') },
    })

    expect(options).toMatchObject({ imgUrl: OWN('start.png'), lastFrameUrl: OWN('end.png') })
    expect(options).not.toHaveProperty('audioUrl')
    expect(vi.mocked(submitWanJob).mock.lastCall?.[1]).toEqual(expect.objectContaining({
      media: [
        { type: 'first_frame', url: OWN('start.png'), name: 'input.jpg' },
        { type: 'last_frame', url: OWN('end.png'), name: 'last.jpg' },
      ],
    }))
    expect(vi.mocked(submitWanJob).mock.lastCall?.[1]).not.toHaveProperty('audio_url')
  })

  it('persists every R2V reference beside its visual media', async () => {
    const options = await storedOptions({
      model: 'wan3.0-r2v',
      options: { media: [{
        type: 'reference_image',
        url: OWN('presenter.png'),
        name: 'presenter.png',
      }] },
    })

    expect(options.media).toEqual([{
      type: 'reference_image',
      url: OWN('presenter.png'),
      name: 'presenter.png',
    }])
  })

  it.each(['ai', 'deterministic'] as const)('persists only the safe %s Auto receipt and materialized options', async source => {
    vi.stubEnv('AI_VIDEO_AUTO_ROUTER_ENABLED', 'true')
    const autoInputs: AutoVideoInputs = { prompt: 'A newsroom establishing shot', references: [] }
    const availability = { byteplus: true, dashscope: false, google: false, kling: false, minimax: false, higgsfield: false }
    const autoPlan = normalizeAutoVideoCandidate({ model: 'seedance-2-0', operation: 'create', referenceUses: [] }, autoInputs, availability, source)
    const expected = normalizeVideoSubmission(submissionDraftFromAutoPlan(autoPlan, autoInputs, availability), { pricingMode: 'auto_conservative' })
    if (!expected.ok) throw new Error(expected.message)
    if (source === 'deterministic') autoPlan.warnings.push('Automatic recommendation fallback was used.')
    const response = await POST(new NextRequest('http://localhost/api/ai-videos', { method: 'POST', body: JSON.stringify({ autoPlan, autoInputs }) }))
    expect(response.status).toBeLessThan(400)
    expect(state.inserted).toHaveLength(1)
    expect(state.mediaRequests).toHaveLength(1)
    expect(state.mediaRequests[0].settings).toEqual({
      model: 'seedance-2-0', modelLabel: 'Seedance 2.0', provider: 'byteplus',
      duration: expected.value.duration, resolution: expected.value.resolution, quantity: 1,
      routingMode: 'auto', routerPolicyVersion: autoPlan.policyVersion, routerSource: source,
      routerOperation: 'create', routerReasonCode: 'text_generation',
    })
    expect(state.inserted[0].options).toEqual(expected.value.providerOptions)
    expect(state.inserted[0].negative_prompt).toBeNull()
    expect(state.rpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_amount: autoPlan.estimatedCredits }))
    expect(JSON.stringify(state.mediaRequests)).not.toContain('inputFingerprint')
    expect(JSON.stringify(state.mediaRequests)).not.toContain('warnings')
    expect(JSON.stringify(state.inserted)).not.toContain('byteplus-shared-secret')
  })

  it('persists Fal transport metadata on Kling rows so submit cannot fall back to direct Kling', async () => {
    const options = await storedOptions({
      model: 'kling-3-0',
      options: { duration: 5, resolution: '720p', ratio: '16:9', generateAudio: false },
    })

    expect(state.inserted[0].provider).toBe('fal')
    expect(options).toMatchObject({
      duration: 5,
      resolution: '720p',
      ratio: '16:9',
      generateAudio: false,
      transport: 'fal',
      falEndpointId: 'fal-ai/kling-video/v3/standard/text-to-video',
    })
  })

  it.each(['seedance-2-0', 'seedance-2-5'] as const)('rejects an Auto %s video plan before billing even with plausible client dimensions', async model => {
    vi.stubEnv('AI_VIDEO_AUTO_ROUTER_ENABLED', 'true')
    const autoInputs: AutoVideoInputs = { prompt: 'Use the video as a reference', references: [
      { id: '00000000-0000-4000-8000-000000000001', type: 'video', url: OWN('reference.mp4'), durationSec: 2, width: 1280, height: 720 },
    ] }
    const availability = { byteplus: true, dashscope: false, google: false, kling: false, minimax: false, higgsfield: false }
    const normalized = normalizeVideoSubmission({ prompt: autoInputs.prompt, model, options: {
      references: [{ type: 'video', role: 'reference_video', url: OWN('reference.mp4'), durationSec: 2 }],
    } }, { pricingMode: 'auto_conservative' })
    if (!normalized.ok) throw new Error('Invalid test fixture')
    const autoPlan = {
      ...normalizeAutoVideoCandidate({ model, operation: 'create', referenceUses: [] }, { ...autoInputs, references: [] }, availability),
      operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'reference_video' }],
      inputFingerprint: autoVideoInputFingerprint(autoInputs), estimatedCredits: normalized.value.totalCost,
      estimateKind: model === 'seedance-2-5' ? 'provider_reconciled' : 'maximum_hold',
      reasonCode: 'reference_guidance', reason: 'Use every supplied reference to guide a new video.',
      warnings: ['Credits shown are the upfront hold. Final usage is reconciled through the existing billing process.'],
    }
    const response = await POST(new NextRequest('http://localhost/api/ai-videos', { method: 'POST', body: JSON.stringify({ autoPlan, autoInputs }) }))
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ code: 'AUTO_PLAN_STALE', error: 'Video configuration changed. Configure it again.' })
    expect(mockCreateServiceClient).not.toHaveBeenCalled()
    expect(state.storagePaths).toEqual([])
    expect(state.inserted).toEqual([])
    expect(state.mediaRequests).toEqual([])
    expect(state.rpc).not.toHaveBeenCalled()
    expect(state.submitted).toEqual([])
  })

  it.each([['seedance-2-0', 451]] as const)('reserves the full Manual %s reference-video hold despite a two-second claim', async (model, credits) => {
    const response = await POST(new NextRequest('http://localhost/api/ai-videos', { method: 'POST', body: JSON.stringify({
      prompt: 'Use the video as a reference', model, options: { duration: 5, resolution: '720p', quantity: 1,
        references: [{ type: 'video', role: 'reference_video', url: OWN('reference.mp4'), durationSec: 2 }],
      },
    }) }))
    expect(response.status).toBeLessThan(400)
    expect(state.inserted).toHaveLength(1)
    expect(state.inserted[0].credit_cost).toBe(credits)
    expect(state.rpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_amount: credits }))
  })

  it('refuses a missing storage object before any request, deduction, or dispatch', async () => {
    vi.stubEnv('AI_VIDEO_AUTO_ROUTER_ENABLED', 'true')
    state.missingUpload = true
    const autoInputs: AutoVideoInputs = { prompt: 'Animate this image', references: [
      { id: '00000000-0000-4000-8000-000000000001', type: 'image', url: OWN('missing.png') },
    ] }
    const autoPlan = normalizeAutoVideoCandidate({ model: 'seedance-2-0', operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }] }, autoInputs, { byteplus: true, dashscope: false, google: false, kling: false, minimax: false, higgsfield: false })
    const response = await POST(new NextRequest('http://localhost/api/ai-videos', { method: 'POST', body: JSON.stringify({ autoPlan, autoInputs }) }))
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ code: 'AUTO_PLAN_STALE', error: 'Video configuration changed. Configure it again.' })
    expect(state.storagePaths).toEqual(['user-1/uploads/missing.png'])
    expect(state.tablesTouched).toEqual([])
    expect(state.mediaRequests).toEqual([])
    expect(state.inserted).toEqual([])
    expect(state.rpc).not.toHaveBeenCalled()
    expect(state.submitted).toEqual([])
  })
})
