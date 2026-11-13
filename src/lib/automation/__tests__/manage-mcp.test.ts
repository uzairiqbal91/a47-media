import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/automation/authorize-automation', () => ({ authorizeAutomationById: vi.fn() }))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanGenerate: vi.fn(async () => null) }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn(async () => ({})) }))

import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import {
  buildMcpCreateBody,
  DEFAULT_AUTOMATION_NAME,
  DEFAULT_SCHEDULE_TIME,
  DEFAULT_WEEKDAYS,
  resolveAutomationTimezone,
  setAutomationStatus,
} from '@/lib/automation/manage'

const USER = '11111111-1111-4111-8111-111111111111'
const AUTO = '99999999-9999-4999-8999-999999999999'
const WS = '22222222-2222-4222-8222-222222222222'

function statusClient(existing: Record<string, unknown>) {
  const updates: unknown[] = []
  const client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({ data: existing, error: null }),
        }),
      }),
      update: (payload: unknown) => {
        updates.push(payload)
        return {
          eq: () => ({
            select: () => ({
              single: async () => ({ data: { id: AUTO, ...existing, ...(payload as object) }, error: null }),
            }),
          }),
        }
      },
    }),
  }
  return { client, updates }
}

beforeEach(() => vi.clearAllMocks())

describe('automation defaults', () => {
  it('matches the create dialog when fields are left out', () => {
    expect(buildMcpCreateBody({
      workspaceId: WS,
      instruction: 'Write a daily note.',
      timezone: 'Asia/Kuala_Lumpur',
    })).toEqual({
      name: DEFAULT_AUTOMATION_NAME,
      instruction: 'Write a daily note.',
      schedule_type: 'daily',
      schedule_time: DEFAULT_SCHEDULE_TIME,
      schedule_days: null,
      timezone: 'Asia/Kuala_Lumpur',
      evergreen_beat: false,
      client_workspace_id: WS,
    })
    expect(DEFAULT_SCHEDULE_TIME.startsWith('09:00')).toBe(true)
    expect(DEFAULT_AUTOMATION_NAME).toBe('Untitled automation')
  })

  it('uses weekdays for a weekly automation and leaves evergreen off', () => {
    const body = buildMcpCreateBody({
      workspaceId: WS,
      instruction: 'Write a weekly note.',
      name: '  ',
      scheduleType: 'weekly',
      timezone: 'UTC',
      evergreenBeat: false,
    })
    expect(body.schedule_days).toEqual([...DEFAULT_WEEKDAYS])
    expect(body.evergreen_beat).toBe(false)
    expect(body.name).toBe('Untitled automation')
  })

  it('uses the input timezone, then the workspace, then UTC', async () => {
    const zoned = {
      from(table: string) {
        const row = table === 'editorial_routines'
          ? { timezone: 'Asia/Dubai' }
          : table === 'client_workspaces'
            ? { created_by: 'owner' }
            : { timezone: 'Asia/Kuala_Lumpur' }
        return {
          select: () => ({
            eq: () => ({
              limit: () => ({ maybeSingle: async () => ({ data: row, error: null }) }),
              maybeSingle: async () => ({ data: row, error: null }),
            }),
          }),
        }
      },
    }
    await expect(resolveAutomationTimezone(zoned as never, WS, 'Europe/London')).resolves.toEqual({
      timezone: 'Europe/London',
      usedUtcFallback: false,
    })
    await expect(resolveAutomationTimezone(zoned as never, WS, 'not-a-zone')).resolves.toEqual({
      timezone: 'Asia/Dubai',
      usedUtcFallback: false,
    })

    const ownerOnly = {
      from(table: string) {
        const row = table === 'editorial_routines'
          ? null
          : table === 'publishers'
            ? { timezone: 'Asia/Kuala_Lumpur' }
            : { created_by: 'owner' }
        return {
          select: () => ({
            eq: () => ({
              limit: () => ({ maybeSingle: async () => ({ data: row, error: null }) }),
              maybeSingle: async () => ({ data: row, error: null }),
            }),
          }),
        }
      },
    }
    await expect(resolveAutomationTimezone(ownerOnly as never, WS, '')).resolves.toEqual({
      timezone: 'Asia/Kuala_Lumpur',
      usedUtcFallback: false,
    })

    const empty = {
      from: () => ({
        select: () => ({
          eq: () => ({
            limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
    }
    await expect(resolveAutomationTimezone(empty as never, WS, undefined)).resolves.toEqual({
      timezone: 'UTC',
      usedUtcFallback: true,
    })
    await expect(resolveAutomationTimezone(empty as never, WS, 'UTC')).resolves.toEqual({
      timezone: 'UTC',
      usedUtcFallback: false,
    })
  })
})

describe('pause rule', () => {
  it('refuses to turn on an automation that has no instruction', async () => {
    const { client, updates } = statusClient({
      status: 'paused',
      selection_criteria: {},
      format_spec_id: null,
      lens_id: null,
      lenses: null,
      client_workspaces: { archived_at: null },
    })
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true,
      client,
      ownerUserId: USER,
      workspaceId: WS,
      via: 'staff',
    } as never)

    const response = await setAutomationStatus({
      userId: USER,
      automationId: AUTO,
      workspaceId: WS,
      status: 'active',
    })
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining('add an instruction'),
    })
    expect(updates).toHaveLength(0)
  })
})
