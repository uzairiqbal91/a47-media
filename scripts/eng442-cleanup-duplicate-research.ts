/**
 * ENG-442 — delete the duplicate research rows the reuse rule would have prevented.
 *
 *   npx tsx --env-file=.env.local scripts/eng442-cleanup-duplicate-research.ts            # dry run
 *   npx tsx --env-file=.env.local scripts/eng442-cleanup-duplicate-research.ts --apply    # deletes
 *
 * THE PREDICATE IS IMPORTED, NOT RESTATED. `isResearchCacheable` comes from the shipped module, so
 * the cleanup can only ever delete rows the live cache would itself have refused to create. A
 * hand-written "find me duplicates" pass here would be a second, unreviewed rule that drifts from the
 * one that was measured — and it would be deleting production rows on the strength of that drift.
 *
 * WHAT IT REFUSES TO DELETE, and why each guard is not optional:
 *
 *   - `runs` / `videos` — content was GENERATED from this row. Both foreign keys are NO ACTION, so
 *     the delete would fail loudly rather than corrupt anything; the guard exists so the run reports
 *     the row as kept-on-purpose instead of dying halfway through a batch.
 *   - `saved_articles` — someone SAVED it, and this foreign key is ON DELETE CASCADE. Without this
 *     guard the delete succeeds and silently takes a user's saved article with it. This is the one
 *     that would have done real damage.
 *   - `podcast_episode_articles` / `publish_refusals` — no foreign key at all, so a delete here
 *     leaves a dangling id behind rather than being refused. Checked for the same reason.
 *
 * CLUSTERS, NOT PAIRS. Production has chains — the same Elliot Anderson row is both a keeper and a
 * duplicate depending on which pair you read. Deleting pairwise would delete a row that another pair
 * had elected to keep. So rows are grouped transitively and the EARLIEST of each cluster survives:
 * that is the run the cache would have served, and the one every later ask would have been answered
 * from.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { isResearchCacheable, RESEARCH_REUSE_MIN_SIMILARITY, RESEARCH_REUSE_WINDOW_HOURS } from '../src/lib/ai/research-cache'
import { generateEmbeddings } from '../src/lib/ai/embeddings'

const APPLY = process.argv.includes('--apply')
const LOOKBACK_DAYS = 90

interface Row {
  news_id: string
  publisher_id: string | null
  date: string
  title: string
  keyword: string
  posture: 'current_news' | 'evergreen'
  vec?: number[]
}

function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1)
}

async function load(sb: SupabaseClient): Promise<Row[]> {
  const since = new Date(Date.now() - LOOKBACK_DAYS * 86400_000).toISOString()
  const out: Row[] = []
  const PAGE = 500
  for (let page = 0; ; page++) {
    const { data, error } = await sb
      .from('news')
      .select('news_id, publisher_id, date, title, search_keyword, research_posture')
      .in('source_type', ['user_topic', 'user_url', 'library_url'])
      .gte('date', since)
      .order('date', { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) throw new Error(error.message)
    const batch = data ?? []
    for (const r of batch) {
      const keyword = String(r.search_keyword ?? '')
      // The shipped classifier decides eligibility, exactly as it does at write time.
      if (!isResearchCacheable(keyword)) continue
      out.push({
        news_id: r.news_id,
        publisher_id: r.publisher_id,
        date: r.date,
        title: String(r.title ?? ''),
        keyword,
        posture: r.research_posture === 'evergreen' ? 'evergreen' : 'current_news',
      })
    }
    if (batch.length < PAGE) break
  }
  return out
}

/** Union-find over "is a duplicate of", so a chain collapses to one cluster rather than many pairs. */
function clusters(rows: Row[]): Row[][] {
  const parent = new Map<string, string>(rows.map((r) => [r.news_id, r.news_id]))
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    return r
  }
  const union = (a: string, b: string) => { parent.set(find(a), find(b)) }

  for (let i = 0; i < rows.length; i++) {
    const b = rows[i]
    const windowMs = RESEARCH_REUSE_WINDOW_HOURS[b.posture] * 3600_000
    for (let j = i - 1; j >= 0; j--) {
      const a = rows[j]
      const dt = new Date(b.date).getTime() - new Date(a.date).getTime()
      if (dt > windowMs) break
      if (a.publisher_id !== b.publisher_id) continue
      if (!a.vec || !b.vec) continue
      if (cosine(a.vec, b.vec) >= RESEARCH_REUSE_MIN_SIMILARITY) union(a.news_id, b.news_id)
    }
  }
  const byRoot = new Map<string, Row[]>()
  for (const r of rows) {
    const root = find(r.news_id)
    if (!byRoot.has(root)) byRoot.set(root, [])
    byRoot.get(root)!.push(r)
  }
  return Array.from(byRoot.values()).filter((c) => c.length > 1)
}

