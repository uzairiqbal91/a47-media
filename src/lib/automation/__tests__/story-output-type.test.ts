import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('@/lib/automation/authorize-automation', () => ({ authorizeAutomationById: vi.fn() }))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanGenerate: vi.fn(async () => null) }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn(async () => ({})) }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async () => ({ ok: true, workspaceId: '22222222-2222-4222-8222-222222222222' })),
  workspaceActorErrorResponse: vi.fn(),
}))

import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import {
  automationSummary,
  createAutomation,
  prepareAutomationRun,
  setAutomationStatus,
  updateAutomation,
} from '@/lib/automation/manage'
import {
  makesLabel,
  outputFromBody,
  quoteStoryAutomation,
  readAutomationOutput,
  resultUrlFor,
  storyVideoStartOptions,
} from '@/lib/automation/output-type'
import { prepareMcpVideoQuote } from '@/lib/mcp/video-quote'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const USER = '11111111-1111-4111-8111-111111111111'
const AUTO = '99999999-9999-4999-8999-999999999999'
const WS = '22222222-2222-4222-8222-222222222222'

function memory(row: Record<string, unknown> | null) {
  const inserts: unknown[] = []
  const updates: unknown[] = []
  const client = {
    from: () => ({
      select: (_cols?: unknown, opts?: { head?: boolean }) => {
        if (opts?.head) return { eq: async () => ({ count: 0, error: null }) }
        return {
          eq: () => ({
            single: async () => ({ data: row, error: row ? null : { message: 'missing' } }),
          }),
        }
      },
      insert: (payload: unknown) => {
        inserts.push(payload)
        return {
          select: () => ({
            single: async () => ({
              data: { id: AUTO, client_workspace_id: WS, ...(payload as object) },
              error: null,
            }),
          }),
        }
      },
      update: (payload: unknown) => {
        updates.push(payload)
        return {
          eq: () => ({
            select: () => ({
              single: async () => ({
                data: { id: AUTO, client_workspace_id: WS, ...(row ?? {}), ...(payload as object) },
                error: null,
              }),
            }),
          }),
        }
      },
    }),
  }
  return { client, inserts, updates }
}

function create(client: unknown, body: Record<string, unknown>) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({ ok: true, workspaceId: WS, client } as never)
  return createAutomation({ userId: USER, body })
}

function authorize(client: unknown) {
  vi.mocked(authorizeAutomationById).mockResolvedValue({
    ok: true,
    client,
    ownerUserId: USER,
    workspaceId: WS,
    via: 'staff',
  } as never)
}

beforeEach(() => vi.clearAllMocks())

