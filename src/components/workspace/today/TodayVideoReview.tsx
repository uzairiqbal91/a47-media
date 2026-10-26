'use client'

/**
 * ENG-1039 — the finished morning video, on the card (Andre, 5 Oct): watch it, change its headline,
 * move its trim, swap in a different clip, and approve it. Approving the FINISHED video is the only
 * way it can post, under every routine setting; keeping the story is not enough.
 *
 * The trim control is two nudge rows (start and end, one second a tap) rather than a dragged
 * filmstrip — Strava's crop screen on Mobbin — because a reviewer does this on a phone, and a
 * thumb-sized ‹ › lands where a drag handle does not.
 */
import { useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'

import {
  REEL_CONTEXT_MAX_CHARS,
  REEL_HEADLINE_MAX_CHARS,
  REVIEW_TRIM_MAX_SECONDS,
  REVIEW_TRIM_MIN_SECONDS,
  handleFromPostUrl,
  isInstagramOrTikTokUrl,
} from '@/lib/clip-reel/reel-limits'
import type { TodayClip, TodayReel } from '@/lib/editorial/today-view'
import { uploadChatVideo } from '@/lib/workspace/upload-chat-video'
import { AskCreatorPermission } from '@/components/workspace/AskCreatorPermission'

export type VideoReviewAction =
  | { action: 'approve' }
  | { action: 'withdraw' }
  | { action: 'headline'; headline: string }
  /** ENG-1625 — the line of context under the headline; empty takes it off. */
  | { action: 'context'; context: string }
  | { action: 'trim'; start: number; end: number }
  | { action: 'swap'; url: string; storagePath?: string; account?: string }
  /** ENG-1503 — one of the clips today's hunt watched. */
  | { action: 'use_clip'; candidateId: string }
  /** ENG-1175 — re-make the video in another of the brand's styles. */
  | { action: 'style'; ref: string }

/** `1:02` from seconds. */

function platformName(platform: string): string {
  return platform === 'tiktok' ? 'TikTok' : platform === 'x' ? 'X' : platform === 'youtube' ? 'YouTube' : 'Instagram'
}
export function clock(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(seconds ?? 0))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const CHANGE_LABEL: Record<NonNullable<TodayReel['changing']>, string> = {
  headline: 'Making the video with your new headline',
  context: 'Making the video with your new line under the headline',
  trim: 'Making the video with your new trim',
  swap: 'Making a new video from the clip you chose',
  style: 'Making the video in the style you chose',
}

/** A story with no video row this long after it was planned had its video never started. */
const NEVER_STARTED_AFTER_MS = 5 * 60_000

export function TodayVideoReview({
  workspaceId,
  reel,
  plannedAt,
  approvedAt,
  slot,
  editable,
  clips = [],
  onAction,
}: {
  workspaceId: string
  reel: TodayReel | null
  /** `daily_plan_items.created_at` — when the story was planned. */
  plannedAt: string
  /** `daily_plan_items.video_approved_at` — set only by a person approving the finished video. */
  approvedAt: string | null
  /** `13:45`, for "posts at"; null when the story has no slot. */
  slot: string | null
  /** False once the story is made, posted or stopped, or on a past day's card. */
  editable: boolean
  /** ENG-1503 — the clips today's hunt watched, offered first under "Use a different video". */
  clips?: TodayClip[]
  onAction: (body: VideoReviewAction) => Promise<{ ok: boolean; error?: string }>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<'headline' | 'context' | 'trim' | 'swap' | 'style' | null>(null)
  // ENG-1175 — the brand's styles, loaded when "Change style" is opened.
  const [styles, setStyles] = useState<Array<{ ref: string; name: string }> | null>(null)
  const [styleRef, setStyleRef] = useState<string>('')
  async function openStyles() {
    setEditing('style')
    setStyleRef('')
    // Read fresh each time: a style confirmed since the card opened belongs in the list.
    setStyles(null)
    try {
      // ENG-1288 — a video made in a video style switches between the brand's reel video styles.
      if (reel?.style?.kit) {
        const res = await fetch(`/api/w/${workspaceId}/brand-kit/video-styles?previews=0`, { cache: 'no-store' })
        if (!res.ok) throw new Error('styles')
        const data = (await res.json()) as { presets?: Array<{ id: string; name: string; format: string; styleId: string | null }>; saved?: Array<{ id: string; name: string; format: string; waiting: boolean; learning: boolean; failed: string | null }> }
        setStyles([
          ...(data.saved ?? []).filter((style) => style.format === 'reel' && !style.waiting && !style.learning && !style.failed).map((style) => ({ ref: style.id, name: style.name })),
          ...(data.presets ?? []).filter((style) => style.format === 'reel').map((style) => ({ ref: style.styleId ?? `preset:${style.id}`, name: style.name })),
        ])
        return
      }
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/reel-styles`, { cache: 'no-store' })
      if (!res.ok) throw new Error('read')
      const data = (await res.json()) as { builtIns?: Array<{ ref: string; name: string }>; styles?: Array<{ id: string; name: string; status: string }> }
      setStyles([
        ...(data.styles ?? []).filter((style) => style.status === 'confirmed').map((style) => ({ ref: style.id, name: style.name })),
        ...(data.builtIns ?? []).map((style) => ({ ref: style.ref, name: style.name })),
      ])
    } catch {
      setError('Your reel styles could not be loaded. Try again.')
      setEditing(null)
    }
  }
  const [headline, setHeadline] = useState(reel?.headline ?? '')
  const [contextText, setContextText] = useState(reel?.contextLine ?? '')
  const [start, setStart] = useState(reel?.windowStart ?? 0)
  const [end, setEnd] = useState(reel?.windowEnd ?? 0)
  const [swapUrl, setSwapUrl] = useState('')
  /** ENG-569 — a file to use instead of downloading the post (Instagram refuses some downloads). */
  const [swapFile, setSwapFile] = useState<File | null>(null)
  const [swapHandle, setSwapHandle] = useState('')
  const [uploading, setUploading] = useState(false)
  /** A finished upload of `swapFile`, reused when a refused Save is tried again (never uploaded twice). */
  const [uploadedPath, setUploadedPath] = useState<{ file: File; path: string } | null>(null)
  /**
   * ENG-691 — every 15 s poll brings a freshly signed link, and a new `src` restarts a video that is
   * playing. Keep the first link for this version; take the newest one only when the version changes
   * or the kept link stops loading (a signed link lasts an hour).
   */
  const mediaKey = reel ? `${reel.id}-${reel.version}` : ''
  const [media, setMedia] = useState({ key: mediaKey, video: reel?.videoUrl ?? null, cover: reel?.coverUrl ?? null })
  if (media.key !== mediaKey || (!media.video && reel?.videoUrl)) {
    setMedia({ key: mediaKey, video: reel?.videoUrl ?? null, cover: reel?.coverUrl ?? null })
  } else if (!media.cover && reel?.coverUrl) {
    setMedia({ ...media, cover: reel.coverUrl })
  }

  const resetSwap = () => {
    setSwapUrl('')
    setSwapFile(null)
    setSwapHandle('')
    setUploadedPath(null)
  }

  const swap = async () => {
    const url = swapUrl.trim()
    const account = swapHandle.trim()
    // Checked BEFORE any upload, so a bad link or a missing credit never costs a 200 MB upload.
    if (!isInstagramOrTikTokUrl(url)) {
      setError('Paste a link to an Instagram or TikTok video.')
      return
    }
    if (swapFile && !handleFromPostUrl(url) && !account) {
      setError('Say whose video it is (their @handle). This link does not show it.')
      return
    }
    if (!swapFile) {
      await run({ action: 'swap', url, ...(account ? { account } : {}) })
      return
    }
    let path = uploadedPath?.file === swapFile ? uploadedPath.path : null
    if (!path) {
      setUploading(true)
      setError(null)
      try {
        const uploaded = await uploadChatVideo(workspaceId, swapFile)
        if (!uploaded.ok) {
          setError(uploaded.error)
          return
        }
        path = uploaded.path
        setUploadedPath({ file: swapFile, path })
      } catch {
        setError('The upload failed. Check your connection and try again.')
        return
      } finally {
        setUploading(false)
      }
    }
    await run({ action: 'swap', url, storagePath: path, ...(account ? { account } : {}) })
  }

  const run = async (body: VideoReviewAction) => {
    setBusy(true)
    setError(null)
    const result = await onAction(body)
    setBusy(false)
    if (!result.ok) {
      setError(result.error || 'That did not go through.')
      return
    }
    setEditing(null)
    resetSwap()
  }

  /**
   * ENG-1503 — the clips today's hunt already watched, as a grid of stills (YouTube's and Cosmos's media
   * pickers on Mobbin: the length on the still, the suggestions before the link and upload). One tap on
   * "Use this clip" makes the video from it. The clip the video already uses is marked, not offered.
   */
  // Each still's first signed link is kept (a poll every 15 s signs it again; a new `src` reloads it),
  // as the video's is (ENG-691); a kept link that stops loading takes the newest one.
  const stills = useRef(new Map<string, string>())
  const stillOf = (clip: TodayClip) => {
    if (!clip.thumbnailUrl) return null
    const kept = stills.current.get(clip.candidateId)
    if (kept) return kept
    stills.current.set(clip.candidateId, clip.thumbnailUrl)
    return clip.thumbnailUrl
  }
  const fitting = clips.filter((clip) => clip.fits)
  const notFitting = clips.filter((clip) => !clip.fits)
  const clipTile = (clip: TodayClip) => {
    const inUse = clip.candidateId === reel?.candidateId
    const still = stillOf(clip)
    const handle = clip.account.startsWith('@') ? clip.account : `@${clip.account}`
    return (
      <li key={clip.candidateId} className="flex flex-col overflow-hidden rounded-md border border-border bg-card" data-testid="today-clip">
        <div className="relative aspect-[9/16] w-full bg-muted">
          {still
            // A signed storage link that expires within the hour: not for the image optimiser.
            // eslint-disable-next-line @next/next/no-img-element
            ? <img
                src={still}
                alt=""
                loading="lazy"
                className="h-full w-full object-cover"
                onError={(event) => {
                  if (clip.thumbnailUrl && event.currentTarget.src !== clip.thumbnailUrl) {
                    stills.current.set(clip.candidateId, clip.thumbnailUrl)
                    event.currentTarget.src = clip.thumbnailUrl
                  }
                }}
              />
            : <span className="absolute inset-0 flex items-center justify-center text-[11px] text-muted-foreground">No preview</span>}
          {clip.seconds != null && (
            <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-[10.5px] font-semibold text-white">{clock(clip.seconds)}</span>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-1 p-1.5">
          <a href={clip.postUrl} target="_blank" rel="noreferrer" className="truncate text-[11.5px] font-semibold text-foreground underline-offset-2 hover:underline">
            {handle} · {platformName(clip.platform)}
          </a>
          {clip.reason && <p className="line-clamp-3 text-[10.5px] leading-snug text-muted-foreground">{clip.reason}</p>}
          {inUse
            ? <p className="mt-auto text-[11px] font-semibold text-muted-foreground">In this video now</p>
            : (
              <button
                type="button"
                disabled={busy || uploading}
                onClick={() => void run({ action: 'use_clip', candidateId: clip.candidateId })}
                aria-label={`Use this clip from ${handle}`}
                className="mt-auto min-h-[44px] rounded-md border border-border bg-background px-2 text-xs font-semibold text-foreground disabled:opacity-50"
              >
                Use this clip
              </button>
            )}
        </div>
      </li>
    )
  }

  /** The "use a different video" form: today's clips, then a link, an optional uploaded file, and whose video it is. */
  const swapForm = (reelId: string) => (
    <div className="space-y-1.5">
      {clips.length > 0 && (
        <section aria-label="Clips found today" className="space-y-1.5">
          <p className="text-[11.5px] font-semibold text-foreground">Clips found today</p>
          {fitting.length > 0 && <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">{fitting.map(clipTile)}</ul>}
          {notFitting.length > 0 && (
            <details className="text-[11.5px]">
              <summary className="cursor-pointer font-semibold text-muted-foreground">{notFitting.length} more that did not fit your brand</summary>
              <ul className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3">{notFitting.map(clipTile)}</ul>
            </details>
          )}
          <p className="pt-1 text-[11.5px] font-semibold text-muted-foreground">Or use another video</p>
        </section>
      )}
      <label className="block text-[11.5px] font-semibold text-foreground" htmlFor={`swap-${reelId}`}>Link to a different Instagram or TikTok video</label>
      <input
        id={`swap-${reelId}`}
        type="url"
        inputMode="url"
        value={swapUrl}
        onChange={(event) => setSwapUrl(event.target.value)}
        placeholder="https://www.instagram.com/reel/…"
        className="min-h-[44px] w-full rounded-md border border-border bg-card px-2 text-[13px]"
      />
      <label className="block text-[11.5px] font-semibold text-foreground" htmlFor={`swap-file-${reelId}`}>
        Instagram won’t let us download it? Upload the video file instead (optional)
      </label>
      <input
        id={`swap-file-${reelId}`}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
        onChange={(event) => setSwapFile(event.target.files?.[0] ?? null)}
        className="block min-h-[44px] w-full text-xs file:mr-2 file:min-h-[44px] file:rounded-md file:border file:border-border file:bg-card file:px-3 file:text-xs file:font-semibold"
      />
      <label className="block text-[11.5px] font-semibold text-foreground" htmlFor={`swap-handle-${reelId}`}>
        Whose video is it?{' '}
        <span className="font-normal text-muted-foreground">Only needed when the link doesn’t show the @handle.</span>
      </label>
      <input
        id={`swap-handle-${reelId}`}
        type="text"
        value={swapHandle}
        onChange={(event) => setSwapHandle(event.target.value)}
        placeholder="@lovindubai"
        className="min-h-[44px] w-full rounded-md border border-border bg-card px-2 text-[13px]"
      />
      <p className="text-[11px] text-muted-foreground">
        It is credited in the caption to whoever posted it. The new video is made in about a minute.
      </p>
      {uploading && (
        <p className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Uploading the video…
        </p>
      )}
      <EditButtons
        busy={busy || uploading}
        disabled={!swapUrl.trim()}
        onSave={() => void swap()}
        onCancel={() => {
          setEditing(null)
          resetSwap()
          setError(null)
        }}
      />
    </div>
  )

  // No video row long after the story was planned: it was never started, so it will not post.
  if (!reel && Date.now() - new Date(plannedAt).getTime() > NEVER_STARTED_AFTER_MS) {
    return (
      <p className="mt-2.5 rounded-md border border-border bg-muted/40 p-2 text-[11.5px] leading-relaxed text-foreground" data-testid="video-not-made">
        This video could not be started, so it will not post.
      </p>
    )
  }
  // Not made yet (or a first make in progress): nothing to watch.
  // A rescue of a failed video (ENG-1148) is a change with no previous video to show: "making" too.
  if (!reel || ((reel.status === 'queued' || reel.status === 'making') && (!reel.changing || !reel.videoUrl))) {
    return (
      <p className="mt-2.5 flex items-center gap-2 rounded-md border border-border bg-background p-2 text-[11.5px] text-muted-foreground" data-testid="video-making">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        Making the video. It takes about a minute; this card updates by itself.
      </p>
    )
  }
  if (reel.status === 'failed' || reel.status === 'skipped') {
    // ENG-1148 — a FAILED video (a refused download, our reader out of budget) can be made from a
    // different clip: the file uploaded, or another link. A skipped one was skipped on purpose.
    const rescuable = reel.status === 'failed' && editable && !reel.videoUrl
    return (
      <div className="mt-2.5 space-y-1.5" data-testid="video-not-made">
        <p className="rounded-md border border-border bg-muted/40 p-2 text-[11.5px] leading-relaxed text-foreground">
          {/* ENG-1698 — the generic reason only repeated the sentence ("could not be made: The video could not be made."). */}
          {reel.error && /^the video could not be made\.?$/i.test(reel.error.trim())
            ? 'This video could not be made.'
            : `This video could not be made: ${reel.error ?? 'no reason was recorded.'}`} It will not post.
        </p>
        {error && <p role="alert" className="rounded-md border border-red-500/30 bg-red-500/5 p-2 text-[11.5px] text-destructive">{error}</p>}
        {rescuable && (editing === 'swap' ? swapForm(reel.id) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              resetSwap()
              setError(null)
              setEditing('swap')
            }}
            className="min-h-[44px] rounded-md border border-border bg-card px-3 text-[13px] font-semibold text-foreground"
          >
            Use a different video
          </button>
        ))}
      </div>
    )
  }

  const sourceLength = reel.sourceSeconds ?? 0
  const shortest = Math.min(REVIEW_TRIM_MIN_SECONDS, sourceLength)
  const span = end - start
  const trimProblem =
    span < shortest - 0.01
      ? `A reel needs at least ${shortest} seconds.`
      : span > REVIEW_TRIM_MAX_SECONDS + 0.01
        ? `A reel can be at most ${REVIEW_TRIM_MAX_SECONDS} seconds.`
        : null
  const nudge = (which: 'start' | 'end', by: number) => {
    if (which === 'start') setStart((value) => Math.min(Math.max(0, value + by), end - 1))
    else setEnd((value) => Math.max(Math.min(sourceLength, value + by), start + 1))
  }
  const handle = reel.account.startsWith('@') ? reel.account : `@${reel.account}`
  const montage = reel.alsoFrom ?? []
  const changing = reel.changing !== null || reel.status === 'queued' || reel.status === 'making'
  const canChange = editable && !changing && !busy

  return (
    <section className="mt-2.5 space-y-2.5 rounded-md border border-border bg-background p-2.5" data-testid="video-review" aria-label="The finished video">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start">
        {media.video && (
          <video
            key={`${reel.id}-${reel.version}`}
            controls
            playsInline
            preload="metadata"
            poster={media.cover ?? undefined}
            src={media.video}
            onError={() => {
              if (reel.videoUrl && reel.videoUrl !== media.video) setMedia({ key: mediaKey, video: reel.videoUrl, cover: reel.coverUrl })
            }}
            className="aspect-[9/16] w-full max-w-[320px] self-center rounded-md bg-black sm:max-w-[220px] sm:self-start"
          />
        )}
        <div className="min-w-0 flex-1 space-y-1.5 text-xs leading-relaxed">
          <p className="text-foreground">
            <span className="font-semibold">{reel.headlineOnVideo ? 'Headline on the video:' : 'Headline (not on the video):'}</span>{' '}
            {reel.headline ?? <span className="text-muted-foreground">none</span>}
          </p>
          {reel.headlineNote && <p className="text-muted-foreground">{reel.headlineNote}</p>}
          {reel.contextLine && (
            <p className="text-foreground" data-testid="video-context-line">
              <span className="font-semibold">{reel.contextOnVideo ? 'Line under it:' : 'Line under it (not on the video):'}</span> {reel.contextLine}
            </p>
          )}
          {montage.length > 0 ? (
            <p className="text-muted-foreground" data-testid="video-montage">
              Cut from {montage.length + 1} clips of the same story ({Math.round((reel.windowEnd ?? 0) - (reel.windowStart ?? 0))} s).
            </p>
          ) : (
            <p className="text-muted-foreground">
              Uses {clock(reel.windowStart)} to {clock(reel.windowEnd)} ({Math.round((reel.windowEnd ?? 0) - (reel.windowStart ?? 0))} s) of a {clock(sourceLength)} clip.
            </p>
          )}
          {reel.style && <p className="text-muted-foreground">Style: {reel.style.name}.</p>}
          {reel.coverNote && <p className="text-muted-foreground" data-testid="video-cover-note">Cover: {reel.coverNote}</p>}
          {reel.sourceNote && <p className="text-muted-foreground" data-testid="video-source-note">{reel.sourceNote}</p>}
          <p className="text-muted-foreground">
            Credited in the caption to {handle} on {platformName(reel.platform)}.{' '}
            <a href={reel.sourcePostUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center font-semibold text-foreground underline underline-offset-2">
              See the original post
            </a>
          </p>
          {/* ENG-1624 — the team asks the creator before the video posts (nothing is sent for them). */}
          {editable && <AskCreatorPermission key={`${reel.account}|${reel.sourcePostUrl}`} handle={reel.account} platform={reel.platform} postUrl={reel.sourcePostUrl} />}
          {montage.map((clip, index) => (
            <div key={`${index}-${clip.postUrl}`}>
              <p className="text-muted-foreground">
                Also credited: {clip.account.startsWith('@') ? clip.account : `@${clip.account}`} on {platformName(clip.platform)}.{' '}
                <a href={clip.postUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center font-semibold text-foreground underline underline-offset-2">
                  See their post
                </a>
              </p>
              {/* A montage needs every creator's yes, not only the lead's (review). */}
              {editable && <AskCreatorPermission key={`${clip.account}|${clip.postUrl}`} handle={clip.account} platform={clip.platform} postUrl={clip.postUrl} />}
            </div>
          ))}
        </div>
      </div>

      {changing && (
        <p className="flex items-center gap-2 text-[11.5px] text-muted-foreground" data-testid="video-changing">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {reel.changing ? CHANGE_LABEL[reel.changing] : 'Making the video'}. The video above is the previous one until it is ready.
        </p>
      )}
      {reel.changeError && !changing && (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-2 text-[11.5px] text-destructive">{reel.changeError}</p>
      )}
      {error && <p role="alert" className="rounded-md border border-red-500/30 bg-red-500/5 p-2 text-[11.5px] text-destructive">{error}</p>}

      {editing === 'headline' && (
        <div className="space-y-1.5">
          <label className="block text-[11.5px] font-semibold text-foreground" htmlFor={`headline-${reel.id}`}>New headline</label>
          <textarea
            id={`headline-${reel.id}`}
            value={headline}
            maxLength={REEL_HEADLINE_MAX_CHARS}
            onChange={(event) => setHeadline(event.target.value)}
            rows={2}
            className="w-full rounded-md border border-border bg-card p-2 text-[13px]"
          />
          <p className="text-[11px] text-muted-foreground">{headline.length} of {REEL_HEADLINE_MAX_CHARS} characters. One sentence that says what the viewer is watching.</p>
          <EditButtons busy={busy} disabled={!headline.trim()} onSave={() => void run({ action: 'headline', headline })} onCancel={() => setEditing(null)} />
        </div>
      )}

      {editing === 'context' && (
        <div className="space-y-1.5">
          <label className="block text-[11.5px] font-semibold text-foreground" htmlFor={`context-${reel.id}`}>Line under the headline</label>
          <textarea
            id={`context-${reel.id}`}
            value={contextText}
            maxLength={REEL_CONTEXT_MAX_CHARS}
            onChange={(event) => setContextText(event.target.value)}
            rows={2}
            className="w-full rounded-md border border-black/15 bg-card p-2 text-[13px]"
          />
          <p className="text-[11px] text-muted-foreground">{contextText.length} of {REEL_CONTEXT_MAX_CHARS} characters. One fact the clip does not say. Leave it empty to take the line off.</p>
          <EditButtons busy={busy} disabled={contextText.trim() === (reel.contextLine ?? '').trim()} onSave={() => void run({ action: 'context', context: contextText })} onCancel={() => setEditing(null)} />
        </div>
      )}

      {editing === 'trim' && (
        <div className="space-y-1.5" data-testid="trim-editor">
          <NudgeRow label="Start" value={start} onLess={() => nudge('start', -1)} onMore={() => nudge('start', 1)} />
          <NudgeRow label="End" value={end} onLess={() => nudge('end', -1)} onMore={() => nudge('end', 1)} />
          <p className={`text-[11px] ${trimProblem ? 'text-destructive' : 'text-muted-foreground'}`}>
            {trimProblem ?? `${Math.round(span)} seconds of a ${clock(sourceLength)} clip.`}
          </p>
          <EditButtons busy={busy} disabled={Boolean(trimProblem)} onSave={() => void run({ action: 'trim', start, end })} onCancel={() => setEditing(null)} />
        </div>
      )}

      {editing === 'swap' && swapForm(reel.id)}

      {editing === 'style' && (
        <div className="space-y-1.5">
          <label className="block text-[11.5px] font-semibold text-foreground" htmlFor={`style-${reel.id}`}>
            Make this video in another of your styles{reel.style ? ` (now: ${reel.style.name})` : ''}
          </label>
          {!styles ? (
            <p className="flex items-center gap-2 text-[11.5px] text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Loading your styles…</p>
          ) : (
            <select
              id={`style-${reel.id}`}
              value={styleRef}
              onChange={(event) => setStyleRef(event.target.value)}
              className="min-h-[44px] w-full rounded-md border border-border bg-card px-2 text-[13px]"
            >
              <option value="">Choose a style</option>
              {styles.filter((style) => style.ref !== reel.style?.ref).map((style) => (
                <option key={style.ref} value={style.ref}>{style.name}</option>
              ))}
            </select>
          )}
          <p className="text-[11px] text-muted-foreground">Same clip, trim and headline; only the look changes. Add styles in Brand Setup.</p>
          <EditButtons busy={busy} disabled={!styleRef} onSave={() => void run({ action: 'style', ref: styleRef })} onCancel={() => setEditing(null)} />
        </div>
      )}

      {editable && !editing && (
        <div className="flex flex-wrap gap-1.5">
          {(reel.headline && reel.headlineOnVideo ? ['headline', 'context', 'trim', 'swap'] as const : ['headline', 'trim', 'swap'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              disabled={!canChange}
              onClick={() => {
                setHeadline(reel.headline ?? '')
                setContextText(reel.contextLine ?? '')
                setStart(reel.windowStart ?? 0)
                setEnd(reel.windowEnd ?? 0)
                resetSwap()
                setError(null)
                setEditing(kind)
              }}
              className="min-h-[44px] rounded-md border border-border bg-card px-3 text-xs font-semibold text-foreground disabled:opacity-50"
            >
              {kind === 'headline' ? 'Edit headline' : kind === 'context' ? (reel.contextLine ? 'Edit line under headline' : 'Add line under headline') : kind === 'trim' ? 'Change trim' : 'Use a different video'}
            </button>
          ))}
          <button
            type="button"
            disabled={!canChange}
            onClick={() => {
              setError(null)
              void openStyles()
            }}
            className="min-h-[44px] rounded-md border border-border bg-card px-3 text-xs font-semibold text-foreground disabled:opacity-50"
          >
            Change style
          </button>
        </div>
      )}

      {approvedAt ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-600/30 bg-emerald-600/5 p-2" data-testid="video-approved">
          <p className="text-xs font-medium text-foreground">
            You approved this video.{slot ? ` It posts at ${slot}.` : ''}
          </p>
          {editable && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run({ action: 'withdraw' })}
              className="min-h-[44px] rounded-md px-2 text-xs font-semibold text-muted-foreground underline underline-offset-2 disabled:opacity-50"
            >
              Take back approval
            </button>
          )}
        </div>
      ) : (
        editable && (
          <div className="space-y-1">
            <button
              type="button"
              disabled={busy || changing || Boolean(editing)}
              onClick={() => void run({ action: 'approve' })}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-foreground text-[13px] font-semibold text-background disabled:opacity-50"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              Approve video
            </button>
            <p className="text-[11px] text-muted-foreground">It posts only after you approve it. Keeping the story is not enough.</p>
          </div>
        )
      )}
    </section>
  )
}

function NudgeRow({ label, value, onLess, onMore }: { label: string; value: number; onLess: () => void; onMore: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs font-semibold text-foreground">{label}</span>
      <span className="flex items-center gap-1.5">
        <button type="button" aria-label={`${label} one second earlier`} onClick={onLess} className="h-11 w-11 rounded-md border border-border bg-card text-[16px]">‹</button>
        <span className="w-12 text-center font-mono text-[13px]" aria-live="polite">{clock(value)}</span>
        <button type="button" aria-label={`${label} one second later`} onClick={onMore} className="h-11 w-11 rounded-md border border-border bg-card text-[16px]">›</button>
      </span>
    </div>
  )
}

function EditButtons({ busy, disabled, onSave, onCancel }: { busy: boolean; disabled: boolean; onSave: () => void; onCancel: () => void }) {
  return (
    <div className="flex gap-1.5">
      <button
        type="button"
        disabled={busy || disabled}
        onClick={onSave}
        className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-md bg-foreground text-[13px] font-semibold text-background disabled:opacity-50"
      >
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
        Make the video again
      </button>
      <button type="button" disabled={busy} onClick={onCancel} className="min-h-[44px] rounded-md border border-border bg-card px-3 text-[13px] font-semibold text-muted-foreground">
        Cancel
      </button>
    </div>
  )
}
