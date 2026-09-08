/**
 * ENG-298 U4 (R8/AE9/KTD5) — the refusal log.
 *
 * Three things have to hold at once, and they pull against each other:
 *   1. EVERY refusing surface writes exactly one row (otherwise the R6 rate is measured off a
 *      partial denominator — the failure mode that produced three wrong published rates before).
 *   2. The write NEVER changes the refusal it is measuring.
 *   3. NOTHING on a gate path ever reads the table — enforced here, not by the comment on it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'

import { recordPublishRefusal } from '@/lib/content/publish-refusals'

const OUTPUT_ID = 'co-1'

/** Records inserts; `runLookup` is what `content_outputs → runs(news_id)` resolves to. */
function makeClient(opts: { runLookup?: { news_id: string } | null; insertError?: string; throwOnInsert?: boolean } = {}) {
  const inserts: { table: string; row: Record<string, unknown> }[] = []
  return {
    inserts,
    client: {
      from(table: string) {
        const chain: Record<string, unknown> = {}
        const self = () => chain
        chain.select = self
        chain.eq = self
        chain.maybeSingle = () =>
          Promise.resolve({
            data: opts.runLookup === undefined
              ? { run_id: 'run-1', runs: { news_id: 'news-1' } }
              : { run_id: 'run-1', runs: opts.runLookup },
            error: null,
          })
        chain.insert = (row: Record<string, unknown>) => {
          if (opts.throwOnInsert) throw new Error('connection lost')
          inserts.push({ table, row })
          return Promise.resolve({ error: opts.insertError ? { message: opts.insertError } : null })
        }
        return chain
      },
    } as unknown as SupabaseClient,
  }
}

describe('recordPublishRefusal — the single writer', () => {
  it('writes exactly one row carrying the surface, gate, reason and class', async () => {
    const { client, inserts } = makeClient()
    await recordPublishRefusal(client, {
      surface: 'wordpress',
      gate: 'sources',
      reason: 'this piece is research-derived but has no sources attached',
      contentOutputId: OUTPUT_ID,
      workspaceId: 'ws-1',
      contentClass: 'factual',
    })

    expect(inserts).toHaveLength(1)
    expect(inserts[0].table).toBe('publish_refusals')
    expect(inserts[0].row).toMatchObject({
      surface: 'wordpress',
      gate: 'sources',
      content_output_id: OUTPUT_ID,
      workspace_id: 'ws-1',
      content_class: 'factual',
      news_id: 'news-1',
    })
  })

  it('resolves the backing article through the run — the editorial-backed discriminator R6 needs', async () => {
    const { client, inserts } = makeClient({ runLookup: { news_id: 'news-42' } })
    await recordPublishRefusal(client, { surface: 'content_feed', gate: 'sources', contentOutputId: OUTPUT_ID })
    expect(inserts[0].row.news_id).toBe('news-42')
  })

  it('stores a null news_id for an output with no backing article', async () => {
    const { client, inserts } = makeClient({ runLookup: null })
    await recordPublishRefusal(client, { surface: 'content_feed', gate: 'sources', contentOutputId: OUTPUT_ID })
    expect(inserts[0].row.news_id).toBeNull()
  })

  it('skips the lookup when the caller already knows the article', async () => {
    const { client, inserts } = makeClient()
    await recordPublishRefusal(client, {
      surface: 'x_post',
      gate: 'claim_check',
      contentOutputId: OUTPUT_ID,
      newsId: 'news-supplied',
    })
    expect(inserts[0].row.news_id).toBe('news-supplied')
  })

  it('swallows an insert error — a refusal must never become an outage', async () => {
    const { client } = makeClient({ insertError: 'relation "publish_refusals" does not exist' })
    await expect(
      recordPublishRefusal(client, { surface: 'content_feed', gate: 'sources', contentOutputId: OUTPUT_ID }),
    ).resolves.toBeUndefined()
  })

  it('swallows a thrown client too', async () => {
    const { client } = makeClient({ throwOnInsert: true })
    await expect(
      recordPublishRefusal(client, { surface: 'content_feed', gate: 'sources', contentOutputId: OUTPUT_ID }),
    ).resolves.toBeUndefined()
  })
})

// ── AE9: every refusing surface writes, and writes only on the refusing arm ─────────────────────

/**
 * Read at the SITE, not through a harness per route. Eight routes with eight bespoke auth/ownership
 * stubs would test the stubs; what can actually regress is somebody adding a ninth refusal return
 * (or a ninth surface) and not logging it — which is exactly what this catches.
 */
