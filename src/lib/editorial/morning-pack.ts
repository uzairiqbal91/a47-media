import type { SupabaseClient } from '@supabase/supabase-js'

import { loadWorkspaceBeat } from '@/lib/agent/workspace-beat-loader'
import { scanTrendingForWorkspace } from '@/lib/agent/scan-trending-service'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { generatedContentTitle } from '@/lib/content/article-title'
import { listFeedArticlesForWorkspace, listWorkspaceFeeds } from '@/lib/feed/workspace-feeds'
import { loadApprovedEditorialGuideline } from '@/lib/brand/brand-identity'
import type { DailyPlanItemRow, EditorialRoutineRow } from '@/types/database'

import { isWeekendInTz, maxPiecesForDay, resolveRoutineTimezone } from './time'
import {
  OFF_LIMITS_KEYS,
  clearedFootageAccountsSchema,
  offLimitsSchema,
  type ClearedFootageAccount,
  type OffLimitsKey,
  type PlanScanSummary,
} from './types'

/**
 * ENG-532 (ENG-529 U2) — the MORNING PACK: everything one structured LLM call is allowed to see.
 *
 * ── Why the pack is its own module ──
 * The morning run is a deterministic pipeline, and the only non-deterministic step in it is the
 * single model call. Everything before that call is a set of database reads and two vendor scans,
 * and everything after it is validation against what those reads returned. Keeping the assembly
 * here means the validator (`morning-validate.ts`) can be tested against a hand-built pack with no
 * database at all, and the run (`morning-run.ts`) is left holding only the state machine.
 *
 * ── Leads are never sources, and the pack keeps them apart by SHAPE ──
 * `candidates` carry a `url` and become an item's `sources`. `leads` carry `discussion_links` and
 * have no id the validator will accept as a source. That separation is structural rather than a
 * rule the prompt asks for: a scan result is chatter, its hosts sit on `SOCIAL_HOST_SUFFIXES`, and
 * `morning-validate.ts` re-checks every emitted source against that list anyway.
 *
 * ⚠ NODE-ONLY. Reaches `workspace-beat-loader` (which pulls `undici`/`node:dns`) and the scan
 * service (`node:crypto`). Never import this from `tool-registrations.ts` or anything it reaches.
 */

/** Feed articles considered. 48 hours is playbook G3's freshness gate, made the read's window. */
export const CANDIDATE_WINDOW_HOURS = 48

/** How many feed articles reach the prompt. Above this the pack stops being readable in one call. */
export const MAX_CANDIDATES = 40

/** Cleared footage accounts polled per morning. §8: a longer list is a slower morning, not a better one. */
export const MAX_FOOTAGE_ACCOUNTS = 5

/** Reels fetched per cleared account. */
export const FOOTAGE_REELS_PER_ACCOUNT = 8

/** The whole footage step gives up after this, fetched or not. A clip is never worth the morning. */
export const FOOTAGE_TOTAL_BUDGET_MS = 90_000

/** Days of already-published output shown to the repeat gate (G5). */
export const RECENT_OUTPUT_DAYS = 3

/** Days of previously PROPOSED picks shown to the repeat gate. Longer: a proposal is a commitment. */
export const RECENT_PICK_DAYS = 7

/** Summary characters per candidate. Enough to judge, short enough that 40 of them still fit. */
export const CANDIDATE_SUMMARY_CHARS = 300

/** Caption characters per footage candidate. */
export const FOOTAGE_CAPTION_CHARS = 120

/**
 * UAE public holidays for 2026, as `YYYY-MM-DD` → the day's name.
 *
 * ⚠ STATIC AND DELIBERATELY INCOMPLETE. The Islamic dates below are the officially announced or
 * best-published estimates and MOVE with the moon sighting; the Gregorian ones are fixed. This list
 * exists to MARK the day in the pack's context, never to skip a run: §2.1 of the playbook says a
 * holiday changes what is worth posting, and the routine's own answer to "should we run today" is
 * the routine's `status`, not a calendar an engineer typed. A day this list gets wrong therefore
 * costs a slightly worse note in the prompt and nothing else.
 */
