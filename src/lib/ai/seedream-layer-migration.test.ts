import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20260908000100_image_layer_iteration_safety.sql'),
  'utf8',
)
const workflowMigration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20260908000200_image_layer_workflow_dispatch.sql'),
  'utf8',
)

describe('ENG-450 iteration safety migration', () => {
  it('enforces one unresolved paid job per source, including unknown provider outcomes', () => {
    expect(migration).toContain('CREATE UNIQUE INDEX image_layer_decompositions_one_active_ai_image')
    expect(migration).toContain('CREATE UNIQUE INDEX image_layer_decompositions_one_active_carousel_slide')
    expect(migration.match(/'provider_unknown'/g)?.length).toBeGreaterThanOrEqual(3)
    expect(migration).toContain("status IN (\n      'queued', 'processing', 'provider_unknown', 'persisting', 'persistence_incomplete'")
  })

  it('keeps reconciliation staff-only, evidence-backed, and service-role-only', () => {
    expect(migration).toContain('NOT public.is_staff(p_reconciled_by)')
    expect(migration).toContain('Layer reconciliation evidence is required')
    expect(migration).toContain("p_decision NOT IN ('provider_rejected', 'provider_accepted', 'inconclusive')")
    expect(migration).toContain('FROM PUBLIC, anon, authenticated')
    expect(migration).toContain('TO service_role')
  })

  it('does not refund an inconclusive or confirmed accepted provider request', () => {
    const inconclusive = migration.slice(
      migration.indexOf("IF p_decision = 'inconclusive'"),
      migration.indexOf("IF p_decision = 'provider_rejected'"),
    )
    expect(inconclusive).not.toContain('UPDATE public.credits')
    expect(migration).toContain("provider_outcome = 'accepted'")
    expect(migration).toContain("status = 'expired'")
  })
})

describe('ENG-450 workflow dispatch migration', () => {
  it('binds one workflow run to an exact job and scopes recovery by environment', () => {
    expect(workflowMigration).toContain('CREATE UNIQUE INDEX image_layer_decompositions_workflow_run')
    expect(workflowMigration).toContain('bind_image_layer_workflow_run')
    expect(workflowMigration).toContain('claim_image_layer_decomposition_by_id')
    expect(workflowMigration).toContain('origin_env = p_origin_env')
    expect(workflowMigration).toContain('workflow_run_id = trim(p_workflow_run_id)')
    expect(workflowMigration).toContain('workflow_started_at = NULL')
  })

  it('serializes provider claims and never requeues an uncertain provider request', () => {
    expect(workflowMigration).toContain('pg_advisory_xact_lock(450, 1)')
    expect(workflowMigration).toContain("provider_submitted_at IS NOT NULL")
    expect(workflowMigration).toContain("SET status = 'provider_unknown'")
    expect(workflowMigration).toContain("status = 'persistence_incomplete' AND provider_response IS NOT NULL")
  })

  it('keeps dispatch and recovery functions service-role-only', () => {
    expect(workflowMigration).toContain('FROM PUBLIC, anon, authenticated')
    expect(workflowMigration).toContain('TO service_role')
  })
})
