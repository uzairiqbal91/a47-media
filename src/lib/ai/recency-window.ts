/**
 * ENG-335 U1 — what the operator's time words mean, in days.
 *
 * ── Why this is a module and not a few lines inside the research tool ──
 * The window has to be computed from the operator's RAW message (R3), which only `runAgentLoop` and
 * the durable turn state ever hold — by the time a `research_topic` argument exists the time words
 * have been laundered away into a topic string the model rewrote. So the derivation runs at turn
 * start, in `initialState()`, and its result travels as `TurnRecencyState`. That forces this file to
 * be dependency-free: `turn-state-store.ts` is on the durable save/load path and `agent-tools.ts`
 * imports it from the inline executor, so anything server-only here would drag a Supabase client
 * into a synchronous state factory.
 *
 * ── The one unit ──
 * Everything is DAYS. 24 hours is 1, 48 hours is 2, and `null` means "no date floor at all" — the
 * evergreen no-window case and the exhausted-ladder unbounded case are operationally the same thing
 * (no `start_date` on the search), and the window report distinguishes them with `widened`.
 *
 * ── The rules this file owns (plan U1) ──
 *   - R3  the word map, the explicit-phrase floor, and the precedence between them
 *   - R4  the clamp: the model may widen, never narrow
 *   - R5  the widening ladder's rungs and the "strictly larger" step rule
 *   - R13 time words set `forcedNews`, which overrides posture for the turn
 *   - R14 the platform's first-class content languages, and day boundaries in the workspace zone
 *
 * Nothing here reads a clock of its own: every function that needs "now" takes it as an argument, so
 * the whole mapping is testable at a fixed instant (KTD8's discipline, applied one layer down).
 */

/**
 * The window a NEWS-posture request gets when the operator used no time words at all (KD5).
 *
 * 7 rather than 30 or unbounded because news posture should mean news, and the widening ladder makes
 * a too-tight default cost one sentence of explanation rather than a failed request: an empty 7-day
 * window climbs to 30 inside the same tool call and says so.
 */
export const NEWS_DEFAULT_WINDOW_DAYS = 7

/** "today", "breaking", "this morning" — the calendar day the operator is standing in. */
export const TODAY_WINDOW_DAYS = 1
/** "latest", "just announced" — today plus the day before it, which is what "latest" means in news. */
export const LATEST_WINDOW_DAYS = 2
/** "this week". */
export const WEEK_WINDOW_DAYS = 7
/** "recent", "recently", "lately" — deliberately generous; these words are not urgency claims. */
export const RECENT_WINDOW_DAYS = 30
/** A year — the ladder's last bounded rung. */
export const YEAR_WINDOW_DAYS = 365
/**
 * ENG-1021 — the widest window an explicit phrase may ask for: a decade, the bound every persisted
 * recency schema enforces (`turn-state-store.ts`, `message-store.ts`, `recency-window-fields.ts`).
 *
 * A span past it is history, not a window: "first final since 1996" in a routine headline read as a
 * 10,870-day request, the turn state refused it, and every research retry failed the same way.
 */
export const MAX_REQUESTED_WINDOW_DAYS = 3_650

/**
 * A window in days, or `null` for "no date floor".
 *
 * `null` is deliberately the WIDEST value, not a missing one: every comparison in this file treats it
 * as larger than any number, which is what makes {@link clampWindowDays} monotonic without a special
 * case at each call site.
 */
export type WindowDays = number | null

/**
 * The widening ladder (R5). A step advances to the first rung STRICTLY LARGER than the current
 * effective window, so a 48-hour window's first step is 7 days rather than another 48 hours, and a
 * 7-day window's first step is 30.
 */
export const RECENCY_LADDER_DAYS: readonly WindowDays[] = Object.freeze([
  WEEK_WINDOW_DAYS,
  RECENT_WINDOW_DAYS,
  YEAR_WINDOW_DAYS,
  null,
])

/**
 * The model-facing widen tokens (KTD2).
 *
 * STABLE TOKENS, not numbers: the durable runtime serialises a step's tool arguments and there is no
 * repair hook (adding one took production chat down), so the schema itself has to accept exactly what
 * the model sends. An enum cannot arrive as the string `"7"` the way a number can. The names are the
 * ladder's rungs, and deliberately unlike `search_articles`' `recency_days` so the two cannot be
 * confused in a prompt.
 */
