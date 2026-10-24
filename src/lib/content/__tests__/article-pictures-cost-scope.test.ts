// @vitest-environment node
/**
 * ENG-1627 — an article's pictures are painted in workflow steps, outside the piece's cost scope:
 * each step opens one from the piece's rows, so the cover's AI calls name its run, client, user and
 * agent task. A read that fails still paints.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { currentCostAttribution } from '@/lib/ai/cost-attribution-context'

const m = vi.hoisted(() => ({
  rows: {} as Record<string, unknown>,
  fail: false,
  seen: [] as unknown[],
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: async () => ({
    from: (table: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => {
        if (m.fail) throw new Error('read failed')
        return { data: m.rows[table] ?? null, error: null }
      } }) }),
    }),
  }),
}))
vi.mock('../article-pictures', () => ({
  claimArticlePictures: vi.fn(),
  paintArticleCover: vi.fn(async () => { m.seen.push(currentCostAttribution()); return { status: 'completed' } }),
  paintArticleBodyImages: vi.fn(async () => { m.seen.push(currentCostAttribution()); return { status: 'completed' } }),
}))

import { paintArticleBodyImagesStep, paintArticleCoverStep } from '../article-pictures-workflow-steps'

const JOB = { contentOutputId: 'co-1', claimToken: 't', bodyImages: true }

beforeEach(() => {
  m.fail = false
  m.seen = []
  m.rows = {
    content_outputs: { run_id: 'run-1', client_workspace_id: 'ws-1' },
    runs: { client_workspace_id: 'ws-1', publisher_id: 'user-1', metadata: { agent_task_id: 'task-1' } },
  }
})

describe('article pictures — the cost scope', () => {
  it('the cover and the body pictures are painted inside the piece\'s run, client, user and task', async () => {
    await paintArticleCoverStep(JOB)
    await paintArticleBodyImagesStep(JOB)
    expect(m.seen).toEqual([
      expect.objectContaining({ runId: 'run-1', workspaceId: 'ws-1', publisherId: 'user-1', taskId: 'task-1' }),
      expect.objectContaining({ runId: 'run-1', workspaceId: 'ws-1', publisherId: 'user-1', taskId: 'task-1' }),
    ])
  })

  it('a piece with no run still names its client', async () => {
    m.rows.content_outputs = { run_id: null, client_workspace_id: 'ws-1' }
    await paintArticleCoverStep(JOB)
    expect(m.seen[0]).toEqual(expect.objectContaining({ workspaceId: 'ws-1' }))
  })

  it('a read that fails still paints, unattributed', async () => {
    m.fail = true
    await expect(paintArticleCoverStep(JOB)).resolves.toEqual({ status: 'completed' })
    expect(m.seen).toHaveLength(1)
  })
})
