/**
 * Route-boundary scaffolding for `POST /api/clients/[workspaceId]/editorial-guideline/generate` (U5).
 *
 * Helper behaviour (Config Seeder orchestration, validator pass-through) is
 * covered in `__tests__/lib/clients/editorial-guideline-seeder.test.ts`. The
 * route only adds the auth gate, the R1 Definitive-Master-Lens server-side
 * defense-in-depth, context assembly, and discriminator-to-HTTP mapping.
 */
import { describe, it, expect } from 'vitest'

describe('POST /api/clients/[workspaceId]/editorial-guideline/generate', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('400 with { error: no_definitive_master_lens } when workspace.lens_id is null')
  it.todo('400 with { error: no_definitive_master_lens } when no current+definitive master version exists')
  it.todo('500 with { error: ai_error, detail } on Config Seeder ai_error')
  it.todo(
    '422 with { error: validation_error, details: { missing, extra, type_mismatches } } on validator failure (B3 / api-010)',
  )
  it.todo('201 with { guideline_id, version_id, version_number, json_payload } on success')
  it.todo('writes a client_workspace_audit_log row with field=editorial_guideline_generated on success')
  // B4 / rel-003: advisory lock — a double-fire returns 409 immediately
  // without launching a second LLM run.
  it.todo(
    '409 with { error: generate_in_progress } when another generate is already running for this workspace (B4 / rel-003)',
  )
  // B4 / rel-003 guardrail: lock must release on LLM error so the next
  // attempt is not stuck.
  it.todo(
    'releases the advisory lock even when the Config Seeder throws (B4 / rel-003)',
  )

  it('exports maxDuration = 300 for the long-running Config Seeder', async () => {
    const mod = await import(
      '@/app/api/clients/[workspaceId]/editorial-guideline/generate/route'
    )
    expect(mod.maxDuration).toBe(300)
  })
})
