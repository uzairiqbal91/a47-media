'use client'

/**
 * ENG-1271 (V7) — the review card of a style-matched video (ENG-1264), for its PLAN and then for the
 * finished video. One numbered row per page (Buffer's "Review Content" list), alternates picked from
 * a short list (Vimeo's "Choose a video"), and the decision at the foot with an "I've checked this"
 * tick: a person approves the plan before anything is made, and the video before it can post.
 *
 * The plan is read from `GET /api/content-feed/[id]/styled-plan` (it lives on the reel row, not the
 * piece) and changed through its POST; the finished video is approved through the review route.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, ExternalLink, Film, Image as ImageIcon, Loader2, Maximize2, Type } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ShowcaseStableVideo } from '@/components/dashboard/ShowcaseStableVideo'
import { AskCreatorPermission } from './AskCreatorPermission'
import { TallVideoPopup } from './TallVideoPopup'
import { reelContextLine } from '@/lib/clip-reel/reel-limits'
import { isNewsHandle } from '@/lib/content/official-account'

interface PlanClip { account: string; platform: string; postUrl: string; shows: string; sourceKind: 'official' | 'news' | 'fan'; startSeconds: number; endSeconds: number; previewUrl: string | null }
interface PlanAlternate { postUrl: string; account: string; platform: string; caption: string }
interface PlanPage {
  index: number
  role: 'cover' | 'inside' | 'end' | 'reel'
  kind: 'video' | 'photo' | 'text'
  headline: string
  body: string
  stat: string | null
  sources: Array<{ name: string; url: string; date: string | null }>
  clip: PlanClip | null
  moreClips: number
  useClipOfPage: number | null
  alternates: PlanAlternate[]
  clipNote: string | null
  photo?: { url: string; shows: string; source: string; sourceUrl: string } | null
  photoNote?: string | null
  swapNote: string | null
  /** ENG-1601 — what the research could not confirm or tie to the clip (never on the video or its caption). */
  reviewNotes?: string[]
  swapping: boolean
  flags: { sensitive: boolean; fanUpload: boolean; promo?: boolean; graphics?: boolean; offLimits?: string | null }
}
interface Plan {
  /** ENG-1303 — the only source is the company's own post the operator pasted (a person checks it). */
  ownPostSource?: boolean
  /** ENG-1297 — slides cut from one video (every slide a moment of it). */
  oneVideo?: boolean
  format: 'reel' | 'carousel'
  stage: string | null
  editable: boolean
  error: string | null
  subtitles: boolean
  dropped: Array<{ story: string; reason: string }>
  /** V11 — the link the operator asked to copy the look of. */
  reference?: { url: string; note: string | null; saved: boolean; savable: boolean; name: string | null } | null
  pages: PlanPage[]
}

interface MadePage { kind: 'video' | 'photo' | 'text'; url?: string; posterUrl?: string; seconds?: number; headline?: string; context?: { line: string; shown: boolean }; credits?: Array<{ name: string; platform: string; url?: string }>; flags?: { sensitive?: boolean; fan_upload?: boolean; promo?: boolean; graphics?: boolean; off_limits?: string | null } }
interface StyledContent { kind: 'styled_video'; format?: 'reel' | 'carousel'; plan_status?: string; plan_error?: string; text?: string; pages?: MadePage[]; warnings?: string[]; own_post_source?: boolean }

const OWN_POST_NOTE = 'Only source: the company\'s own post — check before posting'