describe('AE9 — every refusing surface records its refusal', () => {
  // ENG-536 — a FILE can now carry more than one surface. `/api/social/post` handed its whole gate
  // stack to `publishContentOutputHeadless`, and that one function is also what the agent's
  // `publish_content` dispatch and the ENG-529 daily-routine cron publish through — so three of the
  // nine surfaces are written from `src/lib/social/publish-headless.ts`. Keying this list on
  // `surfaces[]` rather than one string is what stops the union check double-counting the file, and
  // what keeps the count below honest.
  const SITES: { file: string; surfaces: string[]; gates: string[] }[] = [
    { file: 'src/app/api/content-feed/[id]/publish/route.ts', surfaces: ['content_feed'], gates: ['sources', 'claim_check'] },
    { file: 'src/app/api/social/wordpress/publish/route.ts', surfaces: ['wordpress'], gates: ['sources'] },
    { file: 'src/lib/agent/agent-tools.ts', surfaces: ['agent_publish_content'], gates: ['sources', 'claim_check'] },
    {
      file: 'src/lib/social/publish-headless.ts',
      surfaces: ['social_post', 'agent_publish_content', 'daily_routine'],
      gates: ['sources', 'claim_check'],
    },
    { file: 'src/app/api/x/post/route.ts', surfaces: ['x_post'], gates: ['sources'] },
    { file: 'src/app/api/linkedin/post-text/route.ts', surfaces: ['linkedin_post_text'], gates: ['sources'] },
    { file: 'src/app/api/linkedin/post-image/route.ts', surfaces: ['linkedin_post_image'], gates: ['sources'] },
    { file: 'src/app/api/linkedin/post-multi-image/route.ts', surfaces: ['linkedin_post_multi_image'], gates: ['sources'] },
  ]

  for (const site of SITES) {
    it(`${site.surfaces.join(' + ')} calls the writer with gate(s) ${site.gates.join(' + ')}`, () => {
      const src = readFileSync(join(process.cwd(), site.file), 'utf8')
      expect(src).toContain('recordPublishRefusal')
      // The surface is a literal in the file that writes it. A file that RESOLVES the surface
      // through a map imported from somewhere else would satisfy nothing here, which is the point:
      // the name and the write have to be readable together.
      for (const surface of site.surfaces) expect(src).toMatch(new RegExp(`'${surface}'`))
      for (const gate of site.gates) expect(src).toContain(`gate: '${gate}'`)
    })
  }

  it('every refusing surface in the writer’s union is wired — no surface declared but unused', () => {
    const writer = readFileSync(join(process.cwd(), 'src/lib/content/publish-refusals.ts'), 'utf8')
    const declared = [...writer.matchAll(/^\s*\| '([a-z_]+)'$/gm)].map((m) => m[1])
    const wired = [...new Set(SITES.flatMap((s) => s.surfaces))]
    expect(declared.sort()).toEqual(wired.sort())
  })

  it('the writer is called on the refusing arm only — never before the gate decides', () => {
    // A call that is NOT inside a gate-refusal branch would log a refusal that never happened —
    // the confusion the "gate evidence must be about the exact thing being gated" learning is
    // about. Anchored on the NEAREST enclosing `if (…)` rather than a character window, because
    // two of these branches carry a page of comment between the condition and the call.
    const GATE_CONDITION = /(sourced\.blocked|gateReason|sourceGate|!override\.allowed|!claim\.ok)/
    let checked = 0
    for (const site of new Map(SITES.map((s) => [s.file, s])).values()) {
      const lines = readFileSync(join(process.cwd(), site.file), 'utf8').split('\n')
      lines.forEach((line, index) => {
        if (!line.includes('recordPublishRefusal(') || line.trimStart().startsWith('import')) return
        checked++
        const enclosingIf = lines
          .slice(0, index)
          .reverse()
          .find((candidate) => /^\s*(} )?if \(/.test(candidate))
        expect(enclosingIf, `${site.file}:${index + 1}`).toBeDefined()
        expect(enclosingIf, `${site.file}:${index + 1}`).toMatch(GATE_CONDITION)
      })
    }
    // Non-vacuity: eleven refusal sites across eight files (three of them refuse on two gates).
    // MEASURED by running this, not by arithmetic: `/api/social/post` lost its one site to
    // `publish-headless.ts`, which refuses on both gates.
    expect(checked).toBe(11)
  })
})

// ── KTD5: structural isolation ─────────────────────────────────────────────────────────────────

describe('KTD5 — the refusal log has no readers', () => {
  const SRC = join(process.cwd(), 'src')

  function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) walk(full, out)
      else if (/\.tsx?$/.test(entry)) out.push(full)
    }
    return out
  }

  it('the module exports a writer and nothing that could read the table', () => {
    const writer = readFileSync(join(SRC, 'lib/content/publish-refusals.ts'), 'utf8')
    const exportedFns = [...writer.matchAll(/export (?:async )?function (\w+)/g)].map((m) => m[1])
    expect(exportedFns).toEqual(['recordPublishRefusal'])
    // No select against the table anywhere in the module — inserts only.
    expect(writer).not.toMatch(/from\('publish_refusals'\)[\s\S]{0,80}\.select\(/)
  })

  it('no module in src/ imports anything from it beyond the writer', () => {
    const offenders: string[] = []
    for (const file of walk(SRC)) {
      const src = readFileSync(file, 'utf8')
      for (const match of src.matchAll(/import\s+\{([^}]*)\}\s+from\s+['"]@\/lib\/content\/publish-refusals['"]/g)) {
        const named = match[1].split(',').map((n) => n.trim().split(' as ')[0].trim()).filter(Boolean)
        for (const name of named) {
          if (name === 'recordPublishRefusal') continue
          if (name.startsWith('type ')) continue
          if (['PublishRefusalSurface', 'PublishRefusalGate', 'PublishRefusalRecord'].includes(name)) continue
          offenders.push(`${file}: ${name}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('no code anywhere in src/ SELECTs the table — the report script is the only reader', () => {
    const readers = walk(SRC).filter((file) => {
      const src = readFileSync(file, 'utf8')
      if (!src.includes("'publish_refusals'")) return false
      // The writer's own insert is the one legitimate touch.
      return /from\('publish_refusals'\)\s*\.select/.test(src)
    })
    expect(readers).toEqual([])
  })
})
