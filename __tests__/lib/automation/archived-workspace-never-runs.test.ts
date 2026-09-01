/**
 * An ARCHIVED client workspace's automations must not run.
 *
 * Archiving was already honoured by every read path but NOT by the automation cron: `getDueAutomations`
 * selected on `status = 'active'` alone and never looked at the workspace, so an archived client kept
 * generating drafts and spending credits against a workspace staff could no longer open.
 *
 * The rule itself is a DB trigger (20260830_01) that pauses the automations at the moment of archiving.
 * That trigger fires only on the archive TRANSITION, so two app-layer guards keep it from being handed
 * straight back — both pinned here:
 *   - the scheduler filters archived workspaces out of the due set (fail-closed at execution),
 *   - the toggle route refuses to re-activate an automation whose workspace is archived.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/automation/authorize-automation', () => ({ authorizeAutomationById: vi.fn() }))

import { getDueAutomations } from '@/lib/automation/scheduler'
import { createClient } from '@/lib/supabase/server'
import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import { POST as TOGGLE } from '@/app/api/automations/[id]/toggle/route'

const USER = '11111111-1111-4111-8111-111111111111'
const AUTOMATION = '99999999-9999-4999-8999-999999999999'

describe('the scheduler never selects an archived workspace', () => {
  /** Records the select string + filters the scheduler asked for, and answers with `rows`. */
  function stubScheduler(rows: unknown[]) {
    const seen = { select: '', eqs: [] as Array<[string, unknown]>, isNulls: [] as string[] }
    const client = {
      from(table: string) {
        if (table !== 'automations') throw new Error(`unexpected table ${table}`)
        const b: Record<string, unknown> = {}
        Object.assign(b, {
          select: (cols: string) => {
            seen.select = cols
            return b
          },
          eq: (col: string, val: unknown) => {
            seen.eqs.push([col, val])
            return b
          },
          is: (col: string, val: unknown) => {
            if (val === null) seen.isNulls.push(col)
            return b
          },
          then: (onOk: (v: unknown) => unknown) =>
            Promise.resolve(onOk({ data: rows, error: null })),
        })
        return b
      },
    }
    return { client: client as never, seen }
  }

  it('asks the DATABASE for it — an inner join on the workspace, filtered to archived_at IS NULL', async () => {
    const { client, seen } = stubScheduler([])

    await getDueAutomations(client)

    // An inner join is what makes the embedded filter act as a filter rather than a left-join null.
    expect(seen.select).toContain('client_workspaces!inner')
    expect(seen.isNulls).toContain('client_workspaces.archived_at')
    expect(seen.eqs).toContainEqual(['status', 'active'])
  })

  it('still returns a LIVE workspace’s hourly automation', async () => {
    const { client } = stubScheduler([
      {
        id: AUTOMATION,
        schedule_type: 'hourly',
        last_run_at: null,
        client_workspaces: { archived_at: null },
      },
    ])

    const due = await getDueAutomations(client)

    expect(due).toHaveLength(1)
  })
})

describe('the toggle refuses to re-activate an automation in an archived workspace', () => {
  const updateMock = vi.fn()

  /** @param status the automation's CURRENT status — toggling flips it. */
  function stubToggle(archivedAt: string | null, status: 'active' | 'paused') {
    const client = {
      from(table: string) {
        if (table !== 'automations') throw new Error(`unexpected table ${table}`)
        const b: Record<string, unknown> = {}
        Object.assign(b, {
          select: () => b,
          eq: () => b,
          update: (payload: unknown) => {
            updateMock(payload)
            return b
          },
          single: async () => ({
            data: {
              status,
              selection_criteria: { instruction: 'Write a market piece.' },
              format_spec_id: null,
              lens_id: null,
              lenses: null,
              client_workspaces: { archived_at: archivedAt },
            },
            error: null,
          }),
        })
        return b
      },
    }
    return client as never
  }

  const req = () =>
    new NextRequest(`http://localhost/api/automations/${AUTOMATION}/toggle`, { method: 'POST' })
  const params = Promise.resolve({ id: AUTOMATION })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
    } as never)
  })

  it('REFUSES the paused -> active flip, and writes nothing', async () => {
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true, client: stubToggle('2026-08-01T00:00:00Z', 'paused'),
    } as never)

    const res = await TOGGLE(req(), { params })

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('archived'),
    })
    expect(updateMock).not.toHaveBeenCalled()
  })

  it('still allows the active -> paused flip on an archived workspace (turning OFF is always fine)', async () => {
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true, client: stubToggle('2026-08-01T00:00:00Z', 'active'),
    } as never)

    await TOGGLE(req(), { params })

    expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ status: 'paused' }))
  })

  it('allows paused -> active when the workspace is LIVE', async () => {
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true, client: stubToggle(null, 'paused'),
    } as never)

    await TOGGLE(req(), { params })

    expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ status: 'active' }))
  })
})
