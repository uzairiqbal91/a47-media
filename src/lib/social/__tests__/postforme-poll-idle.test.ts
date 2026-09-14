import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { hasPostformePollWork } from '../postforme-poll-idle'

type Op = { table: string; columns: string; filters: Record<string, unknown> }

function makeClient(opts: { rows?: Array<{ content_output_id: string }>; error?: { message: string } | null }) {
  const ops: Op[] = []
  const client = {
    from: (table: string) => {
      const filters: Record<string, unknown> = { table }
      let columns = ''
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      b.select = (cols: string) => {
        columns = cols
        return b
      }
      b.eq = (col: string, val: unknown) => {
        filters[col] = val
        return b
      }
      b.in = (col: string, val: unknown) => {
        filters[`in:${col}`] = val
        return b
      }
      b.gte = (col: string, val: unknown) => {
        filters[`gte:${col}`] = val
        return b
      }
      b.not = (col: string, op: string, val: unknown) => {
        filters[`not:${col}`] = [op, val]
        return b
      }
      b.limit = (n: number) => {
        filters.limit = n
        ops.push({ table, columns, filters: { ...filters } })
        return Promise.resolve({ data: opts.rows ?? [], error: opts.error ?? null })
      }
      return b
    },
  }
  return { client: client as unknown as SupabaseClient, ops }
}

describe('hasPostformePollWork (ENG-624)', () => {
  it('is false when no uploading posts or publishing pieces exist', async () => {
    const { client, ops } = makeClient({ rows: [] })
    expect(await hasPostformePollWork(client, ['youtube', 'x'], Date.parse('2026-09-14T00:00:00.000Z'))).toBe(false)
    expect(ops).toHaveLength(2)
    expect(ops[0]).toMatchObject({
      table: 'content_output_posts',
      columns: 'content_output_id',
      filters: { status: 'uploading', limit: 1 },
    })
    expect(ops[1]).toMatchObject({
      table: 'compliance_pieces',
      filters: { status: 'publishing', limit: 1 },
    })
  })

  it('is true when an uploading post exists', async () => {
    const { client, ops } = makeClient({ rows: [{ content_output_id: 'out-1' }] })
    expect(await hasPostformePollWork(client, ['youtube'])).toBe(true)
    expect(ops).toHaveLength(1)
  })

  it('fails open toward work when a probe errors', async () => {
    const { client } = makeClient({ error: { message: 'timeout' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await hasPostformePollWork(client, ['youtube'])).toBe(true)
    spy.mockRestore()
  })
})
