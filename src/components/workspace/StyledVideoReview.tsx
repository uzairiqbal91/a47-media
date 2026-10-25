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
import { AlertTriangle, ExternalLink, Film, Image as ImageIcon, Loader2, Type } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ShowcaseStableVideo } from '@/components/dashboard/ShowcaseStableVideo'
import { AskCreatorPermission } from './AskCreatorPermission'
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
      {sensitive && <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-900">Sensitive story</span>}
      {fanUpload && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">Fan upload: check who made it</span>}
      {promo && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">Company&apos;s own promo video: check before posting</span>}
      {graphics && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">Clip shows its own graphics: check before posting</span>}
      {offLimits && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">Touches an off-limits topic ({offLimits}): check before posting</span>}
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
  const made = content.plan_status === 'made'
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
    ? { text: 'Stopped', tone: 'bg-rose-100 text-rose-900' }
    : plan.editable
      ? { text: 'Waiting for you', tone: 'bg-amber-100 text-amber-900' }
      : plan.stage === 'making'
        ? { text: 'Being made', tone: 'bg-sky-100 text-sky-900' }
        : { text: 'Checking a clip', tone: 'bg-sky-100 text-sky-900' }

  return (
    <div className="mx-auto max-w-[620px] space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[13px] font-semibold">Plan · {plan.format === 'reel' ? 'Reel' : plan.oneVideo ? `Video carousel, ${plan.pages.length} slides from one video` : `Video carousel, ${stories} ${stories === 1 ? 'story' : 'stories'}`}</p>
          <p className="text-xs text-muted-foreground">Nothing is made or posted until you approve. Subtitles {plan.subtitles ? 'on where someone speaks' : 'off'}.</p>
          {plan.ownPostSource && <span className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">{OWN_POST_NOTE}</span>}
          {plan.reference && (
            <p className="text-xs text-muted-foreground">
              {plan.reference.note ?? <>In the look of <a href={plan.reference.url} target="_blank" rel="noreferrer" className="underline">your reference</a>.</>}
            </p>
          )}
        </div>
        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold', status.tone)}>{status.text}</span>
      </div>

      {plan.stage === 'failed' && plan.error && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-950">{plan.error}</p>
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
          <p className="text-[11px] text-muted-foreground">Approving makes the video (a few minutes). You check it again before it can post. Turning it down gives the charge back.</p>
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
          ? <video src={`${clip.previewUrl}#t=${clip.startSeconds},${clip.endSeconds}`} className="h-full w-full object-cover" controls muted playsInline preload="metadata" />
          : page.photo && page.kind !== 'video'
            // eslint-disable-next-line @next/next/no-img-element -- a news photo from its publisher, shown as found
            ? <img src={page.photo.url} alt={page.photo.shows || 'The photo for this page'} className="h-full w-full object-cover" referrerPolicy="no-referrer" />
            : <div className="flex h-full items-center justify-center"><KindIcon kind={page.kind} /></div>}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {roleLabel(page, insideNumber)} · {page.kind === 'video' ? 'clip' : page.kind}
        </p>
        {editing ? (
          <div className="space-y-1.5">
            <input className="w-full rounded border px-2 py-1 text-[13px] font-semibold" value={headline} maxLength={140} onChange={(e) => setHeadline(e.target.value)} aria-label="Headline" />
            <textarea className="w-full rounded border px-2 py-1 text-xs" rows={3} value={body} maxLength={320} onChange={(e) => setBody(e.target.value)} aria-label="Text" />
            <div className="flex gap-1.5">
              <Button size="sm" className="h-7 text-[11px]" onClick={async () => { if (await send({ action: 'edit_page', index: page.index, headline, body }, 'Saved.')) setEditing(false) }}>Save</Button>
              <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => { setHeadline(page.headline); setBody(page.body); setEditing(false) }}>Cancel</Button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-[13px] font-semibold leading-snug">{page.headline || <span className="text-muted-foreground">No headline</span>}</p>
            {page.body && <p className="text-xs text-muted-foreground">{page.body}</p>}
            {/* ENG-1625 — what of the body goes on a reel (where the style's headline space has room). */}
            {page.role === 'reel' && reelContextLine(page.body) && <p className="text-[11px] text-muted-foreground" data-testid="plan-context-line">Under the headline on the video, when the style has room: “{reelContextLine(page.body)}”</p>}
            {page.stat && <p className="font-mono text-[11px] text-muted-foreground">{page.stat}</p>}
          </>
        )}
        {page.sources.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            Sources: {page.sources.map((s, i) => (
              <span key={s.url}>{i > 0 && ', '}<a href={s.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">{s.name}</a></span>
            ))}
          </p>
        )}
        {page.clip && (
          <p className="text-[11px]">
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
        {page.useClipOfPage && <p className="text-[11px] text-muted-foreground">Shows the clip of page {page.useClipOfPage}.</p>}
        <Flags sensitive={page.flags.sensitive} fanUpload={page.flags.fanUpload} promo={Boolean(page.flags.promo)} graphics={Boolean(page.flags.graphics)} offLimits={page.flags.offLimits ?? null} />
        {page.clipNote && <p className="flex gap-1 text-[11px] text-amber-900"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{page.clipNote}</p>}
        {page.photo && (
          <p className="text-[11px]">
            Photo: <a href={page.photo.sourceUrl} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">{page.photo.source}</a>
            {page.photo.shows && <span className="block text-muted-foreground">Shows: {page.photo.shows}</span>}
          </p>
        )}
        {page.photoNote && <p className="flex gap-1 text-[11px] text-amber-900"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{page.photoNote}</p>}
        {page.swapNote && <p className="flex gap-1 text-[11px] text-amber-900"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{page.swapNote}</p>}
        {(page.reviewNotes ?? []).map((note) => (
          <p key={note} className="flex gap-1 text-[11px] text-amber-900"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /><span><span className="font-medium">Check before approving (not posted):</span> {note}</span></p>
        ))}
        {page.swapping && <p className="flex items-center gap-1 text-[11px] text-sky-900"><Loader2 className="h-3 w-3 animate-spin" />Checking the clip you picked…</p>}

        {editable && !editing && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {page.role !== 'end' || page.headline ? <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setEditing(true)}>Edit words</Button> : null}
            {canSwap && <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setSwapOpen((v) => !v)}>{swapOpen ? 'Close' : `Swap clip (${page.alternates.length})`}</Button>}
            {canRemove && <Button size="sm" variant="ghost" className="h-7 text-[11px] text-destructive" onClick={() => void send({ action: 'remove_page', index: page.index }, 'Page removed.')}>Remove page</Button>}
          </div>
        )}
        {swapOpen && canSwap && (
          <ul className="mt-1 divide-y rounded-lg border">
            {page.alternates.map((alt) => (
              <li key={alt.postUrl} className="flex items-center gap-2 p-2 text-[11px]">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{alt.account || 'Unknown account'} · {PLATFORM[alt.platform] ?? alt.platform}</p>
                  {alt.caption && <p className="truncate text-muted-foreground">{alt.caption}</p>}
                </div>
                <a href={alt.postUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-muted-foreground underline underline-offset-2">Watch <ExternalLink className="h-3 w-3" /></a>
                <Button size="sm" className="h-7 text-[11px]" aria-label={`Use the clip from ${alt.account || 'this account'}`} onClick={async () => { if (await send({ action: 'swap_clip', index: page.index, postUrl: alt.postUrl })) setSwapOpen(false) }}>Use this clip</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  )
}

// ── The finished video ──────────────────────────────────────────────────────────────────────────

/** A finished page's changes: its words, or one of its alternate clips. Only that page is made again. */
function MadePageTools({ page, busy, change }: { page: PlanPage; busy: boolean; change: (body: Record<string, unknown>) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false)
  const [swapOpen, setSwapOpen] = useState(false)
  const [headline, setHeadline] = useState(page.headline)
  const [body, setBody] = useState(page.body)
  // A finished photo page stays a photo page (its video charge was given back when it was made).
  const canSwap = page.kind === 'video' && page.role !== 'end' && !page.useClipOfPage && page.alternates.length > 0
  if (editing) {
    return (
      <div className="space-y-1.5 pt-1">
        <input className="w-full rounded border px-2 py-1 text-xs font-semibold" value={headline} maxLength={140} onChange={(e) => setHeadline(e.target.value)} aria-label={`Headline of page ${page.index + 1}`} />
        <textarea className="w-full rounded border px-2 py-1 text-[11px]" rows={3} value={body} maxLength={320} onChange={(e) => setBody(e.target.value)} aria-label={`Text of page ${page.index + 1}`} />
        <div className="flex gap-1.5">
          <Button size="sm" className="h-7 text-[11px]" disabled={busy} onClick={async () => { if (await change({ action: 'edit_made_page', index: page.index, headline, body })) setEditing(false) }}>Save and redraw</Button>
          <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => { setHeadline(page.headline); setBody(page.body); setEditing(false) }}>Cancel</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-1 pt-1">
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={busy} onClick={() => setEditing(true)}>Edit words</Button>
        {canSwap && <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={busy} onClick={() => setSwapOpen((v) => !v)}>{swapOpen ? 'Close' : `Swap clip (${page.alternates.length})`}</Button>}
      </div>
      {swapOpen && canSwap && (
        <ul className="divide-y rounded-lg border">
          {page.alternates.map((alt) => (
            <li key={alt.postUrl} className="flex items-center gap-2 p-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{alt.account || 'Unknown account'} · {PLATFORM[alt.platform] ?? alt.platform}</p>
                {alt.caption && <p className="truncate text-muted-foreground">{alt.caption}</p>}
              </div>
              <a href={alt.postUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-muted-foreground underline underline-offset-2">Watch <ExternalLink className="h-3 w-3" /></a>
              <Button size="sm" className="h-7 text-[11px]" disabled={busy} aria-label={`Use the clip from ${alt.account || 'this account'}`} onClick={async () => { if (await change({ action: 'swap_made_clip', index: page.index, postUrl: alt.postUrl })) setSwapOpen(false) }}>Use this clip</Button>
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
  /** A change was started: the piece is read again and the card shows it being made. */
  onChanged: () => void
  onRequestReject?: (id: string) => void
}) {
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState<Plan | null>(null)
  const pages = content.pages ?? []
  const flagged = Boolean(content.own_post_source) || pages.some((p) => p.flags?.sensitive || p.flags?.fan_upload || p.flags?.promo || p.flags?.graphics || p.flags?.off_limits)
  const awaiting = reviewStatus === 'pending_review'
  // A video waiting for review, or approved but not yet posted, can still change (and is checked again).
  const changeable = canReview && (reviewStatus === 'pending_review' || reviewStatus === 'approved')

  useEffect(() => {
    // Read whenever the person can review: a posted video can no longer change, but its look can be saved.
    if (!canReview) return
    let cancelled = false
    fetch(`/api/content-feed/${pieceId}/styled-plan`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Plan | null) => { if (!cancelled) setPlan(data) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [pieceId, canReview, reviewStatus])

  async function change(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true)
    try {
      const res = await fetch(`/api/content-feed/${pieceId}/styled-plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(json.error ?? 'That change could not be started.'); return false }
      toast.success(json.message ?? 'Making your change.')
      onChanged()
      return true
    } finally {
      setBusy(false)
    }
  }
  const hasSubtitledVideo = Boolean(plan?.subtitles) && pages.some((p) => p.kind === 'video')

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
        <p className="text-[13px] font-semibold">{content.format === 'reel' ? 'Reel' : `Video carousel · ${pages.length} pages`} <span className="font-normal text-muted-foreground">· posts to Instagram only</span></p>
        {content.own_post_source && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">{OWN_POST_NOTE}</span>}
        <div className="flex flex-wrap items-center gap-2">
          {plan?.reference?.savable && (
            <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={busy} onClick={() => void saveLook()}>Save this look</Button>
          )}
          {plan?.reference?.saved && <span className="text-[11px] text-muted-foreground">Look saved to your video styles</span>}
          {changeable && hasSubtitledVideo && (
            <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={busy} onClick={() => void change({ action: 'remove_subtitles' })}>Remove subtitles</Button>
          )}
        </div>
      </div>
      <div className={cn('grid gap-2', content.format === 'reel' ? 'grid-cols-1 justify-items-center' : 'grid-cols-2 sm:grid-cols-3')}>
        {pages.map((page, i) => (
          <figure key={i} className={cn('space-y-1', content.format === 'reel' && 'w-[280px]')}>
            <div className={cn('overflow-hidden rounded-lg border bg-black', content.format === 'reel' ? 'aspect-[9/16]' : 'aspect-[4/5]')}>
              {page.kind === 'video' && page.url
                ? <ShowcaseStableVideo src={page.url} poster={page.posterUrl} className="h-full w-full object-contain" playsInline />
                // eslint-disable-next-line @next/next/no-img-element
                : page.url ? <img src={page.url} alt={page.headline ?? `Page ${i + 1}`} className="h-full w-full object-cover" /> : null}
            </div>
            <figcaption className="space-y-0.5 text-[11px]">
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
              {changeable && plan?.pages?.[i] && <MadePageTools page={plan.pages[i]} busy={busy} change={change} />}
            </figcaption>
          </figure>
        ))}
      </div>
      {content.text && (
        <div className="rounded-xl border p-3">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Caption</p>
          <p className="whitespace-pre-wrap text-xs">{content.text}</p>
        </div>
      )}
      {(content.warnings ?? []).length > 0 && (
        <ul className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
          {(content.warnings ?? []).map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      {awaiting && canReview && (
        <div className="space-y-2 rounded-xl border p-3">
          <CheckedTick checked={checked} onChange={setChecked} flagged={flagged} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!checked || busy} onClick={() => void approve()}>Approve video</Button>
            {onRequestReject && <Button size="sm" variant="outline" disabled={busy} onClick={() => onRequestReject(pieceId)}>Reject</Button>}
          </div>
        </div>
      )}
    </div>
  )
}
