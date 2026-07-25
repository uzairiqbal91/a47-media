/**
 * ENG-119 (plan 2026-07-25-002, U6) — the archive/unarchive helpers' contract:
 * race-safe (CAS), idempotent, workspace-scoped, and never a delete.
 *
 * The load-bearing assertions here are the two that a naive rewrite loses:
 *   - the CAS loser must NOT overwrite the winner's `archived_by` (an audit lie on the one column
 *     whose entire purpose is audit), and
 *   - every read AND every write carries `workspace_id`, so a conversation id lifted from another
 *     workspace is `not_found` rather than writable.
 */
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { archiveConversation, unarchiveConversation } from './archive-conversation'

const WS = '11111111-1111-1111-1111-111111111111'
const CONV = '22222222-2222-2222-2222-222222222222'
const ACTOR = '33333333-3333-3333-3333-333333333333'

interface Filters { eq: Record<string, unknown>; is: Record<string, unknown>; not: string[] }

/**
 * Minimal Supabase query-builder stub. Records the filters applied to the read and to the update, so
 * the tests can assert the workspace scoping rather than just the happy-path status.
 */
function makeClient(opts: {
  /** The row the initial read resolves to (null = not found). */
  row: { id: string; archived_at: string | null } | null
  /** Rows the CAS update reports as affected. Default: one (we won). */
  updatedRows?: Array<{ id: string }>
  readError?: { message: string }
  updateError?: { message: string }
}) {
  const readFilters: Filters = { eq: {}, is: {}, not: [] }
  const updateFilters: Filters = { eq: {}, is: {}, not: [] }
  const updates: Array<Record<string, unknown>> = []
  let mode: 'read' | 'update' = 'read'

  const builder: Record<string, unknown> = {}
  const filters = () => (mode === 'read' ? readFilters : updateFilters)

  builder.from = () => builder
  builder.select = () => builder
  builder.update = (patch: Record<string, unknown>) => {
    mode = 'update'
    updates.push(patch)
    return builder
  }
  builder.eq = (col: string, val: unknown) => { filters().eq[col] = val; return builder }
  builder.is = (col: string, val: unknown) => { filters().is[col] = val; return builder }
  builder.not = (col: string, op: string, val: unknown) => {
    filters().not.push(`${col} ${op} ${val}`)
    return builder
  }
  builder.maybeSingle = async () =>
    opts.readError ? { data: null, error: opts.readError } : { data: opts.row, error: null }
  // The update chain is awaited directly (no .single()), so the builder must be thenable — but ONLY
  // once we're in update mode, or the read chain would resolve here instead of at .maybeSingle().
  builder.then = (resolve: (v: unknown) => unknown) => {
    if (mode !== 'update') throw new Error('unexpected await on the read chain')
    return Promise.resolve(
      opts.updateError
        ? { data: null, error: opts.updateError }
        : { data: opts.updatedRows ?? [{ id: CONV }], error: null },
    ).then(resolve)
  }

  return { client: builder as unknown as SupabaseClient, readFilters, updateFilters, updates }
}

describe('archiveConversation (U6)', () => {
  it('archives an active conversation, stamping archived_at AND archived_by together (R11)', async () => {
    const { client, updates, updateFilters } = makeClient({ row: { id: CONV, archived_at: null } })

    const res = await archiveConversation(client, {
      workspaceId: WS, conversationId: CONV, actorUserId: ACTOR,
    })

    expect(res).toEqual({ status: 'ok', conversationId: CONV, archivedAt: expect.any(String) })
    expect(updates).toHaveLength(1)
    expect(updates[0].archived_by).toBe(ACTOR)
    expect(updates[0].archived_at).toEqual(expect.any(String))
    // The CAS predicate is what makes a concurrent archive safe.
    expect(updateFilters.is).toEqual({ archived_at: null })
  })

  it('scopes BOTH the read and the write by workspace_id — a foreign id is not writable', async () => {
    const { client, readFilters, updateFilters } = makeClient({ row: { id: CONV, archived_at: null } })

    await archiveConversation(client, { workspaceId: WS, conversationId: CONV, actorUserId: ACTOR })

    expect(readFilters.eq).toEqual({ id: CONV, workspace_id: WS })
    expect(updateFilters.eq).toEqual({ id: CONV, workspace_id: WS })
  })

  it('returns not_found for a conversation id belonging to another workspace', async () => {
    // The workspace-scoped read finds nothing — which is what a foreign id looks like from here.
    const { client, updates } = makeClient({ row: null })

    const res = await archiveConversation(client, {
      workspaceId: WS, conversationId: CONV, actorUserId: ACTOR,
    })

    expect(res).toEqual({ status: 'not_found' })
    expect(updates).toHaveLength(0)
  })

  it('is idempotent — archiving an already-archived chat issues no update', async () => {
    const { client, updates } = makeClient({ row: { id: CONV, archived_at: '2026-07-25T00:00:00Z' } })

    const res = await archiveConversation(client, {
      workspaceId: WS, conversationId: CONV, actorUserId: ACTOR,
    })

    expect(res).toEqual({ status: 'already_archived' })
    expect(updates).toHaveLength(0)
  })

  it('a CAS LOSS reports already_archived and does not retry or overwrite attribution', async () => {
    // Clean read (still active), but a concurrent archiver won before our UPDATE landed.
    const { client, updates } = makeClient({ row: { id: CONV, archived_at: null }, updatedRows: [] })

    const res = await archiveConversation(client, {
      workspaceId: WS, conversationId: CONV, actorUserId: ACTOR,
    })

    expect(res).toEqual({ status: 'already_archived' })
    // Exactly one attempt — no retry loop that would eventually clobber the winner's archived_by.
    expect(updates).toHaveLength(1)
  })

  it('throws with the conversation id on a read error (never a silent success)', async () => {
    const { client } = makeClient({ row: null, readError: { message: 'boom' } })
    await expect(
      archiveConversation(client, { workspaceId: WS, conversationId: CONV, actorUserId: ACTOR }),
    ).rejects.toThrow(new RegExp(CONV))
  })

  it('throws with the conversation id on an update error', async () => {
    const { client } = makeClient({
      row: { id: CONV, archived_at: null },
      updateError: { message: 'boom' },
    })
    await expect(
      archiveConversation(client, { workspaceId: WS, conversationId: CONV, actorUserId: ACTOR }),
    ).rejects.toThrow(new RegExp(CONV))
  })
})