export const UAE_HOLIDAYS_2026: Readonly<Record<string, string>> = Object.freeze({
  '2026-01-01': "New Year's Day",
  '2026-03-19': 'Eid Al Fitr (expected)',
  '2026-03-20': 'Eid Al Fitr (expected)',
  '2026-03-21': 'Eid Al Fitr (expected)',
  '2026-05-25': 'Arafat Day (expected)',
  '2026-05-26': 'Eid Al Adha (expected)',
  '2026-05-27': 'Eid Al Adha (expected)',
  '2026-05-28': 'Eid Al Adha (expected)',
  '2026-06-16': 'Islamic New Year (expected)',
  '2026-08-25': "Prophet Muhammad's birthday (expected)",
  '2026-12-01': 'Commemoration Day',
  '2026-12-02': 'National Day',
  '2026-12-03': 'National Day',
})

/** One story the model may pick. `id` is what it must echo back; nothing else is accepted. */
export interface MorningCandidate {
  /** Stable within one pack: `c1`, `c2`, … Short so the model copies it without paraphrasing. */
  id: string
  title: string
  summary: string
  publisher: string
  url: string
  tier: string
  publishedAt: string | null
  /** `feed_articles.id`, carried onto the item's `sources` so a pick points back at real ingestion. */
  feedArticleId: string | null
}

/** One trending topic. CHATTER — it can steer a pick, it can never BE a pick's source. */
export interface MorningLead {
  platform: string
  rank: number
  topic: string
  whyTrending: string
  traction: string
}

/** One clip a cleared account posted. Only these may back a `clip_reel`. */
export interface MorningFootageCandidate {
  id: string
  account: string
  caption: string
  postedAt: string | null
  postUrl: string | null
  /** False when the account is no longer on the routine's cleared list. Such a clip is unusable. */
  cleared: boolean
}

export interface MorningCalendar {
  planDate: string
  weekday: string
  isWeekend: boolean
  holidayNote: string | null
}

/** The brand's own standing rules, as the writer already receives them. */
export interface MorningGuardrails {
  beat: string | null
  bannedBeats: string[]
  redLines: string[]
  thingsWeNeverDo: string[]
  /** The routine's four topic toggles, expanded into the playbook's G4 wording. */
  offLimits: string[]
  /** ⚠ A regulated workspace cannot publish ANY video — see {@link MorningPack.videoAllowed}. */
  regulated: boolean
}

export interface MorningPack {
  routineId: string
  workspaceId: string
  candidates: MorningCandidate[]
  leads: MorningLead[]
  footage: MorningFootageCandidate[]
  recentOutput: string[]
  recentPicks: string[]
  calendar: MorningCalendar
  guardrails: MorningGuardrails
  scanSummaries: PlanScanSummary[]
  /** The day's cap: `max_pieces`, or `weekend_max_pieces` on a Saturday or Sunday. */
  maxPieces: number
  /**
   * FALSE on a regulated workspace. The compliance gate fails closed on any video
   * (`regulated_video_unsupported` at submit AND at approve), so a `clip_reel` or `video_brief`
   * pick there is a dead end that still costs a footage fetch and a compose. The prompt is told,
   * and `morning-validate.ts` downgrades one anyway if the model proposes it.
   */
  videoAllowed: boolean
  /** How many enabled feeds the workspace has, and how many last reported a failed fetch. */
  feedHealth: { enabled: number; failing: number }
  /** Credits actually spent assembling this pack (the scans). */
  creditsCharged: number
}

/**
 * Why a pack has nothing to offer. The card shows a DIFFERENT screen for each and the difference is
 * the whole point: "we could not read your feeds" is our problem, "nothing met the bar" is an
 * editorial judgement the client may disagree with, and "you have no feeds" is a setup step.
 */
export type ThinPackReason = 'no_feeds' | 'feeds_unreadable' | 'nothing_worth_posting'

export interface ThinPackVerdict {
  thin: boolean
  reason: ThinPackReason | null
  /** The plain sentence written to `daily_plans.thin_day_reason`. */
  sentence: string | null
}