export const WIDEN_TOKEN_DAYS = Object.freeze({
  week: WEEK_WINDOW_DAYS,
  month: RECENT_WINDOW_DAYS,
  year: YEAR_WINDOW_DAYS,
  all: null,
}) as Readonly<Record<'week' | 'month' | 'year' | 'all', WindowDays>>

export type WidenToken = keyof typeof WIDEN_TOKEN_DAYS

/** The token list, for the tool input enum — derived, never retyped (`source-budget.ts` discipline). */
export const WIDEN_TOKENS = Object.keys(WIDEN_TOKEN_DAYS) as [WidenToken, ...WidenToken[]]

/** Is `a` a wider window than `b`? `null` (no floor) is wider than every number. */
export function isWiderWindow(a: WindowDays, b: WindowDays): boolean {
  if (a === null) return b !== null
  if (b === null) return false
  return a > b
}

/**
 * R4 — the model may widen, never narrow. ONE piece of arithmetic, called by both producers, because
 * two copies of `max` is how the inline path and the durable path start disagreeing about the window
 * a single turn ran under.
 */
export function clampWindowDays(serverDays: WindowDays, widen?: WidenToken | null): WindowDays {
  if (!widen || !(widen in WIDEN_TOKEN_DAYS)) return serverDays
  const requested = WIDEN_TOKEN_DAYS[widen]
  return isWiderWindow(requested, serverDays) ? requested : serverDays
}

/**
 * ENG-848 — does the operator's OWN message ask for older or background coverage?
 *
 * Read from the raw message at turn start, like the time words, because by the time a tool argument
 * exists the model has rewritten the ask. Deliberately generous: a false positive only restores the
 * pre-guard behaviour (the model's `widen_search` is honoured), while a false negative costs a
 * legitimate "give me the history of X" its older sources.
 *
 * Two things it deliberately does NOT read, both found in the ENG-848 chat replay:
 *   - QUOTED text. "I want this opening hook: 'If I could go back…'" is the operator's copy, not an
 *     instruction about the search, and it let an unrequested widen through.
 *   - a bare "go back" / "look back" — ordinary words in a brief. "further back" is the ask.
 */
const OLDER_COVERAGE_PATTERN = new RegExp(
  [
    'background', 'back-?story', 'history', 'historical', 'timeline', 'origins?',
    'how (?:it|this|they) (?:all )?(?:started|began)', 'older', 'earlier (?:coverage|reporting|stories|articles)',
    'archives?', '(?:further|farther) back', 'all[- ]time',
    'over the (?:past|last) (?:few |several |\\d+ )?(?:years|decades?)', 'past (?:few |several )?years',
    'decades?', 'widen', 'wider (?:search|window)', 'any date', 'no date limit', 'not just (?:the )?latest',
  ].map((phrase) => `\\b${phrase}\\b`).join('|'),
  'i',
)

/** Straight and curly double quotes, and single quotes that open after a space or colon. */
export const QUOTED_SPAN = /"[^"]*"|“[^”]*”|‘[^’]*’|(?<=^|[\s:(])'[^']*'(?=$|[\s.,;:!?)])/g

export function asksForOlderCoverage(message: string): boolean {
  return OLDER_COVERAGE_PATTERN.test((message ?? '').replace(QUOTED_SPAN, ' '))
}

