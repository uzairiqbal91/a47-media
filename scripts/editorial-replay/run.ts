/**
 * ENG-1025 — replay the social-first Daily Editorial morning on past days, with NO hindsight.
 *
 *   npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/editorial-replay/run.ts \
 *     --from 2026-09-28 --to 2026-10-04 --budget 40 [--workspaces <id,id>] [--phase reads|plan]
 *
 * Each past morning is planned with only what existed at THAT morning's card time (the real run's
 * `daily_plans.created_at`):
 *   - feed articles published AND ingested before the card time (`io.asOf`);
 *   - watch-list posts from the 48 hours before it — ONE wide Apify read per account, cached under
 *     scripts/test-output/editorial-replay/, sliced per morning by `postedAt`;
 *   - web searches bounded by `end_date`, and any result dated after the card time — or undated —
 *     dropped (`requireDatedBefore`). The most important rule;
 *   - ranking by number of accounts FIRST (engagement read today is inflated), no X/Reddit boost
 *     (past trending cannot be rebuilt).
 *
 * It WRITES NOTHING to the product: no plan, no leads, no outlet verdicts (an in-memory store seeded
 * from the real table), no credits. The only rows it causes are `ai_call_usage` meter rows, labelled
 * `AI_USAGE_METER_ENV=editorial-replay`. Spend is counted in-process (OpenRouter's own cost, Apify's
 * run cost, Tavily at its per-search price) and the run stops before it passes `--budget`.
 *
 * Output: scripts/test-output/editorial-replay/result.json — per workspace and day, the new card
 * (picks, backups, sources, fallback) beside the card that actually ran.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { loadEnv, supabase } from '../model-bakeoff/lib'

loadEnv()
process.env.AI_USAGE_METER_ENV = 'editorial-replay'
// The Jev shadow is an experiment beside the morning, not part of it; the replay leaves it out.
delete process.env.TYPESAFE_API_KEY

const OUT = 'scripts/test-output/editorial-replay'
mkdirSync(join(OUT, 'posts'), { recursive: true })
mkdirSync(join(OUT, 'search'), { recursive: true })

const args = new Map<string, string>()
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1] ?? '')
const FROM = args.get('from') ?? '2026-09-28'
const TO = args.get('to') ?? '2026-10-04'
const BUDGET = Number(args.get('budget') ?? '40')
const PHASE = args.get('phase') ?? 'all'
const WORKSPACES = (args.get('workspaces') ?? 'b583593f-8114-48c6-b13b-866f202a3e9f,000a2bb7-53e9-43e1-beb5-c711b05e1ef9').split(',')
const TAVILY_USD_PER_SEARCH = 0.016
const WIDE_READ_POSTS = 300

const spend = { openrouter: 0, apify: 0, tavily: 0 }
const total = () => spend.openrouter + spend.apify + spend.tavily
function assertBudget(next = 0) {
  if (total() + next > BUDGET) {
    throw new Error(`budget: $${total().toFixed(2)} spent, next step would pass the $${BUDGET} cap`)
  }
}

async function main() {
  const { onAiUsage } = await import('../../src/lib/ai/usage-meter')
  onAiUsage((event) => {
    if (typeof event.costUsd === 'number') spend.openrouter += event.costUsd
  })
  const { runActorBounded, fetchDatasetItems } = await import('../../src/lib/ingest/apify')
  const { ACCOUNT_POSTS_ACTOR, parseAccountPost } = await import('../../src/lib/ingest/instagram-account-posts')
  const { TIKTOK_ACCOUNT_POSTS_ACTOR, parseTikTokAccountPost, oldestPostDateFor } = await import('../../src/lib/ingest/tiktok-account-posts')
  const { tavilySearchWithStatus } = await import('../../src/lib/ai/research-topic')
  const { assembleMorningPack } = await import('../../src/lib/editorial/morning-pack-loader')
  const { askTheModel } = await import('../../src/lib/editorial/morning-run')
  const { validateMorningPlan } = await import('../../src/lib/editorial/morning-validate')
  const { enforceTwoSources } = await import('../../src/lib/editorial/two-source-gate')
  const { aiOutletJudge, memoryOutletVerdictStore } = await import('../../src/lib/editorial/outlet-reputability')
  const { suggestWatchAccounts } = await import('../../src/lib/editorial/watch-list-suggestions')
  const { listWorkspaceFeeds } = await import('../../src/lib/feed/workspace-feeds')
  const { loadWorkspaceBeat } = await import('../../src/lib/agent/workspace-beat-loader')
  const { WATCHED_ACCOUNTS_MAX } = await import('../../src/lib/editorial/types')
  type AccountPost = import('../../src/lib/ingest/instagram-account-posts').AccountPost

  const db = supabase()

  // Outlet verdicts: seeded from the real table, never written back.
  const { data: verdictRows } = await db.from('editorial_outlet_verdicts').select('host, verdict, reason, judged_by, sample_url')
  const outletStore = memoryOutletVerdictStore((verdictRows ?? []) as never)
  const outletJudge = aiOutletJudge()

  const searchCache = (key: string) => join(OUT, 'search', `${Buffer.from(key).toString('base64url').slice(0, 180)}.json`)
  const search = async (query: string, topic: 'general' | 'news', options: { maxResults?: number; startDate?: string | null; endDate?: string | null; scoreFloor?: number }) => {
    const file = searchCache(JSON.stringify([query, topic, options]))
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
    assertBudget(TAVILY_USD_PER_SEARCH)
    const outcome = await tavilySearchWithStatus(query, topic, options)
    spend.tavily += TAVILY_USD_PER_SEARCH
    if (outcome.status !== 'unavailable') writeFileSync(file, JSON.stringify(outcome))
    return outcome
  }

  const result: Record<string, unknown>[] = []
  for (const workspaceId of WORKSPACES) {
    const { data: routine } = await db.from('editorial_routines').select('*').eq('client_workspace_id', workspaceId).single()
    if (!routine) throw new Error(`no routine for ${workspaceId}`)
    const { data: workspace } = await db.from('client_workspaces').select('name').eq('id', workspaceId).single()
    const { data: plans } = await db
      .from('daily_plans')
      .select('id, plan_date, created_at, status, context')
      .eq('routine_id', routine.id)
      .gte('plan_date', FROM)
      .lte('plan_date', TO)
      .order('plan_date')
    const mornings = (plans ?? []) as { id: string; plan_date: string; created_at: string; status: string; context: Record<string, unknown> }[]
    if (mornings.length === 0) continue

    // ── The watch list: the client's own accounts, plus AI suggestions up to 25 (cached) ──
    const own = ((routine.cleared_footage_accounts ?? []) as { platform?: string; handle: string; read_for_ideas?: boolean }[])
      .filter((a) => a.read_for_ideas !== false)
      .map((a) => ({ platform: a.platform ?? 'instagram', handle: a.handle.startsWith('@') ? a.handle : `@${a.handle}` }))
    const suggestionFile = join(OUT, `suggestions-${workspaceId}.json`)
    let suggested: { platform: string; handle: string; name?: string; why?: string }[] = []
    if (existsSync(suggestionFile)) suggested = JSON.parse(readFileSync(suggestionFile, 'utf8'))
    else if (own.length < WATCHED_ACCOUNTS_MAX) {
      assertBudget(0.2)
      const beat = await loadWorkspaceBeat(workspaceId, db)
      const audience = (mornings[mornings.length - 1].context?.audience ?? {}) as { label?: string; region?: string }
      suggested = await suggestWatchAccounts({
        beat,
        audience: audience.label ?? 'UAE residents',
        region: audience.region ?? 'UAE',
        existing: own,
        want: Math.min(20, WATCHED_ACCOUNTS_MAX - own.length),
      })
      writeFileSync(suggestionFile, JSON.stringify(suggested, null, 2))
    }
    const watchList = [...own, ...suggested.map((s) => ({ platform: s.platform, handle: s.handle }))].slice(0, WATCHED_ACCOUNTS_MAX)

    // ── One wide read per account, covering every morning's 48 hours ──
    const earliest = new Date(Date.parse(mornings[0].created_at) - 48 * 3_600_000)
    const postsByHandle = new Map<string, { status: string; posts: AccountPost[] }>()
    const readOne = async (account: { platform: string; handle: string }) => {
      const bare = account.handle.replace(/^@/, '').toLowerCase()
      const file = join(OUT, 'posts', `${account.platform}-${bare}-${FROM}.json`)
      if (!existsSync(file)) {
        assertBudget(1.2)
        const tiktok = account.platform === 'tiktok'
        const run = await runActorBounded(
          tiktok ? TIKTOK_ACCOUNT_POSTS_ACTOR : ACCOUNT_POSTS_ACTOR,
          tiktok
            ? { profiles: [bare], resultsPerPage: WIDE_READ_POSTS, oldestPostDateUnified: oldestPostDateFor(earliest), shouldDownloadVideos: false, shouldDownloadCovers: false, shouldDownloadSubtitles: false }
            : { directUrls: [`https://www.instagram.com/${bare}/`], resultsType: 'posts', resultsLimit: WIDE_READ_POSTS, onlyPostsNewerThan: earliest.toISOString(), skipPinnedPosts: true, addParentData: false },
          { timeoutSecs: 300, waitMs: 310_000, maxChargeUsd: 1.2 },
        ).catch((error: unknown) => ({ status: `error: ${(error as Error).message}`, datasetId: null, costUsd: 0 }))
        spend.apify += (run as { costUsd?: number | null }).costUsd ?? 0
        const rows = run.status === 'SUCCEEDED' && run.datasetId ? await fetchDatasetItems(run.datasetId) : []
        const posts = rows
          .map((row) => (tiktok ? parseTikTokAccountPost(row, account.handle, earliest) : parseAccountPost(row, account.handle)))
          .filter((p): p is AccountPost => p !== null)
        writeFileSync(file, JSON.stringify({ status: run.status === 'SUCCEEDED' ? 'ok' : 'unavailable', posts }))
        console.log(`[replay] read ${account.platform} ${account.handle}: ${run.status}, ${posts.length} posts, spent $${total().toFixed(2)}`)
      }
      postsByHandle.set(`${account.platform}:${bare}`, JSON.parse(readFileSync(file, 'utf8')))
    }
    // Five at a time: each read waits on Apify for about a minute.
    for (let i = 0; i < watchList.length; i += 5) await Promise.all(watchList.slice(i, i + 5).map(readOne))
    if (PHASE === 'reads') continue

    const feeds = await listWorkspaceFeeds(db, workspaceId)
    const replayRoutine = {
      ...routine,
      scan_platforms: [],
      cleared_footage_accounts: watchList.map((a) => ({ platform: a.platform, handle: a.handle, read_for_ideas: true, clips_allowed: false })),
    }

    // The replay's own picks, morning by morning: the repeat gate reads THESE, never what actually ran.
    const ownPicks: { at: number; headline: string }[] = []
    for (const morning of mornings) {
      const now = new Date(morning.created_at)
      const dayFile = join(OUT, `card-${workspaceId}-${morning.plan_date}.json`)
      if (existsSync(dayFile)) {
        const cached = JSON.parse(readFileSync(dayFile, 'utf8'))
        for (const pick of cached.newCard?.picks ?? []) ownPicks.push({ at: now.getTime(), headline: pick.headline })
        result.push(cached)
        continue
      }
      assertBudget(1)
      const before = total()
      const readWatchedPosts = async (account: { platform?: string; handle: string }) => {
        const cached = postsByHandle.get(`${account.platform ?? 'instagram'}:${account.handle.replace(/^@/, '').toLowerCase()}`)
        if (!cached || cached.status !== 'ok') return { status: 'unavailable' as const, posts: [], detail: 'the replay read failed' }
        // The live morning reads the last 24 hours, up to 150 posts an account (6 Oct 2026).
        const from = now.getTime() - 24 * 3_600_000
        const posts = cached.posts
          .filter((p) => p.postedAt && Date.parse(p.postedAt) >= from && Date.parse(p.postedAt) < now.getTime())
          .slice(0, 150)
        return posts.length > 0 ? { status: 'ok' as const, posts } : { status: 'nothing_in_window' as const, posts: [] }
      }
      const io = {
        asOf: true,
        readWatchedPosts,
        scans: false,
        search,
        requireDatedBefore: true,
        outletStore,
        outletJudge,
        rankMode: 'accounts_first' as const,
        recordLeads: false,
        openLeads: false,
        footage: false,
        // ENG-1033 — a replay must not bill the real client for a video screen.
        videos: false,
        // Last 7 days of the replay's own picks for the repeat gate; the last 3 as "posted" output.
        recentPicks: ownPicks.filter((p) => p.at >= now.getTime() - 7 * 86_400_000).map((p) => p.headline),
        recentOutput: ownPicks.filter((p) => p.at >= now.getTime() - 3 * 86_400_000).map((p) => p.headline),
      }
      const pack = await assembleMorningPack(db, {
        routine: replayRoutine as never,
        planDate: morning.plan_date,
        now,
        planId: `replay-${morning.id}`,
        attempt: 1,
        io: io as never,
      })
      const asked = pack.candidates.length > 0 ? await askTheModel(pack) : null
      let card: Record<string, unknown> = { picks: [], backups: [], rejected: [], thinDay: true, thinDayReason: 'no candidates' }
      if (asked?.ok) {
        const validated = validateMorningPlan(pack, asked.response, routine)
        const gated = await enforceTwoSources(validated, pack, { now, search, requireDatedBefore: true, outlets: { feeds, store: outletStore, judge: outletJudge } })
        card = gated.plan as unknown as Record<string, unknown>
      } else if (asked) {
        card = { picks: [], backups: [], rejected: [], thinDay: true, thinDayReason: `model failed: ${asked.reason}` }
      }
      const { data: actualItems } = await db
        .from('daily_plan_items')
        .select('kind, position, headline, format, slide_count, reason, sources, material, rejection_gate, rejection_reason')
        .eq('plan_id', morning.id)
        .in('kind', ['pick', 'backup'])
        .order('kind')
        .order('position')
      const entry = {
        workspaceId,
        workspace: workspace?.name ?? workspaceId,
        planDate: morning.plan_date,
        cardTime: morning.created_at,
        sourceMode: pack.sourceMode,
        fallbackReason: pack.fallbackReason ?? null,
        candidates: { total: pack.candidates.length, watchList: pack.candidates.filter((c) => (c as { origin?: string }).origin === 'watch_list').length },
        unreportedSocial: (pack.unreportedSocial ?? []).map((s) => ({ title: s.title.slice(0, 200), accounts: s.accounts, reportedBy: s.reportedBy?.publisher ?? null })),
        scanSummaries: pack.scanSummaries,
        newCard: card,
        actualCard: { status: morning.status, items: actualItems ?? [] },
        costUsd: Number((total() - before).toFixed(4)),
      }
      for (const pick of (card.picks as { headline: string }[]) ?? []) ownPicks.push({ at: now.getTime(), headline: pick.headline })
      writeFileSync(dayFile, JSON.stringify(entry, null, 2))
      result.push(entry)
      console.log(`[replay] ${entry.workspace} ${morning.plan_date}: ${pack.sourceMode} (${pack.fallbackReason ?? '-'}), ${(card.picks as unknown[]).length} pick(s), $${entry.costUsd} — total $${total().toFixed(2)}`)
    }
  }

  writeFileSync(join(OUT, 'result.json'), JSON.stringify({ from: FROM, to: TO, spend, totalUsd: total(), mornings: result }, null, 2))
  console.log(`[replay] done — $${total().toFixed(2)} (openrouter $${spend.openrouter.toFixed(2)}, apify $${spend.apify.toFixed(2)}, tavily $${spend.tavily.toFixed(2)})`)
}

main().catch((error) => {
  console.error('[replay] stopped:', error instanceof Error ? error.message : error)
  console.error(`[replay] spent so far: $${total().toFixed(2)}`, spend)
  process.exit(1)
})
