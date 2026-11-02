import type { EditorialRoutineRow } from '@/types/database'
import type { BrandAudience } from './brand-audience'
import type { MorningVideoCandidate, VideoReadSummary } from './video-candidates'
import type { UnreportedStory } from './social-origin'
import type { HeadStart, ResolvedLead } from './watched-story-leads'
import type { SourceEngine } from './two-source-search'

import { z } from 'zod'

import { joinPlainList } from './routine-review'

import {
  OFF_LIMITS_KEYS,
  ROUTINE_DEFAULTS,
  clearedFootageAccountsSchema,
  offLimitsSchema,
  type ClearedFootageAccount,
  type OffLimitsKey,
  type PlanScanSummary,
} from './types'

// ENG-596 — the value now lives in `types.ts` so a client component can read it; re-exported here
// so every existing `from './morning-pack'` import is untouched. See its docblock for why.
export { WATCHED_ACCOUNTS_READ_PER_MORNING } from './types'
// ENG-599 — the trending bar, re-exported alongside the read cap for the same reason: this module
// is where the morning's numbers are looked up, and a second definition would drift.
export { TRENDING_MIN_LIKES, TRENDING_MIN_VIEWS } from './types'

/**
 * ENG-532 (ENG-529 U2) — the MORNING PACK: everything one structured LLM call is allowed to see.
 *
 * ── Why the pack is split in two, pure here and Node in `morning-pack-loader.ts` ──
 * The same reason `workspace-beat.ts` is split from `workspace-beat-loader.ts`, and it is not a
 * style preference — it is a rule with a test behind it. `read-path-isolation.test.ts` treats every
 * file whose NAME contains "prompt" as a protected read path and walks its whole static import
 * graph looking for `src/lib/platform-learning`. `morning-prompt.ts` needs this module's shapes and
 * two character caps; when they lived beside `assembleMorningPack` that import dragged the beat
 * loader, the agent tool executors and `record-rejection` into the protected graph, and the
 * isolation test went red.
 *
 * ⚠ THAT WALKER IS COMMENT-BLIND. Its regex matches a dynamic-import expression anywhere in a
 * file, docblocks included — so a comment in a prompt-reachable file that QUOTES such an
 * expression creates a dependency edge the code does not have. This paragraph is deliberately
 * written the long way round: naming a module in prose is safe, pasting the expression is not.
 *
 * So everything a PROMPT may need is here — types, caps, the calendar table, and the two pure
 * decisions (`assessPackThinness`, `expandOffLimits`) — and every database read is next door.
 *
 * ── Leads are never sources, and the pack keeps them apart by SHAPE ──
 * `MorningCandidate` carries a `url` and becomes an item's `sources`. `MorningLead` has no id the
 * validator will accept as a source. That separation is structural rather than a rule the prompt
 * asks for: a scan result is chatter, its hosts sit on `SOCIAL_HOST_SUFFIXES`, and
 * `morning-validate.ts` re-checks every emitted source against that list anyway.
 *
 * NO Node imports and no Supabase client. Keep it that way — see the first paragraph.
 */

/** Feed articles considered. 48 hours is playbook G3's freshness gate, made the read's window. */
export const CANDIDATE_WINDOW_HOURS = 48

/**
 * How many feed articles reach the prompt.
 *
 * ENG-555 raised this from 40. Five backups have to come from somewhere, and the answer must be
 * "more stories to choose from", never "a lower bar" — the gates decide what is offerable and this
 * is the only other lever. Raise `CANDIDATES_BLOCK_MAX_CHARS` with it or the extra candidates are
 * silently truncated out of the prompt.
 */
export const MAX_CANDIDATES = 80

/** Cleared footage accounts polled per morning. §8: a longer list is a slower morning, not a better one. */
export const MAX_FOOTAGE_ACCOUNTS = 5

/** Reels fetched per cleared account. */
export const FOOTAGE_REELS_PER_ACCOUNT = 8

