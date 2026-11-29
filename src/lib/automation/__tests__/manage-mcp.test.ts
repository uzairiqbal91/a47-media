import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/automation/authorize-automation', () => ({ authorizeAutomationById: vi.fn() }))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({
  assertCanGenerate: vi.fn(async () => null),
  ACCESS_CHECK_UNAVAILABLE_MESSAGE: 'try again',
}))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn(async () => ({})) }))

import { automationNothingNewSummary, automationStopReason } from '@/lib/agent/automation-finish-line'
import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import {
  buildMcpCreateBody,
  DEFAULT_AUTOMATION_NAME,
  DEFAULT_SCHEDULE_TIME,
  DEFAULT_WEEKDAYS,
  NO_DRAFT_SAVED_NOTE,
  noDraftNote,
  noDraftNoteWithReason,
  prepareAutomationRun,
  readAutomationResult,
  resolveAutomationTimezone,
  setAutomationStatus,
} from '@/lib/automation/manage'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'
import { prepareRun, PrepareRunReadError } from '@/lib/automation/orchestrator'
import { HOUSE_LENS_UNREADABLE_MESSAGE, NO_HOUSE_LENS_MESSAGE } from '@/lib/lens/approved-lens'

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
      variety: false,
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

describe('ENG-2094 a post automation needs a House Lens', () => {
  /** statusClient for `automations`, plus a `lenses` lookup that answers with the given row or error. */
  function lensClient(existing: Record<string, unknown>, lens: { data: unknown; error: unknown }) {
    const base = statusClient(existing)
    const lensChain = {
      select: () => lensChain,
      eq: () => lensChain,
      is: () => lensChain,
      maybeSingle: async () => lens,
    }
    const client = { from: (table: string) => (table === 'lenses' ? lensChain : base.client.from()) }
    return { client, updates: base.updates }
  }

  const postAutomation = {
    status: 'paused',
    selection_criteria: { instruction: 'Write a daily note.' },
    format_spec_id: null,
    lens_id: null,
    lenses: null,
    client_workspaces: { archived_at: null },
    output_type: 'post',
  }

  function authAs(client: unknown) {
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true,
      client,
      ownerUserId: USER,
      workspaceId: WS,
      via: 'staff',
    } as never)
  }

  it('refuses to turn on a post automation in a workspace with no House Lens, naming Brand Setup', async () => {
    const { client, updates } = lensClient(postAutomation, { data: null, error: null })
    authAs(client)
    const response = await setAutomationStatus({ userId: USER, automationId: AUTO, workspaceId: WS, status: 'active' })
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({ error: NO_HOUSE_LENS_MESSAGE, reason: 'no_house_lens' })
    expect(updates).toHaveLength(0)
  })

  it('a lens read that failed is a retryable 503, never "no lens"', async () => {
    const { client, updates } = lensClient(postAutomation, { data: null, error: { message: 'pooler timeout' } })
    authAs(client)
    const response = await setAutomationStatus({ userId: USER, automationId: AUTO, workspaceId: WS, status: 'active' })
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({ error: HOUSE_LENS_UNREADABLE_MESSAGE, reason: 'house_lens_unreadable' })
    expect(updates).toHaveLength(0)
  })

  it('turns it on when the workspace has a House Lens', async () => {
    const { client, updates } = lensClient(postAutomation, { data: { id: 'lens-1', name: 'Master' }, error: null })
    authAs(client)
    const response = await setAutomationStatus({ userId: USER, automationId: AUTO, workspaceId: WS, status: 'active' })
    expect(response.status).toBe(200)
    expect(updates).toEqual([
      expect.objectContaining({ status: 'active' }),
      // ENG-2243: the toggle also ends any wait for a video slot and clears the last-run note.
      { last_run_note: null, ad_wait_started_at: null, ad_wait_next_at: null },
    ])
  })

  it('Run now and MCP run_automation refuse a lens-less post before any turn or spend', async () => {
    const { client, updates } = lensClient(postAutomation, { data: null, error: null })
    authAs(client)
    const prepared = await prepareAutomationRun({ userId: USER, automationId: AUTO, workspaceId: WS })
    expect(prepared.ok).toBe(false)
    if (prepared.ok) return
    expect(prepared.response.status).toBe(400)
    await expect(prepared.response.json()).resolves.toEqual({ error: NO_HOUSE_LENS_MESSAGE, reason: 'no_house_lens' })
    expect(updates).toHaveLength(0)
  })

  it('prepareRun with no lens fails plainly, not as a retryable read error', async () => {
    const run = prepareRun({ publisherId: USER, lensId: '', clientWorkspaceId: WS } as never, {} as never)
    await expect(run).rejects.toThrow(NO_HOUSE_LENS_MESSAGE)
    await expect(run).rejects.not.toBeInstanceOf(PrepareRunReadError)
  })

  it('get_automation_result says no draft was saved when a post run finished with none', () => {
    expect(noDraftNote({ type: 'post' }, 'completed', null)).toBe(NO_DRAFT_SAVED_NOTE)
    expect(noDraftNote({ type: 'post' }, 'completed', 'draft-1')).toBeUndefined()
    expect(noDraftNote({ type: 'post' }, 'running', null)).toBeUndefined()
    expect(noDraftNote({ type: 'ad' }, 'completed', null)).toBeUndefined()
  })

  it('ENG-2185: the note carries the bell\'s own reason, so a chat that cannot open the bell reads why', () => {
    // The bell text `notifyAutomationOutcome` writes for a run that produced no draft.
    expect(noDraftNoteWithReason('"Low Light Daily Reel 1" ran but did not produce a draft: this chat has no tool to make a brand video'))
      .toBe('The last run finished, but no draft was saved. Why: this chat has no tool to make a brand video. Fix that, then run it again.')
    expect(noDraftNoteWithReason('"X" ran but did not produce a draft: Could not verify the sources.'))
      .toBe('The last run finished, but no draft was saved. Why: Could not verify the sources. Fix that, then run it again.')
    // No reason in the bell (its "(status). Review its instruction" form), or no bell at all: the old note.
    expect(noDraftNoteWithReason('"X" ran but did not produce a draft (completed). Review its instruction and try again.')).toBe(NO_DRAFT_SAVED_NOTE)
    expect(noDraftNoteWithReason(null)).toBe(NO_DRAFT_SAVED_NOTE)
    // Staging 23 Nov: a bell cut short ends on an ellipsis, and gets no full stop after it.
    expect(noDraftNoteWithReason('"X" ran but did not produce a draft: I cannot make video files. The tools are: 1. makereel 2.…'))
      .toBe('The last run finished, but no draft was saved. Why: I cannot make video files. The tools are: 1. makereel 2.… Fix that, then run it again.')
  })

  /** A finished post run with no draft: its task row, and the bell it left. */
  function finishedRunClient(
    output: Record<string, unknown> | null,
    bell: string,
    automation: Record<string, unknown> = {},
    task: Record<string, unknown> = {},
  ) {
    const rows: Record<string, unknown> = {
      automations: { id: AUTO, name: 'X', status: 'active', publisher_id: USER, client_workspace_id: WS, output_type: 'post', ...automation },
      agent_tasks: { id: 'task-1', status: 'completed', last_error_code: null, created_at: '2026-11-23T12:36:00Z', output, ...task },
      notifications: { message: bell },
      publishers: { display_name: 'Andre Teow' },
    }
    return {
      auth: {
        admin: {
          getUserById: async (id: string) => ({ data: { user: { id, email: 'andre@example.com' } }, error: null }),
        },
      },
      from(table: string) {
        let columns = ''
        const read = async () => {
          const row = rows[table] as Record<string, unknown> | undefined
          // Like PostgREST, a row carries only the columns asked for.
          const data = !row || columns.includes('*')
            ? row ?? null
            : Object.fromEntries(columns.split(',').map((name) => name.trim()).map((name) => {
              // An aliased JSON path ("started_by:input->startedBy") comes back under its alias.
              const [alias, path] = name.includes(':') ? name.split(':') : [name, name]
              const [column, key] = path.split('->')
              const value = row[column]
              return [alias, key ? (value as Record<string, unknown> | undefined)?.[key] ?? null : value]
            }))
          return { data, error: null }
        }
        const query: Record<string, unknown> = {
          select: (value = '*') => { columns = value; return query },
          single: read,
          maybeSingle: read,
          then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null }),
        }
        for (const name of ['eq', 'in', 'is', 'gte', 'order', 'limit']) query[name] = () => query
        return query
      },
    }
  }

  async function resultOf(output: Record<string, unknown> | null, bell: string) {
    authAs(finishedRunClient(output, bell))
    const response = await readAutomationResult({ userId: USER, automationId: AUTO, workspaceId: WS })
    return (await response.json()).result as { note?: string; task: { status: string; error_code: string | null } }
  }

  it('ENG-2451: says how the last post run was started, and by whom', async () => {
    const cases: Array<[unknown, string | undefined]> = [
      [{ via: 'schedule' }, 'Scheduled'],
      [{ via: 'run_now', userId: USER }, 'Run now by Andre Teow (andre@example.com)'],
      [{ via: 'mcp', userId: USER }, 'MCP run_automation by Andre Teow (andre@example.com)'],
      // A run from before ENG-2451, or a bad value: nothing is made up.
      [undefined, undefined],
      [{ via: 'run_now' }, undefined],
    ]
    for (const [startedBy, label] of cases) {
      authAs(finishedRunClient({}, '', {}, { status: 'running', input: startedBy === undefined ? {} : { startedBy } }))
      const response = await readAutomationResult({ userId: USER, automationId: AUTO, workspaceId: WS })
      const { result } = await response.json() as { result: { task: { started_by?: string } } }
      expect(result.task.started_by).toBe(label)
    }
  })

  it('ENG-2451: leaves started_by out when the newest task is not the run last_run_at reports', async () => {
    const run_now = { startedBy: { via: 'run_now', userId: USER } }
    for (const automation of [
      // A later claim (here an hour after the task) whose turn never started.
      { last_run_at: '2026-11-23T13:36:00Z' },
      // An ad run makes no agent task, so the newest task is an older post run.
      { output_type: 'ad', ad_product_url: 'https://shop.example/bottle' },
    ]) {
      authAs(finishedRunClient({}, '', automation, { status: 'completed', input: run_now }))
      const response = await readAutomationResult({ userId: USER, automationId: AUTO, workspaceId: WS })
      const { result } = await response.json() as { result: { task: { started_by?: string } } }
      expect(result.task.started_by).toBeUndefined()
    }
    // The task the claim started (created after last_run_at) keeps it.
    authAs(finishedRunClient({}, '', { last_run_at: '2026-11-23T12:35:58Z' }, { status: 'completed', input: run_now }))
    const response = await readAutomationResult({ userId: USER, automationId: AUTO, workspaceId: WS })
    const { result } = await response.json() as { result: { task: { started_by?: string } } }
    expect(result.task.started_by).toBe('Run now by Andre Teow (andre@example.com)')
  })

  it('ENG-2438: a scheduled slot that never started is named, with the reason the cron left', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-27T00:02:00Z') })
    try {
      const waiting = 'Scheduled run for 06:15 on 27 Nov (Asia/Kuala_Lumpur) is waiting: the brand voice could not be read.'
        + ' It tries again every minute until 07:15.'
      authAs(finishedRunClient({}, '', {
        schedule_type: 'daily',
        schedule_time: '06:15:00',
        timezone: 'Asia/Kuala_Lumpur',
        last_run_at: '2026-11-26T09:08:43.843Z',
        last_run_note: waiting,
        created_at: '2026-11-23T12:19:52Z',
        updated_at: '2026-11-23T12:19:52Z',
      }))
      const response = await readAutomationResult({ userId: USER, automationId: AUTO, workspaceId: WS })
      const { result } = await response.json() as { result: { missed_run?: unknown; schedule_note?: string } }
      expect(result.missed_run).toEqual({
        due_at: '2026-11-26T22:15:00.000Z',
        note: 'The scheduled run for 06:15 on 27 Nov (Asia/Kuala_Lumpur) did not start. It was waiting because the brand voice could not be read.',
      })
      // Its hour is gone, so the present-tense "waiting" note is not repeated as current.
      expect(result.schedule_note).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-2185: a run the finish line ended reads its fixed note, and is told what would help', async () => {
    const reason = automationStopReason([automationNothingNewSummary('Nothing on "sourdough" published in the last 24 hours could be verified.')])
    const result = await resultOf({ nothingNew: true, stopReason: reason }, `"X" ran but did not produce a draft: ${reason}`)
    expect(result.note).toBe('The last run finished, but no draft was saved. Why: Nothing new today, so I made no piece rather than'
      + ' present older news as new. Nothing was published. Nothing on "sourdough" published in the last 24 hours could be verified.'
      + ' Run it again later, or give it a wider topic or time window.')
    expect(result.task).toMatchObject({ status: 'completed', error_code: 'no_draft' })
  })

  it('ENG-2185: a nothing-new run that said why in its own words gets advice that fits any reason', async () => {
    const result = await resultOf(
      { nothingNew: true, stopReason: 'I need a photo.' },
      '"X" ran but did not produce a draft: I need a photo.',
    )
    expect(result.note).toBe('The last run finished, but no draft was saved. Why: I need a photo. Run it again later, or change its instruction.')
  })

  it('ENG-2185: a nothing-new run that ended with no words reads the plain reason', async () => {
    const result = await resultOf(
      { nothingNew: true, stopReason: 'Its search found nothing new.' },
      '"X" ran but did not produce a draft: Its search found nothing new.',
    )
    expect(result.note).toBe('The last run finished, but no draft was saved. Why: Its search found nothing new.'
      + ' Run it again later, or give it a wider topic or time window.')
  })

  it('ENG-2185: a nothing-new run with no reason (cut off, or before this fix) says what its search found, not "why"', async () => {
    const result = await resultOf(
      { nothingNew: true },
      '"X" ran but did not produce a draft (completed). Review its instruction and try again.',
    )
    expect(result.note).toBe('The last run finished, but no draft was saved. Its search found nothing new.'
      + ' Run it again later, or give it a wider topic or time window.')
  })

  it('ENG-2185: any other run with no draft keeps its note', async () => {
    const result = await resultOf(
      { stopReason: 'I need a photo.' },
      '"X" ran but did not produce a draft: I need a photo.',
    )
    expect(result.note).toBe('The last run finished, but no draft was saved. Why: I need a photo. Fix that, then run it again.')
    expect(result.task.error_code).toBe('no_draft')
  })
})