/**
 * ENG-848 — the SERVER decides whether a model's `widen_search` is honoured; the model only proposes.
 *
 * GPT-6 Sol sent `widen_search: "all"` (or "month") on EVERY first research call in the chat replay,
 * unasked — and the prompt rule against it changed nothing. Honoured as-is, that lifts the window the
 * operator's words set ("latest", "this week") or the default news window, and pulls old stories.
 *
 * The rule, one copy for both producers:
 *   - the operator's own message asked for older/background coverage → honour it;
 *   - the operator set NO window, and an earlier search THIS turn came back thin → honour it (the
 *     documented ENG-335 follow-up: "a result found nothing, look further back");
 *   - the operator's words SET a window ("latest", "this week") and an earlier search this turn came
 *     back thin → honour it up to {@link WINDOWED_THIN_WIDEN_CAP} (a week) and no further; a larger
 *     token is clamped down to it. Andre's rule after a staging run (task a696ec9b): the guard held a
 *     "latest" carousel to ONE source where Sonnet had widened to a week and found four. The lift is
 *     disclosed — `discloseLift` makes the recency report say how far back the search looked;
 *   - otherwise → ignore it. On a FIRST call (nothing has come back thin yet) a window the operator's
 *     words set is never lifted by the model.
 *   - ENG-991: a scheduled run's strict window is never lifted by the model, thin or not (only an
 *     instruction that asked for older coverage, which is never strict, keeps its widen).
 */
export const WINDOWED_THIN_WIDEN_CAP: WidenToken = 'week'

export interface WidenGuardVerdict {
  /** The token the search actually runs with, if any. */
  widen: WidenToken | undefined
  /** The model's token when the server overrode it (dropped, or clamped — see `clampedTo`). */
  ignored: WidenToken | null
  /** Set when the model's token was reduced rather than dropped: the token it was reduced to. */
  clampedTo: WidenToken | null
  /** The search may run past the window the operator's words set: the report must say how far. */
  discloseLift: boolean
}

export function guardWidenSearch(input: {
  widen: WidenToken | null | undefined
  olderCoverageAsked: boolean
  operatorSetWindow: boolean
  earlierSearchThin: boolean
  /** ENG-991 — an unattended run's window is strict ({@link unattendedStrictWindowDays}): never lifted. */
  strictWindow?: boolean
}): WidenGuardVerdict {
  const none = { ignored: null, clampedTo: null, discloseLift: false }
  const widen = input.widen && input.widen in WIDEN_TOKEN_DAYS ? input.widen : undefined
  if (!widen) return { widen: undefined, ...none }
  if (input.olderCoverageAsked) return { widen, ...none }
  if (input.strictWindow || !input.earlierSearchThin) {
    return { widen: undefined, ignored: widen, clampedTo: null, discloseLift: false }
  }
  if (!input.operatorSetWindow) return { widen, ...none }
  const cap = WINDOWED_THIN_WIDEN_CAP
  if (isWiderWindow(WIDEN_TOKEN_DAYS[widen], WIDEN_TOKEN_DAYS[cap])) {
    return { widen: cap, ignored: widen, clampedTo: cap, discloseLift: true }
  }
  return { widen, ignored: null, clampedTo: null, discloseLift: true }
}

/**
 * R5 — the next rung strictly wider than `current`, or `undefined` when the ladder is exhausted
 * (i.e. `current` is already unbounded). Returning `undefined` rather than `null` matters: `null` IS
 * a rung here, so "no further step" needs a value the ladder itself never holds.
 */
export function nextLadderStep(current: WindowDays): WindowDays | undefined {
  for (const rung of RECENCY_LADDER_DAYS) {
    if (isWiderWindow(rung, current)) return rung
  }
  return undefined
}

/**
 * ENG-848 — how far the research ENGINE may widen by itself when the window came from the operator's
 * own time words: one month.
 *
 * Andre's rule after staging task 460dade2: "latest news on Malaysia's data-centre electricity
 * tariffs" asked for 2 days, the ladder climbed to 365 on its own, and the "latest" carousel shipped
 * sources from July and August. It disclosed that — but a "latest" piece built on a year-old window
 * is the wrong piece. Past a month the run returns the no-results path, which tells the agent to say
 * so and offer to look further back, instead of quietly using older sources.
 */
export const OPERATOR_WINDOW_LADDER_CEILING_DAYS = RECENT_WINDOW_DAYS

/**
 * The ceiling for one research call, or `null` for none (today's uncapped ladder).
 *
 * Capped only when the operator's own words set the window and did NOT ask for older/background
 * coverage. A window the operator asked for that is already wider than a month ("this year") is its
 * own ceiling: the engine never widens past what they asked for, and never below it.
 */