/**
 * Accounts are read for EVERY post in {@link WATCHED_POSTS_WINDOW_HOURS} (Andre, 6 Oct 2026). This is
 * only the ceiling per account, a cost guard: the busiest account measured, @gulfnews, posted 111 in
 * 24 hours. It was 8 newest posts, which covered 2.3 hours of @gulfnews and 8.5 of @khaleejtimes.
 */
export const WATCHED_POSTS_PER_ACCOUNT = 150
/** The watch-list read's window: the last 24 hours (Andre, 6 Oct 2026). Feed articles keep 48. */
export const WATCHED_POSTS_WINDOW_HOURS = 24
/**
 * Spend ceiling for one account's morning read. Measured 6 Oct: ≈ $0.0022 a post, so @gulfnews's 111
 * posts cost $0.24. 150 posts is ≈ $0.33; the ceiling sits just above it.
 */
export const WATCHED_READ_MAX_CHARGE_USD = 0.4


/**
 * The whole watched-account step gives up after this. A lead is never worth the morning.
 *
 * ⚠ ENG-607 raised this from 60 s. It must sit ABOVE both readers' poll deadlines (78 s) or
 * `withCap` cuts a run the reader would have caught, and the account is reported as unreadable when
 * it was merely slow. TikTok's deadline was 100 s against this 60 s for exactly that reason.
 *
 * It costs the pack no wall clock: the footage step runs in PARALLEL with this one and already has
 * {@link FOOTAGE_TOTAL_BUDGET_MS} = 90 s, so the pack's own duration is unchanged.
 */
export const WATCHED_TOTAL_BUDGET_MS = 85_000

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
  /**
   * ENG-606 step 4 — set when this newsroom's watched accounts had the story before this article
   * did. Display only: it changes what the card SAYS about a pick, never whether it can be made.
   */
  headStart?: HeadStart
  /**
   * ENG-1025 — every outlet behind the story, first one = `url`. Set on a `watch_list` candidate,
   * which carries two separate reputable outlets; absent on a feed article, whose one source is `url`.
   */
  sources?: readonly CandidateSource[]
  /** ENG-1025 — the trending scans that also carried this story ("X", "Reddit"). A boost, never a source. */
  alsoTrending?: readonly string[]
  /**
   * ENG-1025 — the two-source search already looked for a second outlet behind this feed article and
   * found none, so the post-model gate refuses it without paying for the same search again.
   */
  secondSourceSearched?: boolean
}

export interface CandidateSource {
  url: string
  title: string
  publisher: string
  publishedAt: string | null
  /** ENG-1071 — which engine (or the client's feed) found it; becomes the plan source's `found_by`. */
  foundBy?: readonly SourceEngine[]
}

/**
 * One piece of chatter. It can steer a pick; it can never BE a pick's source.
 *
 * Two producers now (ENG-558): the trending scan, and the posts of accounts the client watches. One
 * SHAPE on purpose — a lead has no id `morning-validate.ts` will accept as a source, and that is a
 * structural guarantee rather than a rule the prompt asks for. Adding a second lead type by giving
 * it the same shape means it inherits that guarantee instead of needing its own.
 */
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

/**
 * One enabled feed, and what it actually contributed this morning — ENG-556.
 *
 * Built for every ENABLED feed, including the ones that returned nothing, because "Al Jazeera: 0"
 * is the line that explains a thin day and a feed missing from a list explains nothing. `articles`
 * counts what reached the pack, so a feed whose stories were all older than the 48-hour window
 * reads 0 rather than being absent.
 */
export interface MorningFeedRead {
  /** The publication as the client named it. */
  name: string
  /** `feed_articles.source` — the join, kept so a name change cannot orphan a count. */
  slug: string
  articles: number
  /** `workspace_feed_sources.last_fetch_status`, verbatim. Null when it has never been fetched. */
  status: string | null
  /**
   * ENG-999 — how many of `articles` were left out of the pack because their article pages cannot
   * be opened (`articlesUnreadable` in the publisher catalogue). Absent when none were. They stay
   * counted in `articles`: the feed WAS read, and "nothing new" would say the paper was quiet.
   */
  unreadableArticles?: number
}

