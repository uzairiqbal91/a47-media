/**
 * U3 / R26 — `prepareRun` in the window after a re-generate.
 *
 * The old lens read was a single query: `lenses` inner-joined to `lens_versions` filtered
 * `is_current = true AND is_definitive = true`, ending in `.single()`. Promotion sets
 * `is_definitive` on a version; a later re-generate inserts a NEW current version and leaves the
 * promoted one behind — so in that window NO row satisfies both filters, `.single()` errored, and
 * the automation path threw `House Lens not found or archived`. The lens existed and was not
 * archived. A workspace with a perfectly good approved lens simply could not generate, and the
 * error named neither cause.
 *
 * The sibling half of this — the agent's brand document serving the newer unapproved draft in the
 * same window — is in `__tests__/lib/brand/brand-identity-lens-version.test.ts`. Both readers now
 * resolve through `resolveApprovedLensVersion`, which is the point of R26.
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { prepareRun } from '../orchestrator'

const APPROVED_DOC = '# Acme\n\n## Brand Voice & Personality\n\nApproved and promoted.'
const DRAFT_DOC = '# Acme\n\n## Brand Voice & Personality\n\nUnapproved regenerated draft.'

interface VersionRow {
  id: string
  version_number: number
  is_definitive: boolean
  is_current: boolean
  lens_type: string
  json_payload: Record<string, unknown> | null
}

/**
 * A client that applies the `.eq()` filters, so the resolution rule is exercised rather than
 * assumed. `lenses` resolves through `.single()`; the promoted-version read through
 * `.maybeSingle()`; the current-versions read as a thenable off the builder.
 */
function makeClient(
  versions: VersionRow[],
  opts: { archived?: boolean; lensReadError?: boolean; versionReadError?: boolean } = {},
) {
  const normalizedVersions = versions.map((version) => ({
    writer_target_article_words: null,
    writer_article_min_words: null,
    writer_article_max_words: null,
    writer_max_sentence_words: null,
    writer_max_paragraph_sentences: null,
    writer_max_paragraph_words: null,
    writer_forbid_body_questions: null,
    writer_forbid_body_exclamations: null,
    writer_opening_summary_enabled: null,
    writer_opening_summary_bullet_count: null,
    writer_opening_summary_max_words_per_bullet: null,
    writer_research_posture: null,
    writer_constraints_confirmed_at: null,
    writer_constraints_confirmed_by: null,
    writer_constraints_confirmed_by_name: null,
    ...version,
  }))
  const inserted: Array<Record<string, unknown>> = []
  let table = ''
  let filters: Array<[string, unknown]> = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const b: any = {}
  b.from = (t: string) => {
    table = t
    filters = []
    return b
  }
  b.select = () => b
  b.is = () => b
  // ENG-334: the pre-selected-article lookup now applies the editorial / own-publisher filter.
  b.or = () => b
  b.eq = (col: string, val: unknown) => {
    filters.push([col, val])
    return b
  }
  const matched = () =>
    normalizedVersions.filter((r) =>
      filters.every(([col, val]) =>
        col === 'lens_id' ? true : (r as unknown as Record<string, unknown>)[col] === val,
      ),
    )
  b.maybeSingle = async () => {
    if (table === 'lens_versions' && opts.versionReadError) {
      return { data: null, error: { code: '08006', message: 'connection lost' } }
    }
    return table === 'lens_versions'
      ? { data: matched()[0] ?? null, error: null }
      : { data: null, error: null }
  }
  b.then = (resolve: (v: unknown) => unknown) =>
    resolve(table === 'lens_versions' ? { data: matched(), error: null } : { data: null, error: null })
  b.single = async () => {
    if (table === 'lenses') {
      if (opts.lensReadError) {
        return { data: null, error: { code: '08006', message: 'connection lost' } }
      }
      return opts.archived
        ? { data: null, error: { code: 'PGRST116', message: 'no rows' } }
        : { data: { id: 'lens-1', name: 'Acme House Lens' }, error: null }
    }
    if (table === 'news') return { data: { news_id: 'news-1', title: 'T', summary: 'S' }, error: null }
    return { data: null, error: null }
  }
  b.insert = (row: Record<string, unknown>) => {
    inserted.push(row)
    return { select: () => ({ single: async () => ({ data: { id: 'run-1', ...row }, error: null }) }) }
  }
  return { client: b as unknown as SupabaseClient, inserted }
}

const INPUT = {
  publisherId: 'user-1',
  lensId: 'lens-1',
  formatSpecId: 'spec-1',
  articleNewsId: 'news-1',
  clientWorkspaceId: 'ws-1',
}

describe('prepareRun — the re-generate window (R26)', () => {
  it('loads the PROMOTED version even though a newer draft is the current one', async () => {
    const { client } = makeClient([
      { id: 'v2', version_number: 2, is_definitive: true, is_current: false, lens_type: 'master', json_payload: { master_lens_md: APPROVED_DOC } },
      { id: 'v3', version_number: 3, is_definitive: false, is_current: true, lens_type: 'master', json_payload: { master_lens_md: DRAFT_DOC } },
    ])

    const result = await prepareRun(INPUT, client)

    expect(result.skipped).toBe(false)
    if (result.skipped) return
    expect(result.lensVersion.id).toBe('v2')
    expect(result.lensMarkdown).toBe(APPROVED_DOC)
    expect(result.lensMarkdown).not.toContain('Unapproved')
  })

  it('still carries the lens NAME after the join was dropped', async () => {
    // The old query read `lenses.name` off the same row as the versions. Splitting the read is
    // exactly the kind of change that quietly drops a field the caller still returns.
    const { client } = makeClient([
      { id: 'v1', version_number: 1, is_definitive: true, is_current: true, lens_type: 'master', json_payload: { master_lens_md: APPROVED_DOC } },
    ])

    const result = await prepareRun(INPUT, client)
    expect(result.skipped).toBe(false)
    if (result.skipped) return
    expect(result.lensVersion.lensName).toBe('Acme House Lens')
  })

  it('names an unpromoted master lens instead of blaming the lens for being missing', async () => {
    const { client } = makeClient([
      { id: 'v1', version_number: 1, is_definitive: false, is_current: true, lens_type: 'master', json_payload: { master_lens_md: DRAFT_DOC } },
    ])

    await expect(prepareRun(INPUT, client)).rejects.toThrow(/no Definitive version yet/i)
  })

  it('still refuses an archived lens, with the message that has always been true of it', async () => {
    const { client } = makeClient([], { archived: true })
    await expect(prepareRun(INPUT, client)).rejects.toThrow(/not found or archived/i)
  })

  it('distinguishes a transient lens-row read failure from a missing lens', async () => {
    const { client } = makeClient([], { lensReadError: true })

    await expect(prepareRun(INPUT, client)).rejects.toMatchObject({
      name: 'PrepareRunReadError',
    })
  })

  it('distinguishes a transient approved-version read failure from no promoted version', async () => {
    const { client } = makeClient([], { versionReadError: true })

    await expect(prepareRun(INPUT, client)).rejects.toMatchObject({
      name: 'PrepareRunReadError',
    })
  })

  it('generates for a personal qa lens, which can never hold a promoted version', async () => {
    const { client } = makeClient([
      { id: 'v7', version_number: 7, is_definitive: false, is_current: true, lens_type: 'qa', json_payload: { qa_lens_md: APPROVED_DOC } },
    ])

    const result = await prepareRun(INPUT, client)
    expect(result.skipped).toBe(false)
    if (result.skipped) return
    expect(result.lensVersion.id).toBe('v7')
    expect(result.lensMarkdown).toBe(APPROVED_DOC)
  })
})