export function operatorWindowLadderCeiling(input: {
  timeWordsPresent: boolean
  requestedDays: WindowDays
  olderCoverageAsked: boolean
}): number | null {
  if (!input.timeWordsPresent || input.olderCoverageAsked || input.requestedDays === null) return null
  return Math.max(OPERATOR_WINDOW_LADDER_CEILING_DAYS, input.requestedDays)
}

/**
 * ENG-991 — a scheduled (unattended) run never looks past the window it asked for.
 *
 * Production, 1 Oct 2026 (MENA Fintech, task 0f431b0e): "Looking at the last 24 hours, write … the
 * single most important news of the day". Nothing verified in 24 hours, so the ladder climbed to the
 * month ceiling above, the fallback kept two UNDATED pages, and an old Botim–GCash press release was
 * written up as the day's news. In chat that climb is disclosed and the operator reads it; on a
 * scheduled run nobody reads the disclosure, so the climb is simply the wrong piece.
 *
 * Returns the strict window in days — the ladder's ceiling, which is the window itself, so the ladder
 * never climbs — or `null` when the run is not strict: a chat turn (keeps the ENG-848 ladder), no
 * window at all (evergreen), an instruction that asked for older/background coverage itself, or a
 * call that pins links (on a scheduled run those can only be the instruction's own links — the
 * durable handler refuses any other — so the story was chosen by a person or the morning plan, and
 * the search only corroborates it; a routine pick keeps its ENG-848 corroboration ladder).
 * "The requested window" is the one the turn resolved: the operator's time words, else the news
 * posture's default week.
 */
export function unattendedStrictWindowDays(input: {
  unattended: boolean
  requestedDays: WindowDays
  olderCoverageAsked: boolean
  pinsLinks: boolean
}): number | null {
  if (!input.unattended || input.olderCoverageAsked || input.pinsLinks || input.requestedDays === null) return null
  return input.requestedDays
}

/**
 * ENG-991 — on a scheduled run a pinned source is exempt from every date rule, so the only links it
 * may pin are the ones its instruction wrote (the turn tracks exactly those). A link the model brings
 * itself — from memory, or from the library — is refused with this text, which NAMES the refused
 * links: dropping every link would also drop the instruction's own, which the drafting gate then
 * still waits on.
 */
export function unattendedForeignLinkRefusal(foreign: readonly string[], instructionLinks: number): string {
  const keep = instructionLinks > 0
    ? ' Call research_topic again WITHOUT the links above, keeping the instruction\'s own links in source_urls.'
    : ' Call research_topic again without source_urls: research the story by topic, and the search stays'
      + ' inside the run\'s time window.'
  return 'This is a scheduled run, so the only links it can pin as sources are the ones written in its own'
    + ` instruction. Not from the instruction: ${foreign.slice(0, 5).join(', ')}.${keep}`
}

/**
 * ENG-991 — the research failure a strict (scheduled) window ends in when nothing in it could be
 * verified. The PREFIX is how the unattended finish line (`automation-finish-line.ts`) recognises it
 * in the tool result the model is handed, so it is built and parsed only here.
 */
export const NOTHING_NEW_PREFIX = 'NOTHING NEW IN WINDOW:'

/** "in the last 24 hours" / "in the last 7 days". */
export function windowPhrase(days: number): string {
  return days <= 1 ? 'in the last 24 hours' : `in the last ${days} days`
}

export function buildNothingNewMessage(input: {
  topic: string
  days: number
  newestSourceDate: string | null
}): string {
  const topic = input.topic.replace(/\s+/g, ' ').trim().slice(0, 160)
  const newest = input.newestSourceDate
    ? ` The newest coverage found anywhere is dated ${input.newestSourceDate}.`
    : ''
  const finding = `Nothing on "${topic}" published ${windowPhrase(input.days)} could be verified.${newest}`
  const guidance = 'This is a scheduled run, so the window is NOT widened and older coverage must NOT be used —'
    + ' do not pass old links in source_urls either. You may make ONE more research_topic call for a'
    + ' different story on this brand\'s beat from the same window (search for what actually happened in'
    + ' the window, not a story you remember). If that also finds nothing new, make nothing: the run ends'
    + ' as "nothing new today".'
  return `${NOTHING_NEW_PREFIX} ${finding}\n\n${guidance}`
}

