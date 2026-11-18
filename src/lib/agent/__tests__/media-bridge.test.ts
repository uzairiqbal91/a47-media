import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ApprovedLensResolution } from '@/lib/lens/approved-lens'
import { SLOP_NO_TEXT_KEY, hasNoReaderFacingTextRecord } from '@/lib/content/slop/record'
import { linkGenerationToWorkspace, createStoryboardFeedItem, syncGenerationFeedRow } from '../media-bridge'

/**
 * The bridge pins runs to the APPROVED lens version (R40 · ENG-256), so the resolver is mocked and
 * driven outcome by outcome — the unit under test is the bridge's handling of each of the five,
 * not the resolver's own query logic. A structural assertion below pins that the bridge no longer
 * reads `lens_versions` directly.
 *
 * The two halves of the no-pin POLICY (U12 review round 2) are both covered:
 *   - POST-SPEND (`linkGenerationToWorkspace`): the generation is already paid, so a missing voice
 *     pin LINKS with `lens_version_id: null` + the reason recorded — never a silent feed no-show.
 *   - PRE-SPEND (`createStoryboardFeedItem`): nothing is charged yet, so it REFUSES with the named
 *     reason (surfaced by `executeGenerateVideo` as "Storyboard could not be saved: <reason>").
 */
const { resolveApprovedLensVersionMock } = vi.hoisted(() => ({
  resolveApprovedLensVersionMock: vi.fn(),
}))
vi.mock('@/lib/lens/approved-lens', () => ({
  resolveApprovedLensVersion: resolveApprovedLensVersionMock,
}))

const WS = 'ws-1'
const OTHER_WS = 'ws-2'
const ACTOR = 'actor-1'
const GEN = 'gen-1'

const definitive = (id: string, lensType = 'master'): ApprovedLensResolution =>
  ({ outcome: 'definitive', version: { id, version_number: 2, is_definitive: true, lens_type: lensType, json_payload: {} } })
const newestCurrent = (id: string): ApprovedLensResolution =>
  ({ outcome: 'newest_current', version: { id, version_number: 3, is_definitive: false, lens_type: 'sample', json_payload: {} } })

interface Captured {
  inserts: Record<string, Array<Record<string, unknown>>>
  updates: Array<{ table: string; payload: Record<string, unknown>; eqs: Array<[string, unknown]> }>
  /** Every table handed to `.from()` — pins that the lens read goes through the resolver only. */
  tablesRead: string[]
}

/** The metadata the bridge stamps on a run, for the unpinned-reason assertions. */
const runMeta = (run: Record<string, unknown> | undefined) =>
  (run?.metadata as { agent_media?: Record<string, unknown> } | undefined)?.agent_media

/**
 * A chainable fake service client. `cfg` decides what the various reads resolve to; all inserts and
 * updates are captured for assertions. `lensResolution` drives the mocked resolver.
 */
function makeClient(cfg: {
  genRow?: Record<string, unknown> | null
  existingFeed?: { id: string; run_id: string; content_class?: string | null } | null
  lensId?: string | null
  /** Simulate a failed `client_workspaces` read (finding: a discarded error read as "no lens"). */
  wsReadFails?: boolean
  lensResolution?: ApprovedLensResolution
  formatSpecId?: string | null
  runInsertFails?: boolean
}) {
  const captured: Captured = { inserts: {}, updates: [], tablesRead: [] }

  resolveApprovedLensVersionMock.mockReset()
  resolveApprovedLensVersionMock.mockResolvedValue(
    cfg.lensResolution ?? { outcome: 'none', version: null },
  )

  function builder(table: string) {
    const eqs: Array<[string, unknown]> = []
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = (col: string, val: unknown) => {
      eqs.push([col, val])
      return b
    }
    b.order = () => b
    b.limit = () => b
    b.maybeSingle = async () => {
      if (table === 'content_outputs') return { data: cfg.existingFeed ?? null, error: null }
      if (table === 'client_workspaces') {
        if (cfg.wsReadFails) return { data: null, error: { message: 'boom' } }
        return { data: { lens_id: cfg.lensId ?? null }, error: null }
      }
      if (table === 'format_specs')
        return { data: cfg.formatSpecId ? { id: cfg.formatSpecId } : null, error: null }
      if (table === 'ai_avatar_generations' || table === 'ai_video_generations')
        return { data: cfg.genRow ?? null, error: null }
      return { data: null, error: null }
    }
    b.insert = (payload: Record<string, unknown>) => {
      ;(captured.inserts[table] ??= []).push(payload)
      return {
        select: () => ({
          single: async () => {
            if (table === 'runs') {
              if (cfg.runInsertFails) return { data: null, error: { message: 'boom' } }
              return { data: { id: 'run-new' }, error: null }
            }
            return { data: { id: 'co-new' }, error: null }
          },
        }),
      }
    }
    b.update = (payload: Record<string, unknown>) => {
      const localEqs: Array<[string, unknown]> = []
      const u: Record<string, unknown> = {}
      u.eq = (col: string, val: unknown) => {
        localEqs.push([col, val])
        captured.updates.push({ table, payload, eqs: localEqs })
        return Promise.resolve({ error: null })
      }
      return u
    }
    return b
  }

  const client = {
    from: (t: string) => {
      captured.tablesRead.push(t)
      return builder(t)
    },
  } as unknown as SupabaseClient
  return { client, captured }
}