/**
 * Is this pack too thin to ask a model about?
 *
 * A pack with NO candidates and no usable scan is not a thin editorial day — it is an input
 * failure, and calling a model about it would cost a completion to be told what we already know.
 * The three answers are separated because they need three different screens, and because collapsing
 * them is how "your feeds are broken" gets reported to a client as "there was nothing worth
 * posting today".
 */
export function assessPackThinness(pack: MorningPack): ThinPackVerdict {
  if (pack.candidates.length > 0 || pack.leads.length > 0) {
    return { thin: false, reason: null, sentence: null }
  }

  if (pack.feedHealth.enabled === 0) {
    return {
      thin: true,
      reason: 'no_feeds',
      sentence:
        'No news sources are switched on for this workspace yet, so there was nothing to read '
        + 'this morning. Add a feed in setup and tomorrow\'s card will have stories in it.',
    }
  }

  // Every enabled feed's last fetch failed AND nothing was found: the silence is ours, not the
  // world's. Reporting this as "nothing met the bar" is the failure mode this branch exists for.
  if (pack.feedHealth.failing >= pack.feedHealth.enabled) {
    return {
      thin: true,
      reason: 'feeds_unreadable',
      sentence:
        `None of your ${pack.feedHealth.enabled} news sources could be read this morning, so `
        + 'there was nothing to choose from. This is a problem on our side, not a quiet news day.',
    }
  }

  return {
    thin: true,
    reason: 'nothing_worth_posting',
    sentence:
      'Your sources were read and nothing published in the last 48 hours cleared the bar for a '
      + 'post today. A quiet day is a real outcome — nothing was padded to fill the slots.',
  }
}

/**
 * The playbook's G4 wording for each topic class the routine has switched off.
 *
 * Keyed off `OFF_LIMITS_KEYS` so a fifth class added to that array fails to compile here rather
 * than silently reaching the model as nothing at all.
 */
const OFF_LIMITS_WORDING: Readonly<Record<OffLimitsKey, string>> = Object.freeze({
  war_conflict:
    'No war or conflict coverage while the regional conflict is active. The one exception is a '
    + 'facts-only service card (flight changes, official alerts, fuel) in the official wording with '
    + 'no cause analysis — and that needs a human to ask for it, so do not propose one.',
  politics_elections:
    'No party politics and no elections. No candidate\'s face, no stance, no horse-race framing. '
    + 'A politics story may only ever appear as a neutral, chronological explainer, and today it '
    + 'may not appear at all.',
  religion_beyond_practical:
    'No religious content beyond practical information (timings, closures, public arrangements). '
    + 'No celebration of a contested religious occasion and no commentary on religious practice.',
  private_individuals_crime:
    'No named private individuals in crime or court stories, and nothing about a private family\'s '
    + 'case. A public official acting in office is not a private individual.',
})

/** The four toggles, expanded into the sentences the model is held to. */
export function expandOffLimits(raw: unknown): string[] {
  const parsed = offLimitsSchema.safeParse(raw ?? {})
  // A row whose jsonb is unreadable gets ALL FOUR classes, never none: the default for this column
  // is "off limits", and a parse failure must not be a quieter rule than a missing column.
  const flags = parsed.success ? parsed.data : offLimitsSchema.parse({})
  return OFF_LIMITS_KEYS.filter((key) => flags[key]).map((key) => OFF_LIMITS_WORDING[key])
}

/** The routine's cleared accounts, defensively parsed. An unreadable list clears nothing. */
export function clearedAccountsOf(routine: EditorialRoutineRow): ClearedFootageAccount[] {
  const parsed = clearedFootageAccountsSchema.safeParse(routine.cleared_footage_accounts ?? [])
  if (!parsed.success) {
    console.error('[morning-pack] cleared_footage_accounts is unreadable; treating as empty', {
      routineId: routine.id,
    })
    return []
  }
  return parsed.data
}