/** The finding sentence of a {@link buildNothingNewMessage} message, or null for any other text. */
export function parseNothingNewFinding(message: unknown): string | null {
  if (typeof message !== 'string') return null
  const text = message.trim()
  if (!text.startsWith(NOTHING_NEW_PREFIX)) return null
  const finding = text.slice(NOTHING_NEW_PREFIX.length).split('\n\n')[0].trim()
  return finding || null
}

/**
 * {@link nextLadderStep}, stopped at `ceiling`. A rung past the ceiling becomes the ceiling itself
 * (so a 2-day window still gets its full month), and once the ceiling is reached there is no next
 * rung. A `null`/`undefined` ceiling is the uncapped ladder, unchanged.
 */
export function nextLadderStepWithin(current: WindowDays, ceiling: number | null | undefined): WindowDays | undefined {
  const next = nextLadderStep(current)
  if (ceiling === null || ceiling === undefined || next === undefined) return next
  if (!isWiderWindow(next, ceiling)) return next
  return isWiderWindow(ceiling, current) ? ceiling : undefined
}

// ─── Timezone-aware day boundaries (R14 / KD7) ───────────────────────────────────────────────────

/** The fallback when a workspace has no timezone or an unusable one. */
export const DEFAULT_TIMEZONE = 'UTC'

/**
 * Validate an IANA zone, falling back to UTC — the `scheduler.ts:11-27` shape.
 *
 * A UTC "today" is 8 hours early in Kuala Lumpur and 4 early in the Gulf, which are this product's
 * home markets: an operator typing "today" at 08:00 MYT would otherwise get a floor set at 00:00 UTC,
 * i.e. yesterday morning their time.
 */
export function resolveTimezone(timezone: string | null | undefined): string {
  const candidate = (timezone ?? '').trim()
  if (!candidate) return DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: candidate })
    return candidate
  } catch {
    return DEFAULT_TIMEZONE
  }
}

/** `YYYY-MM-DD` for an instant, as seen in `timezone`. Falls back to the UTC date on a bad zone. */
export function formatDateInTimezone(instant: Date, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: resolveTimezone(timezone),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(instant)
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
    const [y, m, d] = [get('year'), get('month'), get('day')]
    return y && m && d ? `${y}-${m}-${d}` : instant.toISOString().slice(0, 10)
  } catch {
    return instant.toISOString().slice(0, 10)
  }
}

/**
 * The search's date floor: the calendar date, IN THE WORKSPACE'S ZONE, that the window opens on.
 *
 * Deliberately the date of `now - days`, i.e. the COARSEST bound that cannot exclude anything inside
 * the window. Tavily's `start_date` is a date, not an instant, so a tighter rounding would silently
 * drop a story published four hours ago simply because the day rolled over.
 *
 * Returns `null` for an unbounded window — the caller then omits `start_date` entirely rather than
 * sending an empty one (`tavilySearch` spreads the key in conditionally for exactly this reason).
 */
export function windowStartDate(days: WindowDays, timezone: string, now: Date): string | null {
  if (days === null) return null
  return formatDateInTimezone(new Date(now.getTime() - days * MS_PER_DAY), timezone)
}

