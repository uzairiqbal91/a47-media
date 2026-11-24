'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, Download, Loader2, Send, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { defaultCreatorVideoSocialDraft, type CreatorSocialPlatform, type CreatorVideoSocialDraftInput, type CreatorVideoSocialPost } from '@/lib/social/creator-video-contract'
import type { BrandAd, BrandImage } from '@/lib/workspace/brand-ads'
import { ClientPageTitle } from './ClientPageTitle'

/**
 * ENG-2116 — a brand's Ads page: each ad made in chat for this brand, to play, download, read its ad check,
 * and post to the brand's own connected accounts (`/api/w/[workspaceId]/ads/[id]/social`). Making ads stays
 * in chat.
 *
 * ENG-2202: below the ads, the pictures made in chat for this brand, to view, download and post with the same
 * post box (`/api/w/[workspaceId]/images/[id]/social`). A picture posts to Instagram or TikTok; YouTube takes
 * no pictures.
 */

const PLATFORM_NAMES: Record<CreatorSocialPlatform, string> = { instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube' }
const POSTABLE: readonly CreatorSocialPlatform[] = ['instagram', 'tiktok', 'youtube']
const PICTURE_POSTABLE: readonly CreatorSocialPlatform[] = ['instagram', 'tiktok']

/** What the post box posts: an ad video, or (ENG-2202) a picture. */
type PostTarget = { kind: 'ad' | 'picture'; id: string }

/** One post on one platform, as both routes report it. */
type PostRow = Pick<CreatorVideoSocialPost, 'attempt_id' | 'platform' | 'status' | 'url' | 'error_message'>

/** `draft` is an ad's saved post (its caption, cover and settings); `caption` is a picture's. */
type SocialState = { posts: PostRow[]; draft?: CreatorVideoSocialDraftInput | null; caption?: string; refused?: Array<{ platform: string; error: string }> }

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Something went wrong. Try again.')
  return body as T
}

