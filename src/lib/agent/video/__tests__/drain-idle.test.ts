import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/content/agent-media-kinds'
import { hasAgentVideoDrainWork } from '../drain-idle'

type Op = { columns: string; filters: Record<string, unknown> }

function makeClient(opts: { rows?: Array<{ id: string }>; error?: { message: string } | null }) {
  const ops: Op[] = []
  const client = {
    from: () => {
      const filters: Record<string, unknown> = {}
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
      b.like = (col: string, val: unknown) => {
        filters[`like:${col}`] = val
        return b
      }
      b.not = (col: string, op: string, val: unknown) => {
        filters[`not:${col}`] = [op, val]
        return b
      }
      b.limit = (n: number) => {
        filters.limit = n
        ops.push({ columns, filters: { ...filters } })
        return Promise.resolve({ data: opts.rows ?? [], error: opts.error ?? null })
      }
      return b
    },
  }
  return { client: client as unknown as SupabaseClient, ops }
}

describe('hasAgentVideoDrainWork (ENG-624)', () => {
  it('is false after three id:1 probes when nothing is drainable', async () => {
    const { client, ops } = makeClient({ rows: [] })
    expect(await hasAgentVideoDrainWork(client)).toBe(false)
    expect(ops).toHaveLength(3)
    expect(ops.every((op) => op.columns === 'id' && op.filters.limit === 1)).toBe(true)
    expect(ops[0].filters).toMatchObject({
      video_status: 'stitching',
      'content->>kind': AGENT_VIDEO_STORYBOARD_KIND,
    })
    expect(ops[1].filters).toMatchObject({
      video_status: 'failed',
      'like:video_stage': 'stitch failed:%',
    })
    expect(ops[2].filters).toMatchObject({
      'in:video_status': ['storyboarding', 'rendering'],
      review_status: 'approved',
    })
  })

  it('fails open toward work when a probe errors', async () => {
    const { client } = makeClient({ error: { message: 'timeout' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await hasAgentVideoDrainWork(client)).toBe(true)
    spy.mockRestore()
  })
})
