/**
 * ENG-536 — the observer for a submission whose provider response was lost.
 *
 * ─── What was wrong, and why a test could not have caught it before ───
 *
 * `submitPublish` correctly refuses to call an indeterminate submission "failed". But nothing on
 * the server ever looked at the rows it leaves behind: the poll cron filters
 * `.not('external_id','is',null)` and a lost response is exactly the case with no provider id, and
 * `cleanupStalePosts` ran from a BROWSER `useEffect`, held no Post for Me key, and flipped every
 * `uploading` row older than 30 minutes to `failed` on a stopwatch. A `failed` row is one
 * `try_claim_post_upload` away from being re-claimed, so that flip re-armed a second `createPost`
 * for a post that may already have been live.
 *
 * The three tests below are the three answers the provider can give, and they are asymmetric on
 * purpose: ADOPTING is cheap and reversible, FAILING is neither. A row is only ever failed on a
 * provider answer, never on our silence.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/social/postforme-client', async (io) => ({
  ...(await io<typeof import('@/lib/social/postforme-client')>()),
  findPostsByExternalId: vi.fn(),
}))
vi.mock('@/lib/compliance/publish-state', () => ({
  rollupFromPosts: vi.fn(async () => ({ applied: false })),
  beginPublishing: vi.fn(),
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: vi.fn(async () => ({ outcome: 'inserted', alertId: 'a1', context: {} })),
}))

import { findPostsByExternalId } from '@/lib/social/postforme-client'
import { rollupFromPosts } from '@/lib/compliance/publish-state'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import {
  reconcileLostSubmissions,
  LOST_SUBMISSION_GIVE_UP_AFTER_MS,
} from '@/lib/social/reconcile-lost-submissions'

const NOW = Date.parse('2026-09-06T10:00:00.000Z')
const OUTPUT_ID = 'co-lost-1'
const PLATFORMS = ['instagram', 'x'] as const

/** A row claimed `updated_at` ago, with no provider post id — the lost-response shape. */
function lostRow(ageMs: number) {
  return {
    content_output_id: OUTPUT_ID,
    publisher_id: 'pub-1',
    platform: 'instagram',
    updated_at: new Date(NOW - ageMs).toISOString(),
  }
}

