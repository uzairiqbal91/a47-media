/**
 * ENG-564 — undoing a re-onboarding, whole.
 *
 * The case that needed a test most is the stale refusal. An undo that runs after someone has
 * rebuilt the voice AGAIN would silently discard that newer work — the same class of data loss the
 * whole epic exists to prevent, arriving through the button that is supposed to prevent it. It
 * looks like a success from every angle: the write succeeds, the toast is green, and the only
 * symptom is a voice guide nobody chose.
 *
 * Second is the all-or-nothing ordering: every part is checked BEFORE any part is written, so a
 * refusal cannot leave the voice rolled back and the rules forward.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  saveMasterLens: vi.fn(),
  promoteMasterLens: vi.fn(),
  rollbackToVersion: vi.fn(),
  getCurrentLensVersion: vi.fn(),
  getMasterLensMarkdown: vi.fn(),
}))

vi.mock('@/lib/clients/master-lens-saver', () => ({ saveMasterLens: mocks.saveMasterLens }))
vi.mock('@/lib/clients/master-lens-definitive', () => ({
  promoteMasterLens: mocks.promoteMasterLens,
}))
vi.mock('@/lib/clients/editorial-guideline-rollback', () => ({
  rollbackToVersion: mocks.rollbackToVersion,
}))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: mocks.getCurrentLensVersion,
  getMasterLensMarkdown: mocks.getMasterLensMarkdown,
}))

import { undoReonboarding } from '@/lib/clients/reonboarding-undo'

const WORKSPACE = '4251c42c-0085-4e4a-8359-1efbd8b59a38'
const REONB = 'reonb-1'

const RECORD = {
  id: REONB,
  client_workspace_id: WORKSPACE,
  parts: ['voice', 'rules'],
  before_state: {
    voice: { lens_id: 'lens-1', version_id: 'lv-1', version_number: 1 },
    rules: { guideline_id: 'g-1', version_id: 'gv-1', version_number: 1 },
  },
  after_state: {
    voice: { lens_id: 'lens-1', version_id: 'lv-2' },
    rules: { version_id: 'gv-2' },
  },
  undone_at: null as string | null,
}

/** Records writes so a test can assert that a refusal wrote NOTHING. */
function makeClient(overrides: {
  record?: Record<string, unknown> | null
  currentGuidelineVersionId?: string
  currentLensVersionNumber?: number
  sourceLensRow?: Record<string, unknown> | null
} = {}) {
  const writes: { table: string; op: string; payload?: unknown }[] = []

  const client = {
    from(table: string) {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        is: () => builder,
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => {
          if (table === 'workspace_reonboardings') {
            // `??` would fall through on an explicit null, so a "no such row" test would
            // silently get the default record and pass against the wrong behaviour.
            return {
              data: 'record' in overrides ? overrides.record : RECORD,
              error: null,
            }
          }
          if (table === 'editorial_guideline_versions') {
            return {
              data: { id: overrides.currentGuidelineVersionId ?? 'gv-2' },
              error: null,
            }
          }
          if (table === 'lens_versions') {
            // Two reads hit this table: the source payload, and the current version number.
            return {
              data:
                overrides.sourceLensRow !== undefined
                  ? overrides.sourceLensRow
                  : {
                      id: 'lv-1',
                      lens_type: 'master',
                      json_payload: { master_lens_md: '# old' },
                      version_number: overrides.currentLensVersionNumber ?? 2,
                    },
              error: null,
            }
          }
          return { data: null, error: null }
        },
        update(payload: unknown) {
          writes.push({ table, op: 'update', payload })
          return builder
        },
        insert(payload: unknown) {
          writes.push({ table, op: 'insert', payload })
          return builder
        },
      }
      return builder
    },
  } as unknown as SupabaseClient

  return { client, writes }
}

const run = (client: SupabaseClient) =>
  undoReonboarding(client, {
    workspaceId: WORKSPACE,
    reonboardingId: REONB,
    actorUserId: 'staff-1',
  })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getCurrentLensVersion.mockResolvedValue({
    lensId: 'lens-1',
    versionId: 'lv-2',
    versionNumber: 2,
    jsonPayload: {},
  })
  mocks.getMasterLensMarkdown.mockReturnValue('# old voice')
  mocks.saveMasterLens.mockResolvedValue({
    status: 'ok',
    versionId: 'lv-3',
    versionNumber: 3,
    masterLensMd: '# old voice',
    isDefinitive: true,
  })
  mocks.promoteMasterLens.mockResolvedValue({
    status: 'ok',
    definitiveVersionId: 'lv-3',
    definitiveAt: 'now',
    amName: 'AM',
  })
  mocks.rollbackToVersion.mockResolvedValue({ status: 'ok', newVersion: { id: 'gv-3' } })
})

