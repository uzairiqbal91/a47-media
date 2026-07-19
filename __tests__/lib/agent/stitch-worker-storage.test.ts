/**
 * Review F4 — the stitch worker's PATCH identity discipline, tested at the fetch boundary:
 * every write filters on `video_status=eq.stitching` AND (when a dispatch id was supplied)
 * `stitch_job_id=eq.<id>`, so a ZOMBIE worker on a superseded job matches zero rows; and the
 * job-id filter falls back pre-DDL (PostgREST rejects the unknown column) without losing the write.
 */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

process.env.SUPABASE_URL = 'https://supa.example'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'
process.env.STITCH_WORKER_SECRET = 'sekret'

// Import AFTER env is set — config.ts reads process.env at module load.
import { reportHeartbeat, reportCompletion, reportFailure, reStampStitchJob } from '../../../stitch-worker/src/storage.js'

const JOB = '11111111-2222-4333-8444-555555555555'

function urlOf(call: unknown[]): string {
  return String(call[0])
}

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterAll(() => vi.unstubAllGlobals())

describe('stitch-worker PATCH identity (F4)', () => {
  it('heartbeat carries BOTH the stitching-state filter and the job-id filter', async () => {
    await reportHeartbeat('co-1', JOB)
    const url = urlOf(fetchMock.mock.calls[0])
    expect(url).toContain('video_status=eq.stitching')
    expect(url).toContain(`stitch_job_id=eq.${JOB}`)
  })

  it('completion + failure PATCHes filter on the job id — a superseded job cannot complete the new one', async () => {
    await reportCompletion('co-1', 'https://supa.example/final.mp4', JOB)
    await reportFailure('co-1', 'ffmpeg exited 1', JOB)
    for (const call of fetchMock.mock.calls) {
      expect(urlOf(call)).toContain(`stitch_job_id=eq.${JOB}`)
    }
  })

  it('without a job id (pre-DDL dispatcher, or unstamped row) the filter is omitted — id-free semantics', async () => {
    await reportHeartbeat('co-1', null)
    expect(urlOf(fetchMock.mock.calls[0])).not.toContain('stitch_job_id')
  })

  it('pre-DDL fallback: a 400 naming stitch_job_id retries the SAME write without the job filter', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('column content_outputs.stitch_job_id does not exist', { status: 400 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    await reportCompletion('co-1', 'https://supa.example/final.mp4', JOB)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(urlOf(fetchMock.mock.calls[0])).toContain('stitch_job_id=eq.')
    expect(urlOf(fetchMock.mock.calls[1])).not.toContain('stitch_job_id')
    // the fallback write still carries the completion payload + state precondition
    expect(urlOf(fetchMock.mock.calls[1])).toContain('video_status=eq.stitching')
  })

  it('a NON-column 4xx does not fall back — the error propagates (completion loss must be loud)', async () => {
    fetchMock.mockResolvedValue(new Response('permission denied', { status: 403 }))
    await expect(reportCompletion('co-1', 'https://supa.example/final.mp4', JOB)).rejects.toThrow(/403/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('R2-#10: a 5xx even NAMING stitch_job_id does NOT fall back id-free — a transient fault keeps the fence', async () => {
    // A 500 mentioning the column is a transient server error, not a schema gap; dropping the job
    // filter here would let a zombie worker win the race. Must propagate, not retry id-free.
    fetchMock.mockResolvedValue(new Response('deadlock on stitch_job_id index', { status: 503 }))
    await expect(reportCompletion('co-1', 'https://supa.example/final.mp4', JOB)).rejects.toThrow(/503/)
    expect(fetchMock).toHaveBeenCalledTimes(1) // no id-free retry
  })
})

describe('stitch-worker reStampStitchJob (F1)', () => {
  it('re-owns the row for the running job: PATCH sets stitch_job_id, filtered on the stitching state', async () => {
    await reStampStitchJob('co-1', JOB)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const call = fetchMock.mock.calls[0]
    const url = urlOf(call)
    expect(url).toContain('id=eq.co-1')
    expect(url).toContain('video_status=eq.stitching')
    const body = JSON.parse(String((call[1] as { body: string }).body))
    expect(body).toEqual({ stitch_job_id: JOB })
  })

  it('best-effort: a PATCH error is swallowed (never throws — the CAS completion is the real guard)', async () => {
    fetchMock.mockResolvedValue(new Response('nope', { status: 500 }))
    await expect(reStampStitchJob('co-1', JOB)).resolves.toBeUndefined()
  })

  it('best-effort: a thrown fetch (network) is swallowed', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNRESET'))
    await expect(reStampStitchJob('co-1', JOB)).resolves.toBeUndefined()
  })
})
