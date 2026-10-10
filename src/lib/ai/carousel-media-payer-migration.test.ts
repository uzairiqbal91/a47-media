/**
 * ENG-1152 — the migration that lets a carousel edit / layer split charge the workspace's client
 * account while the job stays owned by the acting human. A rolled-back run of every scenario on the
 * staging database (charge, replay, release, settle, reconcile, default, foreign payer) backs this;
 * these pins keep the shape from drifting.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(resolve(process.cwd(), 'supabase/migrations', name), 'utf8')
const migration = read('20261010_01_carousel_media_workspace_payer.sql')
const usageRpcs = read('20261007_03_usage_rpcs_in_cents.sql')

function fn(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE FUNCTION public.${name}(`)
  const alt = start >= 0 ? start : sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  expect(alt, `${name} defined`).toBeGreaterThanOrEqual(0)
  const end = sql.indexOf('$function$;', alt)
  return sql.slice(alt, end)
}

describe('ENG-1152 carousel media payer migration', () => {
  it('is one transaction and replaces the old signatures (no overload ambiguity for old callers)', () => {
    expect(migration).toMatch(/^BEGIN;$/m)
    expect(migration).toMatch(/^COMMIT;$/m)
    expect(migration).toContain('DROP FUNCTION IF EXISTS public.queue_seedream_image_edit(\n  uuid, uuid, text, uuid, uuid, integer, text, text, jsonb, jsonb, text, uuid\n);')
    expect(migration).toContain('DROP FUNCTION IF EXISTS public.reserve_image_layer_credits(uuid, uuid);')
    expect(migration).toContain('DROP FUNCTION IF EXISTS public.queue_image_layer_decomposition(\n  uuid, text, uuid, uuid, integer, uuid, text, text, text, text\n);')
    expect(migration.match(/^  p_billing_publisher_id uuid DEFAULT NULL$/gm)).toHaveLength(3)
    // Additive: no table change, and no existing charge row is rewritten.
    expect(migration).not.toContain('ALTER TABLE')
    expect(migration).not.toMatch(/UPDATE public\.(credit_transactions|seedream_image_edit_billing|image_layer_billing)\b/)
  })

  it('the edit is owned by the actor; the hold, ledger row and billing row use the payer', () => {
    const edit = fn(migration, 'queue_seedream_image_edit')
    expect(edit).toContain('v_payer uuid := coalesce(p_billing_publisher_id, p_publisher_id);')
    expect(edit).toContain("public.usage_take(v_payer, v_reserve, 'se:' || v_billing_id::text)")
    expect(edit).toMatch(/INSERT INTO public\.seedream_image_edits \([\s\S]*?\) VALUES \(\s*p_publisher_id,/)
    expect(edit).toContain("VALUES (v_transaction_id, v_payer, 'reservation'")
    expect(edit).toContain("VALUES (v_billing_id, v_job.id, v_payer, 'reserved'")
  })

  it('the layer split is owned by the actor; the hold, ledger row and billing row use the payer', () => {
    const reserve = fn(migration, 'reserve_image_layer_credits')
    expect(reserve).toContain('v_job.publisher_id <> p_publisher_id')
    expect(reserve).toContain("public.usage_take(v_payer, v_reserve, 'il:' || v_billing_id::text)")
    expect(reserve).toContain("VALUES (v_transaction_id, v_payer, 'reservation'")
    expect(reserve).toContain("VALUES (v_billing_id, p_decomposition_id, v_payer, 'reserved'")
    const queue = fn(migration, 'queue_image_layer_decomposition')
    expect(queue).toContain('public.reserve_image_layer_credits(v_job_id, p_publisher_id, p_billing_publisher_id)')
  })

  it('a replay is checked before any charge and never charges again', () => {
    const edit = fn(migration, 'queue_seedream_image_edit')
    expect(edit.indexOf('WHERE e.request_key = p_request_key')).toBeLessThan(edit.indexOf('usage_take'))
    const reserve = fn(migration, 'reserve_image_layer_credits')
    expect(reserve.indexOf('IF v_job.billing_id IS NOT NULL THEN')).toBeLessThan(reserve.indexOf('usage_take'))
  })

  it('a payer other than the owner must be the workspace billing account', () => {
    for (const name of ['queue_seedream_image_edit', 'reserve_image_layer_credits']) {
      const body = fn(migration, name)
      expect(body).toContain('w.billing_publisher_id = v_payer OR (w.is_personal IS TRUE AND w.created_by = v_payer)')
      expect(body.indexOf('payer is not this workspace')).toBeLessThan(body.indexOf('usage_take'))
    }
  })

  it('keeps every function service-role only', () => {
    expect(migration.match(/REVOKE ALL ON FUNCTION/g)).toHaveLength(3)
    expect(migration).toContain('FROM PUBLIC, anon, authenticated;')
    expect(migration.match(/TO service_role;/g)).toHaveLength(3)
  })

  it('every refund path still pays back the billing row account on the same charge ref', () => {
    // These are unchanged by ENG-1152; the payer is right only because they read the billing row.
    for (const name of ['settle_image_layer_credits', 'release_image_layer_reservation', 'reconcile_image_layer_provider_outcome']) {
      const body = fn(usageRpcs, name)
      expect(body).toContain("public.usage_give_back(v_billing.publisher_id")
      expect(body).toContain("'il:' || v_billing.id::text")
      expect(body).not.toContain('usage_give_back(v_job.publisher_id')
    }
    const release = fn(usageRpcs, 'release_seedream_image_edit')
    expect(release).toContain("public.usage_give_back(v_billing.publisher_id, v_billing.reserved_credits, 'se:' || v_billing.id::text)")
  })
})
