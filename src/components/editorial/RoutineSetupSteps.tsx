'use client'

/**
 * ENG-538 (ENG-529 U7) — the five screens of "Set up my newsroom".
 *
 * ── The interaction model ──
 * Every step is answerable by TAPPING. The default path — a client who agrees with everything — is
 * six taps end to end and requires no typing at all, which is the bar this replaces: the automation
 * instruction box it stands in for is a blank textarea whose quality decides what gets made.
 *
 * Two Mobbin patterns are load-bearing here rather than decorative:
 *   • Grammarly's pick-one cards. A choice is a card you tap, not a control you operate. Every
 *     card that is already the answer is already selected, so "next" is a valid action from the
 *     moment a step appears.
 *   • Every step opens with what the platform ALREADY KNOWS, read-only, instead of asking for it.
 *     The beat, the brand notes' tier-1 outlets, the brand book's existing banned beats and the
 *     Instagram connection are all shown, none of them are questions. Re-asking a client something
 *     their own brand record already holds is how a five-step interview becomes a fifteen-step one.
 *
 * ── Phone ──
 * No `DesktopOnly` and no desktop-only control: every step is a single column that reflows, the
 * times are native `<input type="time">` (which is a wheel picker on iOS, not a text field), and
 * the timezone is a native `<select>` (a native picker, not a Radix popover that has to be dragged).
 * The wrapper gates on `isResolved` before it chooses a progress indicator; nothing here needs to
 * know the viewport.
 */

import { useMemo, useState } from 'react'
import { Check, Info, Loader2, Plus, X } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { WatchedAccountCheckBadge } from '@/components/editorial/WatchedAccountCheckBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import {
  BANNED_BEAT_MAX_CHARS,
  BANNED_BEATS_MAX,
  OFF_LIMITS_EXTRA_MAX_CHARS,
  OFF_LIMITS_PROMPTS,
  safeguardsCoveredByBrandBook,
} from '@/lib/editorial/off-limits'
import {
  CAROUSEL_ONLY_SPRINT,
  MAX_PIECES_PER_DAY,
  WATCHED_ACCOUNTS_READ_PER_MORNING,
  OFF_LIMITS_KEYS,
  ROUTINE_DEFAULTS,
  WATCHED_ACCOUNTS_MAX,
  type DeadlineSilenceAction,
} from '@/lib/editorial/types'
// From `primary-beats.ts`, NOT `routine-setup.ts`: the latter reaches `node:dns` and a value
// import of these two numbers from there puts an SSRF-safe fetch client in the browser bundle.
import { PRIMARY_BEATS_MAX, PRIMARY_BEAT_MAX_CHARS } from '@/lib/editorial/primary-beats'
import {
  AUDIENCE_LABEL_MAX_CHARS,
  AUDIENCE_REGION_LABELS,
  AUDIENCE_REGIONS,
  type AudienceRegion,
  type AudienceSource,
} from '@/lib/editorial/brand-audience'
import { dailyCreditEstimate, joinPlainList } from '@/lib/editorial/routine-review'
import { FEED_JURISDICTION_GLOBAL, feedPoolTagForRegion } from '@/lib/feed/sources'
import type { RoutineSetupContext } from '@/lib/editorial/routine-setup'
import {
  draftSuggestions,
  storableFootageAccounts,
  type ClearedFootageDraft,
  type RoutineDraft,
} from '@/lib/editorial/routine-draft'

export interface StepProps {
  workspaceId: string
  draft: RoutineDraft
  patch: (next: Partial<RoutineDraft>) => void
  context: RoutineSetupContext
}

/** The times the interview offers. Anything else is typed into the native control. */
const TIMEZONE_CHOICES = [
  'Asia/Dubai',
  'Asia/Riyadh',
  'Asia/Qatar',
  'Asia/Kuwait',
  'Asia/Bahrain',
  'Asia/Muscat',
  'Asia/Karachi',
  'Asia/Kuala_Lumpur',
  'Asia/Singapore',
  'Europe/London',
  'UTC',
]

// ─── Shared furniture ────────────────────────────────────────────────────────────────────────────

/**
 * What the platform already knows, shown instead of asked.
 *
 * Deliberately not a form control and deliberately not collapsible: a client who cannot see what
 * the system already believes about them cannot tell whether the answers they are about to give are
 * corrections or repetitions.
 */
function KnownBlock({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="rounded-lg border border-border bg-muted/40 p-4">
      <p className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
      </p>
      <div className="text-sm leading-relaxed text-foreground">{children}</div>
    </div>
  )
}

/** A tappable answer. Selected ones look selected before they are touched. */
function PickCard({
  selected,
  onClick,
  title,
  note,
  disabled,
}: {
  selected: boolean
  onClick: () => void
  title: React.ReactNode
  note?: React.ReactNode
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex w-full items-start gap-3 rounded-lg border p-4 text-left transition-colors',
        selected ? 'border-primary bg-primary/5' : 'border-border bg-card hover:bg-muted/50',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border',
          selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border',
        )}
      >
        {selected && <Check className="h-3.5 w-3.5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-foreground">{title}</span>
        {note && <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{note}</span>}
      </span>
    </button>
  )
}

/**
 * ENG-645 — pieces a day, with what a day costs beside each number.
 *
 * A native select rather than chips: ten chips wrap into three rows on a phone, and a select opens
 * the OS picker and reads the whole option to a screen reader. The cost is an ESTIMATE from
 * `dailyCreditEstimate` — the same numbers the ledger charges — and it comes off the owner's
 * balance, not the workspace's, which the helper line says in so many words.
 */
function PiecesSelect({
  id,
  label,
  value,
  min,
  scanPlatforms,
  onChange,
}: {
  id: string
  label: string
  value: number
  min: number
  scanPlatforms: readonly string[]
  onChange: (next: number) => void
}) {
  const options = []
  for (let n = min; n <= MAX_PIECES_PER_DAY; n += 1) options.push(n)
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-foreground">
        {label}
      </label>
      <select
        id={id}
        value={value}
        aria-describedby={`${id}-cost`}
        onChange={(event) => onChange(Number.parseInt(event.target.value, 10))}
        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option === 0
              ? '0 — nothing that day'
              : `${option} — about ${dailyCreditEstimate(option, scanPlatforms)} credits a day`}
          </option>
        ))}
      </select>
      <p id={`${id}-cost`} className="mt-1 text-xs text-muted-foreground">
        An estimate — about {dailyCreditEstimate(1, [])} credits a piece plus the day’s trend scans — taken from
        your balance, not the workspace’s.
      </p>
    </div>
  )
}

// ─── Step 1 — Your beat ──────────────────────────────────────────────────────────────────────────

/**
 * The beat is SHOWN, and only the chips are editable.
 *
 * The routine deliberately stores no beat of its own: the morning run reads `loadWorkspaceBeat`,
 * the same resolved beat the trending scan uses. A third place a beat could live is a third answer
 * to "what does this client cover", and the two that exist already disagree often enough.
 */