/**
 * A place we did NOT look this morning, and why — ENG-556.
 *
 * Andre had to ask why there was no Instagram research. The answer existed in a code comment
 * (`scan-trending.ts`: images and video behind a login, a measured check returned nothing) and
 * nowhere a human could see. A scan that never ran leaves no trace by definition, so the absence
 * has to be recorded deliberately or the card can only ever show what DID happen.
 */
export interface MorningUnsearchedPlatform {
  platform: string
  label: string
  /** The platform spec's own sentence, or a plain one when the client simply switched it off. */
  reason: string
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
  /**
   * ENG-1527 — an excerpt of the client's knowledge brief (what they know and care about), so the
   * morning picks angles that suit them. Background, never a source. Absent when there is no brief.
   */
  knowledge?: string | null
  /**
   * ENG-1824 — the client's active lessons (from their own rejections) that are about WHICH stories
   * to make (`topic` target). Aurum, 31 Oct: the morning picked a Singapore-only story the client had
   * a "Malaysia angle" lesson against, and approved it unattended. Absent or empty: none.
   */
  topicLessons?: string[]
}

/**
 * ENG-1025 — where the morning's stories came from.
 *   social_first     the watch list led; feeds were the safety net.
 *   feeds_fallback   the watch list could not lead (`fallbackReason` says why), so the day comes from
 *                    the news feeds — and the card says so.
 */
export type MorningSourceMode = 'social_first' | 'feeds_fallback'
export type MorningFallbackReason = 'no_watch_list' | 'none_read_for_ideas' | 'watch_list_unread' | 'nothing_newsworthy'

export interface MorningPack {
  sourceMode?: MorningSourceMode
  fallbackReason?: MorningFallbackReason
  /**
   * ENG-606 (U10) — watch-list stories no news source has reported.
   *
   * ⚠ NOT candidates, and deliberately not counted separately. They are never proposed, never
   * picked and never made; the card renders them itself. U7 shipped them as candidates and gate G2
   * refused every one, three production runs running — see `applySocialOrigin`.
   *
   * Reported rather than hidden: a client cannot tell "nothing happened" from "nothing checked out"
   * unless the card says which.
   */
  unreportedSocial?: UnreportedStory[]

  /**
   * ENG-643 (U5, step 1) — how many watch-list stories the meaning judge tied to a pack candidate
   * this morning. They are reported stories now (the candidate carries the evidence line), so they
   * are not in `unreportedSocial`; the count is what makes the step measurable on the plan row.
   */
  storiesMatchedByMeaning?: number
  /**
   * ENG-643 (U5, step 2) — how many candidates at the FRONT of the list are watch-list stories the
   * web found reported by one of the client's own publications. They are real articles with
   * citable URLs; they are not feed articles, and the receipt's feed count must not claim them.
   */
  corroboratedCount?: number
  /**
   * ENG-999 — stories left out because their article pages cannot be opened. They were never shown
   * to the model, so no pick can name one; the same story from a publication we can read is an
   * ordinary candidate and is how such a story gets made. Counted so the card can say why a feed's
   * stories were not picked, and so an all-paywalled morning is not called a quiet one.
   */
  unreadableLeftOut?: number

  /**
   * ENG-606 step 4 — leads the press caught up with this morning.
   *
   * ⚠ Carried on the pack rather than closed during assembly so `morning-run` can close them AFTER
   * the plan row is written. A run that failed in between would otherwise drop the story from the
   * section as "reported" AND never show it as a credited pick — losing it in both directions.
   */
  resolvedLeads?: ResolvedLead[]