/**
 * Footage candidates for the day — the ENG-535 seam.
 *
 * ⚠ RETURNS `[]` UNTIL THE CLIP-REEL COMPOSITOR LANDS. `src/lib/clip-reel/fetch-instagram-clip.ts`
 * (`listRecentReelsForAccount`, `isClearedFootageAccount`, `resolveFootageForPick`) is ENG-535 and
 * was not on main when this was written. The seam is named and called anyway, rather than left as a
 * `// TODO` beside a missing call, because a helper with no caller is not a feature: when ENG-535
 * merges, the ONLY change here is the body of this function, and `morning-validate.ts`'s
 * clip-reel rules — which are already written and already tested — start having something to act on.
 *
 * Until then the effect is visible and correct rather than hidden: no footage candidates means the
 * validator downgrades every proposed `clip_reel` to a carousel with an explicit note, which is
 * exactly what a morning with no licensed clip is supposed to do.
 *
 * The contract when it is wired: at most {@link MAX_FOOTAGE_ACCOUNTS} handles, fetched in parallel,
 * {@link FOOTAGE_TOTAL_BUDGET_MS} for the lot, per-account failures tolerated (a dead handle must
 * not cost the morning), and every returned candidate re-checked against the routine's cleared list.
 */
export async function loadFootageCandidates(
  _client: SupabaseClient,
  params: { routine: EditorialRoutineRow; accounts: ClearedFootageAccount[] },
): Promise<MorningFootageCandidate[]> {
  if (params.accounts.length === 0) return []
  // TODO(ENG-535): call `listRecentReelsForAccount({ handle, limit: FOOTAGE_REELS_PER_ACCOUNT })`
  // for the first MAX_FOOTAGE_ACCOUNTS handles under a FOOTAGE_TOTAL_BUDGET_MS deadline, keep the
  // ones `isClearedFootageAccount` still vouches for, and map each to a MorningFootageCandidate.
  return []
}

export interface AssembleMorningPackInput {
  routine: EditorialRoutineRow
  planDate: string
  now: Date
  /** The plan's `id` and `attempt`, so each scan charges once per attempt and not once per retry. */
  planId: string
  attempt: number
}

/**
 * Read everything the day's decision may rest on. Never throws for a MISSING input — a workspace
 * with no guideline, no beat or no cleared accounts is a normal workspace, and a morning that
 * refused to run without them would refuse for most clients. It DOES propagate a feed read that
 * fails outright, because a silent empty candidate list is indistinguishable from a quiet day.
 */