describe('story output type (ENG-2397)', () => {
  it('reads a story row as story, not post', () => {
    expect(readAutomationOutput({
      output_type: 'story',
      ad_template: null,
      ad_style: null,
      ad_duration_sec: 15,
      confirmed_run_cents: 450,
      selection_criteria: { instruction: 'Reed and Mara explore', variety: true },
    })).toMatchObject({
      type: 'story',
      durationSec: 15,
      confirmedRunCents: 450,
      instruction: 'Reed and Mara explore',
    })
    expect(makesLabel({ type: 'story', template: null, style: null, durationSec: 15, confirmedRunCents: null, lastResultId: null }))
      .toBe('Makes a story video')
    expect(automationSummary({
      id: AUTO,
      name: 'Daily story series',
      status: 'active',
      output_type: 'story',
      client_workspace_id: WS,
      schedule_type: 'daily',
      schedule_time: '09:00:00',
      timezone: 'UTC',
      confirmed_run_cents: 858,
      selection_criteria: { instruction: 'Daily character adventures', variety: true },
    })).toMatchObject({
      output_type: 'story',
      makes: 'Makes a story video',
      confirmed_run_cents: 858,
    })
  })

  it('parses story from a create body and quotes via startVideo pricing', () => {
    const parsed = outputFromBody({ output_type: 'story', duration_sec: 15, instruction: 'Daily adventures' })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.output.type).toBe('story')
    if (parsed.output.type !== 'story') throw new Error('expected story')
    const quote = quoteStoryAutomation(parsed.output)
    expect(quote.ok).toBe(true)
    if (quote.ok) expect(quote.line).toMatch(/story video uses \$/)
  })

  it('ENG-2420: story quote equals prepareMcpVideoQuote for the same startVideo params', () => {
    const durationSec = 15
    const quote = quoteStoryAutomation({ durationSec })
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    const options = storyVideoStartOptions(durationSec)
    const direct = prepareMcpVideoQuote({ prompt: 'Story video', ...options }, {})
    expect(direct.ok).toBe(true)
    if (!direct.ok) return
    expect(quote.usageCents).toBe(direct.usageCents)
    // Seedance 2.5, 15s, 720p, audio on, no reference-video tier.
    expect(quote.usageCents).toBe(858)
    expect(quote.usageDollars).toBe('$8.58')
    expect(options).toMatchObject({
      model: 'seedance-2-5',
      duration: 15,
      ratio: '9:16',
      resolution: '720p',
      generateAudio: true,
    })
  })

  it('saves nothing until confirm_spend is true for a story create', async () => {
    const { client, inserts } = memory(null)
    const held = await create(client, {
      name: 'Tiny Crew daily',
      instruction: 'Reed and Mara explore magical places',
      schedule_type: 'daily',
      schedule_time: '09:00:00',
      client_workspace_id: WS,
      output_type: 'story',
      duration_sec: 15,
    })
    expect(held.status).toBe(200)
    await expect(held.json()).resolves.toMatchObject({ needs_confirm: true })
    expect(inserts).toHaveLength(0)

    const saved = await create(client, {
      name: 'Tiny Crew daily',
      instruction: 'Reed and Mara explore magical places',
      schedule_type: 'daily',
      schedule_time: '09:00:00',
      client_workspace_id: WS,
      output_type: 'story',
      duration_sec: 15,
      confirm_spend: true,
    })
    expect(saved.status).toBe(200)
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({
      output_type: 'story',
      ad_product_url: null,
      selection_criteria: expect.objectContaining({ variety: true }),
      confirmed_run_cents: expect.any(Number),
    })
  })

  it('requires confirm_spend before activating a story automation', async () => {
    const paused = {
      status: 'paused',
      selection_criteria: { instruction: 'Reed and Mara explore', variety: true },
      format_spec_id: null,
      lens_id: null,
      lenses: null,
      client_workspaces: { archived_at: null },
      output_type: 'story',
      ad_product_url: null,
      ad_template: null,
      ad_style: null,
      ad_duration_sec: 15,
      confirmed_run_cents: null,
    }
    const { client, updates } = memory(paused)
    authorize(client)

    const held = await setAutomationStatus({
      userId: USER,
      automationId: AUTO,
      workspaceId: WS,
      status: 'active',
    })
    expect(held.status).toBe(200)
    await expect(held.json()).resolves.toMatchObject({ needs_confirm: true })
    expect(updates).toHaveLength(0)

    const on = await setAutomationStatus({
      userId: USER,
      automationId: AUTO,
      workspaceId: WS,
      status: 'active',
      confirmSpend: true,
    })
    expect(on.status).toBe(200)
    expect(updates[0]).toMatchObject({ status: 'active', confirmed_run_cents: expect.any(Number) })
  })

  it('requires confirm_spend on Run now for a story automation (no product URL)', async () => {
    const row = {
      name: 'Tiny Crew daily',
      selection_criteria: { instruction: 'Reed and Mara explore', variety: true },
      output_type: 'story',
      ad_product_url: null,
      ad_template: null,
      ad_style: null,
      ad_duration_sec: 15,
      confirmed_run_cents: 450,
    }
    const { client } = memory(row)
    authorize(client)
    const held = await prepareAutomationRun({
      userId: USER,
      automationId: AUTO,
      workspaceId: WS,
    })
    expect(held.ok).toBe(false)
    if (held.ok) return
    expect(held.response.status).toBe(200)
    await expect(held.response.json()).resolves.toMatchObject({ needs_confirm: true })
  })

  it('leaves a post automation unchanged when story fields are absent', async () => {
    const saved = {
      selection_criteria: { instruction: 'Write a daily note.' },
      output_type: 'post',
      ad_product_url: null,
      ad_template: null,
      ad_style: null,
      ad_duration_sec: null,
      confirmed_run_cents: null,
      status: 'active',
    }
    const { client, updates } = memory(saved)
    authorize(client)
    const renamed = await updateAutomation({
      userId: USER,
      userClient: client as never,
      automationId: AUTO,
      workspaceId: WS,
      body: { name: 'Morning note' },
    })
    expect(renamed.status).toBe(200)
    expect(updates[0]).toMatchObject({ name: 'Morning note' })
    expect(updates[0]).not.toHaveProperty('output_type')
    expect(updates[0]).not.toHaveProperty('confirmed_run_cents')
  })

  it('returns a library result URL for a story with last_result_id', () => {
    const url = resultUrlFor(WS, {
      type: 'story',
      template: null,
      style: null,
      durationSec: 15,
      confirmedRunCents: 450,
      lastResultId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    }, null)
    expect(url).toContain('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  })
})
