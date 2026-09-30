import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const sql = readFileSync('supabase/migrations/20260930_02_seedance_face_slot_claim.sql', 'utf8')
const returnSql = readFileSync('supabase/migrations/20260930_03_return_seedance_overflow_to_byteplus.sql', 'utf8')

describe('seedance face slot claim', () => {
  it('locks the count and the claim in one transaction', () => {
    expect(sql).toContain("pg_advisory_xact_lock(hashtextextended('seedance_face_slot', 0))")
    expect(sql).toContain("status IN ('processing', 'downloading')")
    expect(sql).toContain("g.status = 'pending'")
    expect(sql).toContain("scan ->> 'verdict' = 'portrait'")
    expect(sql).toContain("interval '2 minutes'")
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.claim_seedance_face_slot')
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.claim_seedance_face_slot')
    expect(sql).toContain('TO service_role')
  })
})

describe('seedance overflow return', () => {
  it('moves a pending Higgsfield row back before it pays, and does not take the usage-adjustment slot', () => {
    const moveAt = returnSql.indexOf("SET provider = 'byteplus'")
    const creditsAt = returnSql.indexOf('UPDATE public.credits')
    expect(moveAt).toBeGreaterThan(-1)
    expect(creditsAt).toBeGreaterThan(moveAt)
    expect(returnSql.indexOf('IF NOT FOUND THEN')).toBeLessThan(creditsAt)
    expect(returnSql).toContain("status = 'pending'")
    expect(returnSql).toContain("provider = 'higgsfield'")
    expect(returnSql).toContain('external_task_id IS NULL')
    expect(returnSql).toContain("md5('seedance-overflow-return:' || p_video_gen_id::text)::uuid")
    expect(returnSql).toContain('v_dedupe')
    expect(returnSql).not.toContain('p_video_gen_id, v_media_request_id')
    expect(returnSql).toContain('GRANT EXECUTE ON FUNCTION public.return_seedance_overflow_to_byteplus')
    expect(returnSql).toContain('TO service_role')
  })
})