const GEN_COMPLETED = { status: 'completed', video_url: 'https://cdn/x.mp4', client_workspace_id: null }

function linkParams(client: SupabaseClient) {
  return {
    serviceClient: client,
    workspaceId: WS,
    actorUserId: ACTOR,
    generationRef: { table: 'ai_avatar_generations' as const, id: GEN },
    modality: 'video' as const,
  }
}

beforeEach(() => vi.restoreAllMocks())

describe('linkGenerationToWorkspace (POST-SPEND: a paid generation is never lost from the feed)', () => {
  it('happy path: creates a run pinned to the DEFINITIVE version and stamps the generation row', async () => {
    const { client, captured } = makeClient({
      genRow: GEN_COMPLETED,
      existingFeed: null,
      lensId: 'lens-1',
      lensResolution: definitive('lv-approved'),
      formatSpecId: 'fs-1',
    })

    const res = await linkGenerationToWorkspace(linkParams(client))

    expect(res.linked).toBe(true)
    expect(res.created).toBe(true)
    expect(res.contentOutputId).toBe('co-new')
    expect(res.runId).toBe('run-new')

    // Run anchored to the human actor + workspace, pinned to the RESOLVED approved version.
    const run = captured.inserts.runs?.[0]
    expect(run).toMatchObject({
      publisher_id: ACTOR,
      lens_version_id: 'lv-approved',
      format_spec_id: 'fs-1',
      client_workspace_id: WS,
      status: 'completed',
    })
    // A PINNED run carries no unpinned-reason marker — its presence IS the no-voice signal, so a
    // pinned run must not wear it.
    expect(runMeta(run)).not.toHaveProperty('lens_unpinned_reason')

    // ENG-447 U4 (R18, AE7) — the explicit NO-TEXT record. This payload is a pointer to a
    // generated media file with no reader-facing prose in it, and it never passes through a filter
    // seam, so nothing else in the system would ever say so. Five completed video runs in the 30
    // days to 2026-08-29 were this exact shape and wrote nothing at all; "no record" cannot
    // distinguish "no text" from "a field reader is missing", and that ambiguity is the defect.
    expect(hasNoReaderFacingTextRecord(run!.metadata)).toBe(true)
    expect((run!.metadata as Record<string, unknown>)[SLOP_NO_TEXT_KEY]).toMatchObject({
      reason: 'no-reader-facing-text',
      payloadKind: 'agent_media',
    })
    // …and the agent_media block it rides beside is untouched.
    expect(runMeta(run)).toMatchObject({ id: GEN, modality: 'video' })

    // The resolution came from the ONE spine, keyed on the workspace's lens…
    expect(resolveApprovedLensVersionMock).toHaveBeenCalledWith(client, 'lens-1')
    // …and NOT from a direct `lens_versions` read — the newest-`is_current` query this replaces
    // pinned an unapproved draft after every re-generate. Reintroducing it must fail here.
    expect(captured.tablesRead).not.toContain('lens_versions')

    // Feed row carries the workspace id, the completed url, and the idempotency key.
    const co = captured.inserts.content_outputs?.[0]
    expect(co).toMatchObject({
      run_id: 'run-new',
      client_workspace_id: WS,
      video_status: 'completed',
      video_url: 'https://cdn/x.mp4',
    })
    expect((co!.content as Record<string, unknown>).source_generation_id).toBe(GEN)

    // Generation row stamped with the workspace id.
    const stamp = captured.updates.find(
      (u) => u.table === 'ai_avatar_generations' && 'client_workspace_id' in u.payload,
    )
    expect(stamp?.payload.client_workspace_id).toBe(WS)
  })

  it('pins the newest_current version for personal workspaces (sample/qa lenses with no definitive row)', async () => {
    const { client, captured } = makeClient({
      genRow: GEN_COMPLETED,
      lensId: 'lens-1',
      lensResolution: newestCurrent('lv-current'),
      formatSpecId: 'fs-1',
    })
    const res = await linkGenerationToWorkspace(linkParams(client))
    expect(res.linked).toBe(true)
    expect(captured.inserts.runs?.[0]?.lens_version_id).toBe('lv-current')
  })

  it('a LEGACY definitive qa/sample row pins definitive-first — personal aligns with the shared resolver', async () => {
    // ~50 pre-existing qa/sample versions carry is_definitive from before the master-only
    // promotion rule. The resolver has served those definitive-first for orchestrator and
    // brand-identity since #511 (R26); the bridge aligning with it — rather than freezing at the
    // old newest-current read — is that same rule, documented here on purpose.
    const { client, captured } = makeClient({
      genRow: GEN_COMPLETED,
      lensId: 'lens-1',
      lensResolution: definitive('lv-legacy-qa', 'qa'),
      formatSpecId: 'fs-1',
    })
    const res = await linkGenerationToWorkspace(linkParams(client))
    expect(res.linked).toBe(true)
    expect(captured.inserts.runs?.[0]?.lens_version_id).toBe('lv-legacy-qa')
  })

  it('a still-processing generation lands a processing feed row with no url', async () => {
    const { client, captured } = makeClient({
      genRow: { status: 'processing', video_url: null, client_workspace_id: null },
      lensId: 'lens-1',
      lensResolution: definitive('lv-approved'),
      formatSpecId: 'fs-1',
    })
    const res = await linkGenerationToWorkspace(linkParams(client))
    expect(res.linked).toBe(true)
    const co = captured.inserts.content_outputs?.[0]
    expect(co!.video_status).toBe('processing')
    expect('video_url' in co!).toBe(false)
    // The anchor run tracks the same in-flight state (NOT a blanket 'completed'), so the in-flight
    // watcher shows it pending rather than firing a premature completion toast.
    expect(captured.inserts.runs?.[0]?.status).toBe('processing')
  })

  it('idempotent: an existing feed row is synced, not duplicated', async () => {
    const { client, captured } = makeClient({
      genRow: { ...GEN_COMPLETED, client_workspace_id: WS },
      existingFeed: { id: 'co-old', run_id: 'run-old' },
      lensId: 'lens-1',
      lensResolution: definitive('lv-approved'),
      formatSpecId: 'fs-1',
    })

    const res = await linkGenerationToWorkspace(linkParams(client))

    expect(res.linked).toBe(true)
    expect(res.created).toBe(false)
    expect(res.contentOutputId).toBe('co-old')
    // No new run / content_outputs created.
    expect(captured.inserts.runs).toBeUndefined()
    expect(captured.inserts.content_outputs).toBeUndefined()
    // The existing feed row was updated with the completed state.
    const coUpdate = captured.updates.find((u) => u.table === 'content_outputs')
    expect(coUpdate?.payload).toMatchObject({ video_status: 'completed', video_url: 'https://cdn/x.mp4' })
  })

  // ─── The no-pin arms: LINK with lens_version_id null + the reason recorded — one test PER
  // outcome, because a compound fixture would let two outcomes collapse into one and survive. ───

  it('awaiting_promotion LINKS with a null pin + the reason recorded — never a silent paid no-show, never a draft', async () => {
    const { client, captured } = makeClient({
      genRow: GEN_COMPLETED,
      existingFeed: null,
      lensId: 'lens-1',
      lensResolution: { outcome: 'awaiting_promotion', version: null },
      formatSpecId: 'fs-1',
    })
    const res = await linkGenerationToWorkspace(linkParams(client))
    expect(res.linked).toBe(true)
    expect(res.created).toBe(true)
    const run = captured.inserts.runs?.[0]
    expect(run?.lens_version_id).toBeNull()
    expect(runMeta(run)?.lens_unpinned_reason).toMatch(/awaiting promotion/i)
    // The feed row exists — the paid generation is visible in the workspace.
    expect(captured.inserts.content_outputs?.[0]).toMatchObject({ client_workspace_id: WS })
  })

  it('a resolver ERROR links with a null pin and records that the READ failed, not "no lens"', async () => {
    const { client, captured } = makeClient({
      genRow: GEN_COMPLETED,
      lensId: 'lens-1',
      lensResolution: { outcome: 'error', version: null },
      formatSpecId: 'fs-1',
    })
    const res = await linkGenerationToWorkspace(linkParams(client))
    expect(res.linked).toBe(true)
    const run = captured.inserts.runs?.[0]
    expect(run?.lens_version_id).toBeNull()
    expect(runMeta(run)?.lens_unpinned_reason).toMatch(/resolution failed/i)
  })

  it('a lens with no versions links with a null pin + its own reason', async () => {
    const { client, captured } = makeClient({
      genRow: GEN_COMPLETED,
      lensId: 'lens-1',
      lensResolution: { outcome: 'none', version: null },
      formatSpecId: 'fs-1',
    })
    const res = await linkGenerationToWorkspace(linkParams(client))
    expect(res.linked).toBe(true)
    expect(runMeta(captured.inserts.runs?.[0])?.lens_unpinned_reason).toMatch(/no versions/i)
  })

  it('a workspace with no lens links with a null pin, without calling the resolver', async () => {
    const { client, captured } = makeClient({
      genRow: GEN_COMPLETED,
      lensId: null,
      formatSpecId: 'fs-1',
    })
    const res = await linkGenerationToWorkspace(linkParams(client))
    expect(res.linked).toBe(true)
    expect(resolveApprovedLensVersionMock).not.toHaveBeenCalled()
    expect(runMeta(captured.inserts.runs?.[0])?.lens_unpinned_reason).toMatch(/no lens/i)
  })

  it('a FAILED client_workspaces read is not "workspace has no lens" — its reason says retryable', async () => {
    // The old read destructured `data` alone, so a transient failure wore the genuine-absence
    // label. The two are different facts and the recorded reason must keep them apart.
    const { client, captured } = makeClient({
      genRow: GEN_COMPLETED,
      wsReadFails: true,
      formatSpecId: 'fs-1',
    })
    const res = await linkGenerationToWorkspace(linkParams(client))
    expect(res.linked).toBe(true)
    expect(resolveApprovedLensVersionMock).not.toHaveBeenCalled()
    const reason = runMeta(captured.inserts.runs?.[0])?.lens_unpinned_reason
    expect(reason).toMatch(/lookup failed/i)
    expect(reason).not.toMatch(/has no lens/i)
  })

  it('still refuses when no active format spec exists — runs.format_spec_id has no meaningful absence', async () => {
    const { client, captured } = makeClient({
      genRow: GEN_COMPLETED,
      lensId: 'lens-1',
      lensResolution: definitive('lv-approved'),
      formatSpecId: null,
    })
    const res = await linkGenerationToWorkspace(linkParams(client))
    expect(res.linked).toBe(false)
    expect(res.reason).toMatch(/format spec/i)
    expect(captured.inserts.runs).toBeUndefined()
    // But the generation row was still stamped with the workspace id (best-effort attribution).
    expect(captured.updates.some((u) => u.payload.client_workspace_id === WS)).toBe(true)
  })

  it('returns not-linked when the run insert fails, without inserting a content_output', async () => {
    const { client, captured } = makeClient({
      genRow: GEN_COMPLETED,
      lensId: 'lens-1',
      lensResolution: definitive('lv-approved'),
      formatSpecId: 'fs-1',
      runInsertFails: true,
    })
    const res = await linkGenerationToWorkspace(linkParams(client))
    expect(res.linked).toBe(false)
    expect(res.reason).toMatch(/run/i)
    expect(captured.inserts.content_outputs).toBeUndefined()
  })
})

