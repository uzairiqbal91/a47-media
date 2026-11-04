import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  generateGptImage,
  submitSeedance2Job,
  submitSeedance25DraftFinal,
  pollSeedanceJob,
  listSeedanceTasks,
  downloadAndUploadVideo,
  uploadImageToStorage,
  uploadVideoToStorage,
  safeFetch,
  burnShowcaseLogo,
  extractShowcaseFrame,
  registerOwnedVirtualPortrait,
  settlePendingLibraryOptions,
  submitGeneration,
  getGenerationStatus,
  studioUrlForVendorFetch,
  getKeyForAccount,
  reportOpsAlert,
  postShowcaseLogoJob,
} = vi.hoisted(() => ({
  generateGptImage: vi.fn(),
  submitSeedance2Job: vi.fn(),
  submitSeedance25DraftFinal: vi.fn(),
  pollSeedanceJob: vi.fn(),
  listSeedanceTasks: vi.fn(),
  downloadAndUploadVideo: vi.fn(),
  uploadImageToStorage: vi.fn(),
  uploadVideoToStorage: vi.fn(),
  safeFetch: vi.fn(),
  burnShowcaseLogo: vi.fn(),
  extractShowcaseFrame: vi.fn().mockResolvedValue(Buffer.from('frame')),
  registerOwnedVirtualPortrait: vi.fn(),
  settlePendingLibraryOptions: vi.fn(),
  submitGeneration: vi.fn(),
  getGenerationStatus: vi.fn(),
  studioUrlForVendorFetch: vi.fn((url: string) => Promise.resolve(url)),
  getKeyForAccount: vi.fn((index: number) => `key-${index}`),
  reportOpsAlert: vi.fn(),
  postShowcaseLogoJob: vi.fn(),
}))

vi.mock('@/lib/ai/gpt-image', () => ({ generateGptImage }))
vi.mock('@/lib/studio/higgsfield-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/studio/higgsfield-client')>('@/lib/studio/higgsfield-client')
  return { HiggsfieldError: actual.HiggsfieldError, isAmbiguousSubmitFailure: actual.isAmbiguousSubmitFailure, submitGeneration, getGenerationStatus }
})
vi.mock('@/lib/storage/studio-signed-playback', () => ({ studioUrlForVendorFetch }))
vi.mock('@/lib/ai/ai-video-providers', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/ai-video-providers')>('@/lib/ai/ai-video-providers')
  return {
    ...actual,
    submitSeedance2Job,
    submitSeedance25DraftFinal,
    pollSeedanceJob,
    listSeedanceTasks,
    defaultSeedanceApiKey: () => 'default-key',
    isAllowedVideoUrl: (url: string) => url.startsWith('https://'),
  }
})
vi.mock('@/lib/ai/byteplus-accounts', () => ({ getKeyForAccount }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert }))
vi.mock('@/lib/dashboard/showcase-logo-dispatch', () => ({ postShowcaseLogoJob }))
vi.mock('@/lib/ai/image-storage', () => ({ uploadImageToStorage }))
vi.mock('@/lib/ai/byteplus-library', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/byteplus-library')>('@/lib/ai/byteplus-library')
  return { ...actual, registerOwnedVirtualPortrait, settlePendingLibraryOptions }
})
vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch }))
vi.mock('@/lib/storage/upload-video', async () => {
  const actual = await vi.importActual<typeof import('@/lib/storage/upload-video')>('@/lib/storage/upload-video')
  return { ...actual, downloadAndUploadVideo, uploadVideoToStorage }
})
vi.mock('@/lib/dashboard/showcase-logo', async () => {
  const actual = await vi.importActual<typeof import('@/lib/dashboard/showcase-logo')>('@/lib/dashboard/showcase-logo')
  return { ...actual, burnShowcaseLogo, extractShowcaseFrame }
})
vi.mock('@/lib/dashboard/showcase-logo-exec', async () => {
  const actual = await vi.importActual<typeof import('@/lib/dashboard/showcase-logo-exec')>('@/lib/dashboard/showcase-logo-exec')
  return { ...actual, burnShowcaseLogo, extractShowcaseFrame }
})

import { advanceShowcaseRecreations, hasShowcaseRecreationWork, referencePhotoType, refundHeldShowcaseSubmit } from '../showcase-recreation'
import { VIDEO_TOO_LARGE_REASON } from '@/lib/storage/upload-video'
import { SubmitOutcomeUnknownError } from '@/lib/ai/submit-indeterminate'
import { HiggsfieldError } from '@/lib/studio/higgsfield-client'

type Row = Record<string, unknown>

/** `settings->submitUnknown->>at` reads a nested value, as PostgREST does. */
function field(row: Row, col: string): unknown {
  return col.split(/->>?/).reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as Row)[key] : undefined), row)
}

function client(rows: Row[]) {
  const rpc = vi.fn().mockResolvedValue({ error: null })
  return {
    rpc,
    from() {
      const filters: Array<(row: Row) => boolean> = []
      let op: 'select' | 'update' = 'select'
      let patch: Row = {}
      let limitN = 100
      let sortKey: string | null = null
      const api = {
        select() { return api },
        insert(data: Row) { return Promise.resolve({ data, error: null }) },
        update(next: Row) { op = 'update'; patch = next; return api },
        eq(col: string, value: unknown) { filters.push((row) => field(row, col) === value); return api },
        neq(col: string, value: unknown) { filters.push((row) => field(row, col) !== value); return api },
        gt(col: string, value: string) { filters.push((row) => field(row, col) != null && String(field(row, col)) > value); return api },
        in(col: string, values: unknown[]) { filters.push((row) => values.includes(field(row, col))); return api },
        is(col: string, value: null) { filters.push((row) => field(row, col) == value); return api },
        not(col: string, operator: string, value: unknown) {
          if (operator === 'is') filters.push((row) => field(row, col) != value)
          return api
        },
        or(expr: string) {
          filters.push((row) => {
            if (!expr.includes('generation_claimed_at')) return true
            if (row.generation_claimed_at == null) return true
            const quoted = expr.match(/lt\."([^"]+)"/)
            return quoted ? String(row.generation_claimed_at) < quoted[1] : false
          })
          return api
        },
        order(col: string) { sortKey = col; return api },
        limit(count: number) { limitN = count; return api },
        maybeSingle() {
          const holdSaveFailed = op === 'update' && Boolean((patch.settings as Row | undefined)?.submitUnknown) && rows.some((row) => row.failHoldSave)
          if (holdSaveFailed) return Promise.resolve({ data: null, error: { message: 'db down' } })
          const result = run()
          return Promise.resolve({ data: result.data[0] ?? null, error: null })
        },
        then(resolve: (value: { data: Row[]; error: null }) => void, reject?: (reason: unknown) => void) {
          return Promise.resolve(run()).then(resolve, reject)
        },
      }
      function run() {
        let matched = rows.filter((row) => filters.every((filter) => filter(row)))
        if (sortKey) {
          const key = sortKey
          matched = [...matched].sort((a, b) => String(a[key] ?? '').localeCompare(String(b[key] ?? '')))
        }
        if (op === 'update') {
          for (const row of matched) Object.assign(row, patch)
        }
        return { data: matched.slice(0, limitN), error: null }
      }
      return api
    },
  }
}

