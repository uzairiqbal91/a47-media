import {
  createTaskEventStore,
  type AgentTaskEventStoreClient,
} from '@/lib/agent/durable/task-event-store'
import type { CarouselQaSummary } from '@/lib/content/carousel-qa-snapshot'

export type CarouselRenderEventOrigin = 'render_all' | 'retry_slide'

type RecordCarouselRenderEventInput = Readonly<{
  client: AgentTaskEventStoreClient
  workspaceId: string
  runId: string
  contentOutputId: string
  origin: CarouselRenderEventOrigin
  generatedAt: string
  qa: CarouselQaSummary
}>

type RecordCarouselRenderEventResult =
  | { appended: true; taskId: string }
  | { appended: false; reason: 'task_not_linked' | 'lookup_failed' | 'append_failed' }

/**
 * Add a new operator-triggered render result to the exact Mission Control task already linked to
 * this content output. The existing durable event is the authority; conversation proximity is not
 * sufficient because one conversation may produce several content outputs.
 */
export async function recordCarouselRenderEvent(
  input: RecordCarouselRenderEventInput,
): Promise<RecordCarouselRenderEventResult> {
  const linked = await input.client
    .from('agent_task_events')
    .select('task_id')
    .eq('workspace_id', input.workspaceId)
    .eq('event_type', 'carousel_render_completed')
    .contains('metadata', { contentOutputId: input.contentOutputId })
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (linked.error) {
    console.error('[carousel-render-events] task lookup failed:', linked.error)
    return { appended: false, reason: 'lookup_failed' }
  }
  const taskId = typeof linked.data?.task_id === 'string' ? linked.data.task_id : null
  if (!taskId) return { appended: false, reason: 'task_not_linked' }

  try {
    await createTaskEventStore(input.client).appendTaskEvent({
      taskId,
      workspaceId: input.workspaceId,
      eventKey: `manual-carousel-render:${input.contentOutputId}:${input.origin}:${input.generatedAt}`,
      eventType: 'carousel_render_completed',
      metadata: {
        taskId,
        toolName: 'render-carousel',
        actionType: input.origin,
        stage: 'manual-carousel-render',
        status: input.qa.status,
        outcome: input.qa.status === 'failed' ? 'failed' : 'succeeded',
        success: input.qa.status !== 'failed',
        runId: input.runId,
        contentOutputId: input.contentOutputId,
        renderedCount: input.qa.renderedCount,
        expectedCount: input.qa.expectedCount,
        qaStatus: input.qa.status,
        reasonCodes: input.qa.reasonCodes,
        safeSummary: input.qa.safeSummary,
      },
    })
    return { appended: true, taskId }
  } catch (error) {
    console.error('[carousel-render-events] event append failed:', error)
    return { appended: false, reason: 'append_failed' }
  }
}