describe('linkGenerationToWorkspace on an existing card (ENG-2194)', () => {
  it('fills the class on a card that has none', async () => {
    const { client, captured } = makeClient({
      genRow: GEN_COMPLETED,
      existingFeed: { id: 'co-1', run_id: 'run-1', content_class: null },
    })
    const res = await linkGenerationToWorkspace({ ...linkParams(client), contentClass: 'creative' })
    expect(res).toMatchObject({ linked: true, created: false })
    const co = captured.updates.find((u) => u.table === 'content_outputs')
    expect(co?.payload).toMatchObject({ content_class: 'creative' })
    expect(captured.inserts.content_outputs).toBeUndefined()
  })

  it('never changes a class that is already set, and adds none when the caller has none', async () => {
    const set = makeClient({ genRow: GEN_COMPLETED, existingFeed: { id: 'co-1', run_id: 'run-1', content_class: 'factual' } })
    await linkGenerationToWorkspace({ ...linkParams(set.client), contentClass: 'creative' })
    expect('content_class' in set.captured.updates.find((u) => u.table === 'content_outputs')!.payload).toBe(false)

    const none = makeClient({ genRow: GEN_COMPLETED, existingFeed: { id: 'co-1', run_id: 'run-1', content_class: null } })
    await linkGenerationToWorkspace(linkParams(none.client))
    expect('content_class' in none.captured.updates.find((u) => u.table === 'content_outputs')!.payload).toBe(false)
  })
})

