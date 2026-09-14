import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20260909000100_seedream_targeted_edits.sql'),
  'utf8',
)
const idempotencyFollowUp = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20260909000200_harden_seedream_edit_idempotency.sql'),
  'utf8',
)

describe('ENG-450 targeted edit migration', () => {
  it('keeps edit records and billing functions service-role-only', () => {
    expect(migration).toContain('REVOKE ALL ON public.seedream_image_edits, public.seedream_image_edit_billing FROM PUBLIC, anon, authenticated')
    expect(migration).toContain('GRANT ALL ON public.seedream_image_edits, public.seedream_image_edit_billing TO service_role')
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.queue_seedream_image_edit')
    expect(migration).toContain('TO service_role')
    expect(migration).not.toContain('CREATE POLICY')
  })

  it('prevents a second unresolved paid edit for the same source', () => {
    expect(migration).toContain('CREATE UNIQUE INDEX seedream_image_edits_one_active_ai_image')
    expect(migration).toContain('CREATE UNIQUE INDEX seedream_image_edits_one_active_carousel_slide')
    expect(migration).toContain("'queued', 'processing', 'provider_unknown', 'persisting', 'persistence_incomplete'")
    expect(migration).toContain("RAISE EXCEPTION 'An edit is already active for this source'")
  })

  it('only reuses an idempotency key for the exact same edit request', () => {
    expect(migration).toContain('v_job.workspace_id IS DISTINCT FROM p_workspace_id')
    expect(migration).toContain('v_job.source_image_url <> p_source_image_url')
    expect(migration).toContain('v_job.instruction <> trim(p_instruction)')
    expect(migration).toContain('v_job.selection IS DISTINCT FROM p_selection')
    expect(migration).toContain('v_job.protected_areas IS DISTINCT FROM p_protected_areas')
    expect(migration).toContain("RAISE EXCEPTION 'Edit request key does not match this request'")
    expect(idempotencyFollowUp).toContain('CREATE OR REPLACE FUNCTION public.queue_seedream_image_edit')
    expect(idempotencyFollowUp).toContain("RAISE EXCEPTION 'Edit request key does not match this request'")
    expect(idempotencyFollowUp).toContain("RAISE EXCEPTION 'An edit is already active for this source'")
    expect(idempotencyFollowUp).toContain('REVOKE ALL ON FUNCTION public.queue_seedream_image_edit')
    expect(idempotencyFollowUp).toContain('TO service_role')
  })

  it('resumes persistence without sending the provider request again', () => {
    expect(migration).toContain("resume_persistence := v_job.status = 'persistence_incomplete'")
    expect(migration).toContain("SET status = CASE WHEN resume_persistence THEN 'persisting' ELSE 'processing' END")
    expect(migration).toContain('provider_response IS NOT NULL')
  })

  it('holds unknown provider outcomes for reconciliation instead of refunding them', () => {
    const unknownFunction = migration.slice(
      migration.indexOf('CREATE FUNCTION public.mark_seedream_image_edit_unknown'),
      migration.indexOf('CREATE FUNCTION public.reconcile_stale_seedream_image_edits'),
    )
    expect(unknownFunction).toContain("status = 'provider_unknown'")
    expect(unknownFunction).toContain("status = 'reconciliation_required'")
    expect(unknownFunction).not.toContain('UPDATE public.credits')
  })

  it('shares the provider concurrency cap with layer decomposition', () => {
    expect(migration).toContain('pg_advisory_xact_lock(450, 2)')
    expect(migration).toContain('FROM public.image_layer_decompositions')
    expect(migration).toContain('v_active >= p_provider_concurrency_limit')
  })
})