export async function assembleMorningPack(
  client: SupabaseClient,
  input: AssembleMorningPackInput,
): Promise<MorningPack> {
  const { routine, planDate, now, planId, attempt } = input
  const sinceIso = new Date(now.getTime() - CANDIDATE_WINDOW_HOURS * 3_600_000).toISOString()

  const [feeds, articles, beat, guardrails, regulated] = await Promise.all([
    // Read alongside the articles rather than derived from them: `listFeedArticlesForWorkspace`
    // reads the same small table internally, but only returns the ARTICLES. The feed rows are what
    // carry `last_fetch_status`, and without them "nothing came back" cannot be told apart from
    // "nothing could be read". One extra read of a per-workspace table once a morning is the
    // cheapest way to keep those two answers distinguishable.
    listWorkspaceFeeds(client, routine.client_workspace_id),
    listFeedArticlesForWorkspace(client, {
      workspaceId: routine.client_workspace_id,
      sinceIso,
      limit: MAX_CANDIDATES,
    }),
    loadWorkspaceBeat(routine.client_workspace_id, client),
    readGuidelineGuardrails(client, routine.client_workspace_id),
    isRegulatedWorkspace(client, routine.client_workspace_id).catch(() => {
      // A failed compliance read is treated as REGULATED. The direction matters: guessing
      // "unregulated" would propose a video that the publish gate refuses hours later, with the
      // fetch and the compose already paid for.
      console.error('[morning-pack] regulated lookup failed; assuming regulated', {
        workspaceId: routine.client_workspace_id,
      })
      return true
    }),
  ])

  const candidates: MorningCandidate[] = articles
    .filter((article) => article.source_url && article.title)
    .map((article, index) => ({
      id: `c${index + 1}`,
      title: article.title ?? '',
      summary: (article.summary ?? '').trim().slice(0, CANDIDATE_SUMMARY_CHARS),
      publisher: article.source ?? 'unknown',
      url: article.source_url ?? '',
      tier: article.tier ?? 'unknown',
      publishedAt: article.published_at,
      feedArticleId: article.id,
    }))

  const enabledFeeds = feeds.filter((feed) => feed.enabled)
  const feedHealth = {
    enabled: enabledFeeds.length,
    failing: enabledFeeds.filter((feed) => (feed.last_fetch_status ?? '').startsWith('failed'))
      .length,
  }

  const scans = await runScans(client, { routine, planId, attempt })

  const [recentOutput, recentPicks, footage] = await Promise.all([
    readRecentOutput(client, routine.client_workspace_id, now),
    readRecentPicks(client, routine.client_workspace_id, now),
    loadFootageCandidates(client, { routine, accounts: clearedAccountsOf(routine) }),
  ])

  const { timezone } = resolveRoutineTimezone(routine)
  const calendar: MorningCalendar = {
    planDate,
    weekday: new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: timezone }).format(now),
    isWeekend: isWeekendInTz(routine, now),
    holidayNote: UAE_HOLIDAYS_2026[planDate] ?? null,
  }

  return {
    routineId: routine.id,
    workspaceId: routine.client_workspace_id,
    candidates,
    leads: scans.leads,
    footage,
    recentOutput,
    recentPicks,
    calendar,
    guardrails: {
      beat,
      ...guardrails,
      offLimits: expandOffLimits(routine.off_limits),
      regulated,
    },
    scanSummaries: scans.summaries,
    maxPieces: maxPiecesForDay(routine, now),
    videoAllowed: !regulated,
    feedHealth,
    creditsCharged: scans.creditsCharged,
  }
}

interface ScanOutcome {
  leads: MorningLead[]
  summaries: PlanScanSummary[]
  creditsCharged: number
}

/**
 * One charged scan per configured platform, SEQUENTIALLY.
 *
 * Sequential rather than parallel on purpose: each is a live search of up to two minutes billed to
 * the same account, and two in flight makes an "insufficient credits" answer arrive after the
 * second has already spent. A failure is recorded and the morning continues — a dead platform is
 * not a dead day.
 */
async function runScans(
  client: SupabaseClient,
  params: { routine: EditorialRoutineRow; planId: string; attempt: number },
): Promise<ScanOutcome> {
  const { routine, planId, attempt } = params
  const leads: MorningLead[] = []
  const summaries: PlanScanSummary[] = []
  let creditsCharged = 0

  for (const platform of routine.scan_platforms ?? []) {
    const outcome = await scanTrendingForWorkspace(client, {
      workspaceId: routine.client_workspace_id,
      // The ROUTINE'S OWNER pays. There is no acting human in a cron, and the owner is the
      // publisher account the routine acts as by definition of `owner_user_id`.
      publisherUserId: routine.owner_user_id,
      platform,
      // Never a subject: the workspace's own beat IS the subject of a morning scan.
      subject: null,
      // One charge per platform per ATTEMPT. A reclaimed day is a genuinely new vendor call and
      // pays for itself; a retry inside one attempt cannot double-charge.
      idempotencyKey: `editorial-morning:${planId}:${attempt}:${platform}`,
    })

    if (!outcome.ok) {
      summaries.push({ platform, status: `error:${outcome.reason}`, note: outcome.message })
      continue
    }
    if (outcome.charged) creditsCharged += 1

    summaries.push({
      platform,
      status: outcome.result.status,
      topics_found: outcome.result.topics.length,
      note: outcome.result.unreadable_reason,
    })

    for (const topic of outcome.result.topics) {
      leads.push({
        platform,
        rank: topic.rank,
        topic: topic.topic,
        whyTrending: topic.why_trending,
        traction: topic.traction,
      })
    }
  }

  return { leads, summaries, creditsCharged }
}

