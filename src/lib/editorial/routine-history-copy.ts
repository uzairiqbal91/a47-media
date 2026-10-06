import type { Json } from '@/types/database'
import { AUDIENCE_REGION_LABELS, isAudienceRegion } from './brand-audience'

import { OFF_LIMITS_KEYS } from './types'
import type { RoutineChangeEntry } from './routine-history'

/**
 * ENG-560 — a routine change, as a sentence.
 *
 * ── Why the wording is not in the database ──
 *
 * `editorial_routine_events` stores the field name and the two values, never a rendered sentence.
 * Storing the sentence would freeze today's wording into a permanent record: rename "deadline" to
 * "cut-off" next month and every historical row still says "deadline", with no way to tell whether
 * it means the same thing. The row holds the fact; this file holds this month's way of saying it.
 *
 * ── An unknown field renders, it does not disappear ──
 *
 * A setting added later and not listed here falls back to its own column name, tidied. The
 * alternative — dropping the line — means a history that silently omits exactly the newest settings,
 * which is the failure mode a history exists to prevent.
 */

/** The settings a client recognises, in their own words. */
const FIELD_LABELS: Readonly<Record<string, string>> = Object.freeze({
  timezone: 'Time zone',
  morning_time: 'What time the card arrives',
  deadline_time: 'Deadline to answer the card',
  slot_times: 'Posting times',
  max_pieces: 'Pieces a day',
  weekend_max_pieces: 'Pieces on a weekend day',
  // ENG-641 — step 1's "Your audience". Two columns, two lines in the trail.
  audience_label: 'Who the newsroom writes for',
  audience_region: 'Where the readers are',
  silence_cap: 'How many go out if nobody answers',
  deadline_silence_action: 'If nobody approves by the deadline',
  publish_enabled: 'Publishing',
  platforms: 'Where it posts',
  scan_platforms: 'Which sites it scans for trends',
  // ENG-597, found on prod: this label predates ENG-557's split and was never revisited. The
  // column is now the WATCH LIST — `read_for_ideas` is the default and `clips_allowed` the
  // exception — so adding an account we may only READ wrote "Instagram accounts we may use clips
  // from: was none, now 1 account" into the permanent trail. That is a §8 licence claim about a
  // licence nobody granted, recorded somewhere a client cannot correct it. The same false claim
  // was fixed in the review sentences (ENG-596); this copy was the half nothing tested.
  // ENG-598: and the platform came off the same label for the same reason. The column now holds
  // TikTok rows too, so "Instagram accounts we watch: was 4, now 5" names the wrong site in a trail
  // the client cannot correct — the second time this one label has recorded something untrue.
  cleared_footage_accounts: 'Accounts we watch',
  feeds: 'Publications this newsroom reads',
  /** ENG-644 — the brand book's own "never cover" lines, edited on step 4. */
  banned_beats: 'What the brand book says never to cover',
  'format_preferences.prefer_clip_reel': 'Prefer video reels',
  'off_limits.war_conflict': 'Off limits — war and conflict',
  'off_limits.politics_elections': 'Off limits — politics and elections',
  'off_limits.religion_beyond_practical': 'Off limits — religion beyond practical info',
  'off_limits.private_individuals_crime': 'Off limits — private individuals in crime stories',
})

/** ENG-1007 — the two answers, in the words the setup screen uses. */
const SILENCE_ACTION_LABELS: Readonly<Record<string, string>> = Object.freeze({
  publish: 'post it',
  hold: 'don’t post it',
})

/**
 * Every off-limits key has a label. Keyed off `OFF_LIMITS_KEYS` so a fifth topic class added to that
 * array fails HERE rather than rendering in the history as `off_limits.the_new_one`.
 */
export const OFF_LIMITS_LABELS_COMPLETE = OFF_LIMITS_KEYS.every(
  (key) => `off_limits.${key}` in FIELD_LABELS,
)