export function StepBeat({ draft, patch, context }: StepProps) {
  const [typed, setTyped] = useState('')

  const addBeat = () => {
    const beat = typed.replace(/\s+/g, ' ').trim().slice(0, PRIMARY_BEAT_MAX_CHARS)
    if (!beat) return
    if (draft.primaryBeats.some((existing) => existing.toLowerCase() === beat.toLowerCase())) {
      setTyped('')
      return
    }
    if (draft.primaryBeats.length >= PRIMARY_BEATS_MAX) return
    patch({ primaryBeats: [...draft.primaryBeats, beat] })
    setTyped('')
  }

  return (
    <div className="grid gap-5">
      <KnownBlock label="What I already know about your beat">
        {context.beat ? (
          <p>{context.beat}</p>
        ) : (
          <p className="text-muted-foreground">
            No brand voice on file yet, so I will work from the topics below and your feeds.
          </p>
        )}
      </KnownBlock>

      <div>
        <label htmlFor="routine-beat-add" className="mb-1 block text-sm font-medium text-foreground">
          Anything the beat is missing?
        </label>
        <p className="mb-3 text-xs text-muted-foreground">
          Optional. Add a topic and I will weigh it when I pick stories. Up to {PRIMARY_BEATS_MAX}.
        </p>

        {draft.primaryBeats.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2">
            {draft.primaryBeats.map((beat) => (
              <Badge key={beat} variant="secondary" className="gap-1.5 py-1 pl-3 pr-1.5 text-sm">
                {beat}
                <button
                  type="button"
                  aria-label={`Remove ${beat}`}
                  onClick={() =>
                    patch({ primaryBeats: draft.primaryBeats.filter((item) => item !== beat) })
                  }
                  className="rounded-full p-0.5 hover:bg-foreground/10"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </Badge>
            ))}
          </div>
        )}

        <div className="flex gap-2">
          <Input
            id="routine-beat-add"
            value={typed}
            maxLength={PRIMARY_BEAT_MAX_CHARS}
            placeholder="e.g. UAE fintech"
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              addBeat()
            }}
          />
          <Button type="button" variant="outline" onClick={addBeat} disabled={!typed.trim()}>
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
            Add
          </Button>
        </div>
      </div>

      {/* ENG-641 — who this newsroom writes for, and where. Inferred from the brand book, shown so
          a wrong inference is visible today and fixable here, not discovered weeks later in a
          Dubai-shaped morning for a London title (ENG-595's lesson, applied to the region). */}
      <div>
        <label htmlFor="routine-audience-label" className="mb-1 block text-sm font-medium text-foreground">
          Your audience
        </label>
        <p className="mb-3 text-xs text-muted-foreground">
          {audienceSourceNote(context.audience.inferred.source)} This decides which publications I
          suggest and whose day a story has to matter to.
        </p>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <Input
            id="routine-audience-label"
            aria-label="Who the newsroom writes for"
            value={draft.audienceLabel}
            maxLength={AUDIENCE_LABEL_MAX_CHARS}
            placeholder="e.g. UK and global fintech professionals"
            onChange={(event) => patch({ audienceLabel: event.target.value })}
            onBlur={() => {
              // An emptied box goes back to what the brand book says rather than saving nothing.
              if (!draft.audienceLabel.trim()) patch({ audienceLabel: context.audience.inferred.label })
            }}
          />
          <select
            id="routine-audience-region"
            aria-label="Where the readers are"
            value={draft.audienceRegion}
            onChange={(event) => patch({ audienceRegion: event.target.value as AudienceRegion })}
            className="h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {AUDIENCE_REGIONS.map((region) => (
              <option key={region} value={region}>
                {AUDIENCE_REGION_LABELS[region]}
              </option>
            ))}
          </select>
        </div>
        {(draft.audienceLabel !== context.audience.inferred.label
          || draft.audienceRegion !== context.audience.inferred.region) && (
          <button
            type="button"
            className="mt-2 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
            onClick={() =>
              patch({
                audienceLabel: context.audience.inferred.label,
                audienceRegion: context.audience.inferred.region,
              })
            }
          >
            Back to what your brand book says
          </button>
        )}
      </div>
    </div>
  )
}

/** ENG-641 — one honest sentence about where the pre-filled answer came from. */
function audienceSourceNote(source: AudienceSource): string {
  switch (source) {
    case 'lens':
      return 'Read from your brand book.'
    case 'guideline':
      return 'Read from the sources your brand book trusts.'
    case 'timezone':
      return 'Your brand book does not say where your readers are, so this is a guess from your time zone — check it.'
    default:
      return 'Your brand book does not say who this is for — tell me.'
  }
}

// ─── Step 2 — What to read ───────────────────────────────────────────────────────────────────────

export interface StepReadingProps extends StepProps {
  /** Adds a publication through the existing feeds route, which probes and refuses in plain English. */
  onAddFeed: (input: {
    name: string
    feedUrl: string
    tier: string
    /** Omitted for a local publication: the server derives it from the workspace's jurisdiction. */
    jurisdiction?: string
  }) => Promise<{
    ok: boolean
    error?: string
    /** The PAGE the client pasted, when we followed the feed it advertised. */
    discoveredFrom?: string | null
    /** ENG-640 — "Bloomberg (Markets)" when the feed came from the known-publisher catalogue. */
    discoveredTitle?: string | null
    /** The feed we actually stored. */
    feedUrl?: string | null
  }>
}

/**
 * ENG-552 item 8 — the three kinds a client may add, and what each one MEANS downstream.
 *
 * `tier` decides how the morning run's G2 source-strength gate weighs a story; `jurisdiction` is a
 * pool boundary rather than a label. The blurbs say the consequence rather than the field name,
 * because "tier 2" means nothing to the person choosing.
 *
 * ENG-638 — the labels say what the choice DOES, not where the paper is from. They read "A UAE
 * paper of record / UAE lifestyle or listings / An international wire" until 2026-09-14, and only
 * the first put a publication in the story pool — so THR's Hollywood trades are stored on
 * production as `jurisdiction: 'UAE'`, the only answer that worked. ENG-642 moved the pool tag to
 * the brand's region; see the `jurisdiction` note in `submitFeed`.
 */
const FEED_KIND_CHOICES: {
  value: 'tier1' | 'tier2' | 'global'
  label: string
  blurb: string
}[] = [
  { value: 'tier1', label: 'Main news source', blurb: 'Strong enough to carry a story on its own.' },
  { value: 'tier2', label: 'Lifestyle & listings', blurb: 'Colour and weekend pieces, never the lead.' },
  { value: 'global', label: 'World news', blurb: 'For the global slot, when a world story has a local angle.' },
]

