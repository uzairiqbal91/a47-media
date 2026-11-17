'use client'

import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CheckCircle, AlertCircle, Loader2 } from 'lucide-react'
import {
  captionLength,
  fitCaption,
  platformCaptionLimit,
  splitSourcesTail,
} from '@/lib/social/fit-caption'
import { sourceDomainLineFromText } from '@/lib/content/sources'
import { carouselPostCanPickOneSlide, singleSlidePostNote, type SocialPlatform, type PostType } from '@/lib/social/posting-registry'
import { PlainButton } from '@/components/ui/plain-button'

interface UnifiedPostModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  contentOutputId: string
  platform: SocialPlatform
  postType: PostType
  defaultText?: string
  articleTitle?: string
  onPosted?: () => void
  /** Workspace-scoped connector binding used by the Mission Control publish flow. */
  workspaceId?: string
  /**
   * ENG-845 — the "Photo: outlet" lines the server appends for the web-found photos on the slides
   * (from the detail route, computed by the publish gate's own helper). Shown, and counted against
   * the limit, so the approver sees the whole caption before it posts.
   */
  photoCredits?: string[]
  /** Shown above the caption. Used when X will post only the first 4 slides. */
  mediaNote?: string | null
  /** Carousel pictures. The popup starts with all of them selected on every network that takes the carousel. */
  slides?: string[]
}

type ModalState = 'idle' | 'posting' | 'success' | 'error'

type PostedRow = {
  platform?: string
  status?: string
  url?: string | null
  error_message?: string | null
}

/** The webhook writes the result on the server. The popup reads that row through the detail route, which staff can open on a client workspace. */
export function postedResultFromDetail(
  detail: { socialPosts?: PostedRow[] } | null | undefined,
  platform: string,
): { status: string; url: string | null; errorMessage: string | null } | null {
  const post = detail?.socialPosts?.find((row) => row.platform === platform)
  if (!post?.status) return null
  return {
    status: post.status,
    url: typeof post.url === 'string' && post.url ? post.url : null,
    errorMessage: typeof post.error_message === 'string' && post.error_message ? post.error_message : null,
  }
}

const YOUTUBE_TITLE_LIMIT = 100

const PLATFORM_NAMES: Record<SocialPlatform, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X',
  wordpress: 'WordPress',
}

const PLATFORM_ICONS: Record<SocialPlatform, string> = {
  youtube: '▶️',
  tiktok: '🎵',
  facebook: '📘',
  instagram: '📷',
  linkedin: '💼',
  x: '𝕏',
  wordpress: '🌐',
}

/**
 * ENG-1214 — the credit lines a caption carries ("Photo: outlet" lines, then one "🎥 @creator" line
 * per reposted video's creator, ENG-1038), held out of a caption so shortening it never cuts them.
 * `held` is '' (and `body` the caption untouched) when there are none.
 */