/** `deadline_time` → `Deadline time`, for a setting nobody has written a label for yet. */
function fallbackLabel(field: string): string {
  const tail = field.includes('.') ? field.slice(field.indexOf('.') + 1) : field
  const words = tail.replace(/_/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function fieldLabel(field: string | null): string {
  if (!field) return 'The routine'
  return FIELD_LABELS[field] ?? fallbackLabel(field)
}

/** Postgres reads a `time` back as `08:30:00`; a client wrote `08:30`. */
function isClockTime(value: string): boolean {
  return /^\d{2}:\d{2}(:\d{2})?$/.test(value)
}

/**
 * A stored value, as a client would say it.
 *
 * `null` is "nothing", not the word "null" — the difference matters on a line that reads
 * "was X, now nothing".
 */
export function valueLabel(value: Json | null): string {
  if (value === null || value === undefined) return 'nothing'
  if (typeof value === 'boolean') return value ? 'on' : 'off'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return isClockTime(value) ? value.slice(0, 5) : value

  if (Array.isArray(value)) {
    if (value.length === 0) return 'none'
    // A list of objects — the footage accounts — is a count, not a dump of its own contents. The
    // permission notes on those entries are a licence record and do not belong on a history line.
    if (value.some((entry) => entry !== null && typeof entry === 'object')) {
      return value.length === 1 ? '1 account' : `${value.length} accounts`
    }
    return value
      .map((entry) => (typeof entry === 'string' && isClockTime(entry) ? entry.slice(0, 5) : String(entry)))
      .join(', ')
  }

  return 'changed'
}

/**
 * The whole line.
 *
 * A creation and a reset describe themselves; a setting change reads "X: was A, now B". The "was"
 * half is what makes the line auditable — "the deadline is 12:00" is the current settings screen,
 * and only "was 11:00" answers the question somebody opened the history to ask.
 */
export function changeSentence(entry: RoutineChangeEntry): string {
  if (entry.eventType === 'routine_created') return 'The newsroom routine was set up.'
  if (entry.eventType === 'routine_reset') return 'Setup was run again from the start.'

  // ENG-641 — a region is stored as its code; the trail says "United Kingdom", not "UK", and
  // "nothing" for a routine that had never set one (it was reading the inference).
  const value = (side: Json | null) =>
    entry.field === 'audience_region' && isAudienceRegion(side)
      ? AUDIENCE_REGION_LABELS[side]
      : entry.field === 'deadline_silence_action' && typeof side === 'string' && side in SILENCE_ACTION_LABELS
        ? SILENCE_ACTION_LABELS[side]
        : valueLabel(side)
  // ENG-1034 — a "repost videos" flip names the account, not "was 4 accounts, now 4 accounts".
  if (entry.field === 'cleared_footage_accounts') {
    const flips = repostFlips(entry.before, entry.after)
    const keys = (side: Json | null) => (Array.isArray(side) ? side.map(accountKey).filter(Boolean).sort().join('|') : '')
    const sameAccounts = Array.isArray(entry.before) && Array.isArray(entry.after) && keys(entry.before) === keys(entry.after)
    if (flips.length > 0 && sameAccounts) return flips.join(' ')
    if (flips.length > 0) return `${fieldLabel(entry.field)}: was ${value(entry.before)}, now ${value(entry.after)}. ${flips.join(' ')}`
  }
  return `${fieldLabel(entry.field)}: was ${value(entry.before)}, now ${value(entry.after)}.`
}

/** `platform:handle` — the same handle on two platforms is two accounts. */
function accountKey(entry: Json): string | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) || typeof entry.handle !== 'string') return null
  return `${typeof entry.platform === 'string' ? entry.platform : 'instagram'}:${entry.handle}`
}

function repostFlips(before: Json | null, after: Json | null): string[] {
  if (!Array.isArray(before) || !Array.isArray(after)) return []
  const on = (entry: Json) => !(entry && typeof entry === 'object' && !Array.isArray(entry) && entry.repost_videos === false)
  const was = new Map(before.map((entry) => [accountKey(entry), entry] as const))
  const out: string[] = []
  for (const entry of after) {
    const key = accountKey(entry)
    if (!key || !was.has(key)) continue
    const prior = was.get(key) as Json
    if (on(prior) !== on(entry)) {
      const [platform, handle] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
      const where = platform === 'tiktok' ? ' on TikTok' : ' on Instagram'
      out.push(on(entry) ? `Reposting videos from ${handle}${where}: turned back on.` : `Reposting videos from ${handle}${where}: turned off.`)
    }
  }
  return out
}

/** "Andre", or an honest statement that the name is gone. */
export function actorLabel(entry: RoutineChangeEntry): string {
  if (entry.actorKind === 'system') return 'Automatic'
  return entry.actorName ?? 'Someone who no longer has an account'
}
