/**
 * ENG-859 — a regulated article is never submitted or approved while its pictures are still being
 * made.
 *
 * The approved-artifact hash binds `hero_image` AND the body. The cover and the in-body pictures now
 * land AFTER the article is shown, so a fingerprint taken meanwhile would not match the finished
 * piece and every publish would refuse as a hash mismatch. Both gate verbs wait instead, and
 * neither writes anything to the piece while it does.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

/* eslint-disable @typescript-eslint/no-explicit-any */
const appendAuditAndTransition = vi.fn(async (..._a: any[]) => ({ seq: 1, entryHash: 'e', approvalId: 'a', pieceVersion: 2 }))
vi.mock('@/lib/compliance/audit-store', () => ({
  appendAuditAndTransition: (...a: unknown[]) => appendAuditAndTransition(...a),
  assertChainHealthyForPublish: vi.fn(async () => {}),
}))

const RULESET = { jurisdiction: 'AE-DFSA', baselineRulesetId: 'base', overrideRulesetId: null, rules: [] }
const createRulesetSnapshot = vi.fn(async () => ({ id: 'snap1', contentHash: 'HASH' }))
vi.mock('@/lib/compliance/ruleset-store', () => ({
  loadResolvedRuleset: vi.fn(async () => RULESET),
  hashResolvedRules: () => 'HASH',
  createRulesetSnapshot: () => createRulesetSnapshot(),
  MissingBaselineRulesetError: class extends Error {},
}))

import { approvePiece, gateErrorToHttp, submitForApproval } from '@/lib/compliance/gate'

type Row = Record<string, unknown>

function makeClient(rows: Record<string, Row | null>, onUpdate: (table: string) => void) {
  const make = (table: string) => {
    const one = () => rows[table] ?? null
    const builder: Record<string, unknown> = {
      select: () => builder, eq: () => builder, neq: () => builder, is: () => builder,
      or: () => builder, order: () => builder, limit: () => builder,
      maybeSingle: async () => ({ data: one(), error: null }),
      single: async () => ({ data: one(), error: one() ? null : { message: 'no rows' } }),
      update: () => { onUpdate(table); return builder },
      insert: () => builder,
      then: (resolve: (v: unknown) => void) => resolve({ data: one() ? [one()] : [], error: null, count: one() ? 1 : 0 }),
    }
    return builder
  }
  return { from: make, rpc: vi.fn(async () => ({ data: null, error: null })) } as any
}

function rows(status: string, heroImage: unknown): Record<string, Row | null> {
  return {
    compliance_pieces: {
      id: 'p1', client_workspace_id: 'ws1', content_output_id: 'co1', status, version: 1,
      created_by: 'creator', last_editor_id: 'creator', language: 'en', current_approval_id: null,
    },
    publishers: { display_name: 'Approver', name: null, is_staff: true },
    compliance_workspace_approvers: { id: 'appr-row' },
    compliance_workspace_config: { jurisdiction: 'AE-DFSA', brand_pack_ready: true },
    content_outputs: {
      id: 'co1', content: { body: 'Port fees rose.' }, carousel_copy: null, carousel_structure: null,
      language: 'en', generated_image_urls: null, hero_image: heroImage, video_url: null, audio_file: null,
    },
    compliance_audit_log: null,
  }
}

const PENDING = [
  ['the cover is being made', { status: 'generating' }],
  ['the in-body pictures are landing', { status: 'completed', image_url: 'https://x/h.png', body_images: 'pending' }],
] as const

beforeEach(() => {
  appendAuditAndTransition.mockClear()
  createRulesetSnapshot.mockClear()
})

describe('compliance gate waits for an article\'s pictures (ENG-859)', () => {
  it.each(PENDING)('approve refuses while %s — no fingerprint, no transition', async (_label, hero) => {
    const writes: string[] = []
    const client = makeClient(rows('in_approval_queue', hero), (t) => writes.push(t))

    const err = await approvePiece(client, { pieceId: 'p1', userId: 'approver' }).catch((e) => e)

    expect(err).toMatchObject({ code: 'pictures_pending' })
    expect(err.message).toMatch(/Approve it once they are in/)
    expect(gateErrorToHttp(err).status).toBe(409)
    expect(createRulesetSnapshot).not.toHaveBeenCalled()
    expect(appendAuditAndTransition).not.toHaveBeenCalled()
    expect(writes).toEqual([])
  })

  it.each(PENDING)('submit refuses while %s — nothing is written to the piece', async (_label, hero) => {
    const writes: string[] = []
    const client = makeClient(rows('draft', hero), (t) => writes.push(t))

    const err = await submitForApproval(client, { pieceId: 'p1', userId: 'creator' }).catch((e) => e)

    expect(err).toMatchObject({ code: 'pictures_pending' })
    expect(err.message).toMatch(/Send it for approval once they are in/)
    expect(appendAuditAndTransition).not.toHaveBeenCalled()
    expect(writes).toEqual([])
  })

  it('approves once the pictures have landed, and a failed cover does not hold it', async () => {
    for (const hero of [
      { status: 'completed', image_url: 'https://x/h.png', body_images: 'done' },
      { status: 'failed', error: 'x' },
    ]) {
      appendAuditAndTransition.mockClear()
      const client = makeClient(rows('in_approval_queue', hero), () => {})
      await approvePiece(client, { pieceId: 'p1', userId: 'approver' })
      expect(appendAuditAndTransition).toHaveBeenCalledTimes(1)
    }
  })
})