export function holdCreditLines(caption: string, photoCredits: string[]): { body: string; held: string } {
  // Photo lines are held only while the caption carries the whole block; otherwise publishing adds
  // the block back anyway, so a stray line stays in the words rather than being posted twice.
  const block = photoCredits.join('\n')
  const photoLines = new Set(block && caption.includes(block) ? photoCredits.map((line) => line.trim()).filter(Boolean) : [])
  const lines = caption.split('\n')
  const isVideoCredit = (line: string) => line.trim().startsWith('🎥 @')
  const photo = [...new Set(lines.map((line) => line.trim()).filter((line) => photoLines.has(line)))]
  const video = [...new Set(lines.map((line) => line.trim()).filter(isVideoCredit))]
  if (photo.length === 0 && video.length === 0) return { body: caption, held: '' }
  const body = lines
    .filter((line) => !isVideoCredit(line) && !photoLines.has(line.trim()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { body, held: [photo.join('\n'), video.join('\n')].filter(Boolean).join('\n\n') }
}

export function UnifiedPostModal({
  open,
  onOpenChange,
  contentOutputId,
  platform,
  postType,
  defaultText,
  articleTitle,
  onPosted,
  workspaceId,
  photoCredits = [],
  mediaNote = null,
  slides = [],
}: UnifiedPostModalProps) {
  const [caption, setCaption] = useState('')
  const [title, setTitle] = useState('')
  const [privacy, setPrivacy] = useState('public')
  const [modalState, setModalState] = useState<ModalState>('idle')
  const [errorMessage, setErrorMessage] = useState('')
  // ENG-1666 — Today still has this piece booked for a later slot: asked before it posts by hand.
  const [bookedOnToday, setBookedOnToday] = useState<{ canPostNow: boolean } | null>(null)
  const [postUrl, setPostUrl] = useState<string | null>(null)
  const initializedRef = useRef(false)
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const [seedWasShortened, setSeedWasShortened] = useState(false)
  const [requiredSourcesDoNotFit, setRequiredSourcesDoNotFit] = useState(false)
  const [includeSources, setIncludeSources] = useState(false)
  const [seedSourcesTail, setSeedSourcesTail] = useState('')
  const [isRewriting, setIsRewriting] = useState(false)
  const [rewriteNote, setRewriteNote] = useState<string | null>(null)
  // ENG-2090 — all slides until the person picks one. A number is the 1-based slide.
  const [slideChoice, setSlideChoice] = useState<'all' | number>('all')
  const canPickSlide = slides.length >= 2 && carouselPostCanPickOneSlide(postType)
  const shownNote = canPickSlide && typeof slideChoice === 'number' ? singleSlidePostNote(slideChoice) : mediaNote

  const platformName = PLATFORM_NAMES[platform]
  const captionLimit = platformCaptionLimit(platform)
  const usedLength = captionLength(caption, platform)

  // Match the compact domain line appended by the publish route.
  const sourcesLine = sourceDomainLineFromText(seedSourcesTail)
  const sourcesCost = includeSources && sourcesLine ? captionLength(sourcesLine, platform) : 0
  // ENG-845 — the photo credit always rides the caption; under a sources line it shares its paragraph.
  // ENG-1214 — a caption that already carries it (a video carousel's stored caption does) ships as
  // is: publishing adds the block only when the caption lacks it (`appendPhotoCredits`), so it is
  // neither previewed nor reserved twice.
  const allPhotoCredits = photoCredits.join('\n')
  const photoBlock = allPhotoCredits && !caption.includes(allPhotoCredits) ? allPhotoCredits : ''
  const photoCost = photoBlock
    ? captionLength(`${sourcesCost > 0 ? '\n' : '\n\n'}${photoBlock}`, platform)
    : 0
  const effectiveLimit = Math.max(0, captionLimit - sourcesCost - photoCost)
  const overBy = usedLength - effectiveLimit

  // ENG-1214 — shortening works on the words only: the credit lines are held out, the rest is fitted
  // to what they leave, and they are put back whole. Trimming cuts from the end, which is exactly
  // where a video creator's credit sits.
  const heldCredits = () => {
    const { body, held } = holdCreditLines(caption, photoCredits)
    const heldCost = held ? captionLength(`\n\n${held}`, platform) : 0
    return { body, held, limit: Math.max(0, effectiveLimit - heldCost) }
  }
  const withCredits = (text: string, held: string) => (held ? `${text.trimEnd()}\n\n${held}` : text)
  // ENG-1223 — credit lines that alone fill the limit (several creators on X) leave no room for words.
  // Neither button can fit the caption then, so it stays as it is, credits whole, and we say so.
  // Blamed on the credits only when they alone fill the limit; otherwise the sources line or the
  // photo credit reservation is what took the room, and unticking sources may free it.
  const creditsLeaveNoRoom = (held: string, limit: number) => {
    if (!held || limit >= 1) return false
    const creditsCost = captionLength(held, platform)
    setRewriteNote(
      creditsCost >= captionLimit
        ? `The credit lines alone use ${creditsCost} of ${platformName}'s ${captionLimit} characters, so no words fit. Keep the credits and post this somewhere with a longer limit.`
        : `The credit lines, with the sources and photo credit, fill ${platformName}'s ${captionLimit} characters, so no words fit. Leave the sources out to make room.`,
    )
    return true
  }

  const rewriteToFit = async () => {
    const { body: source, held, limit } = heldCredits()
    if (creditsLeaveNoRoom(held, limit)) return
    setIsRewriting(true)
    setRewriteNote(null)
    try {
      const res = await fetch('/api/social/caption/rewrite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caption: source, platform, platformName, overrideLimit: limit }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not rewrite the caption.')
      setCaption(withCredits(data.text, held))
      setRequiredSourcesDoNotFit(Boolean(data.droppedSources))
      setSeedWasShortened(data.method === 'clipped')
      setRewriteNote(
        data.method === 'rewritten'
          ? `Rewritten to fit ${platformName}. Read it before posting.`
          : `Could not write a shorter version, so this was trimmed instead. Read it before posting.`,
      )
    } catch (err) {
      setRewriteNote((err as Error).message)
    } finally {
      setIsRewriting(false)
    }
  }

  // Reset state when modal opens
  useEffect(() => {
    if (!open) {
      initializedRef.current = false
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current)
      return
    }
    if (initializedRef.current) return
    initializedRef.current = true

    // Sources stay outside the editable caption and are appended only when selected.
    const { body, tail } = splitSourcesTail(defaultText || '')
    setCaption(body.trim())
    setSeedSourcesTail(tail)
    setIncludeSources(false)
    setSeedWasShortened(false)
    setRequiredSourcesDoNotFit(false)
    setRewriteNote(null)
    setTitle(articleTitle || '')
    setPrivacy('public')
    setModalState('idle')
    setErrorMessage('')
    setPostUrl(null)
    setSlideChoice('all')
  }, [open, defaultText, articleTitle, platform])

  // The webhook marks the post done on the server. Ask that server, not the browser database:
  // a staff member posting a client's piece cannot read the row directly.
  // After seeing 'completed', keep polling briefly for the URL (webhook may backfill it).
  const urlPollCountRef = useRef(0)
  const announcedRef = useRef(false)
  const MAX_URL_POLLS = 6 // ~30s extra polling for URL after completion

  const readServerPost = async () => {
    try {
      const res = await fetch(`/api/content-feed/${contentOutputId}/detail`)
      if (!res.ok) return
      const data = postedResultFromDetail(await res.json(), platform)
      if (!data) return

      if (data.status === 'completed') {
        setModalState('success')
        setPostUrl(data.url)
        if (!announcedRef.current) {
          announcedRef.current = true
          onPosted?.()
        }

        if (data.url || urlPollCountRef.current >= MAX_URL_POLLS) {
          if (pollIntervalRef.current) clearInterval(pollIntervalRef.current)
        } else {
          urlPollCountRef.current++
        }
      } else if (data.status === 'failed') {
        setModalState('error')
        setErrorMessage(data.errorMessage || 'Post failed')
        if (pollIntervalRef.current) clearInterval(pollIntervalRef.current)
      }
    } catch {
      // A missed read tries again on the next tick. The post itself is unchanged.
    }
  }

  const startPolling = () => {
    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current)
    urlPollCountRef.current = 0
    announcedRef.current = false
    void readServerPost()
    pollIntervalRef.current = setInterval(() => void readServerPost(), 5000)
  }

  const handleSubmit = async (postNow = false) => {
    setModalState('posting')
    setErrorMessage('')
    setBookedOnToday(null)

    try {
      const payload: Record<string, unknown> = {}

      // Platform-specific payload fields
      if (platform === 'youtube') {
        payload.title = title || articleTitle || 'Untitled'
        payload.privacy = privacy
      }
      // An empty string is an intentional edit. Omitting this key would make the server fall back
      // to the stored AI caption and publish words the operator explicitly removed.
      payload.text = caption
      if (canPickSlide && typeof slideChoice === 'number') payload.slide = slideChoice

      const res = await fetch('/api/social/post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contentOutputId,
          platform,
          postType,
          payload,
          workspaceId,
          includeSources,
          ...(postNow ? { postNow: true } : {}),
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        if (data?.code === 'scheduled_in_plan') setBookedOnToday({ canPostNow: data.canPostNow === true })
        throw new Error(data.error || `Failed to post to ${platformName}`)
      }

      onPosted?.()
      // Start polling for status updates (webhook will update DB)
      startPolling()
    } catch (err) {
      setModalState('error')
      setErrorMessage((err as Error).message)
    }
  }

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current)
    }
  }, [])

  // ─── Success state ─────────────────────────────────────────
  if (modalState === 'success') {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent kind="form" className="theme-creator">
          <div className="flex flex-col items-center py-6 gap-4">
            <CheckCircle className="w-12 h-12 text-success" />
            <h3 className="font-heading text-lg font-bold">Posted to {platformName}!</h3>
            {postUrl && (
              <a
                href={postUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-primary hover:underline"
              >
                View on {platformName} →
              </a>
            )}
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  // ─── Error state ───────────────────────────────────────────
  if (modalState === 'error') {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent kind="form" className="theme-creator">
          <div className="flex flex-col items-center py-6 gap-4">
            <AlertCircle className="w-12 h-12 text-destructive" />
            <h3 className="font-heading text-lg font-bold">{bookedOnToday ? 'Booked on Today' : 'Post failed'}</h3>
            <p className="text-sm text-muted-foreground text-center">{errorMessage}</p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              {bookedOnToday?.canPostNow ? (
                <Button onClick={() => void handleSubmit(true)}>
                  Post now anyway
                </Button>
              ) : !bookedOnToday && (
                <Button onClick={() => setModalState('idle')}>
                  Try again
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  // ─── Posting state ─────────────────────────────────────────
  if (modalState === 'posting') {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent kind="form" className="theme-creator">
          <div className="flex flex-col items-center py-8 gap-4">
            <Loader2 className="w-10 h-10 animate-spin text-primary" />
            <p className="text-sm font-medium font-sans">
              Posting to {platformName}...
            </p>
            <p className="text-xs text-muted-foreground font-sans text-center max-w-[280px]">
              This may take a minute, especially for videos. Feel free to close this and check back later.
            </p>
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  // ─── Idle state (form) ─────────────────────────────────────
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent kind="form" className="theme-creator">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl font-bold flex items-center gap-2">
            <span>{PLATFORM_ICONS[platform]}</span>
            Post to {platformName}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* YouTube title */}
          {platform === 'youtube' && (
            <div className="space-y-2">
              <Label htmlFor="yt-title" className="text-sm font-semibold">Title</Label>
              <Input
                id="yt-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={YOUTUBE_TITLE_LIMIT}
                placeholder="Video title"
              />
              <p className="text-xs text-muted-foreground">{title.length}/{YOUTUBE_TITLE_LIMIT}</p>
            </div>
          )}

          {canPickSlide && (
            <fieldset className="space-y-2 border-0 p-0">
              <legend className="text-sm font-semibold">Slides</legend>
              <p className="text-xs text-muted-foreground">
                All slides are selected. Pick one to post only that picture.
              </p>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Slides">
                <button
                  type="button"
                  role="radio"
                  aria-checked={slideChoice === 'all'}
                  onClick={() => setSlideChoice('all')}
                  className={`rounded-md border px-3 py-2 text-xs ${slideChoice === 'all' ? 'border-primary bg-primary/10 font-medium' : 'border-black/15'}`}
                >
                  All slides
                </button>
                {slides.map((url, index) => {
                  const number = index + 1
                  const selected = slideChoice === number
                  return (
                    <button
                      key={`${number}-${url}`}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={`Slide ${number}`}
                      onClick={() => setSlideChoice(number)}
                      className={`flex w-16 flex-col items-center gap-1 rounded-md border p-1 text-xs ${selected ? 'border-primary bg-primary/10 font-medium' : 'border-black/15'}`}
                    >
                      {/* The picture is already the slide the publisher will send. */}
                      <img src={url} alt="" className="h-14 w-full rounded-sm object-cover" />
                      {number}
                    </button>
                  )
                })}
              </div>
            </fieldset>
          )}

          {shownNote && (
            <p role="note" className="rounded-md border border-warning/30 bg-warning/[0.08] px-3 py-2 text-xs text-warning">
              {shownNote}
            </p>
          )}

          {/* Caption / text */}
          <div className="space-y-2">
            <Label htmlFor="caption" className="text-sm font-semibold">
              {platform === 'linkedin' ? 'Commentary' : platform === 'x' ? 'Tweet' : 'Caption'}
            </Label>
            <Textarea
              id="caption"
              value={caption}
              onChange={(e) => {
                setCaption(e.target.value)
                setSeedWasShortened(false)
              }}
              minRows={4}
              maxRows={10}
              expandLabel="Edit caption"
              placeholder={`Write your ${platformName} post...`}
              className="resize-none"
            />
            <div className="flex items-start justify-between gap-3">
              <p className={`text-xs ${overBy > 0 ? 'text-destructive font-medium' : 'text-muted-foreground'}`}>
                {usedLength}/{effectiveLimit}
                {sourcesCost > 0 && ` (${sourcesCost} reserved for sources)`}
                {photoCost > 0 && ` (${photoCost} reserved for the photo credit)`}
                {overBy > 0 && ` — ${overBy} over ${platformName}'s limit`}
              </p>
              <div className="flex items-center gap-3 shrink-0">
                {(overBy > 0 || seedWasShortened) && (
                  <PlainButton
                    type="button"
                    onClick={rewriteToFit}
                    disabled={isRewriting}
                    className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
                  >
                    {isRewriting ? 'Writing…' : `Write a version for ${platformName}`}
                  </PlainButton>
                )}
                {overBy > 0 && (
                  <PlainButton
                    type="button"
                    onClick={() => {
                      const { body, held, limit } = heldCredits()
                      if (creditsLeaveNoRoom(held, limit)) return
                      const fit = fitCaption(body, platform, limit)
                      setCaption(withCredits(fit.text, held))
                      setSeedWasShortened(fit.trimmed)
                      setRequiredSourcesDoNotFit(fit.droppedSources)
                      setRewriteNote(null)
                    }}
                    className="text-xs font-medium text-muted-foreground hover:underline"
                  >
                    Just trim it
                  </PlainButton>
                )}
              </div>
            </div>
            {rewriteNote && (
              <p className="text-xs text-warning">{rewriteNote}</p>
            )}
            {!rewriteNote && seedWasShortened && overBy <= 0 && (
              <p className="text-xs text-warning">
                This was cut off to fit {platformName}&apos;s {captionLimit}-character limit, so it
                stops mid-thought. Use <span className="font-medium">Write a version for {platformName}</span>{' '}
                for a caption written for {platformName}.
              </p>
            )}
            {requiredSourcesDoNotFit && (
              <p className="text-xs text-destructive font-medium">
                The required source list cannot fit on {platformName}. Choose another destination.
              </p>
            )}
          </div>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={includeSources}
              onChange={(e) => setIncludeSources(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-black/20 accent-primary"
            />
            <span className="text-xs leading-relaxed">
              <span className="font-medium">Add the source list to this post</span>
              <span className="block text-muted-foreground">
                Off by default. When on, the source website names are added at the end of your
                caption and count towards {platformName}&apos;s {captionLimit}-character limit.
                Repeated websites are shown once. Clients on a regulated plan always publish with
                their sources.
              </span>
            </span>
          </label>

          {includeSources && (
            <div className="rounded-lg border border-black/10 bg-muted/40 p-3">
              {sourcesLine ? (
                <>
                  <p className="text-xs font-medium text-muted-foreground">
                    Added at the end of your caption when you post — {sourcesCost} of{' '}
                    {platformName}&apos;s {captionLimit} characters
                  </p>
                  <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
                    {sourcesLine.trim()}
                  </p>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No source list came with this piece, so there is nothing to show here. A client on
                  a regulated plan still publishes with the sources held on their record.
                </p>
              )}
            </div>
          )}

          {photoBlock && (
            <div className="rounded-lg border border-black/10 bg-muted/40 p-3" data-testid="photo-credit-preview">
              <p className="text-xs font-medium text-muted-foreground">
                Photo credit — added at the end of your caption when you post, because a slide uses a
                photo found on the web ({photoCost} of {platformName}&apos;s {captionLimit} characters)
              </p>
              <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
                {photoBlock}
              </p>
            </div>
          )}

          {/* YouTube privacy */}
          {platform === 'youtube' && (
            <div className="space-y-2">
              <Label className="text-sm font-semibold">Privacy</Label>
              <Select value={privacy} onValueChange={setPrivacy}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="theme-creator">
                  <SelectItem value="public">Public</SelectItem>
                  <SelectItem value="unlisted">Unlisted</SelectItem>
                  <SelectItem value="private">Private</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => void handleSubmit()}
            disabled={overBy > 0 || requiredSourcesDoNotFit}
            title={
              requiredSourcesDoNotFit
                ? `The required source list cannot fit on ${platformName}.`
                : overBy > 0
                  ? `Too long for ${platformName} by ${overBy} characters.`
                  : undefined
            }
            className="bg-primary hover:bg-primary/85 text-white"
          >
            Post to {platformName}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