describe('createStoryboardFeedItem (PRE-SPEND: refuses, with the reason the operator will see)', () => {
  const SECTION = { scene_id: 's-1', title: 't', narration: 'n' } as never

  function storyboardParams(client: SupabaseClient) {
    return {
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      sections: [SECTION],
      title: 'Storyboard',
    }
  }

  it('pins the storyboard run to the resolved approved version', async () => {
    const { client, captured } = makeClient({
      lensId: 'lens-1',
      lensResolution: definitive('lv-approved'),
      formatSpecId: 'fs-1',
    })
    const res = await createStoryboardFeedItem(storyboardParams(client))
    expect(res.ok).toBe(true)
    expect(captured.inserts.runs?.[0]?.lens_version_id).toBe('lv-approved')
  })

  it('awaiting_promotion REFUSES the storyboard — no credits are lost, and the reason is named', async () => {
    const { client, captured } = makeClient({
      lensId: 'lens-1',
      lensResolution: { outcome: 'awaiting_promotion', version: null },
      formatSpecId: 'fs-1',
    })
    const res = await createStoryboardFeedItem(storyboardParams(client))
    expect(res.ok).toBe(false)
    expect(res.reason).toMatch(/awaiting promotion/i)
    expect(captured.inserts.runs).toBeUndefined()
  })

  it('a resolver ERROR refuses too (fail-closed pre-spend), named as a read failure', async () => {
    const { client, captured } = makeClient({
      lensId: 'lens-1',
      lensResolution: { outcome: 'error', version: null },
      formatSpecId: 'fs-1',
    })
    const res = await createStoryboardFeedItem(storyboardParams(client))
    expect(res.ok).toBe(false)
    expect(res.reason).toMatch(/resolution failed/i)
    expect(captured.inserts.runs).toBeUndefined()
  })

  it('a missing format spec refuses with ITS reason even when the pin resolved', async () => {
    // One negative fixture per conjunct: pin present, spec absent — proves the spec arm refuses on
    // its own and its reason is not swallowed by the lens arm.
    const { client, captured } = makeClient({
      lensId: 'lens-1',
      lensResolution: definitive('lv-approved'),
      formatSpecId: null,
    })
    const res = await createStoryboardFeedItem(storyboardParams(client))
    expect(res.ok).toBe(false)
    expect(res.reason).toMatch(/format spec/i)
    expect(captured.inserts.runs).toBeUndefined()
  })
})

