/**
 * ENG-1781 #3 — a video whose completion was cut off goes back to the poll crons.
 *
 * A row claimed `downloading` more than 5 minutes ago by BytePlus, Kling, DashScope or fal is handed
 * back to `processing`. Fresh claims, finished rows, Google and Higgsfield rows (their own recovery
 * covers them) and rows without a task id stay as they are. The idle probe sees the same rows, so
 * the queue cron does not skip itself while one is stuck.
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { recoverStuckDownloadingJobs } from '@/lib/ai/recover-stuck-downloading'
import { hasStuckDownloadingJobs } from '@/lib/ai/video-generation-idle'

type Row = Record<string, unknown> & { id: string }

const NOW = Date.parse('2026-10-29T12:00:00Z')
const MINUTE = 60 * 1000
const ago = (ms: number) => new Date(NOW - ms).toISOString()

function row(over: Partial<Row> & { id: string }): Row {
  return {
    provider: 'byteplus',
    status: 'downloading',
    external_task_id: `task-${over.id}`,
    updated_at: ago(10 * MINUTE),
    ...over,
  }
}

function makeClient(table: Row[]): SupabaseClient {
  return {
    from() {
      const filters: Array<(r: Row) => boolean> = []
      let patch: Record<string, unknown> | null = null
      let limit = Infinity
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      b.select = () => b
      b.update = (next: Record<string, unknown>) => { patch = next; return b }
      b.eq = (col: string, val: unknown) => { filters.push(r => r[col] === val); return b }
      b.in = (col: string, vals: unknown[]) => { filters.push(r => vals.includes(r[col])); return b }
      b.not = (col: string, _op: 'is', val: null) => { filters.push(r => (r[col] ?? null) !== val); return b }
      b.lt = (col: string, val: string) => { filters.push(r => (r[col] as string) < val); return b }
      b.limit = (n: number) => { limit = n; return b }
      b.then = (resolve: (value: { data: Row[]; error: null }) => unknown) => {
        const rows = table.filter(r => filters.every(test => test(r))).slice(0, limit)
        if (patch) for (const r of rows) Object.assign(r, patch)
        return resolve({ data: rows.map(r => ({ ...r })), error: null })
      }
      return b
    },
  } as unknown as SupabaseClient
}

describe('recoverStuckDownloadingJobs', () => {
  it('hands stale claims from every polled provider back to processing', async () => {
    const table = ['byteplus', 'kling', 'dashscope', 'fal'].map(provider => row({ id: provider, provider }))

    const result = await recoverStuckDownloadingJobs(makeClient(table), NOW)

    expect(result.recovered).toBe(4)
    expect(table.map(r => r.status)).toEqual(['processing', 'processing', 'processing', 'processing'])
  })

  it('leaves fresh claims, finished rows, rows with no task id, and Google/Higgsfield rows alone', async () => {
    const table = [
      row({ id: 'fresh', updated_at: ago(2 * MINUTE) }),
      row({ id: 'done', status: 'completed' }),
      row({ id: 'no-task', external_task_id: null }),
      row({ id: 'google', provider: 'google' }),
      row({ id: 'higgsfield', provider: 'higgsfield' }),
    ]

    const result = await recoverStuckDownloadingJobs(makeClient(table), NOW)

    expect(result.recovered).toBe(0)
    expect(table.map(r => r.status)).toEqual(['downloading', 'completed', 'downloading', 'downloading', 'downloading'])
  })
})

describe('hasStuckDownloadingJobs', () => {
  it('is true only when a stale claim exists, so a lone stuck row keeps the queue cron awake', async () => {
    expect(await hasStuckDownloadingJobs(makeClient([row({ id: 'stuck' })]), NOW)).toBe(true)
    expect(await hasStuckDownloadingJobs(makeClient([row({ id: 'fresh', updated_at: ago(MINUTE) })]), NOW)).toBe(false)
    expect(await hasStuckDownloadingJobs(makeClient([row({ id: 'g', provider: 'google' })]), NOW)).toBe(false)
  })
})
