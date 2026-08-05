import { describe, expect, it, vi } from 'vitest'

import { recordCarouselRenderEvent } from '@/lib/content/carousel-render-events'
import type { AgentTaskEventStoreClient } from '@/lib/agent/durable/task-event-store'

const taskId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const contentOutputId = '33333333-3333-4333-8333-333333333333'

function eventClient(taskMatch: { task_id: string } | null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data: taskMatch, error: null })
  const lookup = {
    select: vi.fn(), eq: vi.fn(), contains: vi.fn(), order: vi.fn(), limit: vi.fn(), maybeSingle,
  }
  lookup.select.mockReturnValue(lookup)
  lookup.eq.mockReturnValue(lookup)
  lookup.contains.mockReturnValue(lookup)
  lookup.order.mockReturnValue(lookup)
  lookup.limit.mockReturnValue(lookup)

  const single = vi.fn().mockResolvedValue({ data: { id: 'event-1' }, error: null })
  const inserted = { select: vi.fn().mockReturnValue({ single }) }
  const insert = vi.fn().mockReturnValue(inserted)
  const from = vi.fn().mockReturnValue({ ...lookup, insert })

  return { client: { from } as unknown as AgentTaskEventStoreClient, from, insert }
}

describe('recordCarouselRenderEvent', () => {
  it('appends a fresh event to the task already linked to the content output', async () => {
    const { client, insert } = eventClient({ task_id: taskId })

    const result = await recordCarouselRenderEvent({
      client,
      workspaceId,
      runId: 'run-1',
      contentOutputId,
      origin: 'retry_slide',
      generatedAt: '2026-08-04T08:00:00.000Z',
      qa: {
        status: 'needs_review', renderedCount: 1, expectedCount: 2,
        reasonCodes: ['copy_rewrite_failed'], safeSummary: 'Rendered 1/2 slides.',
      },
    })

    expect(result).toEqual({ appended: true, taskId })
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      task_id: taskId,
      event_type: 'carousel_render_completed',
      event_key: `manual-carousel-render:${contentOutputId}:retry_slide:2026-08-04T08:00:00.000Z`,
      metadata: expect.objectContaining({
        stage: 'manual-carousel-render',
        actionType: 'retry_slide',
        qaStatus: 'needs_review',
        renderedCount: 1,
        expectedCount: 2,
      }),
    }))
  })

  it('does not invent a task association when no prior event links the output', async () => {
    const { client, insert } = eventClient(null)

    const result = await recordCarouselRenderEvent({
      client,
      workspaceId,
      runId: 'run-1',
      contentOutputId,
      origin: 'render_all',
      generatedAt: '2026-08-04T08:00:00.000Z',
      qa: {
        status: 'pass', renderedCount: 2, expectedCount: 2,
        reasonCodes: [], safeSummary: 'Rendered 2/2 slides.',
      },
    })

    expect(result).toEqual({ appended: false, reason: 'task_not_linked' })
    expect(insert).not.toHaveBeenCalled()
  })
})