/** The instant a window opens — the PRECISE bound, used to post-filter dated fallback results. */
export function windowStartInstant(days: WindowDays, now: Date): Date | null {
  return days === null ? null : new Date(now.getTime() - days * MS_PER_DAY)
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

// ─── Word maps (R14 / KD7) ───────────────────────────────────────────────────────────────────────

/**
 * Time words per content language, keyed by the window they ask for.
 *
 * The language set is `src/lib/i18n/content-languages.ts` — the same eleven the onboarding picker
 * offers and the prompt's WRITE-IN directive names. English-only detection would make "latest" a
 * feature only English-speaking desks have, and the product's home markets are MY and the GCC.
 *
 * DATA, not architecture: the plan's Outstanding Questions leave the exact lists open, so add to them
 * freely. What must not change without re-reading R3 is the four buckets and their day values.
 *
 * `PHRASE_WINDOW_DAYS` is checked longest-phrase-first inside each bucket so a two-word phrase is not
 * pre-empted by a one-word substring of it, and the WIDEST matching bucket wins across buckets (R3).
 */
const TIME_WORDS: Readonly<Record<number, readonly string[]>> = Object.freeze({
  [TODAY_WINDOW_DAYS]: Object.freeze([
    // en
    'today', "today's", 'right now', 'breaking', 'this morning', 'this afternoon', 'this evening',
    'tonight', 'in the last 24 hours', 'past 24 hours',
    // ms
    'hari ini', 'pagi ini', 'petang ini', 'malam ini', 'sekarang',
    // id
    'sore ini', 'siang ini',
    // zh
    '今天', '今日', '现在', '突发', '今早', '今晚',
    // ta
    'இன்று', 'இப்போது',
    // ar
    'اليوم', 'الآن', 'عاجل', 'هذا الصباح',
    // ur
    'آج', 'ابھی',
    // hi
    'आज', 'अभी',
    // bn
    'আজ', 'এখন',
    // fr
    "aujourd'hui", 'aujourd’hui', 'en ce moment', 'ce matin', 'ce soir',
    // es
    'hoy', 'ahora mismo', 'esta mañana', 'última hora', 'ultima hora',
  ]),
  [LATEST_WINDOW_DAYS]: Object.freeze([
    // en
    'latest', 'most recent', 'just announced', 'just broke', 'just now', 'newest', 'up to the minute',
    // ms
    'terkini', 'terbaru', 'baru sahaja',
    // id
    'baru saja', 'paling baru',
    // zh
    '最新', '刚刚', '剛剛',
    // ta
    'சமீபத்திய', 'புதிய',
    // ar
    'آخر الأخبار', 'الأحدث', 'أحدث',
    // ur
    'تازہ ترین',
    // hi
    'ताज़ा', 'ताजा', 'नवीनतम',
    // bn
    'সর্বশেষ', 'সাম্প্রতিকতম',
    // fr
    'dernières nouvelles', 'toute dernière', 'plus récent', 'plus recent',
    // es
    'lo último', 'lo ultimo', 'más reciente', 'mas reciente', 'últimas noticias', 'ultimas noticias',
    'recién anunciado', 'recien anunciado',
  ]),
  [WEEK_WINDOW_DAYS]: Object.freeze([
    // en
    'this week', 'past week', 'last week', 'in the last 7 days',
    // ms
    'minggu ini', 'minggu lepas',
    // id
    'pekan ini', 'minggu lalu', 'pekan lalu',
    // zh
    '本周', '这周', '這週', '上周', '本週',
    // ta
    'இந்த வாரம்', 'கடந்த வாரம்',
    // ar
    'هذا الأسبوع', 'الأسبوع الماضي',
    // ur
    'اس ہفتے', 'گزشتہ ہفتے',
    // hi
    'इस हफ्ते', 'पिछले हफ्ते', 'इस सप्ताह',
    // bn
    'এই সপ্তাহে', 'গত সপ্তাহে',
    // fr
    'cette semaine', 'la semaine dernière', 'la semaine derniere',
    // es
    'esta semana', 'la semana pasada',
  ]),
  [RECENT_WINDOW_DAYS]: Object.freeze([
    // en
    'recent', 'recently', 'lately', 'this month', 'past month', 'last month',
    // ms
    'kebelakangan ini', 'baru-baru ini', 'bulan ini', 'bulan lepas',
    // id
    'belakangan ini', 'bulan lalu',
    // zh
    '最近', '近期', '本月', '上个月',
    // ta
    'சமீபத்தில்', 'இந்த மாதம்',
    // ar
    'مؤخرا', 'مؤخراً', 'هذا الشهر',
    // ur
    'حال ہی میں', 'اس مہینے',
    // hi
    'हाल ही में', 'इस महीने',
    // bn
    'সম্প্রতি', 'এই মাসে',
    // fr
    'récemment', 'recemment', 'récent', 'recent', 'dernièrement', 'ce mois-ci',
    // es
    'recientemente', 'reciente', 'este mes', 'últimamente', 'ultimamente',
  ]),
})

/**
 * Does this phrase need word boundaries around it?
 *
 * Latin, Arabic and Indic scripts write with spaces, so `recent` must not match inside `recentre`.
 * Han characters do not, so `最近` has to match as a bare substring — a boundary assertion there
 * would make every Chinese phrase unmatchable, since its neighbours are letters too.
 */
const HAN = /\p{Script=Han}/u

function phraseMatches(haystack: string, phrase: string): boolean {
  const index = haystack.indexOf(phrase)
  if (index < 0) return false
  if (HAN.test(phrase)) return true
  const before = haystack[index - 1]
  const after = haystack[index + phrase.length]
  const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch)
  const needsLeading = /[\p{L}\p{N}]/u.test(phrase[0])
  const needsTrailing = /[\p{L}\p{N}]/u.test(phrase[phrase.length - 1])
  if (needsLeading && isWordChar(before)) return false
  if (needsTrailing && isWordChar(after)) return false
  return true
}