/** ENG-1007 — the two answers to "If nobody approves by the deadline", default first. */
const SILENCE_ACTION_CHOICES: { value: DeadlineSilenceAction; label: string; blurb: string }[] = [
  {
    value: 'publish',
    label: 'Post it',
    blurb:
      'What I proposed goes out at its posting times — except anything I have flagged as risky, which is held and shown to you instead.',
  },
  {
    value: 'hold',
    label: 'Don’t post it',
    blurb: 'Nothing goes out without your approval. The stories are held, and Today shows why.',
  },
]

/** "Variety, Deadline and Screen International", or "A, B, C, D, E and 3 more" past five. */
function namedPublications(names: readonly string[]): string {
  const shown = 5
  if (names.length <= shown) return joinPlainList(names)
  return `${names.slice(0, shown).join(', ')} and ${names.length - shown} more`
}

/** "bloomberg.com" for a pasted address; the address itself when it will not parse. */
function siteName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/**
 * ENG-640 — what a feed's last read said, in the client's words: "54 items, newest today",
 * "could not be read", "not read yet". The status is `ok: N items[, newest …]` from
 * `feedFetchStamp`; only the part after `ok: ` is shown.
 */
function feedFreshness(status: string | null): string {
  if (!status) return 'not read yet'
  if (status.startsWith('ok: ')) return status.slice(4)
  if (status.startsWith('empty')) return 'read, no stories in it'
  if (status.startsWith('failed')) return 'could not be read'
  return status
}

/** A site the client pasted on THIS visit that could not be read. Session state, not a record. */
interface FailedAdd {
  name: string
  url: string
  reason: string
}