const PLATFORM: Record<string, string> = { x: 'X', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube' }
const SOURCE_KIND: Record<PlanClip['sourceKind'], string> = { official: 'Official account', news: 'News outlet', fan: 'Fan upload' }
/**
 * ENG-1665 — a clip a person chose (pasted, or the morning's own pick) is classed "news" so it carries
 * no fan flag; it is only CALLED a news outlet when its handle is one (a private creator was labelled
 * "News outlet", staging 25 Oct). PURE.
 */
export function sourceKindLabel(clip: Pick<PlanClip, 'account' | 'sourceKind'>): string | null {
  return clip.sourceKind === 'news' && !isNewsHandle(clip.account) ? null : SOURCE_KIND[clip.sourceKind]
}

function roleLabel(page: { role: PlanPage['role'] }, n: number): string {
  if (page.role === 'cover') return 'Cover'
  if (page.role === 'end') return 'End card'
  if (page.role === 'reel') return 'Reel'
  return `Page ${n}`
}

function KindIcon({ kind }: { kind: PlanPage['kind'] }) {
  const Icon = kind === 'video' ? Film : kind === 'photo' ? ImageIcon : Type
  return <Icon className="h-5 w-5 text-muted-foreground" aria-hidden />
}

function Flags({ sensitive, fanUpload, promo, graphics, offLimits = null }: { sensitive: boolean; fanUpload: boolean; promo: boolean; graphics: boolean; offLimits?: string | null }) {
  if (!sensitive && !fanUpload && !promo && !graphics && !offLimits) return null
  return (
    <span className="flex flex-wrap gap-1">
      {sensitive && <span className="rounded bg-destructive/[0.08] px-1.5 py-0.5 type-micro text-destructive">Sensitive story</span>}
      {fanUpload && <span className="rounded bg-warning/[0.08] px-1.5 py-0.5 type-micro text-warning">Fan upload: check who made it</span>}
      {promo && <span className="rounded bg-warning/[0.08] px-1.5 py-0.5 type-micro text-warning">Company&apos;s own promo video: check before posting</span>}
      {graphics && <span className="rounded bg-warning/[0.08] px-1.5 py-0.5 type-micro text-warning">Clip shows its own graphics: check before posting</span>}
      {offLimits && <span className="rounded bg-warning/[0.08] px-1.5 py-0.5 type-micro text-warning">Touches an off-limits topic ({offLimits}): check before posting</span>}
    </span>
  )
}

function CheckedTick({ checked, onChange, flagged }: { checked: boolean; onChange: (v: boolean) => void; flagged: boolean }) {
  return (
    <label className="flex items-start gap-2 text-xs">
      <input type="checkbox" className="mt-0.5 h-4 w-4" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        I&apos;ve checked this
        {flagged && <span className="text-muted-foreground"> — including the flagged pages above</span>}
      </span>
    </label>
  )
}

export function StyledVideoReview({
  pieceId,
  reviewStatus,
  content,
  canReview,
  onApproved,
  onPlanChanged,
  onRequestReject,
}: {
  pieceId: string
  reviewStatus: string
  content: StyledContent
  canReview: boolean
  /** The finished video was approved. */
  onApproved: () => void
  /** The plan was decided, or its video made: the piece is read again (never reported "Approved"). */
  onPlanChanged: () => void
  onRequestReject?: (id: string) => void
}) {
  // ENG-1848 — while a change to the finished video is made, the video stays on the card (the previous
  // one until the new one is ready), so changes written meanwhile are kept. A picked clip is checked on the plan.
  const made = content.plan_status === 'made' || content.plan_status === 'remaking'
  return made
    ? <MadeVideo pieceId={pieceId} reviewStatus={reviewStatus} content={content} canReview={canReview} onApproved={onApproved} onChanged={onPlanChanged} onRequestReject={onRequestReject} />
    : <PlanCard pieceId={pieceId} content={content} canReview={canReview} onDecided={onPlanChanged} />
}

// ── The plan ────────────────────────────────────────────────────────────────────────────────────

function PlanCard({ pieceId, content, canReview, onDecided }: { pieceId: string; content: StyledContent; canReview: boolean; onDecided: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [checked, setChecked] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch(`/api/content-feed/${pieceId}/styled-plan`).catch(() => null)
    if (!res?.ok) { setLoadError((await res?.json().catch(() => null))?.error ?? 'The plan could not be loaded.'); return }
    setLoadError(null)
    setPlan(await res.json())
  }, [pieceId])

  useEffect(() => { void load() }, [load])
  // The video is made: the piece is read again, every few seconds until it says so too (ENG-1349:
  // the maker writes the reel before the piece, and the panel no longer polls a styled video), and
  // this card gives way to the finished video. The panel hands a fresh callback on every render.
  const made = plan?.stage === 'made'
  const onDecidedRef = useRef(onDecided)
  onDecidedRef.current = onDecided
  useEffect(() => {
    if (!made) return
    onDecidedRef.current()
    const timer = setInterval(() => onDecidedRef.current(), 5_000)
    return () => clearInterval(timer)
  }, [made])
  // While a picked clip is checked, or the video is being made, the card looks again every few seconds.
  const waiting = plan != null && !loadError && !plan.editable && plan.stage !== 'failed' && plan.stage !== 'made' && content.plan_status !== 'rejected'
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => { void load() }, 5_000)
    return () => clearInterval(timer)
  }, [waiting, load])

  async function send(body: Record<string, unknown>, done?: string): Promise<boolean> {
    setBusy(true)
    try {
      const res = await fetch(`/api/content-feed/${pieceId}/styled-plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(json.error ?? 'That did not work. Try again.')
        // The plan changed or was decided meanwhile: show it as it is now.
        if (res.status === 409) await load()
        return false
      }
      toast.success(done ?? json.message ?? 'Saved.')
      await load()
      return true
    } finally {
      setBusy(false)
    }
  }

  if (loadError) return <p className="mx-auto max-w-[620px] py-6 text-center text-sm text-destructive">{loadError}</p>
  if (!plan) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>

  const editable = plan.editable && canReview
  const flagged = Boolean(plan.ownPostSource) || plan.pages.some((p) => p.flags.sensitive || p.flags.fanUpload || p.flags.promo || p.flags.graphics || p.flags.offLimits)
  const stories = plan.pages.filter((p) => p.role === 'inside').length
  const status = plan.stage === 'failed'
    ? { text: 'Stopped', tone: 'bg-destructive/[0.08] text-destructive' }
    : plan.editable
      ? { text: 'Waiting for you', tone: 'bg-warning/[0.08] text-warning' }
      : plan.stage === 'making'
        ? { text: 'Being made', tone: 'bg-sky-100 text-sky-900' }
        : { text: 'Checking a clip', tone: 'bg-sky-100 text-sky-900' }

  return (
    <div className="mx-auto max-w-[620px] space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="type-label-sm">Plan · {plan.format === 'reel' ? 'Reel' : plan.oneVideo ? `Video carousel, ${plan.pages.length} slides from one video` : `Video carousel, ${stories} ${stories === 1 ? 'story' : 'stories'}`}</p>
          <p className="text-xs text-muted-foreground">Nothing is made or posted until you approve. Subtitles {plan.subtitles ? 'on where someone speaks' : 'off'}.</p>
          {plan.ownPostSource && <span className="mt-1 inline-block rounded bg-warning/[0.08] px-1.5 py-0.5 type-micro text-warning">{OWN_POST_NOTE}</span>}
          {plan.reference && (
            <p className="text-xs text-muted-foreground">
              {plan.reference.note ?? <>In the look of <a href={plan.reference.url} target="_blank" rel="noreferrer" className="underline">your reference</a>.</>}
            </p>
          )}
        </div>
        <span className={cn('shrink-0 rounded-full px-2 py-0.5 type-micro', status.tone)}>{status.text}</span>
      </div>

      {plan.stage === 'failed' && plan.error && (
        <p className="rounded-xl border border-destructive/30 bg-destructive/[0.08] p-3 text-xs text-destructive">{plan.error}</p>
      )}
      {!plan.editable && plan.stage !== 'failed' && (
        <p className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-950">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {content.plan_status === 'remaking'
            ? 'Making your change. The updated video shows here in a minute or two.'
            : plan.stage === 'making'
              ? 'Approved. The video is being made; it shows here for a last look in a few minutes.'
              : 'Checking the clip you picked. It shows here again in a minute or two.'}
        </p>
      )}

      <ol className="divide-y rounded-xl border">
        {plan.pages.map((page) => (
          <PlanRow key={`${page.index}-${page.headline}`} page={page} pages={plan.pages} editable={editable && !busy} ownPostSource={Boolean(plan.ownPostSource)} storyCount={stories} send={send} />
        ))}
      </ol>

      {plan.dropped.length > 0 && (
        <div className="rounded-xl border bg-muted/40 p-3 text-xs">
          <p className="font-semibold">Left out</p>
          <ul className="mt-1 space-y-1 text-muted-foreground">
            {plan.dropped.map((d) => <li key={d.story}><span className="text-foreground">{d.story}</span>: {d.reason}</li>)}
          </ul>
        </div>
      )}

      {editable && (
        <div className="space-y-2 rounded-xl border p-3">
          <CheckedTick checked={checked} onChange={setChecked} flagged={flagged} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!checked || busy} onClick={async () => { if (await send({ action: 'approve', checked: true })) onDecided() }}>
              Approve plan and make the video
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={async () => { if (await send({ action: 'reject' })) onDecided() }}>
              Turn down
            </Button>
          </div>
          <p className="type-micro text-muted-foreground">Approving makes the video (a few minutes). You check it again before it can post. Turning it down gives the charge back.</p>
        </div>
      )}
    </div>
  )
}

function PlanRow({ page, pages, editable, ownPostSource, storyCount, send }: {
  page: PlanPage
  pages: PlanPage[]
  editable: boolean
  ownPostSource: boolean
  storyCount: number
  send: (body: Record<string, unknown>, done?: string) => Promise<boolean>
}) {
  const [editing, setEditing] = useState(false)
  const [swapOpen, setSwapOpen] = useState(false)
  const [bigOpen, setBigOpen] = useState(false)
  const [headline, setHeadline] = useState(page.headline)
  const [body, setBody] = useState(page.body)
  const insideNumber = pages.slice(0, page.index + 1).filter((p) => p.role === 'inside').length
  const borrowed = page.useClipOfPage ? pages[page.useClipOfPage - 1]?.clip ?? null : null
  const clip = page.clip ?? borrowed
  const canSwap = editable && page.role !== 'end' && !page.useClipOfPage && page.alternates.length > 0
  const canRemove = editable && page.role === 'inside' && storyCount > 1

  return (
    <li className="flex gap-3 p-3">
      <div className="relative h-[120px] w-[96px] shrink-0 overflow-hidden rounded-lg border bg-muted">
        {clip?.previewUrl
          // ENG-2039 — the box is a still of the outlet's clip; a click opens it big, whole and with sound.
          ? (
            <Button type="button" variant="ghost" className="group h-full w-full rounded-none p-0 hover:bg-transparent focus-visible:ring-inset focus-visible:ring-offset-0" onClick={() => setBigOpen(true)} aria-label={`Watch the original clip from ${clip.account} big`}>
              <video src={`${clip.previewUrl}#t=${clip.startSeconds},${clip.endSeconds}`} className="pointer-events-none h-full w-full object-cover" muted playsInline preload="metadata" tabIndex={-1} aria-hidden />
              <span className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white transition-colors group-hover:bg-black/80"><Maximize2 className="h-3.5 w-3.5" aria-hidden /></span>
              <span className="absolute inset-x-0 bottom-0 bg-black/65 px-1 py-0.5 text-center type-micro text-white" data-testid="plan-original-clip-tag">Original clip</span>
            </Button>
          )
          : page.photo && page.kind !== 'video'
            // eslint-disable-next-line @next/next/no-img-element -- a news photo from its publisher, shown as found
            ? <img src={page.photo.url} alt={page.photo.shows || 'The photo for this page'} className="h-full w-full object-cover" referrerPolicy="no-referrer" />
            : <div className="flex h-full items-center justify-center"><KindIcon kind={page.kind} /></div>}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="type-micro uppercase text-muted-foreground">
          {roleLabel(page, insideNumber)} · {page.kind === 'video' ? 'clip' : page.kind}
        </p>
        {editing ? (
          <div className="space-y-1.5">
            <input className="w-full rounded border px-2 py-1 type-label-sm" value={headline} maxLength={140} onChange={(e) => setHeadline(e.target.value)} aria-label="Headline" />
            <textarea className="w-full rounded border px-2 py-1 text-xs" rows={3} value={body} maxLength={320} onChange={(e) => setBody(e.target.value)} aria-label="Text" />
            <div className="flex gap-1.5">
              <Button size="sm" className="h-7 type-micro" onClick={async () => { if (await send({ action: 'edit_page', index: page.index, headline, body }, 'Saved.')) setEditing(false) }}>Save</Button>
              <Button size="sm" variant="ghost" className="h-7 type-micro" onClick={() => { setHeadline(page.headline); setBody(page.body); setEditing(false) }}>Cancel</Button>
            </div>
          </div>
        ) : (
          <>
            <p className="type-label-sm">{page.headline || <span className="text-muted-foreground">No headline</span>}</p>
            {page.body && <p className="text-xs text-muted-foreground">{page.body}</p>}
            {/* ENG-1625 — what of the body goes on a reel (where the style's headline space has room). */}
            {page.role === 'reel' && reelContextLine(page.body) && <p className="type-micro text-muted-foreground" data-testid="plan-context-line">Under the headline on the video, when the style has room: “{reelContextLine(page.body)}”</p>}
            {page.stat && <p className="font-mono type-micro text-muted-foreground">{page.stat}</p>}
          </>
        )}
        {page.sources.length > 0 && (
          <p className="type-micro text-muted-foreground">
            Sources: {page.sources.map((s, i) => (
              <span key={s.url}>{i > 0 && ', '}<a href={s.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">{s.name}</a></span>
            ))}
          </p>
        )}
        {page.clip && (
          <p className="type-micro">
            Video: <a href={page.clip.postUrl} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">{page.clip.account}</a> on {PLATFORM[page.clip.platform] ?? page.clip.platform}
            <span className="text-muted-foreground">{[sourceKindLabel(page.clip), page.moreClips > 0 ? `+${page.moreClips} more clip${page.moreClips === 1 ? '' : 's'}` : null].filter(Boolean).map((part) => ` · ${part}`).join('')}</span>
            {page.clip.shows && <span className="block text-muted-foreground">Shows: {page.clip.shows}</span>}
          </p>
        )}
        {/* ENG-1624 — the team asks the clip's creator before it posts (nothing is sent for them). */}
        {/* Not for an official account's own post, nor when the plan's only source is the company's own post. */}
        {page.clip && editable && !ownPostSource && page.clip.sourceKind !== 'official' && (
          <AskCreatorPermission
            key={`${page.clip.account}|${page.clip.postUrl}`}
            handle={page.clip.account}
            platform={page.clip.platform}
            postUrl={page.clip.postUrl}
            note={page.moreClips > 0 ? `This page also uses ${page.moreClips} more clip${page.moreClips === 1 ? '' : 's'}: ask ${page.moreClips === 1 ? 'that creator' : 'those creators'} too.` : null}
          />
        )}
        {page.useClipOfPage && <p className="type-micro text-muted-foreground">Shows the clip of page {page.useClipOfPage}.</p>}
        <Flags sensitive={page.flags.sensitive} fanUpload={page.flags.fanUpload} promo={Boolean(page.flags.promo)} graphics={Boolean(page.flags.graphics)} offLimits={page.flags.offLimits ?? null} />
        {page.clipNote && <p className="flex gap-1 type-micro text-warning"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{page.clipNote}</p>}
        {page.photo && (
          <p className="type-micro">
            Photo: <a href={page.photo.sourceUrl} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">{page.photo.source}</a>
            {page.photo.shows && <span className="block text-muted-foreground">Shows: {page.photo.shows}</span>}
          </p>
        )}
        {page.photoNote && <p className="flex gap-1 type-micro text-warning"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{page.photoNote}</p>}
        {page.swapNote && <p className="flex gap-1 type-micro text-warning"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{page.swapNote}</p>}
        {(page.reviewNotes ?? []).map((note) => (
          <p key={note} className="flex gap-1 type-micro text-warning"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /><span><span className="font-medium">Check before approving (not posted):</span> {note}</span></p>
        ))}
        {page.swapping && <p className="flex items-center gap-1 type-micro text-sky-900"><Loader2 className="h-3 w-3 animate-spin" />Checking the clip you picked…</p>}

        {editable && !editing && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {page.role !== 'end' || page.headline ? <Button size="sm" variant="outline" className="h-7 type-micro" onClick={() => setEditing(true)}>Edit words</Button> : null}
            {canSwap && <Button size="sm" variant="outline" className="h-7 type-micro" onClick={() => setSwapOpen((v) => !v)}>{swapOpen ? 'Close' : `Swap clip (${page.alternates.length})`}</Button>}
            {canRemove && <Button size="sm" variant="ghost" className="h-7 type-micro text-destructive" onClick={() => void send({ action: 'remove_page', index: page.index }, 'Page removed.')}>Remove page</Button>}
          </div>
        )}
        {swapOpen && canSwap && (
          <ul className="mt-1 divide-y rounded-lg border">
            {page.alternates.map((alt) => (
              <li key={alt.postUrl} className="flex items-center gap-2 p-2 type-micro">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{alt.account || 'Unknown account'} · {PLATFORM[alt.platform] ?? alt.platform}</p>
                  {alt.caption && <p className="truncate text-muted-foreground">{alt.caption}</p>}
                </div>
                <a href={alt.postUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-muted-foreground underline underline-offset-2">Watch <ExternalLink className="h-3 w-3" /></a>
                <Button size="sm" className="h-7 type-micro" aria-label={`Use the clip from ${alt.account || 'this account'}`} onClick={async () => { if (await send({ action: 'swap_clip', index: page.index, postUrl: alt.postUrl })) setSwapOpen(false) }}>Use this clip</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {clip?.previewUrl && (
        <TallVideoPopup
          open={bigOpen}
          onOpenChange={setBigOpen}
          src={clip.previewUrl}
          startSeconds={clip.startSeconds}
          endSeconds={clip.endSeconds}
          title={`Original clip from ${clip.account}`}
          note="Your headline goes on after you approve. This is the part the plan uses."
        />
      )}
    </li>
  )
}

// ── The finished video ──────────────────────────────────────────────────────────────────────────

/** ENG-1848 — a page's words as written in the card; absent = not touched (the page's own words show). */
type PageDraft = { headline: string; body: string }

/** `page 1, page 3 and subtitles`. PURE. */
export function changeList(parts: readonly string[]): string {
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/** A page's words differ from what it says now. PURE. */
function draftChanges(draft: PageDraft | undefined, page: Pick<PlanPage, 'headline' | 'body'>): boolean {
  return Boolean(draft) && (draft!.headline.trim() !== page.headline.trim() || draft!.body.trim() !== page.body.trim())
}

/**
 * A finished page's tools. Its words are a draft (ENG-1848): every page's changes go together in one
 * remake from the card's single button. A clip swap is its own change (the clip is watched first).
 */
function MadePageTools({ page, draft, onDraft, editing, onEditing, canSwap, busy, swap }: {
  page: PlanPage
  draft: PageDraft | undefined
  onDraft: (draft: PageDraft | undefined) => void
  editing: boolean
  onEditing: (open: boolean) => void
  canSwap: boolean
  busy: boolean
  swap: (postUrl: string) => Promise<boolean>
}) {
  const [swapOpen, setSwapOpen] = useState(false)
  // A finished photo page stays a photo page (its video charge was given back when it was made).
  const swappable = page.kind === 'video' && page.role !== 'end' && !page.useClipOfPage && page.alternates.length > 0
  const changed = draftChanges(draft, page)
  const words = draft ?? { headline: page.headline, body: page.body }
  const n = page.index + 1
  return (
    <div className="space-y-1 pt-1">
      {editing ? (
        <div className="space-y-1.5">
          <input className="w-full rounded border px-2 py-1 text-xs font-semibold" value={words.headline} maxLength={140} onChange={(e) => onDraft({ ...words, headline: e.target.value })} aria-label={`Headline of page ${n}`} />
          <textarea className="w-full rounded border px-2 py-1 type-micro" rows={3} value={words.body} maxLength={320} onChange={(e) => onDraft({ ...words, body: e.target.value })} aria-label={`Text of page ${n}`} />
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="outline" className="h-7 type-micro" onClick={() => onEditing(false)}>Done</Button>
            {changed && <Button size="sm" variant="ghost" className="h-7 type-micro" onClick={() => { onDraft(undefined); onEditing(false) }}>Undo</Button>}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" className="h-7 type-micro" disabled={busy} onClick={() => onEditing(true)}>Edit words</Button>
          {changed && <span className="type-micro text-warning" data-testid={`page-${n}-changed`}>Changed, not made yet</span>}
          {swappable && <Button size="sm" variant="outline" className="h-7 type-micro" disabled={busy || !canSwap} onClick={() => setSwapOpen((v) => !v)}>{swapOpen ? 'Close' : `Swap clip (${page.alternates.length})`}</Button>}
        </div>
      )}
      {swapOpen && swappable && canSwap && (
        <ul className="divide-y rounded-lg border">
          {page.alternates.map((alt) => (
            <li key={alt.postUrl} className="flex items-center gap-2 p-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{alt.account || 'Unknown account'} · {PLATFORM[alt.platform] ?? alt.platform}</p>
                {alt.caption && <p className="truncate text-muted-foreground">{alt.caption}</p>}
              </div>
              <a href={alt.postUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-muted-foreground underline underline-offset-2">Watch <ExternalLink className="h-3 w-3" /></a>
              <Button size="sm" className="h-7 type-micro" disabled={busy} aria-label={`Use the clip from ${alt.account || 'this account'}`} onClick={async () => { if (await swap(alt.postUrl)) setSwapOpen(false) }}>Use this clip</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function MadeVideo({ pieceId, reviewStatus, content, canReview, onApproved, onChanged, onRequestReject }: {
  pieceId: string
  reviewStatus: string
  content: StyledContent
  canReview: boolean
  onApproved: () => void
  /** A change was started or finished: the piece is read again. */
  onChanged: () => void
  onRequestReject?: (id: string) => void
}) {
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  // The plan, and the piece status it was read under (ENG-1848: only a plan read once the video is made
  // again says which changes were made; one read during the remake already carries them).
  const [plan, setPlan] = useState<(Plan & { readWhile?: string }) | null>(null)
  const [drafts, setDrafts] = useState<Record<number, PageDraft>>({})
  const [subtitlesOff, setSubtitlesOff] = useState(false)
  const [editing, setEditing] = useState<Set<number>>(() => new Set())
  const [bigPage, setBigPage] = useState<number | null>(null)
  const pages = content.pages ?? []
  const changing = content.plan_status === 'remaking'
  // ENG-1848 review — "I've checked this" is for the video on screen: a remake starting, or a new video
  // arriving, takes the tick away (the card no longer swaps to the plan card, which used to reset it).
  const videoKey = `${content.plan_status ?? ''}|${pages.map((page) => page.url ?? page.posterUrl ?? '').join('|')}`
  useEffect(() => { setChecked(false) }, [videoKey])
  // ENG-1848 review — what was sent with the change being made, and each page's words before it: a page
  // the remake changed is done even when the style shortened the words; one put back is kept to fix.
  const sentRef = useRef<{ drafts: Record<number, PageDraft>; before: Record<number, { headline: string; body: string }> } | null>(null)
  const flagged = Boolean(content.own_post_source) || pages.some((p) => p.flags?.sensitive || p.flags?.fan_upload || p.flags?.promo || p.flags?.graphics || p.flags?.off_limits)
  const awaiting = reviewStatus === 'pending_review' && !changing
  // A video waiting for review, or approved but not yet posted, can still change (and is checked again).
  const changeable = canReview && (reviewStatus === 'pending_review' || reviewStatus === 'approved')

  const status = useRef(content.plan_status)
  status.current = content.plan_status
  /** `as`: the status to file the read under when the piece has not caught up yet (just after a change is sent). */
  const loadPlan = useCallback(async (as?: string): Promise<(Plan & { readWhile?: string }) | null> => {
    const readWhile = as ?? status.current
    const data = await fetch(`/api/content-feed/${pieceId}/styled-plan`)
      .then((res) => (res.ok ? res.json() as Promise<Plan> : null))
      .catch(() => null)
    const read = data ? { ...data, readWhile } : null
    if (read) setPlan(read)
    return read
  }, [pieceId])

  useEffect(() => {
    // Read whenever the person can review: a posted video can no longer change, but its look can be saved.
    if (!canReview) return
    void loadPlan()
  }, [loadPlan, canReview, reviewStatus, content.plan_status])

  // ENG-1848 — while the change is made, look every few seconds; once the row is the finished video
  // again, the piece is read again (until it says so too) and the card shows the new video.
  const onChangedRef = useRef(onChanged)
  onChangedRef.current = onChanged
  // (For anyone who sees the card, as the plan card looked while a change was made.)
  useEffect(() => {
    if (!changing) return
    const timer = setInterval(() => {
      void loadPlan().then((read) => { if (read && (read.stage === 'made' || read.stage === 'failed')) onChangedRef.current() })
    }, 5_000)
    return () => clearInterval(timer)
  }, [changing, loadPlan])

  // A change that was made is done: its drafts go. One that failed was put back, so its drafts differ
  // from the words again and come back to fix. Changes written during the remake stay.
  useEffect(() => {
    if (!plan || plan.readWhile !== 'made' || content.plan_status !== 'made') return
    const sent = sentRef.current
    sentRef.current = null
    setDrafts((now) => {
      const kept = Object.fromEntries(Object.entries(now).filter(([i, draft]) => {
        const page = plan.pages[Number(i)]
        if (!page) return false
        const before = sent?.drafts[Number(i)] === draft ? sent.before[Number(i)] : undefined
        // Sent and untouched since: kept only if the page still has the words it had (the change was put back).
        if (before) return (page.headline ?? '') === before.headline && (page.body ?? '') === before.body
        return draftChanges(draft, page)
      }))
      return Object.keys(kept).length === Object.keys(now).length ? now : kept
    })
    if (!plan.subtitles) setSubtitlesOff(false)
  }, [plan, content.plan_status])

  const planPages = plan?.pages ?? []
  const changedPages = planPages.filter((page) => draftChanges(drafts[page.index], page)).map((page) => page.index)
  const hasSubtitledVideo = Boolean(plan?.subtitles) && pages.some((p) => p.kind === 'video')
  const subtitlesChanged = subtitlesOff && hasSubtitledVideo
  const parts = [...changedPages.map((i) => `page ${i + 1}`), ...(subtitlesChanged ? ['subtitles'] : [])]
  const waiting = parts.length

  async function post(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true)
    try {
      const res = await fetch(`/api/content-feed/${pieceId}/styled-plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(json.error ?? 'That change could not be started.'); return false }
      toast.success(json.message ?? 'Making your change.')
      // The plan now carries the change being made: what was sent no longer counts as waiting. Filed as
      // read during the change, so its drafts are kept until the change is made (or put back, to fix).
      await loadPlan('remaking')
      onChanged()
      return true
    } finally {
      setBusy(false)
    }
  }

  async function makeAgain() {
    const before = Object.fromEntries(changedPages.map((index) => {
      const page = planPages.find((p) => p.index === index)
      return [index, { headline: page?.headline ?? '', body: page?.body ?? '' }]
    }))
    const sending = drafts
    const sent = await post({
      action: 'made_changes',
      pages: changedPages.map((index) => ({ index, headline: drafts[index].headline, body: drafts[index].body })),
      ...(subtitlesChanged ? { removeSubtitles: true } : {}),
    })
    if (sent) {
      sentRef.current = { drafts: sending, before }
      setEditing(new Set())
    }
  }

  function discard() {
    setDrafts({})
    setSubtitlesOff(false)
    setEditing(new Set())
  }

  // V11 — keep the look this video copied from the operator's reference link (nothing is made again).
  async function saveLook() {
    setBusy(true)
    try {
      const res = await fetch(`/api/content-feed/${pieceId}/styled-plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save_look' }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(json.error ?? 'The look could not be saved.'); return }
      toast.success(json.message ?? 'Saved to your video styles.')
      setPlan((p) => (p?.reference ? { ...p, reference: { ...p.reference, saved: true, savable: false } } : p))
    } finally {
      setBusy(false)
    }
  }

  async function approve() {
    setBusy(true)
    try {
      const res = await fetch(`/api/content-feed/${pieceId}/review`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'approve', checked: true }) })
      if (!res.ok) { toast.error((await res.json().catch(() => ({}))).error ?? 'Could not approve this video.'); return }
      toast.success('Approved. It can post to Instagram now.')
      onApproved()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-[620px] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="type-label-sm">{content.format === 'reel' ? 'Reel' : `Video carousel · ${pages.length} pages`} <span className="font-normal text-muted-foreground">· posts to Instagram only</span></p>
        {content.own_post_source && <span className="rounded bg-warning/[0.08] px-1.5 py-0.5 type-micro text-warning">{OWN_POST_NOTE}</span>}
        <div className="flex flex-wrap items-center gap-2">
          {plan?.reference?.savable && (
            <Button size="sm" variant="outline" className="h-7 type-micro" disabled={busy} onClick={() => void saveLook()}>Save this look</Button>
          )}
          {plan?.reference?.saved && <span className="type-micro text-muted-foreground">Look saved to your video styles</span>}
          {changeable && hasSubtitledVideo && (
            <Button size="sm" variant="outline" className="h-7 type-micro" aria-pressed={subtitlesOff} disabled={busy} onClick={() => setSubtitlesOff((v) => !v)}>
              {subtitlesOff ? 'Keep subtitles' : 'Remove subtitles'}
            </Button>
          )}
        </div>
      </div>
      {changing && (
        <p className="flex items-center gap-2 rounded-xl border border-border bg-muted p-3 text-xs text-foreground" data-testid="made-changing">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Making your change. The video below is the previous one until the new one is ready (a minute or two).
        </p>
      )}
      <div className={cn('grid gap-2', content.format === 'reel' ? 'grid-cols-1 justify-items-center' : 'grid-cols-2 sm:grid-cols-3')}>
        {pages.map((page, i) => (
          <figure key={i} className={cn('space-y-1', content.format === 'reel' && 'w-[280px]')}>
            <div className={cn('relative overflow-hidden rounded-lg border bg-black', content.format === 'reel' ? 'aspect-[9/16]' : 'aspect-[4/5]')}>
              {/* ENG-2039 — open the made video big, to read the words on it. */}
              {page.kind === 'video' && page.url && (
                <Button type="button" variant="ghost" size="icon" onClick={(e) => { e.currentTarget.parentElement?.querySelector('video')?.pause(); setBigPage(i) }} aria-label={content.format === 'reel' ? 'Watch your reel big' : `Watch slide ${i + 1} big`}
                  className="absolute right-1.5 top-1.5 z-10 h-8 w-8 rounded-full bg-black/60 text-white hover:bg-black/80 hover:text-white">
                  <Maximize2 aria-hidden />
                </Button>
              )}
              {page.kind === 'video' && page.url
                ? <ShowcaseStableVideo src={page.url} poster={page.posterUrl} className="h-full w-full object-contain" playsInline />
                // eslint-disable-next-line @next/next/no-img-element
                : page.url ? <img src={page.url} alt={page.headline ?? `Page ${i + 1}`} className="h-full w-full object-cover" /> : null}
            </div>
            <figcaption className="space-y-0.5 type-micro">
              <span className="font-semibold">{i + 1}.</span> {page.headline}
              {page.seconds ? <span className="text-muted-foreground"> · {Math.round(page.seconds)} s</span> : null}
              {/* ENG-1633 — whether the line under the headline went on, not only where it would go. */}
              {page.context && (
                <span className="block text-muted-foreground" data-testid="made-context-line">
                  {page.context.shown ? `Under the headline: “${page.context.line}”` : 'The line under the headline is not on the video: this style had no room for it here.'}
                </span>
              )}
              {(page.credits ?? []).map((c) => <span key={`${c.name}-${c.platform}`} className="block text-muted-foreground">Video: {c.name} on {PLATFORM[c.platform] ?? c.platform}</span>)}
              <Flags sensitive={Boolean(page.flags?.sensitive)} fanUpload={Boolean(page.flags?.fan_upload)} promo={Boolean(page.flags?.promo)} graphics={Boolean(page.flags?.graphics)} offLimits={page.flags?.off_limits ?? null} />
              {changeable && planPages[i] && (
                <MadePageTools
                  page={planPages[i]}
                  draft={drafts[i]}
                  onDraft={(draft) => setDrafts((now) => {
                    const next = { ...now }
                    if (draft) next[i] = draft
                    else delete next[i]
                    return next
                  })}
                  editing={editing.has(i)}
                  onEditing={(open) => setEditing((now) => {
                    const next = new Set(now)
                    if (open) next.add(i)
                    else next.delete(i)
                    return next
                  })}
                  // A swap is its own change: not while one is being made, nor with other changes waiting.
                  canSwap={!changing && waiting === 0}
                  busy={busy}
                  swap={(postUrl) => post({ action: 'swap_made_clip', index: i, postUrl })}
                />
              )}
            </figcaption>
          </figure>
        ))}
      </div>
      {bigPage != null && pages[bigPage]?.url && (
        <TallVideoPopup
          open
          onOpenChange={(open) => { if (!open) setBigPage(null) }}
          src={pages[bigPage].url!}
          poster={pages[bigPage].posterUrl}
          title={content.format === 'reel' ? 'Your reel' : `Slide ${bigPage + 1} of your carousel`}
          note="The made video, shown whole so you can read the words on it."
        />
      )}
      {changeable && waiting > 0 && (
        <div className="space-y-2 rounded-xl border p-3" data-testid="made-changes-bar">
          <p className="text-xs" data-testid="made-changes-summary" aria-live="polite">
            {`${waiting} ${waiting === 1 ? 'change' : 'changes'}: ${changeList(parts)}.`}
          </p>
          {changing && (
            <p className="type-micro text-muted-foreground" data-testid="made-changes-wait">
              The video is still being made. You can write your next changes now and make them once it is ready.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy || changing || waiting === 0} onClick={() => void makeAgain()}>
              {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
              Make the video again
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={discard}>Cancel</Button>
          </div>
          <p className="type-micro text-muted-foreground">Only the pages you changed are made again. You check the video again before it can post.</p>
        </div>
      )}
      {content.text && (
        <div className="rounded-xl border p-3">
          <p className="mb-1 type-micro uppercase text-muted-foreground">Caption</p>
          <p className="whitespace-pre-wrap text-xs">{content.text}</p>
        </div>
      )}
      {(content.warnings ?? []).length > 0 && (
        <ul className="rounded-xl border border-warning/30 bg-warning/[0.08] p-3 text-xs text-warning">
          {(content.warnings ?? []).map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      {awaiting && canReview && (
        <div className="space-y-2 rounded-xl border p-3">
          <CheckedTick checked={checked} onChange={setChecked} flagged={flagged} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!checked || busy || waiting > 0} onClick={() => void approve()}>Approve video</Button>
            {onRequestReject && <Button size="sm" variant="outline" disabled={busy} onClick={() => onRequestReject(pieceId)}>Reject</Button>}
          </div>
          {waiting > 0 && <p className="type-micro text-muted-foreground">Make your changes, or cancel them, before approving.</p>}
        </div>
      )}
    </div>
  )
}
