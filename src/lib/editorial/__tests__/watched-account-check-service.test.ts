/**
 * ENG-597 (ENG-594 U3) — the cache, and what it is allowed to remember.
 *
 * Every miss here is a paid Apify run, so these tests are about money as much as correctness: a
 * cache that never hits bills for every double-click, and a cache that hits too eagerly serves a
 * client "try again in a moment" forever while refusing to actually try again.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const checkInstagramAccount = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ingest/instagram-account-check', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ingest/instagram-account-check')>()
  return { ...actual, checkInstagramAccount }
})

import {
  CHECK_CACHE_TTL_MS,
  checkWatchedAccount,
  listStoredWatchedAccountChecks,
} from '../watched-account-check-service'

const NOW = new Date('2026-09-10T09:00:00.000Z')
const WORKSPACE = '4251c42c-0085-4e4a-8359-1efbd8b59a38'
const ACTOR = '3fdec07a-342e-4511-9313-e7c268d7ec7c'

interface StoredRow {
  status: string
  detail: Record<string, unknown> | null
  first_ok_at: string | null
  checked_at: string
}

/** A Supabase double narrow enough to see the two calls that matter: the cache read and the upsert. */
function serviceDouble(stored: StoredRow | null) {
  const upserts: Record<string, unknown>[] = []
  const client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: stored, error: null }) }),
          }),
        }),
      }),
      upsert: async (row: Record<string, unknown>) => {
        upserts.push(row)
        return { error: null }
      },
    }),
  }
  return { client: client as never, upserts }
}

beforeEach(() => {
  checkInstagramAccount.mockReset()
  checkInstagramAccount.mockResolvedValue({
    status: 'readable',
    handle: 'variety',
    detail: { username: 'variety', private: false, postsCount: 400 },
  })
})

describe('checkWatchedAccount', () => {
  it('normalises the handle so the answer is keyed on what the routine will store', async () => {
    const { client, upserts } = serviceDouble(null)
    const result = await checkWatchedAccount({
      service: client,
      workspaceId: WORKSPACE,
      actorUserId: ACTOR,
      handle: '  https://www.instagram.com/Variety/  ',
      now: NOW,
    })
    // `normalizeFootageHandle`'s exact output — the same string `cleared_footage_accounts` holds.
    // Two spellings of one handle is how a check gets recorded against a row nothing looks up.
    expect(result.handle).toBe('@variety')
    expect(upserts[0].handle).toBe('@variety')
  })

  it('serves a fresh stored answer without calling the vendor', async () => {
    const { client } = serviceDouble({
      status: 'private',
      detail: { username: 'variety', private: true },
      first_ok_at: null,
      checked_at: new Date(NOW.getTime() - 60_000).toISOString(),
    })
    const result = await checkWatchedAccount({
      service: client,
      workspaceId: WORKSPACE,
      actorUserId: ACTOR,
      handle: '@variety',
      now: NOW,
    })
    expect(checkInstagramAccount).not.toHaveBeenCalled()
    expect(result.cached).toBe(true)
    expect(result.status).toBe('private')
    expect(result.can_add).toBe(false)
  })

  it('re-checks once the stored answer is older than the TTL', async () => {
    const { client } = serviceDouble({
      status: 'readable',
      detail: {},
      first_ok_at: '2026-09-01T00:00:00.000Z',
      checked_at: new Date(NOW.getTime() - CHECK_CACHE_TTL_MS - 1).toISOString(),
    })
    const result = await checkWatchedAccount({
      service: client,
      workspaceId: WORKSPACE,
      actorUserId: ACTOR,
      handle: '@variety',
      now: NOW,
    })
    expect(checkInstagramAccount).toHaveBeenCalledTimes(1)
    expect(result.cached).toBe(false)
  })

  it('never serves a transient failure from cache', async () => {
    // `unreadable` describes OUR run, not the account. Serving it back would turn "try again in a
    // moment" into a wall the client cannot get past by doing exactly what they were told to do.
    for (const status of ['unreadable', 'indeterminate'] as const) {
      checkInstagramAccount.mockClear()
      const { client } = serviceDouble({
        status,
        detail: {},
        first_ok_at: null,
        checked_at: NOW.toISOString(),
      })
      await checkWatchedAccount({
        service: client,
        workspaceId: WORKSPACE,
        actorUserId: ACTOR,
        handle: '@variety',
        now: NOW,
      })
      expect(checkInstagramAccount).toHaveBeenCalledTimes(1)
    }
  })

  it('stamps first_ok_at on the first clean read and never moves it afterwards', async () => {
    const { client, upserts } = serviceDouble(null)
    const first = await checkWatchedAccount({
      service: client,
      workspaceId: WORKSPACE,
      actorUserId: ACTOR,
      handle: '@variety',
      now: NOW,
    })
    expect(first.first_ok_at).toBe(NOW.toISOString())
    expect(upserts[0].first_ok_at).toBe(NOW.toISOString())

    // The account later goes private. `first_ok_at` is the ONLY record that it ever worked, so a
    // later failing check must carry it forward — that is what separates "this broke" from "this
    // never worked", and the current status cannot tell them apart.
    checkInstagramAccount.mockResolvedValue({
      status: 'private',
      handle: 'variety',
      detail: { username: 'variety', private: true },
    })
    const later = new Date(NOW.getTime() + 86_400_000)
    const second = serviceDouble({
      status: 'readable',
      detail: {},
      first_ok_at: NOW.toISOString(),
      checked_at: NOW.toISOString(),
    })
    const result = await checkWatchedAccount({
      service: second.client,
      workspaceId: WORKSPACE,
      actorUserId: ACTOR,
      handle: '@variety',
      now: later,
    })
    expect(result.status).toBe('private')
    expect(result.first_ok_at).toBe(NOW.toISOString())
    expect(second.upserts[0].first_ok_at).toBe(NOW.toISOString())
  })

  it('does not overwrite a real answer when the vendor is not configured', async () => {
    // `not_configured` describes US. Writing it would let a missing token erase what we know about
    // somebody's account, and the next client to look would be told nothing had ever been checked.
    checkInstagramAccount.mockResolvedValue({ status: 'not_configured', handle: 'variety', detail: {} })
    const { client, upserts } = serviceDouble({
      status: 'readable',
      detail: {},
      first_ok_at: NOW.toISOString(),
      checked_at: new Date(NOW.getTime() - CHECK_CACHE_TTL_MS - 1).toISOString(),
    })
    const result = await checkWatchedAccount({
      service: client,
      workspaceId: WORKSPACE,
      actorUserId: ACTOR,
      handle: '@variety',
      now: NOW,
    })
    expect(upserts).toHaveLength(0)
    expect(result.first_ok_at).toBe(NOW.toISOString())
    // Still addable: nothing ran, so nothing was claimed about the account.
    expect(result.can_add).toBe(true)
  })

  it('stamps the verified human, never a service identity', async () => {
    const { client, upserts } = serviceDouble(null)
    await checkWatchedAccount({
      service: client,
      workspaceId: WORKSPACE,
      actorUserId: ACTOR,
      handle: '@variety',
      now: NOW,
    })
    expect(upserts[0].checked_by).toBe(ACTOR)
  })

  it('refuses an empty handle without calling the vendor', async () => {
    const { client } = serviceDouble(null)
    const result = await checkWatchedAccount({
      service: client,
      workspaceId: WORKSPACE,
      actorUserId: ACTOR,
      handle: '   ',
      now: NOW,
    })
    expect(checkInstagramAccount).not.toHaveBeenCalled()
    expect(result.status).toBe('no_handle')
    expect(result.can_add).toBe(false)
  })

  it('ignores a stored timestamp from the future rather than trusting it forever', async () => {
    // A clock skew or a hand-edited row would otherwise make a stale answer immortal.
    const { client } = serviceDouble({
      status: 'readable',
      detail: {},
      first_ok_at: NOW.toISOString(),
      checked_at: new Date(NOW.getTime() + 86_400_000).toISOString(),
    })
    await checkWatchedAccount({
      service: client,
      workspaceId: WORKSPACE,
      actorUserId: ACTOR,
      handle: '@variety',
      now: NOW,
    })
    expect(checkInstagramAccount).toHaveBeenCalledTimes(1)
  })

  it('still answers when the cache read fails', async () => {
    // A cache whose failure mode is "refuse to check" is worse than no cache.
    const client = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: 'boom' } }) }),
            }),
          }),
        }),
        upsert: async () => ({ error: null }),
      }),
    }
    const result = await checkWatchedAccount({
      service: client as never,
      workspaceId: WORKSPACE,
      actorUserId: ACTOR,
      handle: '@variety',
      now: NOW,
    })
    expect(result.status).toBe('readable')
    expect(result.can_add).toBe(true)
  })
})

