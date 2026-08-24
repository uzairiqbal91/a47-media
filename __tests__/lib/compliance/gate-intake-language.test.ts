/**
 * ENG-404 U3 — compliance intake must not re-stamp the recorded language.
 *
 * The bug this pins: `bindRunIntoComplianceGate` defaulted its `language` parameter to `'en'` and
 * UPDATEd `content_outputs.language` unconditionally. The automation orchestrator calls it with no
 * language argument, so every regulated piece was overwritten to English seconds after generation
 * recorded the truth — a Malay client's regulated articles were all filed as English.
 *
 * A mock proves this one honestly because the defect is entirely in which statements are issued:
 * the assertions are about the UPDATE being absent and the inserted piece carrying the recorded
 * value, both observable at the client boundary.
 */
import { describe, it, expect, vi } from 'vitest'
import { bindRunIntoComplianceGate } from '@/lib/compliance/gate-intake'

type Row = Record<string, unknown> | null

function fakeClient(opts: {
  runWorkspaceId?: string | null
  jurisdiction?: string | null
  output?: Row
  existingPiece?: Row
}) {
  const updates: Array<{ table: string; payload: Record<string, unknown> }> = []
  const inserts: Array<{ table: string; payload: Record<string, unknown> }> = []

  const client = {
    from(table: string) {
      const api: Record<string, unknown> = {
        select: () => api,
        eq: () => api,
        maybeSingle: async () => {
          if (table === 'runs') {
            return { data: { client_workspace_id: opts.runWorkspaceId ?? null } }
          }
          if (table === 'compliance_workspace_config') {
            return { data: opts.jurisdiction ? { jurisdiction: opts.jurisdiction } : null }
          }
          if (table === 'content_outputs') return { data: opts.output ?? null }
          if (table === 'compliance_pieces') return { data: opts.existingPiece ?? null }
          return { data: null }
        },
        update: (payload: Record<string, unknown>) => {
          updates.push({ table, payload })
          return { eq: async () => ({ error: null }) }
        },
        insert: async (payload: Record<string, unknown>) => {
          inserts.push({ table, payload })
          return { error: null }
        },
      }
      return api
    },
  }
  return { client: client as never, updates, inserts }
}

const REGULATED = {
  runWorkspaceId: 'ws-1',
  jurisdiction: 'AE-DFSA',
}

describe('bindRunIntoComplianceGate — language', () => {
  it('a Malay pipeline piece keeps ms when intake is called with no language (AE1 tail)', async () => {
    const { client, updates, inserts } = fakeClient({
      ...REGULATED,
      output: { id: 'out-1', language: 'ms' },
    })

    const result = await bindRunIntoComplianceGate(client, 'run-1', 'user-1')

    expect(result).toEqual({ created: true })
    // The defect was exactly this UPDATE, issued with 'en'.
    expect(updates.filter((u) => u.table === 'content_outputs')).toHaveLength(0)
    expect(inserts[0].payload).toMatchObject({ language: 'ms' })
  })

  it('falls back to English only when generation recorded nothing at all', async () => {
    const { client, updates, inserts } = fakeClient({
      ...REGULATED,
      output: { id: 'out-1', language: null },
    })

    await bindRunIntoComplianceGate(client, 'run-1', 'user-1')

    expect(updates.filter((u) => u.table === 'content_outputs')).toHaveLength(0)
    expect(inserts[0].payload).toMatchObject({ language: 'en' })
  })

  it('an EXPLICIT language still writes, and only when it differs from the record', async () => {
    const differing = fakeClient({ ...REGULATED, output: { id: 'out-1', language: 'en' } })
    await bindRunIntoComplianceGate(differing.client, 'run-1', 'user-1', 'ar')
    expect(differing.updates).toContainEqual({
      table: 'content_outputs',
      payload: { language: 'ar' },
    })
    expect(differing.inserts[0].payload).toMatchObject({ language: 'ar' })

    const matching = fakeClient({ ...REGULATED, output: { id: 'out-1', language: 'ar' } })
    await bindRunIntoComplianceGate(matching.client, 'run-1', 'user-1', 'ar')
    expect(matching.updates.filter((u) => u.table === 'content_outputs')).toHaveLength(0)
  })

  it('stays a strict no-op for a non-regulated run — no language write at all', async () => {
    const { client, updates, inserts } = fakeClient({
      runWorkspaceId: 'ws-1',
      jurisdiction: null,
      output: { id: 'out-1', language: 'ms' },
    })

    const result = await bindRunIntoComplianceGate(client, 'run-1', 'user-1', 'en')

    expect(result).toEqual({ created: false, reason: 'not_regulated' })
    expect(updates).toHaveLength(0)
    expect(inserts).toHaveLength(0)
  })

  it('an already-bound piece is not re-stamped', async () => {
    const { client, updates, inserts } = fakeClient({
      ...REGULATED,
      output: { id: 'out-1', language: 'ms' },
      existingPiece: { id: 'piece-1' },
    })

    const result = await bindRunIntoComplianceGate(client, 'run-1', 'user-1')

    expect(result).toEqual({ created: false, reason: 'already_bound' })
    expect(updates.filter((u) => u.table === 'content_outputs')).toHaveLength(0)
    expect(inserts).toHaveLength(0)
  })
})