  routineId: string
  workspaceId: string
  /**
   * ENG-642 — who this newsroom writes for and where: the saved answer from step 1, else the
   * inference from the lens and brand book (U2). The system prompt's place-and-readers lines are
   * rendered from it, and it is recorded on the plan so the card labels a day the way the run
   * judged it, not the way the routine reads after a later edit.
   */
  audience: BrandAudience
  candidates: MorningCandidate[]
  leads: MorningLead[]
  footage: MorningFootageCandidate[]
  /**
   * ENG-1033 — the day's trending videos from the watch list (one per story, switch on, on-brand).
   * Empty when the client does not want reels, cannot publish video, or reposts are off. Optional so
   * every pack built before it (fixtures, replays) stays valid; absent reads as none.
   */
  videoCandidates?: MorningVideoCandidate[]
  /** ENG-1033 — what the video read found, for the card's one plain line. Null/absent when not asked. */
  videoRead?: VideoReadSummary | null
  recentOutput: string[]
  recentPicks: string[]
  calendar: MorningCalendar
  guardrails: MorningGuardrails
  scanSummaries: PlanScanSummary[]
  /** Every enabled feed and how many of its stories reached this pack. ENG-556. */
  feedsRead: MorningFeedRead[]
  /** Where we did not look, and why. ENG-556. */
  unsearchedPlatforms: MorningUnsearchedPlatform[]
  /** True when the 48-hour read filled {@link MAX_CANDIDATES} and there may be older stories. */
  candidatesCapped: boolean
  /** The day's cap: `max_pieces`, or `weekend_max_pieces` on a Saturday or Sunday. */
  maxPieces: number
  /**
   * FALSE on a regulated workspace. The compliance gate fails closed on any video
   * (`regulated_video_unsupported` at submit AND at approve), so a `clip_reel` or `video_brief`
   * pick there is a dead end that still costs a footage fetch and a compose. The prompt is told,
   * and `morning-validate.ts` downgrades one anyway if the model proposes it.
   */
  videoAllowed: boolean
  /**
   * `format_preferences.prefer_clip_reel` — the client's own answer to "reel or carousel?".
   *
   * ⚠ THIS FIELD IS THE FIX FOR A SETTING THAT DID NOTHING. The toggle has been on the setup
   * screen since ENG-538, is validated, stored, patched and written into the routine's change
   * history — and until this field existed, NOTHING in the morning run read it. Every reference in
   * the codebase was a write. The screen told the client "Reels reach roughly a hundred times what
   * a carousel does on this account. Off, everything is made as a carousel", and both positions of
   * the switch produced exactly the same day.
   *
   * It stayed invisible because the run had a second reason never to propose a reel — no workspace
   * had a cleared footage account, so `footage` was always empty and every reel was downgraded for
   * want of a clip. The first client to clear an account (A47 News, 2026-09-09, 24 clips fetched)
   * got zero reels, which is what finally made the dead read visible.
   */
  preferClipReel: boolean
  /** How many enabled feeds the workspace has, and how many last reported a failed fetch. */
  feedHealth: { enabled: number; failing: number }
  /** Credits actually spent assembling this pack (the scans). */
  creditsCharged: number
  /**
   * Vendor calls actually MADE assembling this pack.
   *
   * Counted, not derived from `scanSummaries.length`. ENG-558 broke that derivation: the watched
   * step files one summary whether it made five Apify runs or none at all, so the run's recorded
   * `vendor_calls` was wrong in one direction or the other every morning.
   */
  vendorCalls: number
}

/**
 * Why a pack has nothing to offer. The card shows a DIFFERENT screen for each and the difference is
 * the whole point: "we could not read your feeds" is our problem, "nothing met the bar" is an
 * editorial judgement the client may disagree with, "you have no feeds" is a setup step, and
 * "we have not got to your feeds yet" (ENG-611) is a wait — not a problem and not a judgement.
 */
export type ThinPackReason =
  | 'no_feeds'
  | 'feeds_unreadable'
  | 'feeds_not_yet_read'
  | 'nothing_worth_posting'

/** How often the ingest cron opens each feed. Quoted to the client, so it lives in one place. */
export const FEED_INGEST_INTERVAL_MINUTES = 30