// ─── Explicit phrases (R3) ───────────────────────────────────────────────────────────────────────

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
]

const RELATIVE_SPAN = new RegExp(
  String.raw`\b(?:in\s+the\s+|within\s+the\s+|over\s+the\s+)?(?:last|past|previous)\s+(\d{1,4})\s*(hours?|hrs?|days?|weeks?|months?|years?)\b`,
)
const SINCE_ISO = /\bsince\s+(\d{4})-(\d{2})-(\d{2})\b/
const SINCE_MONTH = new RegExp(String.raw`\bsince\s+(${MONTHS.join('|')})(?:\s+(\d{4}))?\b`)
const SINCE_YEAR = /\bsince\s+(\d{4})\b/

const SPAN_DAYS: Readonly<Record<string, number>> = Object.freeze({
  hour: 1 / 24, day: 1, week: 7, month: 30, year: 365,
})

/** Whole days from `from` to `now`, floored at one — a span of "since this morning" is still a day. */
function daysSince(from: Date, now: Date): number {
  const elapsed = now.getTime() - from.getTime()
  return Math.max(1, Math.ceil(elapsed / MS_PER_DAY))
}

function parseExplicitPhrase(text: string, now: Date): { days: number; phrase: string } | null {
  const relative = RELATIVE_SPAN.exec(text)
  if (relative) {
    const count = Number(relative[1])
    const unit = relative[2].replace(/s$/, '').replace(/^hrs?$/, 'hour')
    const perUnit = SPAN_DAYS[unit] ?? SPAN_DAYS[unit.replace(/s$/, '')]
    if (Number.isFinite(count) && count > 0 && perUnit) {
      return { days: Math.max(1, Math.ceil(count * perUnit)), phrase: relative[0].trim() }
    }
  }

  const iso = SINCE_ISO.exec(text)
  if (iso) {
    const from = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])))
    if (!Number.isNaN(from.getTime()) && from.getTime() <= now.getTime()) {
      return { days: daysSince(from, now), phrase: iso[0].trim() }
    }
  }

  const month = SINCE_MONTH.exec(text)
  if (month) {
    const monthIndex = MONTHS.indexOf(month[1])
    // No year given → the most recent occurrence of that month that has already started. "since
    // August" typed in March means last August, not one seven months in the future.
    const explicitYear = month[2] ? Number(month[2]) : undefined
    const year = explicitYear ?? (
      monthIndex <= now.getUTCMonth() ? now.getUTCFullYear() : now.getUTCFullYear() - 1
    )
    const from = new Date(Date.UTC(year, monthIndex, 1))
    if (from.getTime() <= now.getTime()) {
      return { days: daysSince(from, now), phrase: month[0].trim() }
    }
  }

  const year = SINCE_YEAR.exec(text)
  if (year) {
    const from = new Date(Date.UTC(Number(year[1]), 0, 1))
    if (from.getTime() <= now.getTime()) {
      return { days: daysSince(from, now), phrase: year[0].trim() }
    }
  }

  return null
}

// ─── The derivation (R3, R13) ────────────────────────────────────────────────────────────────────

export type RecencyMatchSource = 'explicit_phrase' | 'word_map' | 'none'