export function StepReading({ draft, patch, context, onAddFeed }: StepReadingProps) {
  const [name, setName] = useState('')
  /**
   * ENG-552 item 8 — what KIND of publication this is.
   *
   * It was hardcoded to a UAE paper of record whatever the client pasted, which got both axes
   * wrong for a wire: `tier` decides how the G2 source gate weighs it, and `jurisdiction` is a POOL
   * BOUNDARY — an international feed stored as UAE puts world news into every UAE workspace's
   * idea-card pool, not just this one's.
   *
   * The three options are the three groups the suggestion list above already uses, so a client is
   * choosing between the same categories they just read.
   */
  const [feedKind, setFeedKind] = useState<'tier1' | 'tier2' | 'global'>('tier1')
  const [url, setUrl] = useState('')
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)
  /**
   * ENG-559 review — "you gave us a page, we used this feed".
   *
   * `discoveredFrom` was returned by `addWorkspaceFeed` and dropped by the route, so a client who
   * pasted a homepage got a feed stored under their own chosen name with nothing saying a
   * substitution had happened. A page can advertise a feed that is not the one they meant —
   * economymiddleeast.com advertises only its web-stories feed — and this is the only moment they
   * can correct it. Null when nothing was followed.
   */
  const [addNote, setAddNote] = useState<string | null>(null)
  /**
   * ENG-638 — "Couldn't read", for the sites THIS client pasted and we refused.
   *
   * Replaces a hard-coded list of seven UAE outlets (with HTTP status codes) that step 2 showed to
   * every workspace as "Asked for, but not available". Nobody had asked. Only what the person in
   * front of the screen tried belongs here, with the reason the feeds route gave them — and it is
   * kept for this visit only: a refusal is not a record, and a site that works tomorrow must not
   * carry today's verdict.
   */
  const [failedAdds, setFailedAdds] = useState<FailedAdd[]>([])

  const toggleSuggestion = (feedUrl: string) => {
    const on = draft.suggestionFeedUrls.includes(feedUrl)
    patch({
      suggestionFeedUrls: on
        ? draft.suggestionFeedUrls.filter((item) => item !== feedUrl)
        : [...draft.suggestionFeedUrls, feedUrl],
    })
  }

  // ENG-610 — the list for THIS draft: the beat chips and region as they stand now, not as they
  // were saved. The recommended ones first, each with its reason; then the rest a tap away, in the
  // same three groups as the kind picker below so a client adding a paper is choosing between the
  // groups they have just read.
  const suggestions = useMemo(() => draftSuggestions(draft, context), [draft, context])
  const groups: { key: string; heading: string; blurb: string; items: typeof suggestions }[] = [
    {
      key: 'recommended',
      heading: 'Recommended for you',
      blurb: 'Chosen from your brand book, your beat and where your readers are. Untick anything; add anything below.',
      items: suggestions.filter((s) => s.recommended),
    },
    { key: 'tier1', heading: 'More main news sources', blurb: 'Strong enough to carry a story on their own.', items: suggestions.filter((s) => !s.recommended && s.tier === 'tier1') },
    { key: 'tier2', heading: 'Lifestyle & listings', blurb: 'Colour and weekend stories, never the lead.', items: suggestions.filter((s) => !s.recommended && s.tier === 'tier2') },
    { key: 'global', heading: 'World news', blurb: 'For the global slot, when a world story has a local angle.', items: suggestions.filter((s) => !s.recommended && s.tier === 'global') },
  ]

  const submitFeed = async () => {
    if (!name.trim() || !url.trim()) return
    setAdding(true)
    setAddError(null)
    const result = await onAddFeed({
      name: name.trim(),
      feedUrl: url.trim(),
      tier: feedKind,
      // The tag is a POOL BOUNDARY, not a label. A world feed matches no pool; a main or lifestyle
      // paper takes the brand's own pool tag (ENG-642) — UAE for a UAE brand, GLOBAL for anyone
      // else. Until 2026-09-14 this was left to the server, which derived it from the compliance
      // code and answered UAE for every unregulated brand: THR's Hollywood trades were stored as
      // UAE and sat in a Gulf broker's idea-card pool. The region comes from the draft, because the
      // draft is what Save writes.
      //
      // Tier and jurisdiction still co-vary for a hand-added feed because the client is answering
      // ONE question. They are separate axes on the SHIPPED list — ENG-559 has four regional feeds
      // that are tier1 and GLOBAL — and nothing here stops a suggestion using them independently.
      jurisdiction: feedKind === 'global' ? FEED_JURISDICTION_GLOBAL : feedPoolTagForRegion(draft.audienceRegion),
    })
    setAdding(false)
    const attempted = { name: name.trim(), url: url.trim() }
    if (result.ok) {
      // ENG-640 — "Added: Bloomberg (Markets), from bloomberg.com" when the catalogue knew the
      // site; the ENG-559 sentence when we followed the page's own feed tag.
      setAddNote(
        result.discoveredTitle && result.discoveredFrom
          ? `Added: ${result.discoveredTitle}, from ${siteName(result.discoveredFrom)}.`
          : result.discoveredFrom && result.feedUrl
            ? `That address is a web page, so we followed the feed it points at: ${result.feedUrl}`
            : null,
      )
      // A retry that worked leaves the "Couldn't read" box.
      setFailedAdds((prev) => prev.filter((entry) => entry.url !== attempted.url))
      setName('')
      setUrl('')
      setFeedKind('tier1')
      return
    }
    setAddNote(null)
    // The feeds route answers with a sentence a client can act on ("wsj.com blocks automated
    // readers…"), and it is shown verbatim. Replacing it with our own wording would lose the only
    // part that tells them whether to try a different link or a different site.
    const reason = result.error ?? 'Could not add that link.'
    setAddError(reason)
    setFailedAdds((prev) => [
      ...prev.filter((entry) => entry.url !== attempted.url),
      { ...attempted, reason },
    ])
  }

  return (
    <div className="grid gap-5">
      {context.tier1Publications.length > 0 && (
        <KnownBlock label="From your brand book">
          {/* A HINT, never a source. Nothing here is fetched: these are the PUBLICATIONS the brand
              book names as trusted — the server has already dropped the regulators and registries
              that sit beside them (ENG-638). Offering them as feeds is U3; until then, the sentence. */}
          <p>Your brand book names {namedPublications(context.tier1Publications)} as trusted.</p>
          <p className="mt-2 text-xs text-muted-foreground">
            They’re offered below where we can read them.
          </p>
        </KnownBlock>
      )}

      {groups.map((group) => {
        if (group.items.length === 0) return null
        return (
          <div key={group.key}>
            <p className="text-sm font-medium text-foreground">{group.heading}</p>
            <p className="mb-3 text-xs text-muted-foreground">{group.blurb}</p>
            <div className="grid gap-2">
              {group.items.map((suggestion) => (
                <PickCard
                  key={suggestion.feedUrl}
                  selected={draft.suggestionFeedUrls.includes(suggestion.feedUrl)}
                  onClick={() => toggleSuggestion(suggestion.feedUrl)}
                  title={suggestion.name}
                  // A recommended paper carries its reason; the rest carry the catalogue's note.
                  note={suggestion.recommended ? suggestion.reason : suggestion.note}
                />
              ))}
            </div>
          </div>
        )
      })}

      {context.customFeeds.length > 0 && (
        <div>
          <p className="mb-3 text-sm font-medium text-foreground">Publications you added</p>
          <div className="grid gap-2">
            {context.customFeeds.map((feed) => (
              <PickCard
                key={feed.id}
                selected={draft.customFeedIds.includes(feed.id)}
                onClick={() =>
                  patch({
                    customFeedIds: draft.customFeedIds.includes(feed.id)
                      ? draft.customFeedIds.filter((id) => id !== feed.id)
                      : [...draft.customFeedIds, feed.id],
                  })
                }
                title={feed.name}
                note={`${feed.homepage_url ?? feed.feed_url} · ${feedFreshness(feed.last_fetch_status)}`}
              />
            ))}
          </div>
        </div>
      )}

      <div className="rounded-lg border border-border p-4">
        <p className="mb-1 text-sm font-medium text-foreground">Add a publication</p>
        <p className="mb-3 text-xs text-muted-foreground">
          Paste the feed link. I will read it now and tell you if it is not one.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Input
            aria-label="Publication name"
            placeholder="Publication name"
            value={name}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
          />
          <Input
            aria-label="Feed link"
            placeholder="https://example.com/feed"
            value={url}
            maxLength={2000}
            onChange={(event) => setUrl(event.target.value)}
          />
        </div>

        {/* ENG-552 item 8 — the same three groups the suggestion list above uses, so a client is
            choosing between categories they have just read rather than new vocabulary. */}
        <fieldset className="mt-3">
          <legend className="mb-1.5 text-xs font-medium text-foreground">
            What kind of publication is it?
          </legend>
          <div className="grid gap-1.5">
            {FEED_KIND_CHOICES.map((choice) => (
              <label
                key={choice.value}
                className="flex cursor-pointer items-start gap-2 text-xs text-foreground"
              >
                <input
                  type="radio"
                  name="feed-kind"
                  className="mt-0.5"
                  value={choice.value}
                  checked={feedKind === choice.value}
                  onChange={() => setFeedKind(choice.value)}
                />
                <span>
                  <span className="font-medium">{choice.label}</span>{' '}
                  <span className="text-muted-foreground">{choice.blurb}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {addError && <p className="mt-2 text-sm text-destructive">{addError}</p>}
        {addNote && <p className="mt-2 text-sm text-muted-foreground">{addNote}</p>}
        <Button
          type="button"
          variant="outline"
          className="mt-3"
          disabled={adding || !name.trim() || !url.trim()}
          onClick={() => void submitFeed()}
        >
          {adding ? (
            <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
          )}
          Add publication
        </Button>
      </div>

      {failedAdds.length > 0 && (
        <div className="rounded-lg border border-dashed border-border p-4">
          <p className="mb-2 text-sm font-medium text-muted-foreground">Couldn’t read</p>
          {/* Shown WITH the reason, never as a tickable option. A dead feed offered as a choice is a
              source the client believes they read and never see a story from. */}
          <ul className="grid gap-2">
            {failedAdds.map((entry) => (
              <li key={entry.url} className="text-xs leading-relaxed text-muted-foreground">
                <span className="font-medium text-foreground">{entry.name}</span> — {entry.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

// ─── Step 4 — Off limits ─────────────────────────────────────────────────────────────────────────

/**
 * ENG-644 — off limits starts from the house lens.
 *
 * Until 2026-09-14 the step was four fixed switches (war, politics, religion, named private
 * individuals) for every brand, with the brand book's own "never cover" lines shown read-only
 * above them. Andre: "If I'm a culinary publication, none of these would be relevant to me… plus
 * we've already named the off-limit items in the house lens." So the brand's list IS the list:
 * editable chips, saved to `section_3.banned_beats` through the guideline saver — the path the
 * free line already takes — so the writer, the claim gate and the morning obey one list.
 *
 * The four switches stay, collapsed as "Standard safeguards", ON by default: they feed gate G4 as
 * four booleans the morning cannot misread, and `off_limits` is a column of exactly those four —
 * the brand's lines are never folded into it. A safeguard the brand book already states in its own
 * words shows as "covered by your brand book" rather than a second switch; the match is a short,
 * whole-word list and shows the switch when unsure (`safeguardsCoveredByBrandBook`).
 *
 * The chips are what makes the guideline write honest: saving stamps `confirmed by AM` on the whole
 * field (`am_inline`), and that claim holds because the person saving has seen — and can edit —
 * every line it covers. See `mirrorOffLimitsToGuideline`.
 */
export function StepOffLimits({ draft, patch, context }: StepProps) {
  const [typed, setTyped] = useState('')
  const [safeguardsOpen, setSafeguardsOpen] = useState(!context.hasGuideline || draft.bannedBeats.length === 0)
  const covered = safeguardsCoveredByBrandBook(draft.bannedBeats)

  const addRule = () => {
    const rule = typed.replace(/\s+/g, ' ').trim().slice(0, BANNED_BEAT_MAX_CHARS)
    if (!rule) return
    if (draft.bannedBeats.some((existing) => existing.toLowerCase() === rule.toLowerCase())) {
      setTyped('')
      return
    }
    if (draft.bannedBeats.length >= BANNED_BEATS_MAX) return
    patch({ bannedBeats: [...draft.bannedBeats, rule] })
    setTyped('')
  }

  return (
    <div className="grid gap-5">
      {context.hasGuideline ? (
        <div>
          <label htmlFor="off-limits-add" className="mb-1 block text-sm font-medium text-foreground">
            What your brand book says never to cover
          </label>
          <p className="mb-3 text-xs text-muted-foreground">
            Stories on these are rejected at the morning gate and never made, and the writer sees the
            same list. Remove a rule, or add one in plain words. Up to {BANNED_BEATS_MAX}.
          </p>

          {draft.bannedBeats.length > 0 ? (
            <div className="mb-3 flex flex-wrap gap-2">
              {draft.bannedBeats.map((rule) => (
                <Badge key={rule} variant="secondary" className="gap-1.5 py-1 pl-3 pr-1.5 text-sm">
                  {rule}
                  <button
                    type="button"
                    aria-label={`Remove rule ${rule}`}
                    onClick={() => patch({ bannedBeats: draft.bannedBeats.filter((item) => item !== rule) })}
                    className="rounded-full p-0.5 hover:bg-foreground/10"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </Badge>
              ))}
            </div>
          ) : (
            <p className="mb-3 text-xs text-muted-foreground">Your brand book names no topics to avoid yet.</p>
          )}

          <div className="flex gap-2">
            <Input
              id="off-limits-add"
              value={typed}
              maxLength={BANNED_BEAT_MAX_CHARS}
              placeholder="e.g. anything about our own funding rounds"
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                addRule()
              }}
            />
            <Button type="button" variant="outline" onClick={addRule} disabled={!typed.trim()}>
              <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
              Add
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          This workspace has no brand book yet, so there is no list of topics to start from — set one
          up first if you need your own rules. The safeguards below still apply.
        </p>
      )}

      <div className="rounded-lg border border-border">
        <button
          type="button"
          onClick={() => setSafeguardsOpen((open) => !open)}
          aria-expanded={safeguardsOpen}
          className="flex w-full items-center justify-between gap-3 p-4 text-left"
        >
          <span>
            <span className="block text-sm font-medium text-foreground">Standard safeguards</span>
            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
              Stories on these topics are rejected at the morning gate and never made. They protect
              you legally; leave them on unless your beat needs one.
            </span>
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">{safeguardsOpen ? 'Hide' : 'Show'}</span>
        </button>

        {safeguardsOpen && (
          <div className="grid gap-2 border-t border-border p-3">
            {OFF_LIMITS_KEYS.map((key) => {
              const prompt = OFF_LIMITS_PROMPTS[key]
              const coveredByBook = covered.has(key)
              return (
                <div
                  key={key}
                  className="flex items-start justify-between gap-4 rounded-lg border border-border bg-card p-4"
                >
                  <label htmlFor={`off-limits-${key}`} className="min-w-0 flex-1 cursor-pointer">
                    <span className="block text-sm font-medium text-foreground">{prompt.title}</span>
                    <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                      {prompt.explanation}
                    </span>
                  </label>
                  {coveredByBook ? (
                    // The book states it in its own words; a second switch for the same rule is a
                    // control that can disagree with the list above it. The boolean stays as it is.
                    <span className="shrink-0 pt-1 text-xs font-medium text-foreground">Covered by your brand book</span>
                  ) : (
                    <Switch
                      id={`off-limits-${key}`}
                      // `<label for>` names form controls; Radix's switch is a `<button>`, which it
                      // does not name. Without this the control is announced as "switch, unchecked"
                      // with no way to tell which of the four it is.
                      aria-label={prompt.title}
                      checked={draft.offLimits[key]}
                      onCheckedChange={(checked) =>
                        patch({ offLimits: { ...draft.offLimits, [key]: checked } })
                      }
                    />
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div>
        <label htmlFor="off-limits-extra" className="mb-1 block text-sm font-medium text-foreground">
          A rule just for this routine
        </label>
        <p className="mb-2 text-xs text-muted-foreground">
          Optional, one line.{' '}
          {context.hasGuideline
            ? 'This goes into your brand book so the writer sees it too, marked as the routine\u2019s own.'
            : 'This workspace has no brand book yet, so there is nowhere to keep it — set one up first if you need this rule.'}
        </p>
        <Textarea
          id="off-limits-extra"
          rows={2}
          maxLength={OFF_LIMITS_EXTRA_MAX_CHARS}
          value={draft.offLimitsExtra}
          disabled={!context.hasGuideline}
          placeholder="e.g. nothing about the CEO’s family"
          onChange={(event) => patch({ offLimitsExtra: event.target.value })}
        />
      </div>
    </div>
  )
}

// ─── Step 5 — Formats ────────────────────────────────────────────────────────────────

export function StepFormats({ draft, patch, context }: StepProps) {
  // The scans the routine actually runs price the day; a workspace without a routine yet gets the
  // defaults, which is what its first save will store.
  const scanPlatforms = context.routine?.scan_platforms ?? ROUTINE_DEFAULTS.scan_platforms
  return (
    <div className="grid gap-5">
      <div className="flex items-start justify-between gap-4 rounded-lg border border-border bg-card p-4">
        <label htmlFor="prefer-clip-reel" className="min-w-0 flex-1 cursor-pointer">
          <span className="block text-sm font-medium text-foreground">
            Prefer a short clip reel when we have footage we can use
          </span>
          <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
            Reels reach roughly a hundred times what a carousel does on this account. Off, everything
            is made as a carousel.
          </span>
          {/* ENG-603 — the switch STAYS (Andre: reel preferences remain settable), but while the
              sprint gate is on it changes nothing, and a control that silently does nothing is the
              same lie as a sentence that is no longer true. Say so, next to the switch, rather than
              leaving the line above implying that ON produces reels. */}
          {CAROUSEL_ONLY_SPRINT && (
            <span className="mt-1.5 block text-xs font-medium leading-relaxed text-foreground">
              Right now every piece is made as a carousel whichever way this is set. Your choice is
              saved and will apply when reels come back.
            </span>
          )}
        </label>
        <Switch
          id="prefer-clip-reel"
          aria-label="Prefer a short clip reel when we have footage we can use"
          checked={draft.preferClipReel}
          onCheckedChange={(checked) => patch({ preferClipReel: checked })}
        />
      </div>

      <PiecesSelect
        id="routine-max-pieces"
        label="Pieces a day"
        value={draft.maxPieces}
        min={1}
        scanPlatforms={scanPlatforms}
        onChange={(next) => patch({ maxPieces: next })}
      />
      <PiecesSelect
        id="routine-weekend-max-pieces"
        label="Pieces on Saturday and Sunday"
        value={draft.weekendMaxPieces}
        min={0}
        scanPlatforms={scanPlatforms}
        onChange={(next) => patch({ weekendMaxPieces: next })}
      />

    </div>
  )
}

// ─── Step 3 — Accounts we watch ───────────────────────────────────────────────────────────────────

/**
 * ENG-596 — the accounts whose posts steer the day, on their own screen.
 *
 * It lived at the bottom of "Formats and footage", below the pieces-per-day chips and under a
 * heading about reels. ENG-594 makes these accounts the SOURCE of the day's stories rather than a
 * decoration on them, so the one decision about whose posts we read stops being the last thing on a
 * screen about publishing volume.
 *
 * ⚠ The two ticks are NOT the same permission and the copy must keep saying so. Reading what a
 * public account posted needs no licence and only steers what we write about; cutting their video
 * into a reel does, and that is what the note records. ENG-557 split them for that reason, and a
 * screen that blurs them makes every recorded permission worth less.
 */
export function StepWatchlist({ workspaceId, draft, patch }: StepProps) {
  const setFootage = (index: number, next: Partial<ClearedFootageDraft>) =>
    patch({
      clearedFootage: draft.clearedFootage.map((account, i) =>
        i === index ? { ...account, ...next } : account,
      ),
    })

  /**
   * ENG-597 — the handle being checked, and what came back.
   *
   * The pending handle lives OUTSIDE `draft.clearedFootage` on purpose. A row that exists in the
   * draft is a row the save will store, and a handle we are still checking — or one that came back
   * private — is precisely a handle that must not be stored. Parking it in the draft and filtering
   * it out later is how the two lists drift apart.
   */
  const [pendingHandle, setPendingHandle] = useState('')
  const [pendingPlatformTyped, setPendingPlatform] = useState<'instagram' | 'tiktok'>('instagram')
  const [checking, setChecking] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  // ENG-598 — a handle is only a duplicate ON THE SAME PLATFORM. `@variety` is the magazine on
  // Instagram and an unrelated individual with seven followers on TikTok (measured 2026-09-10), so
  // matching on the handle alone would refuse a legitimate second account as "already on the list".
  const alreadyListed = (handle: string, platform: string) =>
    draft.clearedFootage.some(
      (account) =>
        (account.platform ?? 'instagram') === platform
        && account.handle.trim().replace(/^@+/, '').toLowerCase()
          === handle.trim().replace(/^@+/, '').toLowerCase(),
    )

  const checkAndAdd = async (
    typed = pendingHandle.trim(),
    pendingPlatform: 'instagram' | 'tiktok' = pendingPlatformTyped,
    fromSuggestion = false,
  ): Promise<boolean> => {
    if (!typed || checking) return false
    setRefusal(null)

    // Answered without spending: the check endpoint would happily bill for a handle whose answer is
    // already on the screen, and `stampClearedFootageAccounts` would dedupe it away afterwards.
    if (alreadyListed(typed, pendingPlatform)) {
      setRefusal('That account is already on the list.')
      return false
    }

    setChecking(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/routine/watched-accounts/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle: typed, platform: pendingPlatform }),
        // The SERVER already bounds the vendor run at 28 s, so this is not that deadline — it is
        // the one for a connection that never answers at all, where the server's bound never gets
        // to apply. Without it a dropped connection leaves the button reading "Checking…" for as
        // long as the tab is open, with no way back. Set above the server's own bound so a slow but
        // working check is never killed by the client that asked for it.
        signal: AbortSignal.timeout(35_000),
      })
      const payload = (await res.json()) as {
        handle?: string
        status?: string
        message?: string
        can_add?: boolean
        checked_at?: string
        error?: string
      }
      if (!res.ok) {
        setRefusal(payload.error ?? 'The check could not run. Try again in a moment.')
        return false
      }
      if (!payload.can_add) {
        // The refusal keeps the typed handle in the box. A client whose answer was "check the
        // spelling" cannot act on it if we clear the field they were asked to correct.
        setRefusal(fromSuggestion ? `${typed}: ${payload.message ?? 'that account cannot be added.'}` : (payload.message ?? 'That account cannot be added.'))
        return false
      }
      patch({
        clearedFootage: [
          ...draft.clearedFootage,
          {
            handle: payload.handle ?? typed,
            platform: pendingPlatform,
            permissionNote: '',
            // READ-ONLY. The safer default is the one that claims nothing: a licence should be an
            // act, not what happens when a client adds an account.
            readForIdeas: true,
            clipsAllowed: false,
            // Stamped ONLY when a check actually read the account. `can_add` is also true for
            // `not_configured` — no vendor token in this environment, so nothing ran — and badging
            // that row "Checked" would be the screen asserting a check that never happened, which
            // is the exact false confidence this unit exists to remove.
            lastCheck: payload.status === 'readable'
              ? { status: 'readable', checkedAt: payload.checked_at ?? new Date().toISOString() }
              : null,
          },
        ],
      })
      if (!fromSuggestion) setPendingHandle('')
      return true
    } catch {
      setRefusal('The check could not run. Try again in a moment.')
      return false
    } finally {
      setChecking(false)
    }
  }

  /**
   * Counted the way the SAVE counts, not the way the form looks.
   *
   * ENG-596 review: both numbers used their own predicate. `atCap` counted draft rows, so ten
   * clicks of "Add an account" while a client made up their mind locked them out of adding a real
   * one while storing zero. And the read warning counted rows the save would drop, firing when
   * there was nothing to warn about. `storableFootageAccounts` is the single predicate.
   */
  /**
   * ENG-1025 — the AI suggests accounts; the client ticks. "Add" runs the same check as a typed
   * handle, so a suggested account that does not exist (or is private) is refused before it is saved.
   */
  const [suggesting, setSuggesting] = useState(false)
  const [suggestions, setSuggestions] = useState<{ platform: 'instagram' | 'tiktok'; handle: string; name: string; why: string }[] | null>(null)
  const suggest = async () => {
    if (suggesting) return
    setSuggesting(true)
    setRefusal(null)
    try {
      const res = await fetch(`/api/w/${workspaceId}/routine/watched-accounts/suggest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audience: draft.audienceLabel,
          region: draft.audienceRegion,
          existing: storableFootageAccounts(draft.clearedFootage).map((account) => ({
            platform: account.platform ?? 'instagram',
            handle: account.handle,
          })),
        }),
        signal: AbortSignal.timeout(80_000),
      })
      const payload = (await res.json()) as { suggestions?: typeof suggestions; error?: string }
      if (!res.ok) {
        setRefusal(payload.error ?? 'Suggestions could not be made. Try again in a moment.')
        return
      }
      setSuggestions(payload.suggestions ?? [])
    } catch {
      setRefusal('Suggestions could not be made. Try again in a moment.')
    } finally {
      setSuggesting(false)
    }
  }

  const storable = storableFootageAccounts(draft.clearedFootage)
  const atCap = storable.length >= WATCHED_ACCOUNTS_MAX
  const readForIdeasCount = storable.filter((account) => account.readForIdeas).length

  return (
    <div className="grid gap-5">
      <div>
        {/* ENG-598 — not "Instagram accounts": a TikTok row sits in this same list, and a heading
            that names one platform makes the other look like it landed in the wrong section. Each
            row carries its own platform label. */}
        <p className="text-sm font-medium text-foreground">Accounts we watch</p>
        <p className="mb-3 text-xs text-muted-foreground">
          Two separate permissions per account. Reading what an account posts needs no permission and
          only steers what we write about. Using their video in a reel does, and that is what the
          note records. Clips from accounts not ticked for it wait for a human, and those pieces are
          made as carousels instead.
        </p>

        {/* ENG-1025 — the watch list now leads the morning, so who is on it decides the day. */}
        <div className="mb-3 rounded-lg border border-dashed border-border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Not sure who to watch? I can suggest accounts on your beat, not only newspapers. Several
              accounts posting the same story is how I tell a big story from a small one.
            </p>
            <Button type="button" variant="outline" size="sm" disabled={suggesting || atCap} onClick={() => void suggest()}>
              {suggesting ? 'Finding accounts…' : 'Suggest accounts'}
            </Button>
          </div>
          {suggestions && suggestions.length === 0 && (
            <p className="mt-2 text-xs text-muted-foreground">No new accounts to suggest right now.</p>
          )}
          {suggestions && suggestions.length > 0 && (
            <ul className="mt-2 grid gap-1.5">
              {suggestions.map((suggestion) => (
                <li key={`${suggestion.platform}:${suggestion.handle}`} className="flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium text-foreground">{suggestion.handle}</span>
                    <span className="ml-2 text-[11px] text-muted-foreground">
                      {suggestion.platform === 'tiktok' ? 'TikTok' : 'Instagram'}
                      {suggestion.why ? ` · ${suggestion.why}` : ''}
                    </span>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={checking || atCap}
                    onClick={async () => {
                      const added = await checkAndAdd(suggestion.handle, suggestion.platform, true)
                      if (added) setSuggestions((list) => (list ?? []).filter((s) => s !== suggestion))
                    }}
                  >
                    Add
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid gap-3">
          {draft.clearedFootage.map((account, index) => (
            <div key={index} className="rounded-lg border border-border p-3">
              {/* ENG-597 — the handle is TEXT now, not an input.
                  A handle that can be edited after it was checked is a handle whose check no longer
                  describes it: type `@variety`, pass, then edit one letter and the row still wears
                  the tick. Correcting one is remove-and-re-add, which runs the check again — which
                  is the guarantee the step is for. */}
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                  {account.handle}
                  {/* ENG-598 — named on every row, not only the ones that are not the default. A
                      list where only TikTok is labelled reads as though Instagram rows are
                      platformless, and the handle alone does not say. */}
                  <span className="ml-2 text-[11px] font-normal text-muted-foreground">
                    {(account.platform ?? 'instagram') === 'tiktok' ? 'TikTok' : 'Instagram'}
                  </span>
                </span>
                {/* ENG-1008 — read from the stored check, so a saved account keeps its tick on
                    the next visit. It used to live only in this sitting's memory. */}
                <WatchedAccountCheckBadge lastCheck={account.lastCheck} />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove account ${index + 1}`}
                  onClick={() =>
                    patch({ clearedFootage: draft.clearedFootage.filter((_, i) => i !== index) })
                  }
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
              {/* ENG-557 — one list, two ticks. Forcing a licence note onto an account we only
                  want to READ would make every note worthless, including the ones that matter. */}
              <div className="mt-2 grid gap-1.5">
                <label className="flex cursor-pointer items-start gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    aria-label={`Read posts for ideas ${index + 1}`}
                    checked={account.readForIdeas}
                    onChange={(event) => setFootage(index, { readForIdeas: event.target.checked })}
                  />
                  <span>
                    <span className="font-medium">Read their posts for ideas.</span>{' '}
                    <span className="text-muted-foreground">
                      Steers what we cover. We never republish their pictures or video.
                    </span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    aria-label={`We may use their clips ${index + 1}`}
                    checked={account.clipsAllowed}
                    onChange={(event) => setFootage(index, { clipsAllowed: event.target.checked })}
                  />
                  <span>
                    <span className="font-medium">We may use their clips.</span>{' '}
                    <span className="text-muted-foreground">Needs a note below.</span>
                  </span>
                </label>
              </div>

              {account.clipsAllowed && (
                <Input
                  aria-label={`How do we have permission ${index + 1}`}
                  className="mt-2"
                  placeholder="How do we have permission? e.g. written agreement, 12 Aug"
                  value={account.permissionNote}
                  maxLength={2000}
                  onChange={(event) => setFootage(index, { permissionNote: event.target.value })}
                />
              )}
              {account.handle.trim() && account.clipsAllowed && !account.permissionNote.trim() && (
                // Said here rather than at the last screen: the playbook's hard limit is never using
                // a clip without a recorded permission, so an account with no note is the state
                // that limit exists to prevent.
                <p className="mt-2 text-xs text-destructive">
                  Say how we have permission, or their clips will not be saved.
                </p>
              )}
              {account.handle.trim() && !account.readForIdeas && !account.clipsAllowed && (
                <p className="mt-2 text-xs text-destructive">
                  Tick at least one, or remove the account.
                </p>
              )}
            </div>
          ))}
        </div>

        {/* ENG-597 — the handle is checked BEFORE it joins the list, so pressing Next means every
            account on it was readable at the moment it was added. The old control added a blank row
            and asked the client to type into it, which is why a typo could survive setup and only
            fail inside a morning run weeks later — where a dead handle is tolerated by design so it
            cannot cost the morning its other accounts. */}
        {!atCap && (
          <div className="mt-3 grid gap-2">
            {/* ENG-598 — chosen BEFORE the handle, because it changes what the handle means. The
                same spelling is a different account on each platform, so this is not a formatting
                preference; it decides which account gets checked and later read. */}
            <div className="flex gap-1.5" role="radiogroup" aria-label="Platform">
              {(['instagram', 'tiktok'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={pendingPlatformTyped === option}
                  disabled={checking}
                  onClick={() => {
                    setPendingPlatform(option)
                    if (refusal) setRefusal(null)
                  }}
                  className={cn(
                    'rounded-md border px-3 py-1.5 text-xs font-medium transition-colors',
                    pendingPlatformTyped === option
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-card hover:bg-muted/50',
                    checking && 'cursor-not-allowed opacity-60',
                  )}
                >
                  {option === 'instagram' ? 'Instagram' : 'TikTok'}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <Input
                aria-label="Handle to check"
                placeholder="@handle"
                value={pendingHandle}
                maxLength={200}
                disabled={checking}
                onChange={(event) => {
                  setPendingHandle(event.target.value)
                  if (refusal) setRefusal(null)
                }}
                onKeyDown={(event) => {
                  // Enter inside a wizard step would otherwise submit the step and skip the check.
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    void checkAndAdd()
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                disabled={checking || !pendingHandle.trim()}
                onClick={() => void checkAndAdd()}
              >
                {checking ? (
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
                )}
                {checking ? 'Checking…' : 'Check and add'}
              </Button>
            </div>
            {checking && (
              <p className="text-xs text-muted-foreground" role="status">
                Looking up {pendingHandle.trim()} on{' '}
                {pendingPlatformTyped === 'instagram' ? 'Instagram' : 'TikTok'}…
              </p>
            )}
            {refusal && !checking && (
              <p className="text-xs text-destructive" role="alert">
                {refusal}
              </p>
            )}
          </div>
        )}
      </div>
      {/* ENG-596 — said BEFORE the save fails, not as a 400 afterwards. The only cap that existed
          was `.max(20)` on the route, so a 21st row rejected the WHOLE save with nothing on screen
          naming the cause, and every other answer on the form went with it. */}
      {atCap && (
        <p className="text-xs text-muted-foreground">
          {storable.length > WATCHED_ACCOUNTS_MAX
            ? `You have ${storable.length} accounts, from before this limit existed. `
              + 'They are all still here — you just cannot add more.'
            : `That is ${WATCHED_ACCOUNTS_MAX} accounts, the most you can add. Remove one to add another.`}
        </p>
      )}

      {/* ⚠ ENG-596 — the STORAGE cap and the READING cap are different numbers, and the client had
          no way to know. `WATCHED_ACCOUNTS_READ_PER_MORNING` equals the cap (16 each since 6 Oct 2026), so this only fires for an over-long legacy list, and the
          morning reads the first five of them, in stored order, every day. Ticking a sixth looked
          like it did something and did nothing. Raising the read cap is ENG-599's call, since it is
          the unit that decides what a morning can afford to poll — this only stops the silence. */}
      {readForIdeasCount > WATCHED_ACCOUNTS_READ_PER_MORNING && (
        <p className="text-xs text-muted-foreground">
          {readForIdeasCount} accounts are ticked for ideas, and each morning I read{' '}
          {WATCHED_ACCOUNTS_READ_PER_MORNING} of them. Untick the ones that matter least, so the list says what
          actually happens.
        </p>
      )}
    </div>
  )
}

// ─── Step 6 — When ───────────────────────────────────────────────────────────────────────────────

export function StepWhen({ workspaceId, draft, patch, context }: StepProps) {
  const zones = TIMEZONE_CHOICES.includes(draft.timezone)
    ? TIMEZONE_CHOICES
    : [draft.timezone, ...TIMEZONE_CHOICES]

  const setSlot = (index: number, value: string) => {
    patch({ slotTimes: draft.slotTimes.map((slot, i) => (i === index ? value : slot)) })
  }

  return (
    <div className="grid gap-5">
      <div>
        <label htmlFor="routine-timezone" className="mb-1 block text-sm font-medium text-foreground">
          Your timezone
        </label>
        <select
          id="routine-timezone"
          value={draft.timezone}
          onChange={(event) => patch({ timezone: event.target.value })}
          className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="routine-morning" className="mb-1 block text-sm font-medium text-foreground">
            Morning card lands at
          </label>
          <Input
            id="routine-morning"
            type="time"
            value={draft.morningTime}
            onChange={(event) => patch({ morningTime: event.target.value })}
          />
        </div>
        <div>
          <label htmlFor="routine-deadline" className="mb-1 block text-sm font-medium text-foreground">
            Answer by
          </label>
          <Input
            id="routine-deadline"
            type="time"
            value={draft.deadlineTime}
            onChange={(event) => patch({ deadlineTime: event.target.value })}
          />
        </div>
      </div>

      <div>
        <p className="mb-1 text-sm font-medium text-foreground">Posting times</p>
        <p className="mb-3 text-xs text-muted-foreground">
          One slot per piece, up to {MAX_PIECES_PER_DAY}. Choosing more pieces on the Formats step spreads new
          times between your first and last; change any of them here.
        </p>
        <div className="grid gap-2">
          {draft.slotTimes.map((slot, index) => (
            <div key={index} className="flex gap-2">
              <Input
                aria-label={`Posting time ${index + 1}`}
                type="time"
                value={slot}
                onChange={(event) => setSlot(index, event.target.value)}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove posting time ${index + 1}`}
                // The last slot cannot be removed: a routine with no posting time has nothing to
                // schedule against, and the store refuses an empty list anyway.
                disabled={draft.slotTimes.length <= 1}
                onClick={() => patch({ slotTimes: draft.slotTimes.filter((_, i) => i !== index) })}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>
        {draft.slotTimes.length < MAX_PIECES_PER_DAY && (
          <Button
            type="button"
            variant="outline"
            className="mt-3"
            onClick={() => patch({ slotTimes: [...draft.slotTimes, '21:00'] })}
          >
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
            Add a posting time
          </Button>
        )}
      </div>

      {/*
        ENG-1007 — a CHOICE now, not only a statement (D5 made silence mean yes for everyone). What
        silence does is the one behaviour a client cannot discover by using the product —
        discovering it means it has already published something — so both answers say exactly what
        happens, on the screen where the deadline is set. Shaped like Square's "When should checks
        automatically settle?" and Sweatpals' "When a spot opens" (Mobbin): a question, then one
        card per answer with its consequence underneath.
      */}
      <fieldset className="rounded-lg border border-border bg-muted/40 p-4">
        <legend className="float-left w-full text-sm font-medium text-foreground">
          If nobody approves by {draft.deadlineTime || 'the deadline'}
        </legend>
        <div className="clear-both grid gap-2 pt-3">
          {SILENCE_ACTION_CHOICES.map((choice) => {
            const selected = draft.deadlineSilenceAction === choice.value
            return (
              <label
                key={choice.value}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-md border bg-background p-3',
                  selected ? 'border-foreground' : 'border-border',
                )}
              >
                <input
                  type="radio"
                  name="deadline-silence-action"
                  className="mt-1"
                  value={choice.value}
                  checked={selected}
                  onChange={() => patch({ deadlineSilenceAction: choice.value })}
                />
                <span>
                  <span className="block text-sm font-medium text-foreground">{choice.label}</span>
                  <span className="mt-0.5 block text-sm leading-relaxed text-muted-foreground">
                    {choice.blurb}
                  </span>
                </span>
              </label>
            )
          })}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Either way, you can pause the routine any day you would rather nothing went out.
        </p>
      </fieldset>

      <KnownBlock label="Where it posts">
        {context.instagramConnected ? (
          <p>
            Instagram is connected
            {context.instagramUsername ? ` as ${context.instagramUsername}` : ''}.
          </p>
        ) : (
          <div className="grid gap-2">
            <p>
              Instagram is not connected, so nothing will post. The routine still runs and the
              finished pieces wait for you.
            </p>
            {/*
              The workspace id comes from the ROUTE, not from `context.routine` — on the first run
              there is no routine yet, which is exactly when this link is most likely to be needed.
            */}
            <a
              href={`/w/${workspaceId}/connectors`}
              className="text-sm font-medium text-primary underline underline-offset-2"
            >
              Connect Instagram
            </a>
          </div>
        )}
      </KnownBlock>
    </div>
  )
}