function makeClient(rows: ReturnType<typeof lostRow>[]) {
  const updates: Array<{ table: string; payload: Record<string, unknown> }> = []
  const inserts: Array<{ table: string; payload: unknown }> = []
  const filters: Record<string, Array<[string, unknown]>> = {}

  const client = {
    from(table: string) {
      filters[table] ??= []
      const builder: Record<string, unknown> = {}
      const chain = (column: string, value: unknown) => {
        filters[table].push([column, value])
        return builder
      }
      builder.select = () => builder
      builder.update = (payload: Record<string, unknown>) => {
        updates.push({ table, payload })
        return builder
      }
      builder.insert = (payload: unknown) => {
        inserts.push({ table, payload })
        return builder
      }
      builder.eq = chain
      builder.is = chain
      builder.in = chain
      builder.lt = chain
      builder.gte = chain
      builder.order = () => builder
      builder.limit = async () => ({ data: table === 'content_output_posts' ? rows : [], error: null })
      builder.then = (resolve: (value: { data: null; error: null }) => unknown) =>
        Promise.resolve(resolve({ data: null, error: null }))
      return builder
    },
  }
  return { client, updates, inserts, filters }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('reconcileLostSubmissions', () => {
  it('FOUND LATE — adopts the provider post id and lets ordinary settlement run', async () => {
    // The provider accepted the post; our response was simply lost. Adopting the id makes the row
    // indistinguishable from a healthy submission, and the webhook / poll cron settle it from there.
    vi.mocked(findPostsByExternalId).mockResolvedValue([
      { id: 'pfm-late-1', caption: '', status: 'processing', social_accounts: [], external_id: OUTPUT_ID },
    ] as never)
    const { client, updates, filters } = makeClient([lostRow(5 * 60 * 1000)])

    const summary = await reconcileLostSubmissions(client as never, PLATFORMS, NOW)

    expect(summary).toMatchObject({ scanned: 1, adopted: 1, confirmedAbsent: 0 })
    expect(findPostsByExternalId).toHaveBeenCalledWith(OUTPUT_ID)
    const adopt = updates.find((u) => u.table === 'content_output_posts')
    expect(adopt?.payload).toMatchObject({
      external_id: 'pfm-late-1',
      payload: { postforme_post_id: 'pfm-late-1' },
    })
    // Never marked failed, and never notified as a failure.
    expect(adopt?.payload.status).toBeUndefined()
    // The write is scoped to the row AS READ: a webhook that settled it first must not be
    // overwritten, and a re-claim that already took a NEW id must not be pointed back at this one.
    expect(filters['content_output_posts']).toContainEqual(['status', 'uploading'])
    expect(filters['content_output_posts']).toContainEqual(['external_id', null])
  })

  it('CONFIRMED ABSENT past the deadline — fails ONCE, notifies, and rolls up the regulated state', async () => {
    // The provider ANSWERED and has no such post. Only now is `failed` a fact rather than a guess.
    vi.mocked(findPostsByExternalId).mockResolvedValue([] as never)
    const { client, updates, inserts } = makeClient([
      lostRow(LOST_SUBMISSION_GIVE_UP_AFTER_MS + 60_000),
    ])

    const summary = await reconcileLostSubmissions(client as never, PLATFORMS, NOW)

    expect(summary).toMatchObject({ scanned: 1, confirmedAbsent: 1, adopted: 0, escalated: 0 })
    const failWrite = updates.find(
      (u) => u.table === 'content_output_posts' && u.payload.status === 'failed',
    )
    expect(failWrite, 'the denied row was never marked failed').toBeDefined()
    // The publisher is told, and told it is safe to publish again — which is only true BECAUSE the
    // provider denied the post. This is the sentence the old blind stopwatch had no right to send.
    expect(inserts.some((i) => i.table === 'notifications')).toBe(true)
    expect(rollupFromPosts).toHaveBeenCalledWith(client, OUTPUT_ID, null)
    // It never re-submits. Re-publishing is a fresh human decision, not something this observer takes.
    expect(findPostsByExternalId).toHaveBeenCalledTimes(1)
  })

  it('CONFIRMED ABSENT but young — leaves the row alone rather than guessing', async () => {
    // Post for Me may simply not have indexed it yet. A verdict here is the same stopwatch defect
    // in a new costume.
    vi.mocked(findPostsByExternalId).mockResolvedValue([] as never)
    const { client, updates } = makeClient([lostRow(5 * 60 * 1000)])

    const summary = await reconcileLostSubmissions(client as never, PLATFORMS, NOW)

    expect(summary).toMatchObject({ scanned: 1, stillUnknown: 1, confirmedAbsent: 0 })
    expect(updates).toEqual([])
    expect(reportOpsAlert).not.toHaveBeenCalled()
  })

  it('STILL UNKNOWN past the deadline — escalates and leaves the row uploading', async () => {
    // We could not ASK. A provider outage must never become a verdict on a client's post, so the
    // row stays `uploading` and a person is told there is a piece whose fate nobody knows.
    vi.mocked(findPostsByExternalId).mockRejectedValue(new Error('Post for Me API error: HTTP 503'))
    const { client, updates } = makeClient([lostRow(LOST_SUBMISSION_GIVE_UP_AFTER_MS + 60_000)])

    const summary = await reconcileLostSubmissions(client as never, PLATFORMS, NOW)

    expect(summary).toMatchObject({ scanned: 1, lookupErrors: 1, escalated: 1, confirmedAbsent: 0 })
    expect(updates).toEqual([])
    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
    const alert = vi.mocked(reportOpsAlert).mock.calls[0][1]
    expect(alert.kind).toBe('social_submission_unknown')
    expect(alert.dedupeKey).toBe(`${OUTPUT_ID}:instagram`)
    // The operator instruction is the load-bearing part: the danger is a human "fixing" it by
    // publishing again on top of a post that may already be live.
    expect(alert.message).toMatch(/do NOT re-publish/i)
  })

  it('a provider outage inside the deadline is silent — no alert, no verdict', async () => {
    vi.mocked(findPostsByExternalId).mockRejectedValue(new Error('boom'))
    const { client, updates } = makeClient([lostRow(5 * 60 * 1000)])

    const summary = await reconcileLostSubmissions(client as never, PLATFORMS, NOW)

    expect(summary).toMatchObject({ lookupErrors: 1, escalated: 0 })
    expect(updates).toEqual([])
  })
})

describe('the browser-side stopwatch is gone', () => {
  it('cleanupStalePosts no longer exists anywhere', async () => {
    // It flipped `uploading` rows to `failed` without asking Post for Me, which re-armed
    // `try_claim_post_upload` for a second live post. The specifier is held in a VARIABLE so a
    // missing file fails this assertion rather than the whole file's transform, and the control
    // proves the probe can resolve a module that does exist.
    const control = '@/lib/social/reconcile-lost-submissions'
    await expect(import(control)).resolves.toBeDefined()

    const specifier = '@/lib/social/cleanup-stale-posts'
    await expect(import(specifier)).rejects.toThrow()
  })

  it('no module in src/ still calls it', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) return walk(full)
        return /\.tsx?$/.test(e.name) ? [full] : []
      })

    const offenders = walk(path.join(process.cwd(), 'src')).filter((file) => {
      const src = fs.readFileSync(file, 'utf8')
      // The CALL, not the word: both surviving mentions are prose explaining why it is gone.
      return /cleanupStalePosts\s*\(/.test(src)
    })
    expect(offenders).toEqual([])
  })
})
