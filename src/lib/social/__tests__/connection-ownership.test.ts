import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn(async () => undefined) }))

import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { accountUsedElsewhere, connectionRefusalMessage, verifyPostingConnection } from '@/lib/social/connection-ownership'

type Answer = { data: unknown; error: unknown }

function db(answers: { workspace?: Answer; holders?: Answer; staff?: string[]; staffError?: boolean }) {
  const calls: Array<[string, string, unknown]> = []
  const client = {
    from(table: string) {
      const answer = (): Answer => {
        if (table === 'client_workspaces') return answers.workspace ?? { data: { created_by: 'owner' }, error: null }
        if (table === 'publishers') return answers.staffError
          ? { data: null, error: { message: 'down' } }
          : { data: (answers.staff ?? []).map((id) => ({ id, is_staff: true })), error: null }
        return answers.holders ?? { data: [], error: null }
      }
      const b: Record<string, unknown> = {}
      Object.assign(b, {
        select: () => b,
        eq: (c: string, v: unknown) => { calls.push([table, `eq ${c}`, v]); return b },
        neq: (c: string, v: unknown) => { calls.push([table, `neq ${c}`, v]); return b },
        in: () => b,
        limit: () => b,
        maybeSingle: async () => answer(),
        then: (ok: (v: Answer) => unknown) => Promise.resolve(answer()).then(ok),
      })
      return b
    },
  }
  return { client: client as never, calls }
}

const connection = (publisher_id: string) => ({ id: 'conn', publisher_id, postforme_account_id: 'acct' })
const verify = (client: never, publisherId: string, workspaceId: string | null = 'ws') =>
  verifyPostingConnection(client, { connection: connection(publisherId), workspaceId, platform: 'tiktok' })
const held = (...ids: string[]): Answer => ({ data: ids.map((publisher_id) => ({ publisher_id })), error: null })

beforeEach(() => vi.clearAllMocks())

describe('verifyPostingConnection (ENG-2382)', () => {
  it.each([
    ['the workspace owner\'s row', 'owner', {}],
    ['a staff row in a client\'s workspace', 'staff-1', { staff: ['staff-1'] }],
    ['an account two staff people share', 'owner', { holders: held('staff-2'), staff: ['owner', 'staff-2'] }],
  ])('lets %s post', async (_name, publisher, answers) => {
    expect(await verify(db(answers).client, publisher)).toBe('ok')
    expect(reportOpsAlert).not.toHaveBeenCalled()
  })

  it('lets a person\'s own account post, with no workspace read', async () => {
    const { client, calls } = db({})
    expect(await verify(client, 'me', null)).toBe('ok')
    expect(calls.some(([table]) => table === 'client_workspaces')).toBe(false)
    // Their own other connections of the same account never count against them.
    expect(calls).toContainEqual(['social_connections', 'neq publisher_id', 'me'])
    expect(calls).toContainEqual(['social_connections', 'eq connected', true])
  })

  it('refuses a row somebody else put on the workspace, and alerts once by row', async () => {
    expect(await verify(db({}).client, 'forger')).toBe('not_workspace_owner')
    expect(reportOpsAlert).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({ kind: 'social_connection_refused', dedupeKey: 'conn' }))
  })

  it.each([
    ['a customer and another customer', ['owner'], held('victim'), []],
    ['a customer and staff', ['owner'], held('staff-2'), ['staff-2']],
  ])('refuses an account held by %s', async (_name, [publisher], holders, staff) => {
    expect(await verify(db({ holders, staff }).client, publisher)).toBe('account_in_use')
    expect(await verify(db({ holders, staff }).client, publisher, null)).toBe('account_in_use')
  })

  it.each([
    ['the workspace', { workspace: { data: null, error: { message: 'down' } } }, 'owner'],
    ['a workspace that is gone', { workspace: { data: null, error: null } }, 'owner'],
    ['the other holders', { holders: { data: null, error: { message: 'down' } } }, 'owner'],
    ['who is staff', { staffError: true }, 'someone'],
  ])('is never ok when it cannot read %s', async (_name, answers, publisher) => {
    expect(await verify(db(answers).client, publisher)).toBe('unreadable')
    expect(reportOpsAlert).not.toHaveBeenCalled()
  })
})

describe('accountUsedElsewhere', () => {
  it.each([
    [{ data: [{ id: 'other' }], error: null }, true],
    [{ data: [], error: null }, false],
    [{ data: null, error: { message: 'down' } }, null],
  ])('%j → %s', async (holders, expected) => {
    expect(await accountUsedElsewhere(db({ holders }).client, 'acct', 'conn')).toBe(expected)
  })
})

it('only an ok connection has no message', () => {
  expect(connectionRefusalMessage('ok', 'TikTok')).toBeNull()
  for (const verdict of ['not_workspace_owner', 'account_in_use', 'unreadable'] as const) {
    expect(connectionRefusalMessage(verdict, 'TikTok')).toBeTruthy()
  }
})
