import type { PoolClient } from 'pg'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, closePool, getPool, seedRun, seedUser, seedWorkspace } from './db'

async function serviceConnection<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await getPool().connect()
  try {
    await db.query('SET ROLE service_role')
    return await fn(db)
  } finally {
    await db.query('RESET ROLE').catch(() => {})
    db.release()
  }
}

async function seedAssembly() {
  return asAdmin(async (db) => {
    const actorId = await seedUser(db)
    const workspaceId = await seedWorkspace(db, actorId)
    const { runId } = await seedRun(db, actorId, { workspaceId, status: 'draft' })
    const storyboard = {
      assembly_version: 7,
      sections: [
        { scene_id: '00000000-0000-4000-8000-00000000000a', title: 'A', duration: 5, narration: 'A', image_prompt: 'A' },
        { scene_id: '00000000-0000-4000-8000-00000000000b', title: 'B', duration: 5, narration: 'B', image_prompt: 'B' },
        { scene_id: '00000000-0000-4000-8000-00000000000c', title: 'C', duration: 5, narration: 'C', image_prompt: 'C' },
      ],
    }
    await db.query('UPDATE runs SET storyboard = $2 WHERE id = $1', [runId, storyboard])
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO content_outputs
         (run_id, client_workspace_id, content, language, review_status, video_status, is_current)
       VALUES ($1, $2, '{"kind":"agent_video_storyboard"}'::jsonb, 'en',
               'pending_review', 'storyboarding', true)
       RETURNING id`,
      [runId, workspaceId],
    )
    return { assemblyId: rows[0].id, workspaceId, runId }
  })
}

async function reorder(input: {
  assemblyId: string
  workspaceId: string
  expectedVersion: number
  orderedSceneIds: string[]
}) {
  return serviceConnection(async (db) => {
    const { rows } = await db.query<{ value: Record<string, unknown> }>(
      `SELECT public.reorder_agent_video_scenes($1, $2, $3, $4) AS value`,
      [input.assemblyId, input.workspaceId, input.expectedVersion, input.orderedSceneIds],
    )
    return rows[0].value
  })
}

async function editScene(input: {
  assemblyId: string
  workspaceId: string
  expectedVersion: number
  sceneId: string
  narration?: string | null
  imagePrompt?: string | null
}) {
  return serviceConnection(async (db) => {
    const { rows } = await db.query<{ value: Record<string, unknown> }>(
      `SELECT public.edit_agent_video_scene($1, $2, $3, $4, $5, $6) AS value`,
      [
        input.assemblyId,
        input.workspaceId,
        input.expectedVersion,
        input.sceneId,
        input.narration ?? null,
        input.imagePrompt ?? null,
      ],
    )
    return rows[0].value
  })
}

async function currentStoryboard(runId: string) {
  return asAdmin(async (db) => {
    const { rows } = await db.query<{ storyboard: Record<string, unknown> }>(
      'SELECT storyboard FROM runs WHERE id = $1',
      [runId],
    )
    return rows[0].storyboard
  })
}

afterAll(closePool)

describe('reorder_agent_video_scenes RPC', () => {
  it('backfills modern and legacy storyboards with durable unique IDs and version 1', async () => {
    const seeded = await asAdmin(async (db) => {
      const actorId = await seedUser(db)
      const workspaceId = await seedWorkspace(db, actorId)
      const modern = await seedRun(db, actorId, { workspaceId })
      const legacy = await seedRun(db, actorId, { workspaceId })
      const idOnly = await seedRun(db, actorId, { workspaceId })
      const preservedId = crypto.randomUUID()
      const duplicateId = crypto.randomUUID()
      const legacyKeptId = crypto.randomUUID()
      const legacyCopiedId = crypto.randomUUID()
      await db.query('UPDATE runs SET storyboard = $2 WHERE id = $1', [modern.runId, {
        sections: [
          { id: preservedId, title: 'A' },
          { scene_id: duplicateId, title: 'B' },
          { scene_id: duplicateId, title: 'C' },
          { title: 'D' },
        ],
      }])
      await db.query('UPDATE runs SET storyboard = $2 WHERE id = $1', [legacy.runId, {
        graphic_structure: { sections: [{ heading: 'One' }, { scene_id: legacyKeptId, heading: 'Two' }] },
      }])
      await db.query('UPDATE runs SET storyboard = $2 WHERE id = $1', [idOnly.runId, {
        assembly_version: 4,
        sections: [{ id: legacyCopiedId, title: 'ID only' }],
      }])
      for (const runId of [modern.runId, legacy.runId, idOnly.runId]) {
        await db.query(
          `INSERT INTO content_outputs
             (run_id, client_workspace_id, content, language, review_status, video_status, is_current)
           VALUES ($1, $2, '{"kind":"agent_video_storyboard"}'::jsonb, 'en',
                   'pending_review', 'storyboarding', true)`,
          [runId, workspaceId],
        )
      }

      const migration = readFileSync(
        join(process.cwd(), 'supabase/migrations/20260722170048_agent_video_scene_reorder_cas.sql'),
        'utf8',
      )
      const backfill = migration.match(/-- Stable scene identity[\s\S]*?(?=CREATE OR REPLACE FUNCTION)/)?.[0]
      expect(backfill).toBeTruthy()
      await db.query(backfill!)
      return {
        modern: modern.runId,
        legacy: legacy.runId,
        idOnly: idOnly.runId,
        preservedId,
        duplicateId,
        legacyKeptId,
        legacyCopiedId,
      }
    })

    const modern = await currentStoryboard(seeded.modern)
    const modernIds = (modern.sections as Array<{ scene_id: string }>).map((scene) => scene.scene_id)
    expect(modern.assembly_version).toBe(1)
    expect(modernIds[0]).toBe(seeded.preservedId)
    expect(modernIds[1]).toBe(seeded.duplicateId)
    expect(modernIds[2]).toMatch(/^[0-9a-f-]{36}$/)
    expect(modernIds[3]).toMatch(/^[0-9a-f-]{36}$/)
    expect(new Set(modernIds).size).toBe(modernIds.length)

    const legacy = await currentStoryboard(seeded.legacy)
    const legacyIds = (
      (legacy.graphic_structure as { sections: Array<{ scene_id: string }> }).sections
    ).map((scene) => scene.scene_id)
    expect(legacy.assembly_version).toBe(1)
    expect(legacyIds[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(legacyIds[1]).toBe(seeded.legacyKeptId)

    const idOnly = await currentStoryboard(seeded.idOnly)
    expect(idOnly.assembly_version).toBe(4)
    expect((idOnly.sections as Array<{ scene_id: string }>)[0].scene_id).toBe(seeded.legacyCopiedId)
  })

  it('atomically reorders the full stable-ID set and increments the version', async () => {
    const seed = await seedAssembly()
    const result = await reorder({
      ...seed,
      expectedVersion: 7,
      orderedSceneIds: ['00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'],
    })

    expect(result).toMatchObject({
      assemblyId: seed.assemblyId,
      previousVersion: 7,
      version: 8,
      orderedSceneIds: ['00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'],
    })
    const storyboard = await currentStoryboard(seed.runId)
    expect(storyboard.assembly_version).toBe(8)
    expect((storyboard.sections as Array<{ scene_id: string }>).map((scene) => scene.scene_id)).toEqual(
      ['00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'],
    )
  })

  it('does not rewrite an already-valid storyboard during the backfill', async () => {
    await asAdmin(async (db) => {
      const seed = await seedAssembly()
      const before = await db.query<{ xmin: string }>(
        'SELECT xmin::text FROM runs WHERE id = $1',
        [seed.runId],
      )
      const migration = readFileSync(
        join(process.cwd(), 'supabase/migrations/20260722170048_agent_video_scene_reorder_cas.sql'),
        'utf8',
      )
      const backfill = migration.match(/-- Stable scene identity[\s\S]*?(?=CREATE OR REPLACE FUNCTION)/)?.[0]
      await db.query(backfill!)
      const after = await db.query<{ xmin: string }>(
        'SELECT xmin::text FROM runs WHERE id = $1',
        [seed.runId],
      )
      expect(after.rows[0].xmin).toBe(before.rows[0].xmin)
    })
  })

  it('canonicalizes a JSON-string assembly version while preserving its positive value', async () => {
    await asAdmin(async (db) => {
      const seed = await seedAssembly()
      await db.query(
        `UPDATE runs
            SET storyboard = jsonb_set(storyboard, '{assembly_version}', '"7"'::jsonb, false)
          WHERE id = $1`,
        [seed.runId],
      )
      const before = await db.query<{ xmin: string }>(
        'SELECT xmin::text FROM runs WHERE id = $1',
        [seed.runId],
      )
      const migration = readFileSync(
        join(process.cwd(), 'supabase/migrations/20260722170048_agent_video_scene_reorder_cas.sql'),
        'utf8',
      )
      const backfill = migration.match(/-- Stable scene identity[\s\S]*?(?=CREATE OR REPLACE FUNCTION)/)?.[0]
      await db.query(backfill!)
      const after = await db.query<{
        xmin: string
        versionType: string
        versionValue: number
      }>(
        `SELECT xmin::text,
                jsonb_typeof(storyboard->'assembly_version') AS "versionType",
                (storyboard->>'assembly_version')::integer AS "versionValue"
           FROM runs
          WHERE id = $1`,
        [seed.runId],
      )
      expect(after.rows[0].xmin).not.toBe(before.rows[0].xmin)
      expect(after.rows[0].versionType).toBe('number')
      expect(after.rows[0].versionValue).toBe(7)
    })
  })

  it('canonicalizes padded mixed-case scene UUIDs and detects duplicates canonically', async () => {
    await asAdmin(async (db) => {
      const seed = await seedAssembly()
      const canonicalId = '00000000-0000-4000-8000-00000000000a'
      await db.query(
        `UPDATE runs
            SET storyboard = jsonb_set(
              storyboard,
              '{sections}',
              $2::jsonb,
              false
            )
          WHERE id = $1`,
        [
          seed.runId,
          JSON.stringify([
            { scene_id: `  ${canonicalId.toUpperCase()}  `, title: 'First' },
            { scene_id: canonicalId, title: 'Duplicate' },
          ]),
        ],
      )
      const migration = readFileSync(
        join(process.cwd(), 'supabase/migrations/20260722170048_agent_video_scene_reorder_cas.sql'),
        'utf8',
      )
      const backfill = migration.match(/-- Stable scene identity[\s\S]*?(?=CREATE OR REPLACE FUNCTION)/)?.[0]
      await db.query(backfill!)
      const storyboard = await currentStoryboard(seed.runId)
      const sceneIds = (storyboard.sections as Array<{ scene_id: string }>)
        .map((scene) => scene.scene_id)
      expect(sceneIds[0]).toBe(canonicalId)
      expect(sceneIds[1]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      expect(sceneIds[1]).not.toBe(canonicalId)
      expect(new Set(sceneIds).size).toBe(2)
    })
  })

  it('does not scan or rewrite storyboard-shaped runs outside current agent-video outputs', async () => {
    await asAdmin(async (db) => {
      const actorId = await seedUser(db)
      const workspaceId = await seedWorkspace(db, actorId)
      const unrelated = await seedRun(db, actorId, { workspaceId })
      await db.query('UPDATE runs SET storyboard = $2 WHERE id = $1', [
        unrelated.runId,
        { sections: [{ scene_id: 'not-a-uuid', title: 'Text carousel section' }] },
      ])
      await db.query(
        `INSERT INTO content_outputs
           (run_id, client_workspace_id, content, language, review_status, is_current)
         VALUES ($1, $2, '{"kind":"carousel"}'::jsonb, 'en', 'draft', true)`,
        [unrelated.runId, workspaceId],
      )
      const before = await db.query<{ xmin: string }>(
        'SELECT xmin::text FROM runs WHERE id = $1',
        [unrelated.runId],
      )
      const migration = readFileSync(
        join(process.cwd(), 'supabase/migrations/20260722170048_agent_video_scene_reorder_cas.sql'),
        'utf8',
      )
      const backfill = migration.match(/-- Stable scene identity[\s\S]*?(?=CREATE OR REPLACE FUNCTION)/)?.[0]
      await db.query(backfill!)
      const after = await db.query<{ xmin: string; storyboard: Record<string, unknown> }>(
        'SELECT xmin::text, storyboard FROM runs WHERE id = $1',
        [unrelated.runId],
      )
      expect(after.rows[0].xmin).toBe(before.rows[0].xmin)
      expect(after.rows[0].storyboard).toEqual({
        sections: [{ scene_id: 'not-a-uuid', title: 'Text carousel section' }],
      })
    })
  })

  it('allows exactly one concurrent reorder at the same expected version', async () => {
    const seed = await seedAssembly()
    const outcomes = await Promise.allSettled([
      reorder({ ...seed, expectedVersion: 7, orderedSceneIds: ['00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'] }),
      reorder({ ...seed, expectedVersion: 7, orderedSceneIds: ['00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000a'] }),
    ])

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1)
    expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1)
    const storyboard = await currentStoryboard(seed.runId)
    expect(storyboard.assembly_version).toBe(8)
  })

  it('preserves the legacy graphic_structure storage path and stable IDs', async () => {
    const seed = await seedAssembly()
    await asAdmin(async (db) => {
      await db.query(
        `UPDATE runs SET storyboard = jsonb_build_object(
           'assembly_version', 2,
           'graphic_structure', jsonb_build_object('sections', $2::jsonb)
         ) WHERE id = $1`,
        [seed.runId, JSON.stringify([
          { scene_id: '00000000-0000-4000-8000-00000000001a', heading: 'A' },
          { scene_id: '00000000-0000-4000-8000-00000000001b', heading: 'B' },
        ])],
      )
    })

    await reorder({
      ...seed,
      expectedVersion: 2,
      orderedSceneIds: ['00000000-0000-4000-8000-00000000001b', '00000000-0000-4000-8000-00000000001a'],
    })

    const storyboard = await currentStoryboard(seed.runId)
    expect(storyboard.sections).toBeUndefined()
    expect(storyboard.assembly_version).toBe(3)
    expect(
      ((storyboard.graphic_structure as { sections: Array<{ scene_id: string }> }).sections)
        .map((scene) => scene.scene_id),
    ).toEqual(['00000000-0000-4000-8000-00000000001b', '00000000-0000-4000-8000-00000000001a'])
  })

  it.each([
    {
      label: 'missing stored ID',
      sections: [{ scene_id: '00000000-0000-4000-8000-00000000000a' }, { title: 'missing' }],
      error: /without a stable scene ID/i,
    },
    {
      label: 'duplicate stored ID',
      sections: [{ scene_id: '00000000-0000-4000-8000-00000000000a' }, { scene_id: '00000000-0000-4000-8000-00000000000a' }],
      error: /duplicate stable scene IDs/i,
    },
  ])('fails closed for a storyboard with $label', async ({ sections, error }) => {
    const seed = await seedAssembly()
    await asAdmin(async (db) => {
      await db.query(
        `UPDATE runs SET storyboard = jsonb_build_object(
           'assembly_version', 7, 'sections', $2::jsonb
         ) WHERE id = $1`,
        [seed.runId, JSON.stringify(sections)],
      )
    })

    await expect(reorder({
      ...seed,
      expectedVersion: 7,
      orderedSceneIds: ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'],
    })).rejects.toThrow(error)
    expect((await currentStoryboard(seed.runId)).assembly_version).toBe(7)
  })

  it.each([
    { label: 'stale version', version: 6, ids: ['00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'] },
    { label: 'duplicate IDs', version: 7, ids: ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000c'] },
    { label: 'missing ID', version: 7, ids: ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'] },
    { label: 'foreign ID', version: 7, ids: ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-00000000000f'] },
    { label: 'blank ID', version: 7, ids: ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b', '   '] },
  ])('rejects $label without mutation', async ({ version, ids }) => {
    const seed = await seedAssembly()
    await expect(
      reorder({ ...seed, expectedVersion: version, orderedSceneIds: ids }),
    ).rejects.toThrow()

    const storyboard = await currentStoryboard(seed.runId)
    expect(storyboard.assembly_version).toBe(7)
    expect((storyboard.sections as Array<{ scene_id: string }>).map((scene) => scene.scene_id)).toEqual(
      ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-00000000000c'],
    )
  })

  it.each([
    {
      label: 'wrong workspace',
      mutate: async (_seed: Awaited<ReturnType<typeof seedAssembly>>) => crypto.randomUUID(),
    },
    {
      label: 'approved review',
      mutate: async (seed: Awaited<ReturnType<typeof seedAssembly>>) => {
        await asAdmin((db) => db.query(
          `UPDATE content_outputs SET review_status = 'approved' WHERE id = $1`,
          [seed.assemblyId],
        ))
        return seed.workspaceId
      },
    },
    {
      label: 'wrong video status',
      mutate: async (seed: Awaited<ReturnType<typeof seedAssembly>>) => {
        await asAdmin((db) => db.query(
          `UPDATE content_outputs SET video_status = 'rendering' WHERE id = $1`,
          [seed.assemblyId],
        ))
        return seed.workspaceId
      },
    },
    {
      label: 'wrong content kind',
      mutate: async (seed: Awaited<ReturnType<typeof seedAssembly>>) => {
        await asAdmin((db) => db.query(
          `UPDATE content_outputs SET content = '{"kind":"other"}'::jsonb WHERE id = $1`,
          [seed.assemblyId],
        ))
        return seed.workspaceId
      },
    },
  ])('rejects $label without mutation', async ({ mutate }) => {
    const seed = await seedAssembly()
    const workspaceId = await mutate(seed)
    await expect(reorder({
      ...seed,
      workspaceId,
      expectedVersion: 7,
      orderedSceneIds: ['00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'],
    })).rejects.toThrow()
    expect((await currentStoryboard(seed.runId)).assembly_version).toBe(7)
  })

  it('is callable only by service_role', async () => {
    const seed = await seedAssembly()
    const db = await getPool().connect()
    try {
      await db.query('SET ROLE authenticated')
      await expect(
        db.query('SELECT public.reorder_agent_video_scenes($1, $2, 7, $3)', [
          seed.assemblyId,
          seed.workspaceId,
          ['00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-00000000000a'],
        ]),
      ).rejects.toMatchObject({ code: '42501' })
    } finally {
      await db.query('RESET ROLE').catch(() => {})
      db.release()
    }
  })
})

describe('edit_agent_video_scene RPC', () => {
  it('patches only authoring fields by stable ID and increments the version', async () => {
    const seed = await seedAssembly()
    await asAdmin((db) => db.query(
      `UPDATE runs
          SET storyboard = jsonb_set(
            storyboard,
            '{sections,1}',
            storyboard #> '{sections,1}' || '{"render_status":"queued","generation_id":"gen-1","clip_url":"https://clip"}'::jsonb
          )
        WHERE id = $1`,
      [seed.runId],
    ))

    const result = await editScene({
      ...seed,
      expectedVersion: 7,
      sceneId: '00000000-0000-4000-8000-00000000000b',
      narration: 'Updated narration',
      imagePrompt: 'Updated prompt',
    })
    expect(result).toMatchObject({
      assemblyId: seed.assemblyId,
      previousVersion: 7,
      version: 8,
      sceneId: '00000000-0000-4000-8000-00000000000b',
    })
    const storyboard = await currentStoryboard(seed.runId)
    const scene = (storyboard.sections as Array<Record<string, unknown>>)[1]
    expect(scene).toMatchObject({
      scene_id: '00000000-0000-4000-8000-00000000000b',
      narration: 'Updated narration',
      image_prompt: 'Updated prompt',
      render_status: 'queued',
      generation_id: 'gen-1',
      clip_url: 'https://clip',
    })
  })

  it('allows exactly one edit/reorder writer at the same expected version', async () => {
    const seed = await seedAssembly()
    const outcomes = await Promise.allSettled([
      editScene({ ...seed, expectedVersion: 7, sceneId: '00000000-0000-4000-8000-00000000000a', narration: 'winner' }),
      reorder({ ...seed, expectedVersion: 7, orderedSceneIds: ['00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'] }),
    ])
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1)
    expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1)
    expect((await currentStoryboard(seed.runId)).assembly_version).toBe(8)
  })

  it.each([
    ['stale version', { expectedVersion: 6, sceneId: '00000000-0000-4000-8000-00000000000a', narration: 'x' }],
    ['foreign scene', { expectedVersion: 7, sceneId: '00000000-0000-4000-8000-00000000000f', narration: 'x' }],
    ['no patch', { expectedVersion: 7, sceneId: '00000000-0000-4000-8000-00000000000a' }],
    ['empty image prompt', { expectedVersion: 7, sceneId: '00000000-0000-4000-8000-00000000000a', imagePrompt: '   ' }],
    ['overlong narration', { expectedVersion: 7, sceneId: '00000000-0000-4000-8000-00000000000a', narration: 'x'.repeat(601) }],
    ['overlong image prompt', { expectedVersion: 7, sceneId: '00000000-0000-4000-8000-00000000000a', imagePrompt: 'x'.repeat(951) }],
  ])('rejects %s without mutation', async (_label, patch) => {
    const seed = await seedAssembly()
    await expect(editScene({ ...seed, ...patch })).rejects.toThrow()
    expect((await currentStoryboard(seed.runId)).assembly_version).toBe(7)
  })

  it.each([
    ['approved', `review_status = 'approved'`],
    ['published', `review_status = 'published'`],
    ['wrong video status', `video_status = 'rendering'`],
    ['wrong content kind', `content = '{"kind":"other"}'::jsonb`],
  ])('rejects %s state without mutation', async (_label, assignment) => {
    const seed = await seedAssembly()
    await asAdmin((db) => db.query(
      `UPDATE content_outputs SET ${assignment} WHERE id = $1`,
      [seed.assemblyId],
    ))
    await expect(editScene({
      ...seed,
      expectedVersion: 7,
      sceneId: '00000000-0000-4000-8000-00000000000a',
      narration: 'x',
    })).rejects.toThrow()
    expect((await currentStoryboard(seed.runId)).assembly_version).toBe(7)
  })

  it('is callable only by service_role', async () => {
    const seed = await seedAssembly()
    const db = await getPool().connect()
    try {
      await db.query('SET ROLE authenticated')
      await expect(
        db.query('SELECT public.edit_agent_video_scene($1, $2, 7, $3, $4, NULL)', [
          seed.assemblyId,
          seed.workspaceId,
          '00000000-0000-4000-8000-00000000000a',
          'x',
        ]),
      ).rejects.toMatchObject({ code: '42501' })
    } finally {
      await db.query('RESET ROLE').catch(() => {})
      db.release()
    }
  })
})
