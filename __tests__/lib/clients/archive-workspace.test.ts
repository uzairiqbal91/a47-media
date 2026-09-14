/**
 * Tests for `src/lib/clients/archive-workspace.ts`.
 *
 * Covers:
 *   - archiveWorkspace: not_found, already_archived, ok paths
 *   - unarchiveWorkspace: not_found, not_archived, ok paths
 *   - listArchivedWorkspaces: returns archived rows with AM names + lens status
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  archiveWorkspace,
  unarchiveWorkspace,
  listArchivedWorkspaces,
} from '@/lib/clients/archive-workspace'

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const USER_ID = '22222222-2222-2222-2222-222222222222'

function buildArchiveClient(opts: {
  currentRow: { id: string; archived_at: string | null } | null
  updateError?: { message: string } | null
  /** Rows the post-CAS `.select('id')` returns. Defaults to "we won the race". */
  updateSelectRows?: Array<{ id: string }>
}) {
  const readMaybeSingle = vi.fn().mockResolvedValue({
    data: opts.currentRow,
    error: null,
  })
  const readEq = vi
    .fn()
    .mockReturnValue({ eq: vi.fn().mockReturnValue({ maybeSingle: readMaybeSingle }) })
  const readSelect = vi.fn().mockReturnValue({ eq: readEq })

  // The two CAS chains both terminate in `.select('id')` after the predicates.
  // We share the same terminal resolver since the test cases distinguish via
  // the read step (currentRow tells us which branch the code will take).
  const selectAfterCas = vi.fn().mockResolvedValue({
    data: opts.updateSelectRows ?? [{ id: opts.currentRow?.id ?? 'unknown' }],
    error: opts.updateError ?? null,
  })

  // For unarchive: `.update().eq().not('archived_at','is',null).select('id')`
  const notAfterEq = vi.fn().mockReturnValue({ select: selectAfterCas })
  // For archive: `.update().eq().is('archived_at',null).select('id')`
  const isAfterEq = vi.fn().mockReturnValue({ select: selectAfterCas })

  const eqAfterUpdate = vi.fn().mockReturnValue({
    is: isAfterEq,
    not: notAfterEq,
  })
  const update = vi.fn().mockReturnValue({ eq: eqAfterUpdate })

  const from = vi
    .fn()
    .mockReturnValue({ select: readSelect, update })
  return { client: { from } as never }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('archiveWorkspace', () => {
  it('returns not_found when the row does not exist', async () => {
    const { client } = buildArchiveClient({ currentRow: null })
    const result = await archiveWorkspace(client, {
      workspaceId: WORKSPACE_ID,
      actorUserId: USER_ID,
    })
    expect(result).toEqual({ status: 'not_found' })
  })

  it('returns already_archived when archived_at is already set', async () => {
    const { client } = buildArchiveClient({
      currentRow: { id: WORKSPACE_ID, archived_at: '2026-05-01T00:00:00Z' },
    })
    const result = await archiveWorkspace(client, {
      workspaceId: WORKSPACE_ID,
      actorUserId: USER_ID,
    })
    expect(result).toEqual({ status: 'already_archived' })
  })

  it('sets archived_at and returns ok on a live workspace', async () => {
    const { client } = buildArchiveClient({
      currentRow: { id: WORKSPACE_ID, archived_at: null },
    })
    const result = await archiveWorkspace(client, {
      workspaceId: WORKSPACE_ID,
      actorUserId: USER_ID,
    })
    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.workspaceId).toBe(WORKSPACE_ID)
      expect(result.archivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    }
  })
})

describe('unarchiveWorkspace', () => {
  it('returns not_found when the row does not exist', async () => {
    const { client } = buildArchiveClient({ currentRow: null })
    const result = await unarchiveWorkspace(client, {
      workspaceId: WORKSPACE_ID,
      actorUserId: USER_ID,
    })
    expect(result).toEqual({ status: 'not_found' })
  })

  it('returns not_archived when archived_at is already null', async () => {
    const { client } = buildArchiveClient({
      currentRow: { id: WORKSPACE_ID, archived_at: null },
    })
    const result = await unarchiveWorkspace(client, {
      workspaceId: WORKSPACE_ID,
      actorUserId: USER_ID,
    })
    expect(result).toEqual({ status: 'not_archived' })
  })

  it('clears archived_at and returns ok on an archived workspace', async () => {
    const { client } = buildArchiveClient({
      currentRow: { id: WORKSPACE_ID, archived_at: '2026-05-01T00:00:00Z' },
    })
    const result = await unarchiveWorkspace(client, {
      workspaceId: WORKSPACE_ID,
      actorUserId: USER_ID,
    })
    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.workspaceId).toBe(WORKSPACE_ID)
      expect(result.unarchivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// listArchivedWorkspaces
// ─────────────────────────────────────────────────────────────────────────────

function buildListClient(opts: {
  archivedRows: Array<{
    id: string
    name: string
    slug: string
    am_user_id: string | null
    archived_at: string
    lens_id: string | null
  }>
  publishers: Array<{ id: string; name: string | null; display_name: string | null }>
  lensVersions: Array<{ lens_id: string; is_definitive: boolean }>
}) {
  const archivedOrder = vi.fn().mockResolvedValue({
    data: opts.archivedRows,
    error: null,
  })
  const archivedNot = vi.fn().mockReturnValue({ order: archivedOrder })
  const archivedSelect = vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ not: archivedNot }) })

  const pubIn = vi.fn().mockResolvedValue({
    data: opts.publishers,
    error: null,
  })
  const pubSelect = vi.fn().mockReturnValue({ in: pubIn })

  const versionsEq2 = vi.fn().mockResolvedValue({
    data: opts.lensVersions,
    error: null,
  })
  const versionsEq1 = vi.fn().mockReturnValue({ eq: versionsEq2 })
  const versionsIn = vi.fn().mockReturnValue({ eq: versionsEq1 })
  const versionsSelect = vi.fn().mockReturnValue({ in: versionsIn })

  const from = vi.fn().mockImplementation((table: string) => {
    if (table === 'client_workspaces') return { select: archivedSelect }
    if (table === 'publishers') return { select: pubSelect }
    if (table === 'lens_versions') return { select: versionsSelect }
    throw new Error(`Unexpected table: ${table}`)
  })
  return { client: { from } as never }
}

describe('listArchivedWorkspaces', () => {
  it('returns an empty array when no rows are archived', async () => {
    const { client } = buildListClient({
      archivedRows: [],
      publishers: [],
      lensVersions: [],
    })
    const out = await listArchivedWorkspaces(client)
    expect(out).toEqual([])
  })

  it('joins AM names and reports lens status correctly', async () => {
    const { client } = buildListClient({
      archivedRows: [
        {
          id: 'w1',
          name: 'Acme',
          slug: 'acme',
          am_user_id: 'am-1',
          archived_at: '2026-05-13T10:00:00Z',
          lens_id: 'l-1',
        },
        {
          id: 'w2',
          name: 'Beta',
          slug: 'beta',
          am_user_id: null,
          archived_at: '2026-05-12T10:00:00Z',
          lens_id: null,
        },
      ],
      publishers: [{ id: 'am-1', name: 'Jamie', display_name: 'Jamie L.' }],
      lensVersions: [{ lens_id: 'l-1', is_definitive: true }],
    })
    const out = await listArchivedWorkspaces(client)
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({
      id: 'w1',
      name: 'Acme',
      am_name: 'Jamie L.',
      lens_status: 'definitive',
    })
    expect(out[1]).toMatchObject({
      id: 'w2',
      am_name: null,
      lens_status: 'none',
    })
  })
})