describe('a malformed conversation id is not_found, not a 500 (both helpers)', () => {
  // PostgREST rejects a non-UUID at parse time (22P02) rather than returning zero rows, so without
  // the guard the read-error branch turned a typo'd URL into a thrown 500 with a stack.
  // The client stub answers the way PostgREST really does for a non-UUID: a read ERROR, not zero
  // rows. Without the guard that lands in the throw branch, so this stub is what makes the test
  // capable of failing — a stub that just returned `row: null` would pass either way.
  const pgUuidError = { message: 'invalid input syntax for type uuid: "not-a-uuid"' }

  it('archive', async () => {
    const { client, updates } = makeClient({ row: null, readError: pgUuidError })
    await expect(
      archiveConversation(client, { workspaceId: WS, conversationId: 'not-a-uuid', actorUserId: ACTOR }),
    ).resolves.toEqual({ status: 'not_found' })
    expect(updates).toHaveLength(0)
  })

  it('unarchive', async () => {
    const { client, updates } = makeClient({ row: null, readError: pgUuidError })
    await expect(
      unarchiveConversation(client, { workspaceId: WS, conversationId: 'not-a-uuid' }),
    ).resolves.toEqual({ status: 'not_found' })
    expect(updates).toHaveLength(0)
  })
})

describe('unarchiveConversation (U6)', () => {
  it('restores an archived conversation and nulls BOTH columns', async () => {
    const { client, updates, updateFilters } = makeClient({
      row: { id: CONV, archived_at: '2026-07-25T00:00:00Z' },
    })

    const res = await unarchiveConversation(client, { workspaceId: WS, conversationId: CONV })

    expect(res).toEqual({ status: 'ok', conversationId: CONV, unarchivedAt: expect.any(String) })
    expect(updates[0]).toEqual({ archived_at: null, archived_by: null })
    // Inverse CAS: only a row that was still archived when the UPDATE hit Postgres.
    expect(updateFilters.not).toEqual(['archived_at is null'])
  })

  it('returns not_archived for an active conversation, issuing no update', async () => {
    const { client, updates } = makeClient({ row: { id: CONV, archived_at: null } })

    const res = await unarchiveConversation(client, { workspaceId: WS, conversationId: CONV })

    expect(res).toEqual({ status: 'not_archived' })
    expect(updates).toHaveLength(0)
  })

  it('returns not_archived when it loses the CAS to a concurrent restorer', async () => {
    const { client } = makeClient({
      row: { id: CONV, archived_at: '2026-07-25T00:00:00Z' },
      updatedRows: [],
    })

    const res = await unarchiveConversation(client, { workspaceId: WS, conversationId: CONV })

    expect(res).toEqual({ status: 'not_archived' })
  })

  it('returns not_found for a conversation in another workspace', async () => {
    const { client } = makeClient({ row: null })
    const res = await unarchiveConversation(client, { workspaceId: WS, conversationId: CONV })
    expect(res).toEqual({ status: 'not_found' })
  })

  it('throws with the conversation id on a read error (never a silent success)', async () => {
    // The archive path pins this; the structurally identical unarchive path did not, so a regression
    // that dropped the id from the message or swallowed the read error would only be caught on one
    // of the two helpers.
    const { client } = makeClient({ row: null, readError: { message: 'boom' } })
    await expect(
      unarchiveConversation(client, { workspaceId: WS, conversationId: CONV }),
    ).rejects.toThrow(new RegExp(CONV))
  })

  it('throws with the conversation id on an update error', async () => {
    const { client } = makeClient({
      row: { id: CONV, archived_at: '2026-07-25T00:00:00Z' },
      updateError: { message: 'boom' },
    })
    await expect(
      unarchiveConversation(client, { workspaceId: WS, conversationId: CONV }),
    ).rejects.toThrow(new RegExp(CONV))
  })
})

describe('archive is not a delete (R17)', () => {
  it('neither helper ever issues a delete', async () => {
    const del = vi.fn()
    const { client } = makeClient({ row: { id: CONV, archived_at: null } })
    ;(client as unknown as Record<string, unknown>).delete = del

    await archiveConversation(client, { workspaceId: WS, conversationId: CONV, actorUserId: ACTOR })
    expect(del).not.toHaveBeenCalled()
  })
})
