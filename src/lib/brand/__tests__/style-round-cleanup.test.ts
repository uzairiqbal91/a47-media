// @vitest-environment node
/**
 * ENG-2419 — the daily job around the database's locked step: it picks rounds 30 days quiet, calls the
 * step once per round with the removed note, sums what went, and deletes the files the step queued
 * (keeping a queue row whose delete failed). A dry run passes the flag through and touches no file.
 */
import { describe, expect, it, vi } from 'vitest'

import { UNSAVED_LETTER_REMOVED } from '@/lib/brand/style-generation-contract'
import { cleanUpUnsavedStyleLetters } from '@/lib/brand/style-round-cleanup'

type Queued = { id: number; bucket: string; path: string; attempts: number }

function fakeService(opts: {
  rounds: string[]
  outcomes: Record<string, { data?: unknown; error?: { message: string } }>
  queue?: Queued[]
  failBucket?: string
}) {
  let queue = [...(opts.queue ?? [])]
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'style_rounds_to_clean') return { data: opts.rounds.map((id) => ({ id })), error: null }
    const outcome = opts.outcomes[args.p_generation_id as string] ?? { data: { skipped: 'nothing' } }
    // A real step queues its files; here a round's outcome lists them.
    const files = (outcome.data as { queued?: Queued[] } | undefined)?.queued ?? []
    if (!args.p_dry_run) queue.push(...files)
    return { data: outcome.data ?? null, error: outcome.error ?? null }
  })
  const removed: string[][] = []
  const attempts: Array<{ id: number; attempts: number }> = []
  const service = {
    rpc,
    storage: {
      from: (bucket: string) => ({
        remove: vi.fn(async (paths: string[]) => {
          if (bucket === opts.failBucket) return { data: null, error: { message: 'storage down' } }
          removed.push(paths)
          return { data: paths.map((name) => ({ name })), error: null }
        }),
      }),
    },
    from: (table: string) => {
      expect(table).toBe('style_round_file_removals')
      return {
        select: () => ({ order: () => ({ order: () => ({ limit: async () => ({ data: [...queue].sort((a, b) => a.attempts - b.attempts || a.id - b.id), error: null }) }) }) }),
        delete: () => ({ in: async (_column: string, ids: number[]) => { queue = queue.filter((row) => !ids.includes(row.id)); return { error: null } } }),
        update: (patch: { attempts: number }) => ({ eq: async (_column: string, id: number) => { attempts.push({ id, attempts: patch.attempts }); return { error: null } } }),
      }
    },
  }
  return { service, rpc, removed, attempts, queue: () => queue }
}

const NOW = new Date('2026-12-30T05:43:00Z')

describe('cleanUpUnsavedStyleLetters (ENG-2419)', () => {
  it('cleans each quiet round with the removed note, sums it, and deletes the queued files', async () => {
    const fake = fakeService({
      rounds: ['r1', 'r2', 'r3'],
      outcomes: {
        r1: { data: { letters: ['A', 'C'], versions: 3, pictures: 8, files: 9, queued: [{ id: 1, bucket: 'brand-kit-assets', path: 'w/k/style-sets/r1/A/v1/0.png', attempts: 0 }] } },
        r2: { data: { skipped: 'active' } },
        r3: { data: { letters: ['B'], versions: 1, pictures: 0, files: 2, queued: [{ id: 2, bucket: 'ai_videos', path: 'style-sets/w/r3/B/v1/tall.mp4', attempts: 0 }] } },
      },
    })
    const result = await cleanUpUnsavedStyleLetters(fake.service as never, { now: NOW })
    expect(fake.rpc).toHaveBeenCalledWith('style_rounds_to_clean', { p_cutoff: '2026-11-30T05:43:00.000Z', p_limit: 25 })
    expect(fake.rpc).toHaveBeenCalledWith('clean_up_style_round', {
      p_generation_id: 'r1', p_cutoff: '2026-11-30T05:43:00.000Z', p_note: UNSAVED_LETTER_REMOVED, p_dry_run: false,
    })
    expect(result).toMatchObject({ dryRun: false, rounds: 2, letters: 3, versions: 4, pictures: 8, files: 11, skipped: 1, filesRemoved: 2, errors: [] })
    expect(fake.removed.flat()).toEqual(['w/k/style-sets/r1/A/v1/0.png', 'style-sets/w/r3/B/v1/tall.mp4'])
    expect(fake.queue()).toEqual([])
  })

  it('a dry run passes the flag to every step and deletes no file, not even ones already queued', async () => {
    const fake = fakeService({
      rounds: ['r1'],
      outcomes: { r1: { data: { letters: ['A'], versions: 1, pictures: 4, files: 4, dry_run: true } } },
      queue: [{ id: 7, bucket: 'brand-kit-assets', path: 'w/k/style-sets/old/A/v1/0.png', attempts: 0 }],
    })
    const result = await cleanUpUnsavedStyleLetters(fake.service as never, { now: NOW, dryRun: true })
    expect(fake.rpc).toHaveBeenCalledWith('clean_up_style_round', expect.objectContaining({ p_dry_run: true }))
    expect(result).toMatchObject({ dryRun: true, rounds: 1, pictures: 4, files: 4, filesRemoved: 0 })
    expect(fake.removed).toEqual([])
    expect(fake.queue()).toHaveLength(1)
  })

  it('a round whose step fails is reported and the others still go; a failed file delete keeps its row', async () => {
    const fake = fakeService({
      rounds: ['bad', 'good'],
      outcomes: {
        bad: { error: { message: 'canceling statement due to lock timeout' } },
        good: { data: { letters: ['A'], versions: 1, pictures: 1, files: 1 } },
      },
      queue: [{ id: 3, bucket: 'ai_videos', path: 'style-sets/w/r/A/v1/wide.mp4', attempts: 2 }],
      failBucket: 'ai_videos',
    })
    const result = await cleanUpUnsavedStyleLetters(fake.service as never, { now: NOW })
    expect(result.rounds).toBe(1)
    expect(result.errors.some((line) => line.startsWith('bad: canceling statement'))).toBe(true)
    expect(result.errors.some((line) => line.includes('storage down'))).toBe(true)
    expect(fake.queue()).toHaveLength(1)
    // Tried once a run, not again in the run's second pass.
    expect(fake.attempts).toEqual([{ id: 3, attempts: 3 }])
  })
})
