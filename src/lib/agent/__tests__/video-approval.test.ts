/**
 * ENG-1181 — a finished video is approved by a person, never by the agent: `review_content` refuses
 * to approve a clip reel (morning or chat) on every turn and writes nothing; a reject stays allowed;
 * other pieces are untouched.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({ resolveWorkspaceActor: vi.fn() }))
vi.mock('@/lib/agent/durable/task-event-store', () => ({ appendTaskEvent: vi.fn(async () => ({})) }))

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { agentVideoApprovalRefusal } from '@/lib/agent/video-approval'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const USER = 'user-1'
const WS = 'ws-1'
const OUTPUT = 'co-1'

function harness(content: unknown) {
  const updates: Array<Record<string, unknown>> = []
  const scoped = {
    from(table: string) {
      const builder: Record<string, unknown> = {}
      const chain = () => builder
      builder.select = chain
      builder.eq = chain
      builder.single = async () => ({
        data: table === 'content_outputs'
          ? { id: OUTPUT, review_status: 'pending_review', client_workspace_id: WS, content, hero_image: null, content_class: 'creative' }
          : null,
        error: null,
      })
      builder.update = (payload: Record<string, unknown>) => {
        updates.push(payload)
        return { eq: async () => ({ error: null }) }
      }
      return builder
    },
  }
  const service = {
    from() {
      const builder: Record<string, unknown> = {}
      const chain = () => builder
      builder.select = chain
      builder.eq = chain
      builder.single = async () => ({ data: { agent_config: {} }, error: null })
      builder.maybeSingle = async () => ({ data: { trigger_type: 'chat', execution_profile: 'workspace' }, error: null })
      return builder
    },
  }
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    actorUserId: USER,
    via: 'owner',
    workspace: { id: WS, created_by: USER, onboarding_status: 'onboarded' },
    client: scoped,
  } as never)
  return { service: service as unknown as SupabaseClient, updates }
}

const REEL = { kind: 'clip_reel', modality: 'video', headline: 'Rain floods a car park', footage: { source_post_url: 'https://www.instagram.com/reel/x/' } }

describe('review_content — the agent never approves a video', () => {
  it('a clip reel is refused on every turn, attended chat included; nothing is written', async () => {
    const { service, updates } = harness(REEL)
    const result = await executeAgentTool('review_content', { content_output_id: OUTPUT, action: 'approve' }, WS, USER, service, null, { agentTaskId: 'task-1' })
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/only a person may approve one after watching it/)
    expect(updates).toHaveLength(0)
  })

  it('a reject is allowed, and a piece that is not a video is untouched', async () => {
    const reject = harness(REEL)
    expect((await executeAgentTool('review_content', { content_output_id: OUTPUT, action: 'reject', reason: 'wrong clip' }, WS, USER, reject.service, null, { agentTaskId: 'task-1' })).success).toBe(true)
    const carousel = harness({ kind: 'carousel' })
    expect((await executeAgentTool('review_content', { content_output_id: OUTPUT, action: 'approve' }, WS, USER, carousel.service, null, { agentTaskId: 'task-1' })).success).toBe(true)
  })

  it('the rule itself: only a clip reel', () => {
    expect(agentVideoApprovalRefusal(REEL)).toMatch(/Not approved/)
    // ENG-1178 — a photo slideshow is a finished video too.
    expect(agentVideoApprovalRefusal({ kind: 'slideshow_reel' })).toMatch(/photo slideshow video, and only a person may approve one/)
    // ENG-1179 — a carousel whose first slide is a video is a finished video too.
    expect(agentVideoApprovalRefusal({ kind: 'video_carousel' })).toMatch(/first slide is a video, and only a person may approve one/)
    expect(agentVideoApprovalRefusal({ kind: 'carousel' })).toBeNull()
    expect(agentVideoApprovalRefusal('CAROUSEL_FORMAT')).toBeNull()
    expect(agentVideoApprovalRefusal(null)).toBeNull()
  })
})