/** Every table that points at a `news` row, whether or not a foreign key enforces it. */
async function dependents(sb: SupabaseClient, ids: string[]): Promise<Map<string, string[]>> {
  const blocked = new Map<string, string[]>()
  const add = (id: string, why: string) => {
    if (!blocked.has(id)) blocked.set(id, [])
    blocked.get(id)!.push(why)
  }
  const checks: Array<[string, string]> = [
    ['runs', 'news_id'],
    ['videos', 'news_id'],
    ['saved_articles', 'article_id'],
    ['podcast_episode_articles', 'news_id'],
    ['publish_refusals', 'news_id'],
  ]
  for (const [table, column] of checks) {
    const { data, error } = await sb.from(table).select(column).in(column, ids)
    if (error) {
      // An unreadable dependency table means UNKNOWN, and unknown must not read as "no dependents".
      // Blocking every id is the only safe interpretation of a failed guard on a delete path.
      console.error(`  ! could not check ${table}: ${error.message} — blocking all deletes`)
      for (const id of ids) add(id, `${table} unreadable`)
      continue
    }
    for (const row of data ?? []) add(String((row as unknown as Record<string, unknown>)[column]), table)
  }
  return blocked
}

async function main() {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })
  const rows = await load(sb)
  console.log(`${rows.length} cacheable research rows in the last ${LOOKBACK_DAYS} days`)

  const distinct = Array.from(new Set(rows.map((r) => r.keyword)))
  const byText = new Map<string, number[]>()
  for (let i = 0; i < distinct.length; i += 200) {
    const chunk = distinct.slice(i, i + 200)
    const vecs = await generateEmbeddings(chunk)
    chunk.forEach((t, k) => byText.set(t, vecs[k]))
  }
  for (const r of rows) r.vec = byText.get(r.keyword)

  const groups = clusters(rows)
  const drops: Row[] = []
  for (const c of groups) {
    const ordered = [...c].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
    drops.push(...ordered.slice(1)) // keep the earliest — the run the cache would have served
  }
  console.log(`${groups.length} duplicate clusters, ${drops.length} rows to remove\n`)

  const blocked = drops.length > 0 ? await dependents(sb, drops.map((d) => d.news_id)) : new Map()
  const deletable = drops.filter((d) => !blocked.has(d.news_id))
  const kept = drops.filter((d) => blocked.has(d.news_id))

  for (const c of groups) {
    const ordered = [...c].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
    console.log(`KEEP  ${ordered[0].news_id}  ${ordered[0].title.slice(0, 70)}`)
    for (const d of ordered.slice(1)) {
      const why = blocked.get(d.news_id)
      console.log(`  ${why ? 'SKIP' : 'DROP'}  ${d.news_id}  ${d.title.slice(0, 66)}${why ? `  [in use: ${why.join(', ')}]` : ''}`)
    }
  }

  console.log(`\n${deletable.length} deletable, ${kept.length} skipped because content depends on them`)
  if (!APPLY) {
    console.log('\nDRY RUN — nothing deleted. Re-run with --apply to delete the DROP rows.')
    return
  }
  // Deleted in batches, and only the ids that survived every guard above.
  for (let i = 0; i < deletable.length; i += 50) {
    const batch = deletable.slice(i, i + 50).map((d) => d.news_id)
    const { error } = await sb.from('news').delete().in('news_id', batch)
    if (error) throw new Error(`delete failed at batch ${i}: ${error.message}`)
    console.log(`deleted ${Math.min(i + 50, deletable.length)}/${deletable.length}`)
  }
  console.log('done')
}

main().catch((e) => { console.error(e); process.exit(1) })
