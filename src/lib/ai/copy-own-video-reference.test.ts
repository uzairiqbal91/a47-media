import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { copyOwnVideoToUploads, uploadsCopyPath } from './copy-own-video-reference'

const USER = 'user-1'
const JOB = '11111111-2222-4333-8444-555555555555'
const SOURCE = `${USER}/${JOB}.mp4`
const COPY = `${USER}/uploads/from-${JOB}.mp4`

function clients(row: Record<string, unknown> | null, existing: string[] = []) {
  const filters: Record<string, unknown> = {}
  const chain = {
    select: () => chain,
    eq: (col: string, value: unknown) => {
      filters[col] = value
      return chain
    },
    maybeSingle: async () => ({
      data: row && row.publisher_id === filters.publisher_id && row.id === filters.id ? row : null,
      error: null,
    }),
  }
  const stored = new Set(existing)
  const copy = vi.fn(async (from: string, to: string) => {
    stored.add(to)
    return { data: { path: to }, error: null }
  })
  const bucket = { exists: async (path: string) => ({ data: stored.has(path), error: null }), copy }
  return {
    supabase: { from: () => chain } as unknown as SupabaseClient,
    service: { storage: { from: () => bucket } } as unknown as SupabaseClient,
    copy,
  }
}

const own = { id: JOB, publisher_id: USER, status: 'completed', storage_path: SOURCE, options: { duration: 6 } }

describe('copyOwnVideoToUploads (ENG-1245)', () => {
  it('copies the person’s own finished clip into uploads under a name fixed per job', async () => {
    const { supabase, service, copy } = clients(own)
    const result = await copyOwnVideoToUploads({ supabase, service, userId: USER, generationId: JOB })
    expect(result).toEqual({ ok: true, path: COPY, durationSec: 6 })
    expect(copy).toHaveBeenCalledWith(SOURCE, COPY)
  })

  it('reuses the copy when it already exists', async () => {
    const { supabase, service, copy } = clients(own, [COPY])
    const result = await copyOwnVideoToUploads({ supabase, service, userId: USER, generationId: JOB })
    expect(result).toEqual({ ok: true, path: COPY, durationSec: 6 })
    expect(copy).not.toHaveBeenCalled()
  })

  it('refuses someone else’s clip', async () => {
    const { supabase, service, copy } = clients({ ...own, publisher_id: 'someone-else' })
    const result = await copyOwnVideoToUploads({ supabase, service, userId: USER, generationId: JOB })
    expect(result).toMatchObject({ ok: false, status: 404 })
    expect(copy).not.toHaveBeenCalled()
  })

  it('refuses a clip that has not finished', async () => {
    const { supabase, service, copy } = clients({ ...own, status: 'processing' })
    const result = await copyOwnVideoToUploads({ supabase, service, userId: USER, generationId: JOB })
    expect(result).toMatchObject({ ok: false, status: 404 })
    expect(copy).not.toHaveBeenCalled()
  })

  it('says to wait while a finished clip is still being saved', async () => {
    const { supabase, service } = clients({ ...own, storage_path: null })
    const result = await copyOwnVideoToUploads({ supabase, service, userId: USER, generationId: JOB })
    expect(result).toEqual({ ok: false, status: 404, error: 'This clip is still being saved. Try again in a minute.' })
  })

  it('refuses a stored path outside the person’s folder', async () => {
    const { supabase, service, copy } = clients({ ...own, storage_path: `someone-else/${JOB}.mp4` })
    const result = await copyOwnVideoToUploads({ supabase, service, userId: USER, generationId: JOB })
    expect(result).toMatchObject({ ok: false, status: 404 })
    expect(copy).not.toHaveBeenCalled()
  })

  it('refuses an id that is not a job id', async () => {
    const { supabase, service } = clients(own)
    const result = await copyOwnVideoToUploads({ supabase, service, userId: USER, generationId: '../x' })
    expect(result).toMatchObject({ ok: false, status: 400 })
  })

  it('keeps a MOV clip as MOV', () => {
    expect(uploadsCopyPath(USER, JOB, `${USER}/${JOB}.MOV`)).toBe(`${USER}/uploads/from-${JOB}.mov`)
  })
})