describe('syncGenerationFeedRow', () => {
  it('updates the existing feed row from the latest generation state', async () => {
    const { client, captured } = makeClient({
      genRow: { status: 'completed', video_url: 'https://permanent/x.mp4', client_workspace_id: WS },
      existingFeed: { id: 'co-1', run_id: 'run-1' },
    })
    const res = await syncGenerationFeedRow(client, { table: 'ai_avatar_generations', id: GEN, workspaceId: WS })
    expect(res.synced).toBe(true)
    const upd = captured.updates.find((u) => u.table === 'content_outputs')
    expect(upd?.payload).toMatchObject({ video_status: 'completed', video_url: 'https://permanent/x.mp4' })
    // The anchor run is advanced in lockstep so the in-flight watcher fires the completion.
    const runUpd = captured.updates.find((u) => u.table === 'runs')
    expect(runUpd?.payload).toMatchObject({ status: 'completed' })
  })

  it('markFailed forces a terminal failed feed + run even when the generation still reads completed', async () => {
    // The reupload give-up case: render succeeded but the deliverable is permanently lost, so the
    // feed row + its anchor run must go terminal-failed rather than sit at 'processing' forever.
    const { client, captured } = makeClient({
      genRow: { status: 'completed', video_url: 'https://cdn/x.mp4', client_workspace_id: WS },
      existingFeed: { id: 'co-1', run_id: 'run-1' },
    })
    const res = await syncGenerationFeedRow(client, {
      table: 'ai_video_generations',
      id: GEN,
      workspaceId: WS,
      markFailed: true,
    })
    expect(res.synced).toBe(true)
    const co = captured.updates.find((u) => u.table === 'content_outputs')
    expect(co?.payload).toMatchObject({ video_status: 'failed' })
    expect('video_url' in co!.payload).toBe(false) // no url carried for a failed terminal
    const runUpd = captured.updates.find((u) => u.table === 'runs')
    expect(runUpd?.payload).toMatchObject({ status: 'failed' })
  })

  it('backfills a missing feed row when the actor is known (reconciler create-or-sync)', async () => {
    const { client, captured } = makeClient({
      genRow: { status: 'completed', video_url: 'https://permanent/x.mp4', client_workspace_id: WS },
      existingFeed: null, // inline link was missed
      lensId: 'lens-1',
      lensResolution: definitive('lv-approved'),
      formatSpecId: 'fs-1',
    })
    const res = await syncGenerationFeedRow(client, {
      table: 'ai_video_generations',
      id: GEN,
      workspaceId: WS,
      actorUserId: ACTOR, // known actor → backfill instead of no-op
    })
    expect(res.synced).toBe(true)
    expect(res.created).toBe(true)
    expect(captured.inserts.content_outputs?.[0]).toMatchObject({ client_workspace_id: WS, video_status: 'completed' })
  })

  it('ENG-2194: a card make_ad already opened is only updated, never replaced by a card with no class', async () => {
    const { client, captured } = makeClient({
      genRow: { status: 'completed', video_url: 'https://permanent/ad.mp4', client_workspace_id: WS },
      existingFeed: { id: 'co-ad', run_id: 'run-ad' },
      formatSpecId: 'fs-1',
    })
    const res = await syncGenerationFeedRow(client, {
      table: 'ai_video_generations',
      id: GEN,
      workspaceId: WS,
      actorUserId: ACTOR, // the save step always knows the actor, so the backfill leg is armed
    })
    expect(res).toEqual({ synced: true })
    expect(captured.inserts.content_outputs).toBeUndefined()
    expect(captured.inserts.runs).toBeUndefined()
    const co = captured.updates.find((u) => u.table === 'content_outputs')
    expect(co?.payload).toEqual({ video_status: 'completed', video_url: 'https://permanent/ad.mp4' })
    expect('content_class' in co!.payload).toBe(false)
  })

  it('is a no-op when no feed row exists AND no actor is given (non-agent generation)', async () => {
    const { client, captured } = makeClient({
      genRow: { status: 'completed', video_url: 'https://permanent/x.mp4', client_workspace_id: WS },
      existingFeed: null,
    })
    const res = await syncGenerationFeedRow(client, { table: 'ai_avatar_generations', id: GEN, workspaceId: OTHER_WS })
    expect(res.synced).toBe(false)
    expect(captured.updates.find((u) => u.table === 'content_outputs')).toBeUndefined()
    expect(captured.inserts.content_outputs).toBeUndefined()
  })
})