/**
 * ENG-1008 — the setup screen's read. Unlike the cache above it has NO age limit: the badge asks
 * "what did the check say, and when?", which a weeks-old row still answers.
 */
describe('listStoredWatchedAccountChecks', () => {
  function listDouble(result: { data: unknown; error: { message: string } | null }) {
    const calls: { method: string; args: unknown[] }[] = []
    const chain: Record<string, (...args: unknown[]) => unknown> = {}
    for (const method of ['select', 'eq', 'order']) {
      chain[method] = (...args: unknown[]) => {
        calls.push({ method, args })
        return chain
      }
    }
    chain.limit = async (...args: unknown[]) => {
      calls.push({ method: 'limit', args })
      return result
    }
    const client = { from: (table: string) => { calls.push({ method: 'from', args: [table] }); return chain } }
    return { client: client as never, calls }
  }

  it('returns every stored answer for the workspace, however old, scoped to that workspace', async () => {
    const { client, calls } = listDouble({
      data: [
        { platform: 'instagram', handle: '@lovindubai', status: 'readable', checked_at: '2026-09-23T05:06:29.445+00:00' },
        { platform: 'instagram', handle: '@timeoutdubaie', status: 'not_found', checked_at: '2026-09-23T05:10:04.408+00:00' },
      ],
      error: null,
    })
    const rows = await listStoredWatchedAccountChecks(client, WORKSPACE)
    expect(rows).toEqual([
      { platform: 'instagram', handle: '@lovindubai', status: 'readable', checkedAt: '2026-09-23T05:06:29.445+00:00' },
      { platform: 'instagram', handle: '@timeoutdubaie', status: 'not_found', checkedAt: '2026-09-23T05:10:04.408+00:00' },
    ])
    expect(calls).toContainEqual({ method: 'from', args: ['watched_account_checks'] })
    expect(calls).toContainEqual({ method: 'eq', args: ['client_workspace_id', WORKSPACE] })
  })

  it('drops a row it could not render rather than showing it', async () => {
    const { client } = listDouble({
      data: [
        { platform: 'instagram', handle: '@a', status: 'maybe', checked_at: '2026-09-23T00:00:00Z' },
        { platform: 'threads', handle: '@b', status: 'readable', checked_at: '2026-09-23T00:00:00Z' },
      ],
      error: null,
    })
    expect(await listStoredWatchedAccountChecks(client, WORKSPACE)).toEqual([])
  })

  it('answers [] on a failed read instead of taking the settings screen down', async () => {
    const { client } = listDouble({ data: null, error: { message: 'boom' } })
    expect(await listStoredWatchedAccountChecks(client, WORKSPACE)).toEqual([])
  })
})