function row(overrides: Row = {}): Row {
  return {
    id: 'row-1',
    status: 'generating',
    prompt: 'Jennifer Lopez walks through the market',
    settings: {
      aspectRatio: '9:16',
      prefillDuration: 9,
      generateAudio: true,
      referenceImageUrls: ['https://cdn.example/a.png', 'https://cdn.example/b.png'],
    },
    reference_image_url: 'https://cdn.example/a.png',
    owned_poster_path: '/inspiration/posters/showcase-recipe.webp',
    owned_prompt: null,
    byteplus_task_id: null,
    draft_task_id: null,
    preview_video_url: null,
    final_video_url: null,
    owned_video_url: null,
    reviewed_by: 'user-1',
    reviewed_at: '2026-10-05T00:00:00.000Z',
    generation_claimed_at: null,
    logo_corner: null,
    logo_width_ratio: null,
    logo_margin_px: null,
    ...overrides,
  }
}

describe('showcase recreation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    safeFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'image/png' },
      arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer,
    })
    generateGptImage.mockResolvedValue({ buffer: Buffer.from('png'), contentType: 'image/png' })
    uploadImageToStorage.mockResolvedValue('https://cdn.example/our-still.png')
    submitSeedance2Job.mockResolvedValue('draft-task-1')
    submitSeedance25DraftFinal.mockResolvedValue('final-task-1')
    downloadAndUploadVideo.mockImplementation(async ({ rowId }: { rowId: string }) => ({
      ok: true,
      videoUrl: String(rowId).includes('-final') ? 'https://cdn.example/final.mp4' : 'https://cdn.example/preview.mp4',
    }))
    uploadVideoToStorage.mockResolvedValue({ videoUrl: 'https://cdn.example/logo.mp4' })
    burnShowcaseLogo.mockResolvedValue(Buffer.from('mp4'))
    reportOpsAlert.mockResolvedValue({ outcome: 'inserted' })
    postShowcaseLogoJob.mockRejectedValue(new Error('Showcase logo worker failed (504)'))
  })

  it('submits a 480p draft from every source still and does not publish', async () => {
    const stored = row()
    const result = await advanceShowcaseRecreations(client([stored]) as never)
    expect(result).toEqual({ published: 0, failed: 0, preview: 0, held: 0 })
    expect(generateGptImage.mock.calls[0]?.[4]).toHaveLength(2)
    expect(submitSeedance2Job).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringMatching(/do not copy a name/i),
      expect.objectContaining({
        draft: true,
        resolution: '480p',
        duration: 9,
        watermark: false,
        references: [{ type: 'image', role: 'reference_image', url: 'https://cdn.example/our-still.png' }],
      }),
    )
    expect(submitSeedance25DraftFinal).not.toHaveBeenCalled()
    expect(stored.status).toBe('generating')
    expect(stored.byteplus_task_id).toBe('draft-task-1')
    expect(stored.draft_task_id).toBe('draft-task-1')
    expect(stored.owned_video_url).toBeNull()
    expect((stored.settings as { madeDuration?: number }).madeDuration).toBe(9)
  })

  it('retries a real-person block once through a virtual portrait', async () => {
    submitSeedance2Job
      .mockRejectedValueOnce(new Error('Seedance 2.0 submit failed: 400 {"error":{"code":"InputImageSensitiveContentDetected.PrivacyInformation"}}'))
      .mockResolvedValueOnce('draft-task-portrait')
    registerOwnedVirtualPortrait.mockResolvedValue({ id: 'lib-1', status: 'active', reused: false, rejected: false })
    settlePendingLibraryOptions.mockResolvedValue({
      state: 'ready',
      options: { references: [{ type: 'image', role: 'reference_image', url: 'asset://Asset-1' }] },
    })
    const stored = row({ owned_poster_path: 'https://cdn.example/storage/v1/object/public/ai-generated-images/showcase/row-1.png' })
    const db = client([stored]) as ReturnType<typeof client> & {
      storage: { from: (bucket: string) => { download: () => Promise<{ data: Blob; error: null }>; upload: () => Promise<{ error: null }>; createSignedUrl: () => Promise<{ data: { signedUrl: string }; error: null }> } }
    }
    db.storage = {
      from() {
        return {
          download: async () => ({ data: new Blob([Uint8Array.from([1, 2, 3])]), error: null }),
          upload: async () => ({ error: null }),
          createSignedUrl: async () => ({ data: { signedUrl: 'https://cdn.example/signed-sheet.png' }, error: null }),
        }
      },
    }
    const result = await advanceShowcaseRecreations(db as never)
    expect(result).toEqual({ published: 0, failed: 0, preview: 0, held: 0 })
    expect(registerOwnedVirtualPortrait).toHaveBeenCalledTimes(1)
    expect(submitSeedance2Job).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({
        draft: true,
        references: [{ type: 'image', role: 'reference_image', url: 'asset://Asset-1' }],
      }),
    )
    expect(stored.status).toBe('generating')
    expect(stored.byteplus_task_id).toBe('draft-task-portrait')
  })

  it('stores the finished draft as a preview and leaves Home empty', async () => {
    pollSeedanceJob.mockResolvedValue({ status: 'succeeded', videoUrl: 'https://vendor.example/draft.mp4' })
    const stored = row({
      owned_poster_path: 'https://cdn.example/our-still.png',
      byteplus_task_id: 'draft-task-1',
      draft_task_id: 'draft-task-1',
    })
    const result = await advanceShowcaseRecreations(client([stored]) as never)
    expect(result.preview).toBe(1)
    expect(result.published).toBe(0)
    expect(stored.status).toBe('preview')
    expect(stored.preview_video_url).toBe('https://cdn.example/preview.mp4')
    expect(stored.owned_video_url).toBeNull()
    expect(submitSeedance2Job).not.toHaveBeenCalled()
  })

  it('promotes the saved draft id to 1080p without sending the prompt again', async () => {
    const stored = row({
      status: 'finalizing',
      owned_poster_path: 'https://cdn.example/our-still.png',
      draft_task_id: 'draft-task-1',
      byteplus_task_id: null,
    })
    await advanceShowcaseRecreations(client([stored]) as never)
    expect(submitSeedance2Job).not.toHaveBeenCalled()
    expect(submitSeedance25DraftFinal).toHaveBeenCalledWith('dreamina-seedance-2-5-260628', 'draft-task-1', {
      safetyIdentifier: 'user-1',
    }, undefined)
    expect(stored.byteplus_task_id).toBe('final-task-1')
    expect(stored.status).toBe('finalizing')
  })

  it('finishes a library draft on the BytePlus account that made it', async () => {
    const stored = row({
      status: 'finalizing',
      draft_task_id: 'library-draft-1',
      settings: { aspectRatio: '16:9', draftAccount: { taskId: 'library-draft-1', index: 2 } },
    })
    await advanceShowcaseRecreations(client([stored]) as never)
    expect(submitSeedance25DraftFinal).toHaveBeenCalledWith('dreamina-seedance-2-5-260628', 'library-draft-1', {
      safetyIdentifier: 'user-1',
    }, 'key-2')
    expect(stored.byteplus_task_id).toBe('final-task-1')

    pollSeedanceJob.mockResolvedValue({ status: 'processing' })
    await advanceShowcaseRecreations(client([stored]) as never)
    expect(pollSeedanceJob).toHaveBeenCalledWith('final-task-1', 'key-2')
  })

  it('uses the default key once Run Again replaces the library draft', async () => {
    const stored = row({
      status: 'finalizing',
      draft_task_id: 'draft-task-1',
      settings: { aspectRatio: '16:9', draftAccount: { taskId: 'library-draft-1', index: 2 } },
    })
    await advanceShowcaseRecreations(client([stored]) as never)
    expect(submitSeedance25DraftFinal).toHaveBeenCalledWith('dreamina-seedance-2-5-260628', 'draft-task-1', {
      safetyIdentifier: 'user-1',
    }, undefined)
    expect(getKeyForAccount).not.toHaveBeenCalled()
  })

  it('submits a 1080p job for genjutsu motion transfer', async () => {
    submitGeneration.mockResolvedValue({ requestId: 'higgs-req-1' })
    const stored = row({
      status: 'finalizing',
      model_key: 'genjutsu-motion-transfer',
      preview_video_url: 'https://cdn.example/draft.mp4',
      settings: {
        sourceVideoUrl: 'https://cdn.example/source.mp4',
        referenceImageUrls: ['https://cdn.example/ref.png'],
      },
    })
    await advanceShowcaseRecreations(client([stored]) as never)
    expect(submitGeneration).toHaveBeenCalledWith(
      'higgsfield/genjutsu/motion-transfer/v1.0',
      expect.objectContaining({
        video_url: 'https://cdn.example/source.mp4',
        resolution: '1080p',
        image_urls: ['https://cdn.example/ref.png'],
      }),
      undefined,
      { allowMissingPrompt: true },
    )
    expect(stored.byteplus_task_id).toBe('higgs-req-1')
    expect(stored.status).toBe('finalizing')
  })

  it('finishes a 1080p genjutsu job into held status off Home', async () => {
    getGenerationStatus.mockResolvedValue({
      status: 'completed',
      outputUrls: ['https://vendor.example/genjutsu-1080p.mp4'],
      error: null,
      raw: {},
    })
    const stored = row({
      status: 'finalizing',
      model_key: 'genjutsu-motion-transfer',
      byteplus_task_id: 'higgs-req-1',
    })
    const result = await advanceShowcaseRecreations(client([stored]) as never)
    expect(result).toMatchObject({ published: 0, held: 1 })
    expect(stored.status).toBe('held')
    expect(stored.final_video_url).toBe('https://cdn.example/final.mp4')
    expect(stored.owned_video_url).toBeNull()
  })

  it('holds the 1080p file off Home when the logo is not confirmed', async () => {
    pollSeedanceJob.mockResolvedValue({ status: 'succeeded', videoUrl: 'https://vendor.example/final.mp4' })
    const stored = row({
      status: 'finalizing',
      byteplus_task_id: 'final-task-1',
      draft_task_id: 'draft-task-1',
      owned_poster_path: 'https://cdn.example/our-still.png',
    })
    const result = await advanceShowcaseRecreations(client([stored]) as never)
    expect(result).toMatchObject({ published: 0, held: 1 })
    expect(stored.status).toBe('held')
    expect(stored.final_video_url).toBe('https://cdn.example/final.mp4')
    expect(stored.owned_video_url).toBeNull()
    expect(stored.logo_corner).toBe('top-right')
    expect(stored.logo_width_ratio).toBe(0.3)
    expect(stored.logo_margin_px).toBe(48)
    expect(burnShowcaseLogo).not.toHaveBeenCalled()
    expect((stored.settings as { resolution?: string; width?: number; height?: number }).resolution).toBe('1080p')
    expect((stored.settings as { width?: number; height?: number }).width).toBe(1080)
    expect((stored.settings as { height?: number }).height).toBe(1920)
  })

  it('reads a supabase reference whose url is missing /storage/v1', async () => {
    const broken = 'https://proj.supabase.co/object/public/ai-generated-images/showcase/ref.png'
    const repaired = 'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/showcase/ref.png'
    const stored = row({
      reference_image_url: broken,
      settings: {
        aspectRatio: '16:9',
        prefillDuration: 5,
        generateAudio: true,
        referenceImageUrls: [broken],
      },
    })
    await advanceShowcaseRecreations(client([stored]) as never)
    expect(safeFetch).toHaveBeenCalledWith(repaired, expect.anything())
    expect(submitSeedance2Job).toHaveBeenCalled()
  })

  it('runs a post with no reference image as text-to-video', async () => {
    const textOnly = row({ reference_image_url: null, settings: { aspectRatio: '9:16', prefillDuration: 9, generateAudio: true } })
    await advanceShowcaseRecreations(client([textOnly]) as never)
    expect(generateGptImage).not.toHaveBeenCalled()
    expect(submitSeedance2Job).toHaveBeenCalledWith(
      expect.any(String),
      textOnly.prompt,
      expect.objectContaining({ references: [], draft: true }),
    )
    expect(textOnly.status).toBe('generating')
    expect(textOnly.byteplus_task_id).toBeTruthy()
  })

  it('marks a submit BytePlus refused as failed', async () => {
    submitSeedance2Job.mockRejectedValueOnce(new Error('Seedance 2.0 submit failed: 400 {"error":{"code":"InvalidParameter"}}'))
    const thrown = row({
      id: 'row-2',
      owned_poster_path: 'https://cdn.example/our-still.png',
      settings: { aspectRatio: '9:16', creditCost: 120, usageChargeRef: 'dd:abc' },
    })
    const db = client([thrown])
    await advanceShowcaseRecreations(db as never)
    expect(thrown.status).toBe('failed')
    expect(submitSeedance2Job).toHaveBeenCalledTimes(1)
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.rpc).toHaveBeenCalledWith('refund_credits', expect.objectContaining({ p_amount: 120, p_usage_ref: 'dd:abc' }))
  })

  it('raises a staff alert when the refund for a failed post is refused (nothing else retries it)', async () => {
    submitSeedance2Job.mockRejectedValueOnce(new Error('Seedance 2.0 submit failed: 400 {"error":{"code":"InvalidParameter"}}'))
    const thrown = row({
      id: 'row-refund-refused',
      owned_poster_path: 'https://cdn.example/our-still.png',
      settings: { aspectRatio: '9:16', creditCost: 120, usageChargeRef: 'dd:abc' },
    })
    const db = client([thrown])
    db.rpc.mockResolvedValueOnce({ error: { message: 'lock timeout' } })
    await advanceShowcaseRecreations(db as never)
    expect(thrown.status).toBe('failed')
    expect(reportOpsAlert).toHaveBeenCalledWith(db, expect.objectContaining({
      kind: 'refund_failure',
      dedupeKey: 'showcase:row-refund-refused',
      context: expect.objectContaining({ amount: 120, error: 'lock timeout' }),
    }))
  })

  it('leaves the row generating when the poll cannot be reached', async () => {
    pollSeedanceJob.mockRejectedValue(new Error('network'))
    const stored = row({ byteplus_task_id: 'draft-task-1', draft_task_id: 'draft-task-1' })
    const result = await advanceShowcaseRecreations(client([stored]) as never)
    expect(result.failed).toBe(0)
    expect(stored.status).toBe('generating')
  })

  it('does not let an older post stuck on its 1080p hold up a newer approval', async () => {
    pollSeedanceJob.mockResolvedValue({ status: 'processing' })
    const stuck = row({
      id: 'stuck',
      status: 'finalizing',
      byteplus_task_id: 'final-task-old',
      draft_task_id: 'draft-old',
      reviewed_at: '2026-10-15T07:22:00.000Z',
    })
    const fresh = row({
      id: 'fresh',
      reference_image_url: null,
      settings: { aspectRatio: '9:16', prefillDuration: 9, generateAudio: true },
      reviewed_at: '2026-10-20T03:44:00.000Z',
    })
    await advanceShowcaseRecreations(client([fresh, stuck]) as never)
    expect(pollSeedanceJob).toHaveBeenCalledWith('final-task-old', undefined)
    expect(submitSeedance2Job).toHaveBeenCalledTimes(1)
    expect(fresh.byteplus_task_id).toBe('draft-task-1')
    expect(stuck.status).toBe('finalizing')
  })

  it('notes the first wait, then alerts ops once after two hours without failing or refunding', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    pollSeedanceJob.mockResolvedValue({ status: 'succeeded', videoUrl: 'https://vendor.example/final.mp4' })
    downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: 'Failed to download video (HTTP 403)' })
    const stuck = row({
      status: 'finalizing',
      byteplus_task_id: 'final-task-1',
      draft_task_id: 'draft-task-1',
      settings: { aspectRatio: '9:16', creditCost: 30 },
    })
    const db = client([stuck])

    await advanceShowcaseRecreations(db as never)
    const since = (stuck.settings as { taskWait?: { taskId: string; since: string } }).taskWait
    expect(since).toEqual({ taskId: 'final-task-1', since: expect.any(String) })
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('final-task-1'), 'Failed to download video (HTTP 403)')
    expect(reportOpsAlert).not.toHaveBeenCalled()

    stuck.settings = { ...(stuck.settings as object), taskWait: { taskId: 'final-task-1', since: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString() } }
    await advanceShowcaseRecreations(db as never)
    await advanceShowcaseRecreations(db as never)

    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
    expect(reportOpsAlert).toHaveBeenCalledWith(db, expect.objectContaining({
      kind: 'showcase_recreation_stuck',
      dedupeKey: 'row-1:final-task-1',
      context: expect.objectContaining({ lastError: 'Failed to download video (HTTP 403)' }),
    }))
    expect(stuck.status).toBe('finalizing')
    expect(String(stuck.generation_error)).toContain('Ops was alerted')
    expect(db.rpc).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('starts the 2-hour clock again for a new task on the same post', async () => {
    pollSeedanceJob.mockResolvedValue({ status: 'processing' })
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
    const rerun = row({
      status: 'finalizing',
      byteplus_task_id: 'final-task-2',
      draft_task_id: 'draft-task-1',
      settings: { aspectRatio: '9:16', taskWait: { taskId: 'final-task-1', since: old, alertedAt: old } },
    })
    await advanceShowcaseRecreations(client([rerun]) as never)
    expect(reportOpsAlert).not.toHaveBeenCalled()
    expect((rerun.settings as { taskWait?: { taskId: string } }).taskWait?.taskId).toBe('final-task-2')
  })

  it('leaves a held post ready for its logo to the scheduled logo run (ENG-1520)', async () => {
    const stored = row({
      status: 'held',
      final_video_url: 'https://v3b.fal.media/files/final.mp4',
      logo_corner: 'bottom-right',
      logo_width_ratio: 0.12,
      logo_margin_px: 16,
      byteplus_task_id: 'final-task-1',
      model_key: 'seedance-2-5',
    })
    const result = await advanceShowcaseRecreations(client([stored]) as never)
    expect(result).toEqual({ published: 0, failed: 0, preview: 0, held: 0 })
    expect(postShowcaseLogoJob).not.toHaveBeenCalled()
    expect(burnShowcaseLogo).not.toHaveBeenCalled()
    expect(stored.status).toBe('held')
    expect(stored.owned_video_url).toBeNull()
    await expect(hasShowcaseRecreationWork(client([stored]) as never)).resolves.toBe(false)
  })

  it('still reports a generating or finalizing post as work', async () => {
    await expect(hasShowcaseRecreationWork(client([row({ status: 'generating' })]) as never)).resolves.toBe(true)
    await expect(hasShowcaseRecreationWork(client([row({ status: 'finalizing' })]) as never)).resolves.toBe(true)
  })

  it('advances active posts even while the logo worker is failing', async () => {
    const generating = row({ id: 'row-gen' })
    const held = row({
      id: 'row-held',
      status: 'held',
      final_video_url: 'https://v3b.fal.media/files/final.mp4',
      logo_corner: 'top-right',
      logo_width_ratio: 0.3,
      logo_margin_px: 48,
      reviewed_at: '2026-10-01T00:00:00.000Z',
    })
    await expect(advanceShowcaseRecreations(client([held, generating]) as never)).resolves.toEqual({ published: 0, failed: 0, preview: 0, held: 0 })
    expect(submitSeedance2Job).toHaveBeenCalledTimes(1)
    expect(generating.byteplus_task_id).toBe('draft-task-1')
    expect(postShowcaseLogoJob).not.toHaveBeenCalled()
    expect(held.status).toBe('held')
  })

  it('does not treat a held file without a logo as work', async () => {
    const stored = row({ status: 'held', final_video_url: 'https://cdn.example/final.mp4' })
    await expect(hasShowcaseRecreationWork(client([stored]) as never)).resolves.toBe(false)
  })

  it('refunds a charged rerun once when the render fails', async () => {
    pollSeedanceJob.mockResolvedValue({ status: 'failed', errorMessage: 'nope' })
    const stored = row({
      status: 'finalizing',
      byteplus_task_id: 'task-1',
      draft_task_id: 'draft-1',
      settings: {
        aspectRatio: '16:9',
        prefillDuration: 30,
        generateAudio: true,
        creditCost: 5539,
        usageChargeRef: 'dd:abc',
      },
    })
    const db = client([stored])
    await advanceShowcaseRecreations(db as never)
    expect(stored.status).toBe('failed')
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.rpc).toHaveBeenCalledWith('refund_credits', expect.objectContaining({
      p_amount: 5539,
      p_usage_ref: 'dd:abc',
      p_publisher_id: 'user-1',
    }))
    await advanceShowcaseRecreations(db as never)
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it('continues a paid remake from the new draft into the 1080p finish', async () => {
    pollSeedanceJob.mockResolvedValue({ status: 'succeeded', videoUrl: 'https://vendor.example/draft.mp4' })
    const stored = row({
      status: 'generating',
      byteplus_task_id: 'draft-task-1',
      draft_task_id: 'draft-task-1',
      settings: {
        aspectRatio: '9:16',
        duration: 30,
        prefillDuration: 15,
        madeDuration: 30,
        generateAudio: true,
        rerunFinal: true,
        creditCost: 5539,
      },
    })
    await advanceShowcaseRecreations(client([stored]) as never)
    expect(stored.status).toBe('finalizing')
    expect(stored.byteplus_task_id).toBeNull()
    expect(stored.draft_task_id).toBe('draft-task-1')
    expect((stored.settings as { rerunFinal?: boolean }).rerunFinal).toBe(false)
  })

  describe('a submit BytePlus never answers (ENG-1385)', () => {
    const noAnswer = () => new SubmitOutcomeUnknownError('byteplus', new Error('The operation was aborted due to timeout'))
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
    const charged = { aspectRatio: '9:16', prefillDuration: 9, generateAudio: true, creditCost: 120, usageChargeRef: 'dd:abc' }
    const heldRow = (minutes: number, overrides: Row = {}) => row({
      owned_poster_path: 'https://cdn.example/our-still.png',
      settings: { ...charged, submitUnknown: { at: minutesAgo(minutes), phase: 'generating', reason: 'timeout' } },
      ...overrides,
    })
    const task = (id: string, at: string, offsetMs: number, safetyIdentifier: string | null = 'user-1') => ({
      id,
      model: 'seedance',
      status: 'running',
      createdAtMs: Date.parse(at) + offsetMs,
      safetyIdentifier,
    })
    const heldAt = (stored: Row) => (stored.settings as { submitUnknown: { at: string } }).submitUnknown.at

    beforeEach(() => {
      listSeedanceTasks.mockResolvedValue({ tasks: [], complete: true })
    })

    it('holds the draft without failing, refunding or sending it again', async () => {
      submitSeedance2Job.mockRejectedValueOnce(noAnswer())
      const stored = row({ owned_poster_path: 'https://cdn.example/our-still.png', settings: charged })
      const db = client([stored])

      const result = await advanceShowcaseRecreations(db as never)
      expect(result.failed).toBe(0)
      expect(stored.status).toBe('generating')
      expect(stored.byteplus_task_id).toBeNull()
      expect(stored.owned_prompt).toEqual(expect.any(String))
      expect(stored.settings).toEqual(expect.objectContaining({
        madeDuration: expect.any(Number),
        submitUnknown: { at: expect.any(String), phase: 'generating', reason: expect.stringContaining('timeout') },
      }))

      // Well past the 6-minute claim, but still inside the 10 minutes BytePlus gets to list the task.
      stored.generation_claimed_at = minutesAgo(7)
      await advanceShowcaseRecreations(db as never)
      expect(submitSeedance2Job).toHaveBeenCalledTimes(1)
      expect(listSeedanceTasks).toHaveBeenCalledWith('default-key', expect.any(String), expect.any(Number))
      expect(stored.status).toBe('generating')
      expect(db.rpc).not.toHaveBeenCalled()
      expect(reportOpsAlert).not.toHaveBeenCalled()
    })

    it('holds a 1080p finish and looks it up on the account that made the draft', async () => {
      submitSeedance25DraftFinal.mockRejectedValueOnce(noAnswer())
      const stored = row({
        status: 'finalizing',
        draft_task_id: 'draft-1',
        settings: { ...charged, draftAccount: { taskId: 'draft-1', index: 2 } },
      })
      const db = client([stored])
      await advanceShowcaseRecreations(db as never)
      expect(stored.status).toBe('finalizing')
      expect((stored.settings as { submitUnknown?: { phase: string } }).submitUnknown?.phase).toBe('finalizing')

      await advanceShowcaseRecreations(db as never)
      expect(submitSeedance25DraftFinal).toHaveBeenCalledTimes(1)
      expect(listSeedanceTasks).toHaveBeenCalledWith('key-2', expect.any(String), expect.any(Number))
      expect(db.rpc).not.toHaveBeenCalled()
    })

    it('holds the virtual-portrait retry when that submit gets no answer', async () => {
      submitSeedance2Job
        .mockRejectedValueOnce(new Error('Seedance 2.0 submit failed: 400 {"error":{"code":"InputImageSensitiveContentDetected.PrivacyInformation"}}'))
        .mockRejectedValueOnce(noAnswer())
      registerOwnedVirtualPortrait.mockResolvedValue({ id: 'lib-1', status: 'active', reused: false, rejected: false })
      settlePendingLibraryOptions.mockResolvedValue({
        state: 'ready',
        options: { references: [{ type: 'image', role: 'reference_image', url: 'asset://Asset-1' }] },
      })
      const stored = row({
        owned_poster_path: 'https://cdn.example/storage/v1/object/public/ai-generated-images/showcase/row-1.png',
        settings: charged,
      })
      const db = Object.assign(client([stored]), {
        storage: {
          from: () => ({
            download: async () => ({ data: new Blob([Uint8Array.from([1, 2, 3])]), error: null }),
            upload: async () => ({ error: null }),
            createSignedUrl: async () => ({ data: { signedUrl: 'https://cdn.example/signed-sheet.png' }, error: null }),
          }),
        },
      })
      await advanceShowcaseRecreations(db as never)
      expect(stored.status).toBe('generating')
      expect((stored.settings as { submitUnknown?: unknown }).submitUnknown).toBeTruthy()
      expect(db.rpc).not.toHaveBeenCalled()
    })

    it('adopts the one task BytePlus made, and the normal poll finishes it', async () => {
      const stored = heldRow(3)
      listSeedanceTasks.mockResolvedValue({ tasks: [task('task-ours', heldAt(stored), 20_000)], complete: true })
      pollSeedanceJob.mockResolvedValue({ status: 'processing' })
      const db = client([stored])

      await advanceShowcaseRecreations(db as never)
      expect(stored.byteplus_task_id).toBe('task-ours')
      expect(stored.draft_task_id).toBe('task-ours')
      expect((stored.settings as { submitUnknown?: unknown }).submitUnknown).toBeUndefined()

      await advanceShowcaseRecreations(db as never)
      expect(pollSeedanceJob).toHaveBeenCalledWith('task-ours', undefined)
      expect(submitSeedance2Job).not.toHaveBeenCalled()
      expect(db.rpc).not.toHaveBeenCalled()
    })

    it('does not adopt a task that may belong to a post of the same person still sending (ENG-1780)', async () => {
      const stored = heldRow(3)
      const sending = row({
        id: 'row-sending',
        status: 'finalizing',
        draft_task_id: 'draft-9',
        generation_claimed_at: new Date().toISOString(),
      })
      listSeedanceTasks.mockResolvedValue({ tasks: [task('task-theirs', heldAt(stored), 20_000)], complete: true })
      const db = client([stored, sending])

      await advanceShowcaseRecreations(db as never)
      expect(stored.byteplus_task_id).toBeNull()
      expect(stored.draft_task_id).toBeNull()
      expect((stored.settings as { submitUnknown?: unknown }).submitUnknown).toBeTruthy()
      expect(db.rpc).not.toHaveBeenCalled()
    })

    it('still adopts its task when the other post only has a stale claim left (ENG-1780)', async () => {
      const stored = heldRow(3)
      // Held long ago and already with ops (so it stays as it is this run), with a claim left behind.
      const stale = row({
        id: 'row-stale',
        generation_claimed_at: minutesAgo(30),
        settings: { ...charged, submitUnknown: { at: minutesAgo(8 * 24 * 60), phase: 'generating', reason: 'timeout', alertedAt: minutesAgo(60) } },
      })
      listSeedanceTasks.mockResolvedValue({ tasks: [task('task-ours', heldAt(stored), 20_000)], complete: true })
      const db = client([stored, stale])

      await advanceShowcaseRecreations(db as never)
      expect(stored.byteplus_task_id).toBe('task-ours')
    })

    describe('staff confirm BytePlus made nothing (ENG-1780)', () => {
      it('refunds the held charge once, however often it is pressed', async () => {
        const stored = heldRow(45)
        const at = heldAt(stored)
        const db = client([stored])
        await expect(refundHeldShowcaseSubmit(db as never, 'row-1', at)).resolves.toBe('refunded')
        expect(stored.status).toBe('failed')
        expect(String(stored.generation_error)).toContain('Staff confirmed')
        expect(db.rpc).toHaveBeenCalledTimes(1)
        expect(db.rpc).toHaveBeenCalledWith('refund_credits', expect.objectContaining({ p_amount: 120, p_usage_ref: 'dd:abc' }))

        await expect(refundHeldShowcaseSubmit(db as never, 'row-1', at)).resolves.toBe('not-held')
        expect(db.rpc).toHaveBeenCalledTimes(1)
      })

      it('waits while the worker may still adopt or refund it', async () => {
        const stored = heldRow(4)
        const db = client([stored])
        await expect(refundHeldShowcaseSubmit(db as never, 'row-1', heldAt(stored))).resolves.toBe('too-early')
        expect(stored.status).toBe('generating')
        expect(db.rpc).not.toHaveBeenCalled()
      })

      it('refunds nothing for a hold that was replaced', async () => {
        const stored = heldRow(45)
        const db = client([stored])
        await expect(refundHeldShowcaseSubmit(db as never, 'row-1', minutesAgo(90))).resolves.toBe('not-held')
        expect(db.rpc).not.toHaveBeenCalled()
      })

      it('does not refund a Higgsfield hold, which has no task list to confirm', async () => {
        const stored = heldRow(45, {
          status: 'finalizing',
          settings: {
            ...charged,
            submitUnknown: { at: minutesAgo(45), phase: 'finalizing', reason: 'network', provider: 'higgsfield', alertedAt: minutesAgo(10) },
          },
        })
        const db = client([stored])
        await expect(refundHeldShowcaseSubmit(db as never, 'row-1', heldAt(stored))).resolves.toBe('not-held')
        expect(stored.status).toBe('finalizing')
        expect(db.rpc).not.toHaveBeenCalled()
      })
    })

    it('fails and refunds once when BytePlus lists no task after 10 minutes', async () => {
      const stored = heldRow(11)
      const other = row({ id: 'row-other', status: 'preview', byteplus_task_id: 'task-other', draft_task_id: 'task-other' })
      listSeedanceTasks.mockResolvedValue({ tasks: [task('task-other', heldAt(stored), 10_000)], complete: true })
      const db = client([stored, other])

      await advanceShowcaseRecreations(db as never)
      expect(stored.status).toBe('failed')
      expect(String(stored.generation_error)).toContain('never made')
      expect(db.rpc).toHaveBeenCalledTimes(1)
      expect(db.rpc).toHaveBeenCalledWith('refund_credits', expect.objectContaining({ p_amount: 120, p_usage_ref: 'dd:abc' }))

      await advanceShowcaseRecreations(db as never)
      expect(db.rpc).toHaveBeenCalledTimes(1)
      expect(submitSeedance2Job).not.toHaveBeenCalled()
    })

    it.each([
      ['two tasks could be ours', (at: string) => [task('task-a', at, 5_000), task('task-b', at, 9_000)], true],
      ['a task in the window has no staff id', (at: string) => [task('task-a', at, 5_000, null)], true],
      ['the list was cut short', () => [], false],
    ])('keeps waiting when %s', async (_label, tasks, complete) => {
      const stored = heldRow(11)
      listSeedanceTasks.mockResolvedValue({ tasks: tasks(heldAt(stored)), complete })
      const db = client([stored])
      await advanceShowcaseRecreations(db as never)
      expect(stored.status).toBe('generating')
      expect(stored.byteplus_task_id).toBeNull()
      expect(db.rpc).not.toHaveBeenCalled()
      expect(reportOpsAlert).not.toHaveBeenCalled()
    })

    it('keeps waiting when another post from the same person was held at the same time', async () => {
      const stored = heldRow(11)
      const twin = heldRow(11, { id: 'row-twin' })
      const db = client([stored, twin])
      await advanceShowcaseRecreations(db as never)
      expect(stored.status).toBe('generating')
      expect(twin.status).toBe('generating')
      expect(db.rpc).not.toHaveBeenCalled()
    })

    it('alerts ops once after 30 minutes undecided, and still refunds nothing', async () => {
      const stored = heldRow(31)
      listSeedanceTasks.mockRejectedValue(new Error('Seedance task list failed: 503'))
      const db = client([stored])

      await advanceShowcaseRecreations(db as never)
      await advanceShowcaseRecreations(db as never)
      expect(reportOpsAlert).toHaveBeenCalledTimes(1)
      expect(reportOpsAlert).toHaveBeenCalledWith(db, expect.objectContaining({
        kind: 'showcase_submit_unknown',
        dedupeKey: `row-1:${heldAt(stored)}`,
      }))
      expect(String(stored.generation_error)).toContain('Ops was alerted')
      expect(stored.status).toBe('generating')
      expect(db.rpc).not.toHaveBeenCalled()
    })

    describe('a Genjutsu 1080p Higgsfield never answers (ENG-1779)', () => {
      const genjutsuFinal = (overrides: Row = {}) => row({
        status: 'finalizing',
        model_key: 'genjutsu-motion-transfer',
        preview_video_url: 'https://cdn.example/draft.mp4',
        settings: { ...charged, sourceVideoUrl: 'https://cdn.example/source.mp4' },
        ...overrides,
      })

      it.each([
        ['a dropped connection', new HiggsfieldError('socket hang up', 0, 'network')],
        ['an unreadable answer', new HiggsfieldError('bad json', 200, 'unreadable')],
        ['a 502', new HiggsfieldError('bad gateway', 502, 'server')],
        ['a 408', new HiggsfieldError('timeout', 408, 'server')],
      ])('holds the post on %s, without failing or refunding', async (_label, error) => {
        submitGeneration.mockRejectedValueOnce(error)
        const stored = genjutsuFinal()
        const db = client([stored])

        const result = await advanceShowcaseRecreations(db as never)
        expect(result.failed).toBe(0)
        expect(stored.status).toBe('finalizing')
        expect(stored.byteplus_task_id).toBeNull()
        expect((stored.settings as { submitUnknown?: unknown }).submitUnknown).toEqual({
          at: expect.any(String), phase: 'finalizing', reason: expect.any(String), provider: 'higgsfield',
        })
        expect(db.rpc).not.toHaveBeenCalled()
      })

      it('names Higgsfield when the hold itself cannot be saved, and does not refund', async () => {
        submitGeneration.mockRejectedValueOnce(new HiggsfieldError('socket hang up', 0, 'network'))
        const stored = genjutsuFinal({ failHoldSave: true })
        const db = client([stored])

        await advanceShowcaseRecreations(db as never)
        expect(stored.status).toBe('finalizing')
        expect((stored.settings as { submitUnknown?: unknown }).submitUnknown).toBeUndefined()
        expect(reportOpsAlert).toHaveBeenCalledWith(db, expect.objectContaining({
          message: expect.stringContaining('Higgsfield'),
        }))
        expect(String(reportOpsAlert.mock.calls[0]?.[1]?.message)).not.toContain('BytePlus')
        expect(db.rpc).not.toHaveBeenCalled()
      })

      it('still fails and refunds a refusal Higgsfield actually returned', async () => {
        submitGeneration.mockRejectedValueOnce(new HiggsfieldError('bad input', 422, 'validation'))
        const stored = genjutsuFinal()
        const db = client([stored])

        await advanceShowcaseRecreations(db as never)
        expect(stored.status).toBe('failed')
        expect(db.rpc).toHaveBeenCalledWith('refund_credits', expect.objectContaining({ p_amount: 120, p_usage_ref: 'dd:abc' }))
      })

      it('never reads the BytePlus task list, and alerts ops once after 30 minutes naming Higgsfield', async () => {
        const stored = genjutsuFinal({
          settings: {
            ...charged,
            sourceVideoUrl: 'https://cdn.example/source.mp4',
            submitUnknown: { at: minutesAgo(11), phase: 'finalizing', reason: 'network', provider: 'higgsfield' },
          },
        })
        const db = client([stored])

        // Past the 10 minutes after which an empty BytePlus list would refund.
        await advanceShowcaseRecreations(db as never)
        expect(listSeedanceTasks).not.toHaveBeenCalled()
        expect(stored.status).toBe('finalizing')
        expect(reportOpsAlert).not.toHaveBeenCalled()

        ;(stored.settings as { submitUnknown: { at: string } }).submitUnknown.at = minutesAgo(31)
        await advanceShowcaseRecreations(db as never)
        await advanceShowcaseRecreations(db as never)
        expect(listSeedanceTasks).not.toHaveBeenCalled()
        expect(reportOpsAlert).toHaveBeenCalledTimes(1)
        expect(reportOpsAlert).toHaveBeenCalledWith(db, expect.objectContaining({
          kind: 'showcase_submit_unknown',
          message: expect.stringContaining('Higgsfield'),
        }))
        expect(String(stored.generation_error)).toContain('Higgsfield')
        expect(submitGeneration).not.toHaveBeenCalled()
        expect(db.rpc).not.toHaveBeenCalled()
      })
    })
  })

  describe('a rejected 1080p (ENG-1521)', () => {
    const paid = { aspectRatio: '16:9', creditCost: 5539, usageChargeRef: 'dd:abc' }

    it('is never picked up again by the queue, and nothing is refunded', async () => {
      pollSeedanceJob.mockResolvedValue({ status: 'failed', errorMessage: 'nope' })
      const rejected = row({ status: 'rejected', byteplus_task_id: 'final-task-1', draft_task_id: 'draft-1', settings: paid })
      const db = client([rejected])

      const result = await advanceShowcaseRecreations(db as never)

      expect(result).toEqual({ published: 0, failed: 0, preview: 0, held: 0 })
      expect(pollSeedanceJob).not.toHaveBeenCalled()
      expect(downloadAndUploadVideo).not.toHaveBeenCalled()
      expect(rejected.status).toBe('rejected')
      expect(rejected.final_video_url).toBeNull()
      expect(db.rpc).not.toHaveBeenCalled()
    })

    it('stays rejected when it is rejected while the queue is saving its file', async () => {
      pollSeedanceJob.mockResolvedValue({ status: 'succeeded', videoUrl: 'https://vendor.example/final.mp4' })
      const table = [row({ status: 'finalizing', byteplus_task_id: 'final-task-1', draft_task_id: 'draft-1', settings: paid })]
      // Staff reject in the database; the queue keeps the copy it read.
      downloadAndUploadVideo.mockImplementationOnce(async () => {
        table[0] = { ...table[0], status: 'rejected' }
        return { ok: true, videoUrl: 'https://cdn.example/final.mp4', storagePath: 'user-1/x.mp4', storageProvider: 'supabase' }
      })
      const db = client(table)

      const result = await advanceShowcaseRecreations(db as never)

      expect(result.held).toBe(0)
      expect(table[0].status).toBe('rejected')
      expect(table[0].final_video_url).toBeNull()
      expect(db.rpc).not.toHaveBeenCalled()
    })
  })

  describe('a 1080p too large to save (ENG-1521)', () => {
    function stuckFinal(overrides: Row = {}) {
      return row({
        status: 'finalizing',
        byteplus_task_id: 'final-task-1',
        draft_task_id: 'draft-task-1',
        generation_error: null,
        settings: { aspectRatio: '9:16', creditCost: 5539, usageChargeRef: 'dd:abc' },
        ...overrides,
      })
    }

    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      pollSeedanceJob.mockResolvedValue({ status: 'succeeded', videoUrl: 'https://vendor.example/final.mp4' })
    })

    it('says why on the card at once, without failing or refunding the post', async () => {
      downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: VIDEO_TOO_LARGE_REASON })
      const stuck = stuckFinal()
      const db = client([stuck])

      const result = await advanceShowcaseRecreations(db as never)

      expect(VIDEO_TOO_LARGE_REASON).toBe('Video file too large (>200MB)')
      expect(result).toEqual({ published: 0, failed: 0, preview: 0, held: 0 })
      expect(stuck.status).toBe('finalizing')
      expect(stuck.generation_error).toBe('Video file too large (>200MB)')
      expect((stuck.settings as { taskWait?: { taskId: string } }).taskWait?.taskId).toBe('final-task-1')
      expect(reportOpsAlert).not.toHaveBeenCalled()
      expect(db.rpc).not.toHaveBeenCalled()
    })

    it('says why for a genjutsu 1080p too', async () => {
      getGenerationStatus.mockResolvedValue({ status: 'completed', outputUrls: ['https://vendor.example/final.mp4'] })
      downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: VIDEO_TOO_LARGE_REASON })
      const stuck = stuckFinal({ model_key: 'genjutsu-motion-transfer' })
      const db = client([stuck])

      await advanceShowcaseRecreations(db as never)

      expect(getGenerationStatus).toHaveBeenCalledWith('final-task-1')
      expect(stuck.status).toBe('finalizing')
      expect(stuck.generation_error).toBe(VIDEO_TOO_LARGE_REASON)
      expect(db.rpc).not.toHaveBeenCalled()
    })

    it('keeps the ops note once ops was alerted', async () => {
      downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: VIDEO_TOO_LARGE_REASON })
      const old = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
      const stuck = stuckFinal({ settings: { aspectRatio: '9:16', taskWait: { taskId: 'final-task-1', since: old } } })
      const db = client([stuck])

      await advanceShowcaseRecreations(db as never)
      await advanceShowcaseRecreations(db as never)

      expect(reportOpsAlert).toHaveBeenCalledTimes(1)
      expect(String(stuck.generation_error)).toContain('Ops was alerted')
      expect(String(stuck.generation_error)).toContain(VIDEO_TOO_LARGE_REASON)
      expect(stuck.status).toBe('finalizing')
      expect(db.rpc).not.toHaveBeenCalled()
    })

    it('leaves a download that may work next run off the card', async () => {
      downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: 'Failed to download video (HTTP 503)' })
      const stuck = stuckFinal()

      await advanceShowcaseRecreations(client([stuck]) as never)

      expect(stuck.generation_error).toBeNull()
      expect(stuck.status).toBe('finalizing')
    })

    it('never writes the reason onto a post that was rejected meanwhile', async () => {
      const table = [stuckFinal()]
      downloadAndUploadVideo.mockImplementationOnce(async () => {
        table[0] = { ...table[0], status: 'rejected' }
        return { ok: false, reason: VIDEO_TOO_LARGE_REASON }
      })
      const db = client(table)

      await advanceShowcaseRecreations(db as never)

      expect(table[0].status).toBe('rejected')
      expect(table[0].generation_error).toBeNull()
      expect(db.rpc).not.toHaveBeenCalled()
    })
  })
})

describe('reference photo type', () => {
  it('accepts a PNG that a CDN labels as binary', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(referencePhotoType(png, 'binary/octet-stream')).toBe('image/png')
    expect(referencePhotoType(Buffer.from('not-a-photo'), 'binary/octet-stream')).toBeNull()
  })
})
