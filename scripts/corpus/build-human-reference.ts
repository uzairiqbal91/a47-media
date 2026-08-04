/**
 * ENG-126 U10 — build the human reference corpus (R28).
 *
 * BUILD THE CORPUS BEFORE READING ANY RATE FROM IT. A corpus assembled after a disappointing number
 * is a corpus selected for the number. This script writes a committed fixture and nothing else; the
 * rates come out of `scripts/slop-baseline.ts --false-positive`, which reads the fixture rather than
 * the live web, so the number cannot drift under a reader who has already seen it.
 *
 * Sources, per R28, in order:
 *   1. each workspace's connected WordPress site (`wordpress_connections.site_url`)
 *   2. each workspace's verified website URL (a completed `brand_kit_ingest_runs` row of
 *      `source_type = 'website'`)
 *
 * NOT the brand-kit evidence store's prose: that is scraped social copy its own migration marks
 * untrusted.
 *
 * Every fetch goes through the repo's SSRF guard with a byte budget. Pieces published on or after
 * the workspace's first generated output are excluded — anything later may itself have come out of
 * this platform.
 *
 *   npx tsx scripts/corpus/build-human-reference.ts
 */
import { createClient } from '@supabase/supabase-js'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { safeFetch } from '../../src/lib/net/safe-fetch'
import {
  CORPUS_MAX_BYTES_PER_FETCH,
  CORPUS_MIN_CHARS,
  assertCorpusHostAllowed,
  evaluateCorpusFloor,
  htmlToPlainText,
  isBeforeFirstGenerated,
  looksPlatformGenerated,
  type HumanCorpusFixture,
  type HumanCorpusPiece,
} from '../../src/lib/content/slop/human-corpus'

const envPath = ['.env.local', '../../../.env.local'].find((p) => {
  try {
    readFileSync(p)
    return true
  } catch {
    return false
  }
})
if (!envPath) throw new Error('.env.local not found in the worktree or the main checkout')
for (const line of readFileSync(envPath, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}
const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
})

const OUT = 'scripts/corpus/human-reference.json'
const PER_WORKSPACE_LIMIT = 25

interface Candidate {
  readonly workspaceId: string
  readonly workspaceName: string
  readonly origin: string
  readonly source: 'wordpress_connection' | 'verified_website'
}

async function candidates(): Promise<Candidate[]> {
  const names = new Map<string, string>()
  const { data: workspaces } = await supabase.from('client_workspaces').select('id, name')
  for (const w of (workspaces ?? []) as Array<{ id: string; name: string }>) names.set(w.id, w.name)

  const out: Candidate[] = []
  const { data: wp, error: wpError } = await supabase
    .from('wordpress_connections')
    .select('workspace_id, site_url, status')
    .eq('status', 'connected')
  if (wpError) throw new Error(wpError.message)
  for (const row of (wp ?? []) as Array<{ workspace_id: string; site_url: string }>) {
    out.push({
      workspaceId: row.workspace_id,
      workspaceName: names.get(row.workspace_id) ?? row.workspace_id,
      origin: row.site_url.startsWith('http') ? row.site_url : `https://${row.site_url}`,
      source: 'wordpress_connection',
    })
  }

  const { data: sites, error: siteError } = await supabase
    .from('brand_kit_ingest_runs')
    .select('client_workspace_id, source_ref')
    .eq('source_type', 'website')
    .eq('status', 'completed')
  if (siteError) throw new Error(siteError.message)
  for (const row of (sites ?? []) as Array<{ client_workspace_id: string; source_ref: string | null }>) {
    if (!row.source_ref) continue
    if (out.some((c) => c.workspaceId === row.client_workspace_id)) continue
    out.push({
      workspaceId: row.client_workspace_id,
      workspaceName: names.get(row.client_workspace_id) ?? row.client_workspace_id,
      origin: row.source_ref,
      source: 'verified_website',
    })
  }
  return out
}

async function firstGeneratedAt(workspaceId: string): Promise<string | null> {
  const { data } = await supabase
    .from('content_outputs')
    .select('created_at')
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return (data as { created_at?: string } | null)?.created_at ?? null
}

/** Read the response body under a byte budget rather than trusting content-length. */
async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) throw new Error(`response exceeded the ${maxBytes} byte budget`)
      chunks.push(value)
    }
  } finally {
    // A cancel on an already-errored stream REJECTS; swallow it so the budget error is what surfaces.
    await reader.cancel().catch(() => {})
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8')
}

interface WpPost {
  id: number
  date_gmt?: string
  date?: string
  link?: string
  content?: { rendered?: string }
  title?: { rendered?: string }
}

const WP_FIELDS = 'id,date_gmt,date,link,title,content'

