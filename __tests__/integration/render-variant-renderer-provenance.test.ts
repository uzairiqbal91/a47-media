/**
 * ENG-295 — selecting a render variant must stamp WHICH renderer made the pixels.
 *
 * ─── Why this has to execute the real function ───
 *
 * `carouselRequiresQaEvidence()` decides whether the carousel QA gate applies at all, and it keys
 * on `content_outputs.carousel_copy.render_metadata.renderer`. Nothing in TypeScript writes that
 * field during selection — `select_content_render_variant` does, in plpgsql. So a unit test can
 * only assert its own mock's shape, and the field it is asserting about is produced by SQL it never
 * runs. That is exactly how the defect shipped: #566 added a test proving the QA snapshot travels,
 * and the label beside it went on describing a different renderer.
 *
 * Measured on production 2026-08-13, across every selected variant: 5 rows said `html_css` while
 * the pixels were `ai_reference`, and 1 said nothing at all. Never once correct. The `(absent)`
 * row was a live client carousel whose gate was skipped entirely.
 *
 * ─── The two cases that matter ───
 *
 * 1. AI-only render → no label existed before, so the gate saw nothing and stood down.
 * 2. `compare` render → html wrote `renderer: 'html_css'` onto `carousel_copy`, then the AI variant
 *    was selected. The stale label survived, so the gate ran against the wrong renderer's evidence.
 *
 * Case 2 is the one a naive fix misses: it is not enough to fill an ABSENT field, the projection
 * has to OVERWRITE a wrong one.
 */
import { describe, it, expect, afterAll } from 'vitest'
import type { PoolClient } from 'pg'
import { asAdmin, asRole, closePool, seedUser, seedWorkspace, seedRun } from './db'

afterAll(closePool)

const SNAPSHOT = {
  version: 1,
  status: 'needs_review',
  renderedCount: 1,
  expectedCount: 1,
  reasonCodes: ['ai_generated_whole_slide', 'exact_copy_ocr_pending'],
  safeSummary: 'AI-reference slides rendered. Verify exact copy before selecting.',
  generatedAt: '2026-08-13T00:00:00.000Z',
  runId: 'run',
  contentOutputId: 'output',
  paletteStatus: 'unknown',
  slides: [],
}

/**
 * One carousel output with one slide, plus a selectable variant.
 * `priorRenderer` seeds what `carousel_copy.render_metadata.renderer` already says — null for the
 * AI-only case, 'html_css' for the stale-label case.
 */
async function seedSelectableVariant(
  db: PoolClient,
  opts: { method: 'html_css' | 'ai_reference'; priorRenderer: string | null },
): Promise<{ outputId: string; variantId: string }> {
  const userId = await seedUser(db)
  const workspaceId = await seedWorkspace(db, userId)
  const { runId } = await seedRun(db, userId, { workspaceId })

  const renderMetadata = opts.priorRenderer
    ? { renderer: opts.priorRenderer, version: 2 }
    : {}
  const carouselCopy = {
    slides: [{ position: 1, content: { headline: 'One' } }],
    render_metadata: renderMetadata,
  }

  // `content` is NOT NULL with no default — a fact only a real insert discovers.
  const { rows: output } = await db.query<{ id: string }>(
    `INSERT INTO content_outputs (run_id, client_workspace_id, content, carousel_copy, is_current, review_status)
     VALUES ($1, $2, $3, $4, true, 'pending_review') RETURNING id`,
    [runId, workspaceId, JSON.stringify({ headline: 'One' }), JSON.stringify(carouselCopy)],
  )
  const outputId = output[0].id

  const { rows: variant } = await db.query<{ id: string }>(
    `INSERT INTO content_render_variants
       (content_output_id, run_id, client_workspace_id, method, status, image_urls, qa_snapshot, render_metadata)
     VALUES ($1, $2, $3, $4, 'needs_review', $5, $6, $7) RETURNING id`,
    [
      outputId,
      runId,
      workspaceId,
      opts.method,
      JSON.stringify(['https://example.test/slide-1.png']),
      JSON.stringify(SNAPSHOT),
      JSON.stringify({ expected_count: 1 }),
    ],
  )
  return { outputId, variantId: variant[0].id }
}

async function recordedRenderer(db: PoolClient, outputId: string): Promise<string | null> {
  const { rows } = await db.query<{ renderer: string | null }>(
    `SELECT carousel_copy->'render_metadata'->>'renderer' AS renderer
     FROM content_outputs WHERE id = $1`,
    [outputId],
  )
  return rows[0].renderer
}

describe('select_content_render_variant stamps the renderer (ENG-295)', () => {
  it('fills the renderer when the output carried NO label — the case that disabled the gate', async () => {
    await asAdmin(async (db) => {
      const { outputId, variantId } = await seedSelectableVariant(db, {
        method: 'ai_reference',
        priorRenderer: null,
      })
      expect(await recordedRenderer(db, outputId)).toBeNull()

      await db.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ role: 'service_role' }),
      ])
      await db.query(`SELECT public.select_content_render_variant($1)`, [variantId])

      expect(await recordedRenderer(db, outputId)).toBe('ai_reference')
    })
  })

  it('OVERWRITES a stale html_css label when an AI variant is selected — the compare case', async () => {
    await asAdmin(async (db) => {
      const { outputId, variantId } = await seedSelectableVariant(db, {
        method: 'ai_reference',
        priorRenderer: 'html_css',
      })
      expect(await recordedRenderer(db, outputId)).toBe('html_css')

      await db.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ role: 'service_role' }),
      ])
      await db.query(`SELECT public.select_content_render_variant($1)`, [variantId])

      // Not merely "not null" — it must equal the variant that owns the pixels.
      expect(await recordedRenderer(db, outputId)).toBe('ai_reference')
    })
  })

  it('keeps the QA snapshot travelling with the pixels, alongside the renderer', async () => {
    await asAdmin(async (db) => {
      const { outputId, variantId } = await seedSelectableVariant(db, {
        method: 'ai_reference',
        priorRenderer: 'html_css',
      })
      await db.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ role: 'service_role' }),
      ])
      await db.query(`SELECT public.select_content_render_variant($1)`, [variantId])

      const { rows } = await db.query<{ status: string | null; renderer: string | null }>(
        `SELECT carousel_copy->'render_metadata'->'qa_snapshot'->>'status' AS status,
                carousel_copy->'render_metadata'->>'renderer' AS renderer
         FROM content_outputs WHERE id = $1`,
        [outputId],
      )
      // Both halves of the provenance, or the gate is judging one render by another's evidence.
      expect(rows[0].status).toBe('needs_review')
      expect(rows[0].renderer).toBe('ai_reference')
    })
  })

  it('leaves no selected variant on the table disagreeing with its output', async () => {
    // The invariant the backfill establishes and the projection maintains. Runs against whatever
    // this replay produced, so it also fails if the backfill statement is dropped from the file.
    await asAdmin(async (db) => {
      const { rows } = await db.query<{ mislabelled: string }>(
        `SELECT count(*)::text AS mislabelled
         FROM content_render_variants v
         JOIN content_outputs o ON o.id = v.content_output_id
         WHERE v.is_selected
           AND COALESCE(o.carousel_copy->'render_metadata'->>'renderer','') IS DISTINCT FROM v.method`,
      )
      expect(rows[0].mislabelled).toBe('0')
    })
  })

  it('is still service_role only', async () => {
    await expect(
      asRole('authenticated', null, (db) =>
        db.query(`SELECT public.select_content_render_variant($1)`, [
          '00000000-0000-0000-0000-000000000000',
        ]),
      ),
    ).rejects.toThrow()
  })
})
