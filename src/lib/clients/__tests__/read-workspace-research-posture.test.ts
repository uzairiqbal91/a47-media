/**
 * ENG-513 — one reader for "the posture the writer will run with", shared by the research handler
 * (which 503s on a failed read) and the onboarding topic picker (which checks as news). The rule is
 * spelled here once; both callers' tests mock this function, so this file is the only place the
 * lens → posture walk itself is exercised.
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { WRITER_CONSTRAINT_COLUMNS, readWorkspaceResearchPosture } from '../lens-writer-constraints'

/** A `lens_versions` row as the resolver's select shape requires it: every constraint column present. */
function versionRow(overrides: Record<string, unknown>): Record<string, unknown> {
  const row: Record<string, unknown> = { id: 'v1', version_number: 1, lens_id: 'lens-1', is_definitive: true }
  for (const column of WRITER_CONSTRAINT_COLUMNS) row[column] = null
  return { ...row, ...overrides }
}

/** A fake client answering `lenses` and `lens_versions` reads by table. */
function fakeClient(answers: Record<string, () => Promise<{ data: unknown; error: unknown }>>): SupabaseClient {
  let table = ''
  const builder: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'is', 'in', 'order', 'limit', 'not', 'neq']) builder[method] = () => builder
  builder.maybeSingle = async () => answers[table]?.() ?? { data: null, error: null }
  builder.single = builder.maybeSingle
  builder.then = undefined
  return { from: (next: string) => { table = next; return builder } } as unknown as SupabaseClient
}

describe('readWorkspaceResearchPosture', () => {
  it('is news when the workspace has no master lens', async () => {
    const client = fakeClient({ lenses: async () => ({ data: null, error: null }) })
    await expect(readWorkspaceResearchPosture(client, 'ws-1')).resolves.toEqual({ ok: true, posture: 'current_news' })
  })

  it('reads the approved version\'s posture', async () => {
    const client = fakeClient({
      lenses: async () => ({ data: { id: 'lens-1', name: 'Master Lens' }, error: null }),
      lens_versions: async () => ({
        // The posture rides on a COMPLETE confirmation, like the article requirements beside it —
        // that is the resolver's rule, shared here, not this reader's.
        data: versionRow({
          writer_max_sentence_words: 20,
          writer_max_paragraph_sentences: 4,
          writer_max_paragraph_words: 45,
          writer_forbid_body_questions: true,
          writer_forbid_body_exclamations: true,
          writer_opening_summary_enabled: true,
          writer_opening_summary_bullet_count: 3,
          writer_opening_summary_max_words_per_bullet: 35,
          writer_research_posture: 'evergreen',
          writer_constraints_confirmed_at: '2026-08-11T00:00:00.000Z',
          writer_constraints_confirmed_by: 'staff-1',
          writer_constraints_confirmed_by_name: 'Editor',
        }),
        error: null,
      }),
    })
    const read = await readWorkspaceResearchPosture(client, 'ws-1')
    expect(read).toEqual({ ok: true, posture: 'evergreen' })
  })

  it('names the step that failed instead of guessing news', async () => {
    const lensDown = fakeClient({ lenses: async () => ({ data: null, error: { message: 'offline' } }) })
    await expect(readWorkspaceResearchPosture(lensDown, 'ws-1')).resolves.toEqual({ ok: false, step: 'master_lens' })

    const versionsDown = fakeClient({
      lenses: async () => ({ data: { id: 'lens-1', name: 'Master Lens' }, error: null }),
      lens_versions: async () => ({ data: null, error: { message: 'offline' } }),
    })
    await expect(readWorkspaceResearchPosture(versionsDown, 'ws-1')).resolves.toEqual({ ok: false, step: 'approved_version' })
  })
})