describe('the undo refuses rather than clobbering newer work', () => {
  it('refuses when the VOICE has been rebuilt again since', async () => {
    mocks.getCurrentLensVersion.mockResolvedValue({
      lensId: 'lens-1',
      versionId: 'lv-9', // someone rebuilt it again
      versionNumber: 9,
      jsonPayload: {},
    })
    const { client, writes } = makeClient()
    const result = await run(client)

    expect(result.status).toBe('stale')
    expect(result).toMatchObject({ part: 'voice' })
    // The whole point: nothing at all was written.
    expect(writes).toHaveLength(0)
    expect(mocks.saveMasterLens).not.toHaveBeenCalled()
    expect(mocks.rollbackToVersion).not.toHaveBeenCalled()
  })

  it('refuses when the RULES have been changed since, and does not roll the voice back first', async () => {
    const { client, writes } = makeClient({ currentGuidelineVersionId: 'gv-9' })
    const result = await run(client)

    expect(result.status).toBe('stale')
    expect(result).toMatchObject({ part: 'rules' })
    // Every part is checked before ANY is written — otherwise the voice would already be back on
    // v1 while the rules stayed on the version built from v2, which is the contradiction this
    // unit exists to prevent.
    expect(mocks.saveMasterLens).not.toHaveBeenCalled()
    expect(writes).toHaveLength(0)
  })
})

describe('a clean undo', () => {
  it('puts every part back together and stamps the row once', async () => {
    const { client, writes } = makeClient()
    const result = await run(client)

    expect(result.status).toBe('ok')
    expect(mocks.saveMasterLens).toHaveBeenCalledOnce()
    expect(mocks.promoteMasterLens).toHaveBeenCalledOnce()
    expect(mocks.rollbackToVersion).toHaveBeenCalledOnce()

    const stamp = writes.find((w) => w.table === 'workspace_reonboardings')
    expect(stamp?.payload).toMatchObject({
      undone_by: 'staff-1',
      undo_state: { voice: { version_id: 'lv-3' }, rules: { version_id: 'gv-3' } },
    })
  })

  it('restores the voice by writing it FORWARD as a new version, never reviving the old row', async () => {
    const { client } = makeClient()
    await run(client)
    // The old markdown, saved as a new version — the same shape the guideline rollback already
    // uses. A test that only checked "voice restored" would pass against a delete.
    expect(mocks.saveMasterLens).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ masterLensMd: '# old voice', lensId: 'lens-1' }),
    )
  })

  it('promotes the restored version, so the writer is not left on the rejected one', async () => {
    const { client } = makeClient()
    await run(client)
    expect(mocks.promoteMasterLens).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ targetVersionId: 'lv-3' }),
    )
  })
})

describe('undoing a Look change (ENG-1332)', () => {
  it('puts the look back but never the video settings, which hold the narrator', async () => {
    const { client, writes } = makeClient({
      record: {
        ...RECORD,
        parts: ['look'],
        before_state: {
          look: {
            id: 'kit-1',
            visual_identity: { palette: ['#112233'] },
            watermark: { enabled: false },
            video_config: { voiceSlug: 'old-voice', voiceSource: 'voice_samples' },
          },
        },
        after_state: { look: { previous_kit_snapshot_taken: true, brand_kit_id: 'kit-1' } },
      },
    })
    await run(client)
    const kitWrite = writes.find((w) => w.table === 'brand_kits')
    expect(kitWrite?.payload).toMatchObject({ visual_identity: { palette: ['#112233'] }, watermark: { enabled: false } })
    expect(kitWrite?.payload).not.toHaveProperty('video_config')
  })
})

describe('the edges', () => {
  it('reports an already-undone change as such rather than undoing twice', async () => {
    const { client, writes } = makeClient({
      record: { ...RECORD, undone_at: '2026-09-09T13:00:00Z' },
    })
    const result = await run(client)
    expect(result).toMatchObject({ status: 'already_undone' })
    expect(writes).toHaveLength(0)
    expect(mocks.saveMasterLens).not.toHaveBeenCalled()
  })

  it('is not found when the id belongs to another workspace', async () => {
    const { client } = makeClient({ record: null })
    expect((await run(client)).status).toBe('not_found')
  })

  it('skips a part that never landed instead of claiming to have reversed it', async () => {
    const { client } = makeClient({
      record: { ...RECORD, after_state: { voice: { lens_id: 'lens-1', version_id: 'lv-2' } } },
    })
    const result = await run(client)

    expect(result.status).toBe('ok')
    expect(mocks.rollbackToVersion).not.toHaveBeenCalled()
    if (result.status === 'ok') {
      expect(result.outcomes).toContainEqual(
        expect.objectContaining({ part: 'rules', status: 'skipped' }),
      )
    }
  })

  it('does not stamp the row when nothing could be put back, so it can be retried', async () => {
    mocks.saveMasterLens.mockResolvedValue({ status: 'stale', currentVersion: 5 })
    const { client, writes } = makeClient({
      record: { ...RECORD, parts: ['voice'], after_state: { voice: { version_id: 'lv-2' } } },
    })
    const result = await run(client)

    expect(result.status).toBe('failed')
    expect(writes.some((w) => w.table === 'workspace_reonboardings')).toBe(false)
  })
})