/**
 * The reason a plan's `context` recorded for a thin day, or null when it recorded none. Every
 * screen that names a thin day picks its words from THIS, never from the English in
 * `thin_day_reason` — the header, the history strip and the card's own box all read it (ENG-611
 * found the first two still saying "Nothing worth posting" above a box saying the feeds had never
 * been opened).
 */
export function readThinReason(context: unknown): ThinPackReason | 'model_declined' | null {
  if (!context || typeof context !== 'object') return null
  const value = (context as { thin_reason?: unknown }).thin_reason
  switch (value) {
    case 'no_feeds':
    case 'feeds_unreadable':
    case 'feeds_not_yet_read':
    case 'nothing_worth_posting':
    case 'model_declined':
      return value
    default:
      return null
  }
}

/** "The Guardian, BBC Business and 2 more" — the not-yet-read feeds, by the names the client typed. */
function namedFeeds(feeds: readonly MorningFeedRead[]): string {
  const names = feeds.map((feed) => feed.name)
  return names.length > 4
    ? joinPlainList([...names.slice(0, 3), `${names.length - 3} more`])
    : joinPlainList(names)
}

export interface ThinPackVerdict {
  thin: boolean
  reason: ThinPackReason | null
  /** The plain sentence written to `daily_plans.thin_day_reason`. */
  sentence: string | null
}

/**
 * Is this pack too thin to ask a model about?
 *
 * A pack with NO candidates is not a thin editorial day — it is an input failure, and calling a
 * model about it would cost a completion to be told what we already know. The three answers are
 * separated because they need three different screens, and because collapsing them is how "your
 * feeds are broken" gets reported to a client as "there was nothing worth posting today".
 *
 * ⚠ CANDIDATES only. Leads deliberately do not count, because a pick must BE a candidate —
 * `morning-validate.ts` accepts no other id — so a pack with leads and no candidates is one the
 * model cannot answer. ENG-558 is what made that bite: watched accounts post most mornings, so
 * counting leads would have turned nearly every broken-feeds day into a paid completion and the
 * `feeds_unreadable` screen would have stopped appearing.
 */
