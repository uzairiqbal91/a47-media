import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { linkGenerationToWorkspace, syncGenerationFeedRow } from '../media-bridge'

const WS = 'ws-1'
const OTHER_WS = 'ws-2'
const ACTOR = 'actor-1'
const GEN = 'gen-1'

interface Captured {
  inserts: Record<string, Array<Record<string, unknown>>>
  updates: Array<{ table: string; payload: Record<string, unknown>; eqs: Array<[string, unknown]> }>
}

/**
 * A chainable fake service client. `cfg` decides what the various reads resolve to; all inserts and
 * updates are captured for assertions.
 */
function makeClient(cfg: {
  genRow?: Record<string, unknown> | null
  existingFeed?: { id: string; run_id: string } | null
  lensId?: string | null
  lensVersionId?: string | null
  formatSpecId?: string | null
  runInsertFails?: boolean
}) {
  const captured: Captured = { inserts: {}, updates: [] }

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
      if (table === 'client_workspaces') return { data: { lens_id: cfg.lensId ?? null }, error: null }
      if (table === 'lens_versions')
        return { data: cfg.lensVersionId ? { id: cfg.lensVersionId } : null, error: null }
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

  const client = { from: (t: string) => builder(t) } as unknown as SupabaseClient
  return { client, captured }
}

beforeEach(() => vi.restoreAllMocks())

describe('linkGenerationToWorkspace', () => {
  it('happy path: creates a run + content_outputs and stamps the generation row', async () => {
    const { client, captured } = makeClient({
      genRow: { status: 'completed', video_url: 'https://cdn/x.mp4', client_workspace_id: null },
      existingFeed: null,
      lensId: 'lens-1',
      lensVersionId: 'lv-1',
      formatSpecId: 'fs-1',
    })

    const res = await linkGenerationToWorkspace({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      generationRef: { table: 'ai_avatar_generations', id: GEN },
      modality: 'video',
    })

    expect(res.linked).toBe(true)
    expect(res.created).toBe(true)
    expect(res.contentOutputId).toBe('co-new')
    expect(res.runId).toBe('run-new')

    // Run anchored to the human actor + workspace, with run status tracking the generation state.
    const run = captured.inserts.runs?.[0]
    expect(run).toMatchObject({
      publisher_id: ACTOR,
      lens_version_id: 'lv-1',
      format_spec_id: 'fs-1',
      client_workspace_id: WS,
      status: 'completed',
    })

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

  it('a still-processing generation lands a processing feed row with no url', async () => {
    const { client, captured } = makeClient({
      genRow: { status: 'processing', video_url: null, client_workspace_id: null },
      lensId: 'lens-1',
      lensVersionId: 'lv-1',
      formatSpecId: 'fs-1',
    })
    const res = await linkGenerationToWorkspace({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      generationRef: { table: 'ai_avatar_generations', id: GEN },
      modality: 'video',
    })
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
      genRow: { status: 'completed', video_url: 'https://cdn/x.mp4', client_workspace_id: WS },
      existingFeed: { id: 'co-old', run_id: 'run-old' },
      lensId: 'lens-1',
      lensVersionId: 'lv-1',
      formatSpecId: 'fs-1',
    })

    const res = await linkGenerationToWorkspace({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      generationRef: { table: 'ai_avatar_generations', id: GEN },
      modality: 'video',
    })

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

  it('degrades to not-linked (no run created) when the workspace has no current lens version', async () => {
    const { client, captured } = makeClient({
      genRow: { status: 'completed', video_url: 'https://cdn/x.mp4', client_workspace_id: null },
      existingFeed: null,
      lensId: 'lens-1',
      lensVersionId: null, // no current version
      formatSpecId: 'fs-1',
    })
    const res = await linkGenerationToWorkspace({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      generationRef: { table: 'ai_avatar_generations', id: GEN },
      modality: 'video',
    })
    expect(res.linked).toBe(false)
    expect(res.reason).toMatch(/lens/i)
    expect(captured.inserts.runs).toBeUndefined()
    expect(captured.inserts.content_outputs).toBeUndefined()
    // But the generation row was still stamped with the workspace id (best-effort attribution).
    expect(captured.updates.some((u) => u.payload.client_workspace_id === WS)).toBe(true)
  })

  it('returns not-linked when the run insert fails, without inserting a content_output', async () => {
    const { client, captured } = makeClient({
      genRow: { status: 'completed', video_url: 'https://cdn/x.mp4', client_workspace_id: null },
      lensId: 'lens-1',
      lensVersionId: 'lv-1',
      formatSpecId: 'fs-1',
      runInsertFails: true,
    })
    const res = await linkGenerationToWorkspace({
      serviceClient: client,
      workspaceId: WS,
      actorUserId: ACTOR,
      generationRef: { table: 'ai_avatar_generations', id: GEN },
      modality: 'video',
    })
    expect(res.linked).toBe(false)
    expect(res.reason).toMatch(/run/i)
    expect(captured.inserts.content_outputs).toBeUndefined()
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
      lensVersionId: 'lv-1',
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