export type RecencyDetection = Readonly<{
  /**
   * Did the operator's own message carry time words at all?
   *
   * This — not the window value — is what forces news-mode research for the turn (R13/KD6): "the
   * latest X" has to work in a workspace whose approved posture is evergreen, and a model-supplied
   * `research_posture` argument must not be an escape hatch from a window the operator asked for.
   */
  timeWordsPresent: boolean
  /** The window those words asked for, in days. Null exactly when `timeWordsPresent` is false. */
  requestedDays: number | null
  /** The literal phrase that decided it. Audit only — nothing branches on this. */
  matchedPhrase: string | null
  source: RecencyMatchSource
}>

/**
 * R3 — read the operator's RAW message and say what window it asks for.
 *
 * PRECEDENCE, and both halves are deliberate:
 *   1. A parsed explicit phrase ("last 48 hours", "since August") beats the word map. It is the more
 *      specific statement, and it is the only form that can express a window the map has no bucket
 *      for.
 *   2. Among word-map matches the WIDEST wins. "today's take on the latest saga" carries both
 *      `today` (1d) and `latest` (2d); taking the narrowest would apply a bound stricter than
 *      anything the operator said, and the failure this ticket exists to fix is a window that is
 *      wrong, not one that is loose.
 */
export function detectRecency(message: string, now: Date): RecencyDetection {
  const text = (message ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
  if (!text) {
    return { timeWordsPresent: false, requestedDays: null, matchedPhrase: null, source: 'none' }
  }

  const explicit = parseExplicitPhrase(text, now)
  // ENG-1021 — a span past a decade is history ("since 1996"), not a window: fall through to the
  // word map rather than persist a value every recency schema refuses.
  if (explicit && explicit.days <= MAX_REQUESTED_WINDOW_DAYS) {
    return {
      timeWordsPresent: true,
      requestedDays: explicit.days,
      matchedPhrase: explicit.phrase,
      source: 'explicit_phrase',
    }
  }

  let widest: { days: number; phrase: string } | null = null
  for (const [daysKey, phrases] of Object.entries(TIME_WORDS)) {
    const days = Number(daysKey)
    for (const phrase of phrases) {
      if (!phraseMatches(text, phrase)) continue
      if (!widest || days > widest.days) widest = { days, phrase }
      break
    }
  }

  return widest
    ? { timeWordsPresent: true, requestedDays: widest.days, matchedPhrase: widest.phrase, source: 'word_map' }
    : { timeWordsPresent: false, requestedDays: null, matchedPhrase: null, source: 'none' }
}

/**
 * R3's posture default, applied where posture is finally known.
 *
 * Split from {@link detectRecency} on purpose: the detection runs in `initialState()`, which is
 * synchronous and client-free, while the workspace-approved posture needs a database read. Folding
 * the default into detection would either force a client into the state factory or freeze the
 * default at whatever posture the first call happened to guess.
 */
export function resolveWindowDays(
  detection: RecencyDetection,
  posture: 'evergreen' | 'current_news',
): WindowDays {
  if (detection.timeWordsPresent && detection.requestedDays !== null) return detection.requestedDays
  return posture === 'evergreen' ? null : NEWS_DEFAULT_WINDOW_DAYS
}

/**
 * R13/KTD10 — the posture the search actually runs with.
 *
 * Time words override the resolved posture for the whole turn, not just the window decision. The
 * Tavily topic, the relevance score floor and the Grok prompt all key off this value, so overriding
 * only the window would leave "the latest X" in an evergreen workspace searching the `general` index
 * — which returns no `published_date` at all, making the window unenforceable on the results.
 */
export function effectiveResearchPosture(
  detection: RecencyDetection,
  resolvedPosture: 'evergreen' | 'current_news',
): 'evergreen' | 'current_news' {
  return detection.timeWordsPresent ? 'current_news' : resolvedPosture
}

/**
 * R16 — the Studio topic-search box derives its window from the typed topic text itself.
 *
 * TIME WORDS ONLY, no posture default: that route has no workspace posture and no conversation, so
 * applying the 7-day news default would put a date floor on every undated topic search that has ever
 * worked — "Malaysia palm oil industry history" would start returning last week's coverage of a
 * decades-long subject.
 */
export function studioSearchWindowDays(topic: string, now: Date): WindowDays {
  const detection = detectRecency(topic, now)
  return detection.timeWordsPresent ? detection.requestedDays : null
}