export function assessPackThinness(pack: MorningPack): ThinPackVerdict {
  if (pack.candidates.length > 0) {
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

  /**
   * ENG-611 — a feed with `last_fetch_status: null` has never been OPENED. It is not failing (that
   * would tell the client "our problem") and it was not read (so "your sources were read and
   * nothing cleared the bar" is false). It is a wait: the ingest cron has not reached it yet.
   *
   * Reachable, not theoretical: ENG-603 makes the first card the moment setup is saved, and every
   * feed the client just added sits at `null` until the next tick — up to thirty minutes in which
   * the only sentence on their first card would be a false claim about the one thing they typed.
   * Fintech Futures' five feeds sat there for 25 minutes on 2026-09-14.
   *
   * `feedsRead` is the enabled feeds with their status, so the count needs no new field. A feed
   * that was read and returned nothing (`ok: 0 items`) is NOT this state — only `null` is.
   */
  const { enabled, failing } = pack.feedHealth
  const notYetRead = pack.feedsRead.filter((feed) => feed.status === null)
  const readOk = Math.max(0, enabled - failing - notYetRead.length)
  const nextRead = `The next read is within ${FEED_INGEST_INTERVAL_MINUTES} minutes`

  if (notYetRead.length > 0 && readOk === 0) {
    const n = notYetRead.length
    return {
      thin: true,
      reason: 'feeds_not_yet_read',
      sentence:
        failing === 0
          ? `Your ${n} news source${n === 1 ? ' was' : 's were'} added too recently to have been `
            + `read yet. ${nextRead}; tomorrow's card will have stories in it.`
          : `${n} of your ${enabled} news sources were added too recently to have been read yet, `
            + `and the other ${failing} could not be read. ${nextRead}.`,
    }
  }

  // Some feeds WERE read and came back empty; if others are still waiting, say so by name rather
  // than counting them among "your sources were read".
  const waiting =
    notYetRead.length > 0
      ? ` ${namedFeeds(notYetRead)} ${notYetRead.length === 1 ? 'was' : 'were'} added too recently `
        + `to have been read yet — ${nextRead.charAt(0).toLowerCase()}${nextRead.slice(1)}.`
      : ''
  // ENG-999 — every story that came in was behind a paywall or a reader block. The feeds WERE read
  // and the day is not quiet; what failed is that nothing could be opened, and the fix is a
  // publication we can read — which is the coverage advice this reason already gets on the card.
  const leftOut = pack.unreadableLeftOut ?? 0
  if (leftOut > 0) {
    return {
      thin: true,
      reason: 'nothing_worth_posting',
      sentence:
        (leftOut === 1
          ? '1 story came in, but it was from a publication whose articles we cannot open'
          : `${leftOut} stories came in, but all were from publications whose articles we cannot open`)
        + ' (a paywall or a block on automated readers), so none could be made into a piece. '
        + 'Adding a publication we can read gives '
        + 'tomorrow\'s card stories to choose from.'
        + waiting,
    }
  }

  return {
    thin: true,
    reason: 'nothing_worth_posting',
    sentence:
      (notYetRead.length > 0
        ? `${readOk} of your ${enabled} news sources were read`
        : 'Your sources were read')
      + ' and nothing published in the last 48 hours cleared the bar for a post today.'
      + waiting
      + ' A quiet day is a real outcome — nothing was padded to fill the slots.',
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

/**
 * The routine's cleared accounts, defensively parsed. An unreadable list clears nothing.
 *
 * `null` means UNREADABLE, which is not the same fact as "empty". Callers that only need to know
 * what is licensed can treat both as nothing; the ones that tell the CLIENT what happened must not,
 * because reporting our own unreadable column as their setup gap sends them to fix a list that is
 * already correct.
 */
export function clearedAccountsOf(routine: EditorialRoutineRow): ClearedFootageAccount[] | null {
  const parsed = clearedFootageAccountsSchema.safeParse(routine.cleared_footage_accounts ?? [])
  if (!parsed.success) {
    console.error('[morning-pack] cleared_footage_accounts is unreadable; treating as empty', {
      routineId: routine.id,
    })
    return null
  }
  return parsed.data
}

/**
 * Does this routine want a reel when the footage allows one?
 *
 * ⚠ READS ONE FIELD, NOT THE OBJECT. Parsing the whole `format_preferences` with
 * `formatPreferencesSchema` throws away a perfectly readable `prefer_clip_reel: false` whenever a
 * SIBLING key is corrupt — and `routine-store.ts` merges `{...stored, ...incoming}` on save, so a
 * junk key set once persists across every later write. A client who explicitly turned reels off
 * would then be flipped back to the default and published a reel they refused, with the clip
 * cleared and the validator passing it. So the answer comes from the one boolean that answers the
 * question, and a sibling's shape cannot reach it.
 *
 * The fallback is {@link ROUTINE_DEFAULTS}, the same frozen constant the setup screen opens from —
 * NOT a second `schema.parse({})`, which would be a second source for one default (they can drift)
 * and which throws if the schema ever gains a field without its own default, turning a defensive
 * path into the thing that fails the morning.
 *
 * ⚠ It cannot tell "the client said yes" from "the client was never asked": both are TRUE. That is
 * the schema's own default and the setup screen's, so it is the right guess — but it is a guess,
 * which is why the run records it on `plan.context.prefer_clip_reel` rather than leaving an
 * operator to infer it.
 */
export function prefersClipReel(routine: EditorialRoutineRow): boolean {
  const raw = (routine.format_preferences ?? {}) as { prefer_clip_reel?: unknown }
  const parsed = z.boolean().safeParse(raw?.prefer_clip_reel)
  return parsed.success ? parsed.data : ROUTINE_DEFAULTS.format_preferences.prefer_clip_reel
}