/** The last three days of published titles — the repeat gate's evidence, not a preference. */
async function readRecentOutput(
  client: SupabaseClient,
  workspaceId: string,
  now: Date,
): Promise<string[]> {
  const since = new Date(now.getTime() - RECENT_OUTPUT_DAYS * 86_400_000).toISOString()
  const { data, error } = await client
    .from('content_outputs')
    .select('content, created_at')
    .eq('client_workspace_id', workspaceId)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(30)

  if (error) {
    // Non-fatal, and the consequence is named: with no recent output the repeat gate has nothing to
    // compare against and today may echo yesterday. Better than no card at all.
    console.error('[morning-pack] recent output read failed; the repeat gate is blind today', {
      workspaceId,
      error: error.message,
    })
    return []
  }

  return [
    ...new Set(
      (data ?? [])
        .map((row) => generatedContentTitle((row as { content?: unknown }).content))
        .filter((title): title is string => Boolean(title)),
    ),
  ]
}

/** The last seven days of PROPOSED picks. Longer than the output window: a proposal is a commitment. */
async function readRecentPicks(
  client: SupabaseClient,
  workspaceId: string,
  now: Date,
): Promise<string[]> {
  const since = new Date(now.getTime() - RECENT_PICK_DAYS * 86_400_000).toISOString()
  const { data, error } = await client
    .from('daily_plan_items')
    .select('headline, kind, created_at')
    .eq('client_workspace_id', workspaceId)
    .eq('kind', 'pick')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(40)

  if (error) {
    console.error('[morning-pack] recent picks read failed; the repeat gate is blind today', {
      workspaceId,
      error: error.message,
    })
    return []
  }
  return [
    ...new Set(
      (data as Pick<DailyPlanItemRow, 'headline'>[] | null ?? [])
        .map((row) => row.headline)
        .filter((headline): headline is string => Boolean(headline)),
    ),
  ]
}

/**
 * The three guideline fields the writer already reads, read here for the SAME reason: they are the
 * client's asserted rules, and a morning that proposes a story the writer will refuse to write has
 * wasted the day.
 *
 * `alertNeverApproved: false` — reading a guideline to plan a day is not a generation run, and
 * raising the never-approved ops alert every morning for every un-onboarded workspace would bury
 * the alert that means something.
 */
async function readGuidelineGuardrails(
  client: SupabaseClient,
  workspaceId: string,
): Promise<Pick<MorningGuardrails, 'bannedBeats' | 'redLines' | 'thingsWeNeverDo'>> {
  const empty = { bannedBeats: [], redLines: [], thingsWeNeverDo: [] }
  try {
    const loaded = await loadApprovedEditorialGuideline(workspaceId, client, {
      alertNeverApproved: false,
    })
    if (loaded.outcome !== 'resolved') return empty
    const payload = loaded.guideline.payload
    return {
      bannedBeats: guidelineLines(payload, 'section_3.banned_beats'),
      redLines: guidelineLines(payload, 'section_15.red_lines'),
      thingsWeNeverDo: guidelineLines(payload, 'section_15.things_we_never_do'),
    }
  } catch (error) {
    console.error('[morning-pack] guideline read failed; planning without its rules', {
      workspaceId,
      error: error instanceof Error ? error.message : String(error),
    })
    return empty
  }
}

/** One guideline field as a line list. Handles both the list and the free-text controls. */
function guidelineLines(payload: unknown, key: string): string[] {
  if (!payload || typeof payload !== 'object') return []
  const sections = (payload as { sections?: unknown }).sections
  if (!sections || typeof sections !== 'object') return []
  const sectionId = key.split('.')[0]
  const section = (sections as Record<string, { fields?: Record<string, { value?: unknown }> }>)[
    sectionId
  ]
  const value = section?.fields?.[key]?.value

  const raw = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split('\n')
      : []

  return raw
    .map((entry) => (typeof entry === 'string' ? entry : String((entry as { value?: unknown })?.value ?? '')))
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 30)
}