async function fetchJson(url: string): Promise<unknown> {
  assertCorpusHostAllowed(url)
  const res = await safeFetch(url, { headers: { accept: 'application/json' } }, { connectTimeIpCheck: true })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return JSON.parse(await readCapped(res, CORPUS_MAX_BYTES_PER_FETCH))
}

/**
 * Self-hosted first, then the WordPress.com public API.
 *
 * A WordPress.com-hosted site 404s on `/wp-json/...` — the shipped connector already knows this
 * (`wordpress-client.ts` names it in its own failure message). A corpus builder that only tries the
 * self-hosted path would report "no client prose exists" when what actually happened is that it
 * asked the wrong endpoint, and that is a false floor failure, which is the direction that quietly
 * turns every rule detect-only for the wrong reason.
 */
async function fetchWordPressPosts(origin: string): Promise<WpPost[]> {
  const base = origin.replace(/\/+$/, '')
  const host = new URL(base).hostname
  const query = `per_page=${PER_WORKSPACE_LIMIT}&orderby=date&order=asc&_fields=${WP_FIELDS}`
  try {
    const parsed = await fetchJson(`${base}/wp-json/wp/v2/posts?${query}`)
    if (Array.isArray(parsed)) return parsed as WpPost[]
  } catch (selfHosted) {
    const parsed = await fetchJson(`https://public-api.wordpress.com/wp/v2/sites/${host}/posts?${query}`).catch(() => {
      throw selfHosted
    })
    if (Array.isArray(parsed)) return parsed as WpPost[]
  }
  return []
}

async function main() {
  const found = await candidates()
  console.log(`candidate origins: ${found.length}`)
  const pieces: HumanCorpusPiece[] = []
  const skipped: string[] = []

  for (const candidate of found) {
    let posts: WpPost[] = []
    try {
      posts = await fetchWordPressPosts(candidate.origin)
    } catch (e) {
      skipped.push(`${candidate.workspaceName} (${candidate.origin}): ${(e as Error).message}`)
      continue
    }
    const cutoff = await firstGeneratedAt(candidate.workspaceId)
    let kept = 0
    for (const post of posts) {
      const publishedAt = post.date_gmt ?? post.date
      if (!publishedAt) continue
      if (!isBeforeFirstGenerated(publishedAt, cutoff)) continue
      const text = htmlToPlainText(post.content?.rendered ?? '')
      if (text.length < CORPUS_MIN_CHARS) continue
      // Second, date-independent exclusion. The dating rule can only reject what it can date; this
      // rejects anything still carrying the Sources footnote this pipeline appends, whenever it was
      // published. Both are needed: the first corpus passed the date rule and was our own output.
      if (looksPlatformGenerated(text)) continue
      pieces.push({
        id: `${candidate.workspaceId}:${post.id}`,
        workspace: candidate.workspaceName,
        url: post.link ?? candidate.origin,
        publishedAt,
        text,
      })
      kept += 1
    }
    console.log(`${candidate.workspaceName} (${candidate.source}): ${posts.length} posts, ${kept} kept`)
  }

  const floor = evaluateCorpusFloor(pieces)
  const fixture: HumanCorpusFixture = {
    builtAt: new Date().toISOString().slice(0, 10),
    workspaces: floor.workspaces,
    meetsFloor: floor.meetsFloor,
    floorNote: [floor.note, ...(skipped.length ? [`Origins that yielded nothing: ${skipped.join('; ')}`] : [])].join(
      ' ',
    ),
    pieces: pieces.sort((a, b) => a.id.localeCompare(b.id)),
  }

  // A frozen corpus must be frozen. Silently regenerating it changes which rules are allowed to
  // auto-fix every masthead's prose, with no reviewable diff of WHY — so an existing fixture is a
  // refusal, not something to helpfully overwrite.
  if (existsSync(OUT) && !process.argv.includes('--rebuild')) {
    const prior = JSON.parse(readFileSync(OUT, 'utf8')) as Partial<HumanCorpusFixture>
    console.error(
      [
        `Refusing to overwrite ${OUT}.`,
        `  built:      ${prior.builtAt ?? 'unknown'}`,
        `  workspaces: ${prior.workspaces ?? 'unknown'}`,
        `  verdict:    ${prior.floorNote ?? 'unknown'}`,
        '',
        'This fixture decides which rules may auto-fix client copy. Re-run with --rebuild if you',
        'intend to replace it, and commit the new numbers with the reason.',
      ].join('\n'),
    )
    process.exitCode = 1
    return
  }

  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, `${JSON.stringify(fixture, null, 2)}\n`)
  console.log(`\n${floor.note}`)
  if (!floor.meetsFloor) {
    console.log('Every rule therefore ships DETECT-AND-RECORD ONLY (R28).')
  }
  console.log(`fixture -> ${OUT}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