function adLabel(ad: BrandAd): string {
  const when = new Date(ad.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  return ad.durationSec ? `Ad · ${when} · ${ad.durationSec}s` : `Ad · ${when}`
}

function PostPanel({ workspaceId, target, connectedPlatforms }: { workspaceId: string; target: PostTarget; connectedPlatforms: string[] }) {
  const picture = target.kind === 'picture'
  const endpoint = picture ? `/api/w/${workspaceId}/images/${target.id}/social` : `/api/w/${workspaceId}/ads/${target.id}/social`
  const available = (picture ? PICTURE_POSTABLE : POSTABLE).filter((platform) => connectedPlatforms.includes(platform))
  const [platforms, setPlatforms] = useState<CreatorSocialPlatform[]>([])
  const [caption, setCaption] = useState('')
  const [youtubeTitle, setYoutubeTitle] = useState('')
  // TikTok asks the person to choose who sees a post; it starts as only me, as in the personal flow.
  const [tiktokPublic, setTiktokPublic] = useState(false)
  const [posts, setPosts] = useState<PostRow[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const uploading = posts.some((post) => post.status === 'uploading')
  // ENG-2328: the ad's saved post. Undefined until it has loaded; null when there is none.
  const savedDraft = useRef<CreatorVideoSocialDraftInput | null | undefined>(undefined)
  const filled = useRef(false)

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const data = await requestJson<SocialState>(endpoint, { signal, cache: 'no-store' })
    setPosts(data.posts ?? [])
    savedDraft.current = data.draft ?? null
    // Filled once, so a box the person has cleared stays empty. A picture keeps the caption it was last
    // posted with; an ad has the caption its automation or the chat saved.
    if (filled.current) return
    filled.current = true
    const savedCaption = data.draft?.caption || data.caption
    if (savedCaption) setCaption((current) => current || savedCaption)
    const savedTitle = data.draft?.settings.youtube.title
    if (savedTitle) setYoutubeTitle((current) => current || savedTitle)
  }, [endpoint])

  useEffect(() => {
    const controller = new AbortController()
    refresh(controller.signal).catch(() => {})
    return () => controller.abort()
  }, [refresh])

  useEffect(() => {
    if (!uploading) return
    const timer = setInterval(() => { refresh().catch(() => {}) }, 5000)
    return () => clearInterval(timer)
  }, [uploading, refresh])

  if (available.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Connect {picture ? 'Instagram or TikTok' : 'Instagram, TikTok or YouTube'} on the <Link href={`/w/${workspaceId}/channels`} className="font-semibold text-foreground underline-offset-4 hover:underline">Channels</Link> page to post this {picture ? 'picture' : 'ad'}.
      </p>
    )
  }

  const posted = (platform: CreatorSocialPlatform) => posts.find((post) => post.platform === platform && post.status !== 'failed')
  const toggle = (platform: CreatorSocialPlatform) =>
    setPlatforms((current) => (current.includes(platform) ? current.filter((p) => p !== platform) : [...current, platform]))
  const ready = !busy && !uploading && platforms.length > 0 && caption.trim().length > 0
    && (!platforms.includes('youtube') || youtubeTitle.trim().length > 0)

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      let body: Record<string, unknown>
      if (picture) {
        body = { caption: caption.trim(), platforms, tiktokPublic }
      } else {
        // The saved cover, crop and settings stay; posting replaces the whole saved post.
        if (savedDraft.current === undefined) await refresh()
        const saved = savedDraft.current ?? defaultCreatorVideoSocialDraft()
        const { youtube, tiktok } = saved.settings
        const draft: CreatorVideoSocialDraftInput = {
          ...saved,
          caption: caption.trim(),
          platforms,
          settings: {
            youtube: { ...youtube, title: youtubeTitle.trim() || youtube.title },
            // The box shows who sees a TikTok post only when it posts to TikTok.
            tiktok: platforms.includes('tiktok') ? { ...tiktok, privacy: tiktokPublic ? 'PUBLIC_TO_EVERYONE' : 'SELF_ONLY' } : tiktok,
          },
        }
        body = { draft, platforms }
      }
      const data = await requestJson<SocialState>(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      setPosts(data.posts ?? [])
      if (data.draft) savedDraft.current = data.draft
      setPlatforms([])
      const refused = data.refused ?? []
      if (refused.length > 0) {
        setError(refused.map((item) => `${PLATFORM_NAMES[item.platform as CreatorSocialPlatform] ?? item.platform}: ${item.error}`).join(' '))
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not post. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="mb-1 text-sm font-semibold text-foreground">Post to</legend>
        {available.map((platform) => {
          const done = posted(platform)
          return (
            <label
              key={platform}
              className={cn(
                'flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-border px-3 text-sm',
                done && 'cursor-default opacity-60',
              )}
            >
              <input
                type="checkbox"
                checked={platforms.includes(platform)}
                disabled={Boolean(done) || busy}
                onChange={() => toggle(platform)}
              />
              {PLATFORM_NAMES[platform]}
              {done?.status === 'completed' && <span className="text-muted-foreground">· Posted</span>}
              {done?.status === 'uploading' && <span className="text-muted-foreground">· Posting…</span>}
            </label>
          )
        })}
      </fieldset>
      <label className="block space-y-1 text-sm">
        <span className="font-semibold text-foreground">Caption</span>
        <textarea
          value={caption}
          onChange={(event) => setCaption(event.target.value)}
          rows={3}
          maxLength={2200}
          className="w-full rounded-control border border-border bg-background p-2 text-sm"
        />
      </label>
      {platforms.includes('youtube') && (
        <label className="block space-y-1 text-sm">
          <span className="font-semibold text-foreground">YouTube title</span>
          <input
            value={youtubeTitle}
            onChange={(event) => setYoutubeTitle(event.target.value)}
            maxLength={100}
            className="w-full rounded-control border border-border bg-background p-2 text-sm"
          />
        </label>
      )}
      {platforms.includes('tiktok') && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={tiktokPublic} onChange={(event) => setTiktokPublic(event.target.checked)} />
          Post publicly on TikTok (otherwise only you can see it)
        </label>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {posts.filter((post) => post.status === 'failed').map((post) => (
        <p key={post.attempt_id} className="text-sm text-destructive">
          {PLATFORM_NAMES[post.platform]}: {post.error_message ?? 'Posting failed.'} You can try again.
        </p>
      ))}
      {posts.filter((post) => post.status === 'completed' && post.url).map((post) => (
        <a key={post.attempt_id} href={post.url!} target="_blank" rel="noreferrer" className="block text-sm font-semibold text-foreground underline-offset-4 hover:underline">
          View on {PLATFORM_NAMES[post.platform]}
        </a>
      ))}
      <Button onClick={submit} disabled={!ready}>
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
        Post
      </Button>
    </div>
  )
}

function pictureLabel(image: BrandImage): string {
  const when = new Date(image.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  return `Picture · ${when}`
}

function BrandPictures({ workspaceId, images, canPost, connectedPlatforms }: { workspaceId: string; images: BrandImage[]; canPost: boolean; connectedPlatforms: string[] }) {
  return (
    <section className="space-y-3" aria-labelledby="brand-pictures">
      <h2 id="brand-pictures" className="text-base font-semibold text-foreground">Pictures</h2>
      <p className="text-sm text-muted-foreground">Pictures made in chat for this brand. Post one to the brand&apos;s Instagram or TikTok, or download it.</p>
      <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {images.map((image) => (
          <li key={image.id} className="space-y-3 rounded-card border border-border bg-card p-4">
            <p className="text-sm font-semibold text-foreground">{pictureLabel(image)}</p>
            {image.viewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={image.viewUrl} alt={image.prompt} loading="lazy" decoding="async" className="max-h-[480px] w-full rounded-control bg-muted object-contain" />
            ) : (
              <p className="text-sm text-muted-foreground">This picture is still being saved. Refresh in a minute.</p>
            )}
            {image.downloadUrl && (
              <a href={image.downloadUrl} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-foreground underline-offset-4 hover:underline">
                <Download className="size-4" aria-hidden /> Download
              </a>
            )}
            {canPost && image.postable && <PostOpener workspaceId={workspaceId} target={{ kind: 'picture', id: image.id }} connectedPlatforms={connectedPlatforms} />}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The post form loads its status only when opened, so the page does not ask for every ad on load. */
function PostOpener({ workspaceId, target, connectedPlatforms }: { workspaceId: string; target: PostTarget; connectedPlatforms: string[] }) {
  const [open, setOpen] = useState(false)
  if (!open) {
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Send className="size-4" aria-hidden /> {target.kind === 'picture' ? 'Post this picture' : 'Post this ad'}
      </Button>
    )
  }
  return <PostPanel workspaceId={workspaceId} target={target} connectedPlatforms={connectedPlatforms} />
}

export function ClientAds({
  workspaceId,
  ads,
  images = [],
  canPost,
  connectedPlatforms,
}: {
  workspaceId: string
  ads: BrandAd[]
  images?: BrandImage[]
  canPost: boolean
  connectedPlatforms: string[]
}) {
  return (
    <div className="space-y-6">
      <ClientPageTitle>Ads</ClientPageTitle>
      {ads.length === 0 && images.length > 0 ? null : ads.length === 0 ? (
        <p className="rounded-card border border-border bg-card p-4 text-sm text-muted-foreground">
          No ads yet. Ask A47 in Claude or ChatGPT to make an ad for this brand, and it shows up here.
        </p>
      ) : (
        <ul className="grid gap-6 md:grid-cols-2">
          {ads.map((ad) => (
            <li key={ad.id} className="space-y-3 rounded-card border border-border bg-card p-4">
              <p className="text-sm font-semibold text-foreground">{adLabel(ad)}</p>
              {ad.playUrl ? (
                <video src={ad.playUrl} controls playsInline preload="metadata" className="max-h-[480px] w-full rounded-control bg-black object-contain" />
              ) : (
                <p className="text-sm text-muted-foreground">This ad is still being saved. Refresh in a minute.</p>
              )}
              {ad.check && (
                <div className="space-y-1 text-sm">
                  <p className="flex items-center gap-1.5 font-semibold text-foreground">
                    {ad.check.passed
                      ? <CheckCircle2 className="size-4" aria-hidden />
                      : <TriangleAlert className="size-4" aria-hidden />}
                    {ad.check.passed ? 'Ad check: passed' : 'Ad check: needs fixes'}
                  </p>
                  <p className="whitespace-pre-line text-muted-foreground">{ad.check.text}</p>
                </div>
              )}
              {ad.downloadUrl && (
                <a href={ad.downloadUrl} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-foreground underline-offset-4 hover:underline">
                  <Download className="size-4" aria-hidden /> Download
                </a>
              )}
              {ad.captionNote && <p className="text-sm text-muted-foreground">{ad.captionNote}</p>}
              {canPost && ad.postable && <PostOpener workspaceId={workspaceId} target={{ kind: 'ad', id: ad.id }} connectedPlatforms={connectedPlatforms} />}
            </li>
          ))}
        </ul>
      )}
      {images.length > 0 && <BrandPictures workspaceId={workspaceId} images={images} canPost={canPost} connectedPlatforms={connectedPlatforms} />}
    </div>
  )
}