describe('ENG-2377 who a run belongs to', () => {
  const OWNER = '33333333-3333-4333-8333-333333333333'
  const service = (workspace: { data: unknown; error: unknown }) => ({
    from: vi.fn((table: string) => {
      if (table !== 'client_workspaces') throw new Error('nothing else may be read or claimed')
      const query = { select: () => query, eq: () => query, maybeSingle: async () => workspace }
      return query
    }),
  })
  const prepare = (client: unknown) => {
    vi.mocked(authorizeAutomationById).mockResolvedValueOnce({ ok: true, client, ownerUserId: OWNER, workspaceId: WS, via: 'staff' } as never)
    return prepareAutomationRun({ userId: USER, automationId: AUTO, workspaceId: WS })
  }

  it.each([
    ['is review-only', { data: { created_by: USER, billing_publisher_id: USER }, error: null }, 403, 403, 'owner_review_only'],
    ['could not be checked', { data: { created_by: USER, billing_publisher_id: null }, error: null }, 503, 503, undefined],
    ['has a workspace that could not be read', { data: null, error: { message: 'down' } }, 0, 503, undefined],
  ])('Run now is refused when the owner %s', async (_name, workspace, denial, status, reason) => {
    vi.mocked(assertCanGenerate).mockResolvedValueOnce(null)
    if (denial) vi.mocked(assertCanGenerate).mockResolvedValueOnce(new Response('{}', { status: denial }) as never)
    const prepared = await prepare(service(workspace))
    expect(prepared.ok).toBe(false)
    if (prepared.ok) return
    expect(prepared.response.status).toBe(status)
    expect((await prepared.response.json()).reason).toBe(reason)
  })
})
