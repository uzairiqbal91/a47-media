'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, Check, Copy, Download, ExternalLink, Loader2, Send, Smartphone, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { RecipeDialogFrame, type RecipeDialogFrameProps } from '@/components/creation/recipe-dialog'
import { RecipeSectionLabel, RECIPE_STAGE_SECONDARY } from '@/components/creation/recipe-panel'
import { Button, buttonKindVariants } from '@/components/ui/button'
import { DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { useSocialConnections } from '@/hooks/use-social-connections'
import { postingErrorForViewer } from '@/lib/social/post-helpers'
import { captionLength, platformCaptionLimit } from '@/lib/social/fit-caption'
import { downloadFile } from '@/lib/downloads'
import { defaultCreatorVideoSocialDraft, type CreatorSocialPlatform, type CreatorVideoSocialDraftInput, type CreatorVideoSocialPost, type CreatorVideoSocialResponse } from '@/lib/social/creator-video-contract'
import type { VideoPreviewItem } from './VideoPreviewDialog'
import { cn } from '@/lib/utils'
import { PlainButton } from '@/components/ui/plain-button'

type DraftInput = CreatorVideoSocialDraftInput
type SocialResponse = CreatorVideoSocialResponse
const CHANNELS: { id: CreatorSocialPlatform; label: string }[] = [
  { id: 'instagram', label: 'Instagram Reels' }, { id: 'tiktok', label: 'TikTok' }, { id: 'youtube', label: 'YouTube Shorts' },
]
const FIELD = 'border-transparent bg-stage-foreground/[0.06] text-stage-foreground placeholder:text-stage-muted focus-visible:ring-stage-accent'
const SECONDARY = cn(buttonKindVariants({ kind: 'outline' }), RECIPE_STAGE_SECONDARY)

function initialDraft(item: VideoPreviewItem): DraftInput {
  return defaultCreatorVideoSocialDraft(item.title.slice(0, 100))
}
// A draft first written by the vertical crop has the database's empty YouTube title; give it the video's, as a new draft gets.
function loadedDraft(saved: DraftInput | null, item: VideoPreviewItem): DraftInput {
  if (!saved) return initialDraft(item)
  if (saved.settings.youtube.title.trim()) return saved
  return { ...saved, settings: { ...saved.settings, youtube: { ...saved.settings.youtube, title: item.title.slice(0, 100) } } }
}
async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = await response.json()
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not complete this request. Try again.')
  return body as T
}
function changed(generationId: string) {
  window.dispatchEvent(new CustomEvent('creator-video-social-updated', { detail: { generationId } }))
}

export function CreatorVideoPostDialog({ open, item, onOpenChange, onCloseAutoFocus }: { open: boolean; item: VideoPreviewItem; onOpenChange: (open: boolean) => void; onCloseAutoFocus?: RecipeDialogFrameProps['onCloseAutoFocus'] }) {
  const router = useRouter()
  const { connections, isConnected, needsReconnect, loading: connectionsLoading, error: connectionError, refresh: refreshConnections } = useSocialConnections()
  const [clockZone, setClockZone] = useState<string | null>(null)
  useEffect(() => {
    try { setClockZone(Intl.DateTimeFormat().resolvedOptions().timeZone || null) } catch { setClockZone(null) }
  }, [])
  const [draft, setDraft] = useState<DraftInput>(() => initialDraft(item))
  const [posts, setPosts] = useState<CreatorVideoSocialPost[]>([])
  const [mediaUrl, setMediaUrl] = useState(item.mediaUrl)
  const [verticalUrl, setVerticalUrl] = useState<string | null>(null)
  const [coverUrl, setCoverUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [hydrated, setHydrated] = useState(false)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [observationError, setObservationError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [dimensions, setDimensions] = useState<{ width: number; height: number; duration: number } | null>(null)
  const [safeZones, setSafeZones] = useState(false)
  const [frames, setFrames] = useState<{ seconds: number; url: string }[]>([])
  const [phoneOptions, setPhoneOptions] = useState(false)
  const [previewError, setPreviewError] = useState(false)
  const [newTag, setNewTag] = useState('')
  const mounted = useRef(true)
  const savedDraft = useRef(JSON.stringify(initialDraft(item)))
  const framesVideo = useRef<HTMLVideoElement>(null)
  const previewVideo = useRef<HTMLVideoElement>(null)
  const coverInput = useRef<HTMLInputElement>(null)
  const endpoint = `/api/ai-videos/${item.id}/social`
  const active = posts.some(post => post.status === 'uploading')
  const completed = posts.filter(post => post.status === 'completed')
  const failed = posts.filter(post => post.status === 'failed')
  const failedAttempts = failed.map(post => post.attempt_id).join('|')
  const allCompleted = draft.platforms.length > 0 && draft.platforms.every(platform => posts.some(post => post.platform === platform && post.status === 'completed'))
  const selectedLimit = Math.min(...(draft.platforms.length ? draft.platforms : ['instagram' as const]).map(platformCaptionLimit))
  const usedLength = Math.max(...(draft.platforms.length ? draft.platforms : ['instagram' as const]).map(platform => captionLength(draft.caption, platform)))
  const vertical = Boolean(draft.vertical_path && verticalUrl) || Boolean(dimensions && dimensions.height > dimensions.width && Math.abs(dimensions.width / dimensions.height - 9 / 16) < 0.03)
  const eligiblePlatforms = draft.platforms.filter(platform => !posts.some(post => post.platform === platform && post.status !== 'failed'))
  const accountReady = (platform: string) => isConnected(platform) && !needsReconnect(platform)
  const ready = hydrated && !loading && !busy && !active && !connectionsLoading && !connectionError && vertical && usedLength <= selectedLimit && Boolean(draft.caption.trim()) && eligiblePlatforms.length > 0 && eligiblePlatforms.every(accountReady)

  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setLoading(true); setHydrated(false); setError(null); setObservationError(null); setPreviewError(false); setPosts([]); setDraft(initialDraft(item)); setMediaUrl(item.mediaUrl); setDimensions(null); setVerticalUrl(null); setCoverUrl(null); setFrames([])
    void jsonRequest<SocialResponse>(endpoint, { signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return
      const loaded = loadedDraft(data.draft, item)
      savedDraft.current = JSON.stringify(loaded); setDraft(loaded); setPosts(data.posts); setMediaUrl(data.mediaUrl ?? item.mediaUrl); setVerticalUrl(data.verticalUrl ?? null); setCoverUrl(data.coverUrl ?? null); setHydrated(true)
      const returnUrl = new URL(window.location.href)
      if (returnUrl.searchParams.get('postVideo') === item.id) {
        returnUrl.searchParams.delete('postVideo')
        window.history.replaceState(window.history.state, '', returnUrl.pathname + returnUrl.search + returnUrl.hash)
      }
    }).catch(reason => { if (!controller.signal.aborted) setError(reason.message) }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [open, item.id, endpoint, reload])

  useEffect(() => {
    const video = previewVideo.current
    if (hydrated && video && video.readyState >= 1) {
      setDimensions({ width: video.videoWidth, height: video.videoHeight, duration: video.duration })
    }
  }, [hydrated, mediaUrl, verticalUrl])

  useEffect(() => {
    if (!open || !active) return
    const controller = new AbortController()
    let polling = false
    const timer = setInterval(() => {
      if (polling) return
      polling = true
      void jsonRequest<SocialResponse>(endpoint, { signal: controller.signal }).then(data => {
        if (controller.signal.aborted) return
        setPosts(data.posts); setObservationError(null); changed(item.id)
      }).catch(() => {
        if (!controller.signal.aborted) setObservationError('We could not check the latest posting status. We are checking again; do not resubmit your video.')
      }).finally(() => { polling = false })
    }, 5000)
    return () => { clearInterval(timer); controller.abort() }
  }, [open, active, endpoint, item.id])

  useEffect(() => {
    if (!open || !hydrated || !failedAttempts) return
    void refreshConnections()
  }, [open, hydrated, failedAttempts, refreshConnections])

  const update = (value: Partial<DraftInput>) => setDraft(current => ({ ...current, ...value }))
  const save = async () => {
    const data = await jsonRequest<SocialResponse>(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draft }) })
    if (data.draft) setDraft(data.draft)
    savedDraft.current = JSON.stringify(data.draft ?? draft)
    setPosts(data.posts); setCoverUrl(data.coverUrl ?? coverUrl); changed(item.id)
    return data
  }
  const run = async (action: string, task: () => Promise<void>) => {
    if (busy) return
    setBusy(action); setError(null)
    try { await task() } catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : 'Could not complete this request.') }
    finally { if (mounted.current) setBusy(null) }
  }
  const post = (platforms: CreatorSocialPlatform[]) => run('post', async () => {
    const data = await jsonRequest<SocialResponse>(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draft, platforms }) })
    if (data.draft) setDraft(data.draft)
    savedDraft.current = JSON.stringify(data.draft ?? draft)
    setPosts(data.posts); changed(item.id)
  })
  const connect = (platform: CreatorSocialPlatform) => run('connect', async () => {
    await save()
    const returnTo = new URL('/dashboard/library', window.location.origin)
    returnTo.searchParams.set('postVideo', item.id)
    const data = await jsonRequest<{ auth_url: string }>('/api/social/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ platform, returnTo: returnTo.pathname + returnTo.search }) })
    window.location.assign(data.auth_url)
  })
  const crop = () => run('crop', async () => {
    const data = await jsonRequest<{ vertical_path: string; mediaUrl: string }>(`${endpoint}/crop`, { method: 'POST' })
    update({ vertical_path: data.vertical_path, cover_path: null, cover_seconds: 0 }); setVerticalUrl(data.mediaUrl); setCoverUrl(null); setFrames([])
  })
  const uploadCover = (file: File) => run('cover', async () => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 1_500_000) throw new Error('Choose a JPG, PNG or WebP under 1.5 MB.')
    const form = new FormData(); form.append('file', file)
    const data = await jsonRequest<{ url: string }>('/api/ai-videos/upload-frame', { method: 'POST', body: form })
    update({ cover_path: data.url }); setCoverUrl(data.url)
  })
  const copyCaption = () => run('copy', async () => { await navigator.clipboard.writeText(draft.caption); toast.success('Caption copied') })
  const nativeShare = () => run('share', async () => {
    if (!navigator.share || !navigator.canShare || !(verticalUrl ?? mediaUrl)) throw new Error('Device sharing is unavailable. Download the video and copy your caption.')
    const response = await fetch((verticalUrl ?? mediaUrl)!)
    if (!response.ok) throw new Error('Could not prepare your video. Use Download MP4 instead.')
    const file = new File([await response.blob()], `${item.title.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 64) || 'video'}.mp4`, { type: 'video/mp4' })
    if (!navigator.canShare({ files: [file] })) throw new Error('This browser cannot share video files. Download the video and copy your caption.')
    try { await navigator.share({ files: [file], text: draft.caption, title: item.title }) } catch (reason) { if (!(reason instanceof Error && reason.name === 'AbortError')) throw reason }
  })
  const close = (next: boolean) => {
    if (next) { onOpenChange(true); return }
    if (busy) {
      setError('Please wait until this step finishes.')
      return
    }
    if (hydrated && !active && JSON.stringify(draft) !== savedDraft.current) {
      void run('save', async () => {
        try { await save() } catch (reason) {
          throw new Error(`Could not save your changes. Please retry closing. ${reason instanceof Error ? reason.message : ''}`)
        }
        onOpenChange(false)
      })
    } else onOpenChange(false)
  }
  const goLibrary = () => { onOpenChange(false); router.push('/dashboard/library') }
  const drawFrames = useCallback(async () => {
    const video = framesVideo.current
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return
    const result: { seconds: number; url: string }[] = []
    try {
      for (const fraction of [0.05, 0.5, 0.85]) {
        const seconds = Math.max(0, Math.min(video.duration - 0.05, video.duration * fraction))
        await new Promise<void>((resolve, reject) => {
          const finish = () => { clearTimeout(timer); video.removeEventListener('seeked', finish); resolve() }
          const timer = setTimeout(() => { video.removeEventListener('seeked', finish); reject(new Error('Frame unavailable')) }, 5000)
          video.addEventListener('seeked', finish, { once: true }); video.currentTime = seconds
        })
        const canvas = document.createElement('canvas'); canvas.width = 180; canvas.height = Math.round(180 * video.videoHeight / video.videoWidth)
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
        result.push({ seconds, url: canvas.toDataURL('image/jpeg', 0.8) })
      }
      if (mounted.current) setFrames(result)
    } catch { /* Cross-origin media may disallow canvas. The frame time control remains usable. */ }
  }, [])

  const selectedCover = coverUrl ?? frames.find(frame => frame.seconds === draft.cover_seconds)?.url ?? item.posterUrl
  const source = verticalUrl ?? mediaUrl
  const previewRatio = dimensions && dimensions.width > 0 && dimensions.height > 0 ? dimensions.width / dimensions.height : 9 / 16
  return (
    <RecipeDialogFrame open={open} onOpenChange={close} onCloseAutoFocus={onCloseAutoFocus} pinPanelActions returnFocus={() => document.querySelector<HTMLElement>(`[data-media-key="${CSS.escape(item.key)}"]`)} closeLabel="Close post" mediaLabel="Post video preview" backdropSrc={selectedCover}
      media={<div className="flex h-full min-h-0 w-full items-center justify-center [container-type:size]">
        <div className="relative max-h-full max-w-full" style={{ aspectRatio: previewRatio, width: `min(100cqw, calc(100cqh * ${previewRatio}))` }}>
          <video ref={previewVideo} key={source} src={source ?? undefined} poster={selectedCover ?? undefined} controls playsInline preload="metadata" aria-label={`Preview ${item.title}`} className="h-full max-h-full w-full max-w-full rounded-card object-contain" onLoadedMetadata={event => { const video = event.currentTarget; setPreviewError(false); setDimensions({ width: video.videoWidth, height: video.videoHeight, duration: video.duration }) }} onError={() => { if (mounted.current) setPreviewError(true) }} />
          {safeZones && <div aria-hidden="true" className="pointer-events-none absolute inset-x-[8%] inset-y-[12%] rounded-control border border-dashed border-white/70" />}
        </div>
      </div>}
      mediaFooter={<div className="flex max-w-full flex-col items-center gap-2">
        <p className="type-title-md max-w-full break-words text-center text-stage-foreground">{item.title}</p>
        <label className="type-body-sm flex items-center gap-2 text-stage-muted"><input type="checkbox" checked={safeZones} onChange={event => setSafeZones(event.target.checked)} className="accent-primary" />Show safe zones</label>
      </div>}>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-6 pb-6 pt-7">
          <header className="space-y-2"><DialogTitle className="type-heading-md text-stage-foreground">{allCompleted ? 'Your video is live' : active ? 'Getting it out there' : 'Post your video'}</DialogTitle><DialogDescription className="type-body-sm break-words text-stage-muted">{item.title}. {active ? 'Your video is still being sent. You can return to your library.' : allCompleted ? 'Your channel links are below.' : 'Choose your channels, caption and cover.'}</DialogDescription></header>
          {loading && <p role="status" className="type-body-sm flex items-center gap-2 text-stage-muted"><Loader2 className="size-4 animate-spin" />Loading your draft…</p>}
          {observationError && <p role="status" className="type-body-sm break-words text-stage-muted">{observationError}</p>}
          {error && <p role="alert" className="type-body-sm break-words text-stage-destructive">{error}</p>}{!loading && !hydrated && <Button className={SECONDARY} onClick={() => setReload(current => current + 1)}>Reload draft</Button>}
          {!loading && posts.length > 0 && <section className="space-y-3" aria-label="Posting status">
            {posts.map(post => <div key={post.platform} className="flex min-w-0 items-center gap-3 rounded-control bg-stage-foreground/[0.06] p-3">
              {post.status === 'completed' ? <Check className="size-4 shrink-0 text-stage-accent" /> : post.status === 'uploading' ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <AlertCircle className="size-4 shrink-0 text-stage-destructive" />}
              <div className="min-w-0 flex-1"><p className="type-body-sm">{CHANNELS.find(channel => channel.id === post.platform)?.label}</p><p className="type-caption break-words text-stage-muted">{post.status === 'completed' ? 'Posted' : post.status === 'uploading' ? 'Posting… Awaiting confirmation' : `${postingErrorForViewer(post.error_message, new Date(), clockZone) ?? 'Post failed. Your draft is saved.'}${!connectionsLoading && !accountReady(post.platform) ? ' Connect this channel again, then retry.' : ''}`}</p></div>
              {post.status === 'completed' && post.url && <a href={post.url} target="_blank" rel="noopener noreferrer" className={cn(SECONDARY, 'inline-flex shrink-0 items-center text-xs')} aria-label={`View ${post.platform} post`}><ExternalLink className="size-4" />View</a>}
            </div>)}
            {!active && failed.length > 0 && <Button className={SECONDARY} disabled={!ready} onClick={() => void post(failed.filter(row => draft.platforms.includes(row.platform) && accountReady(row.platform)).map(row => row.platform))}>Retry failed channels</Button>}
          </section>}
          {!loading && hydrated && !allCompleted && !active && <fieldset disabled={Boolean(busy)} className="min-w-0 space-y-6 disabled:opacity-70">
            <section><RecipeSectionLabel>Caption <span className="sr-only">editor</span></RecipeSectionLabel><label htmlFor="creator-video-caption" className="sr-only">Caption</label><Textarea id="creator-video-caption" value={draft.caption} onChange={event => update({ caption: event.target.value })} className={cn(FIELD, 'min-h-28 resize-y')} /><p className={cn('type-caption mt-2 text-right', usedLength > selectedLimit ? 'text-stage-destructive' : 'text-stage-muted')}>{usedLength.toLocaleString()} / {selectedLimit.toLocaleString()}</p>
              <div className="mt-3 flex items-center gap-2"><Input aria-label="Add hashtag" value={newTag} onChange={event => setNewTag(event.target.value)} placeholder="Add a hashtag" className={cn(FIELD, 'min-w-0 flex-1')} /><Button className={cn(SECONDARY, 'shrink-0')} disabled={!newTag.trim()} onClick={() => { const tag = '#' + newTag.trim().replace(/^#+/, '').replace(/\s+/g, ''); update({ caption: draft.caption.trimEnd() + (draft.caption.trim() ? '\n' : '') + tag }); setNewTag('') }}>Add</Button></div>
            </section>
            <section><RecipeSectionLabel>Channels</RecipeSectionLabel>{connectionsLoading ? <p role="status" className="type-body-sm text-stage-muted">Loading accounts…</p> : connectionError ? <div><p role="alert" className="type-body-sm text-stage-destructive">{connectionError}</p><Button className={SECONDARY} onClick={() => void refreshConnections()}>Reload accounts</Button></div> : <div className="space-y-2">{CHANNELS.map(channel => <div key={channel.id} className="flex min-w-0 items-center gap-2 rounded-control bg-stage-foreground/[0.06] p-3"><label className="flex min-w-0 flex-1 items-center gap-2"><input type="checkbox" aria-label={channel.label} checked={draft.platforms.includes(channel.id)} disabled={(!accountReady(channel.id) && !draft.platforms.includes(channel.id)) || posts.some(post => post.platform === channel.id && post.status !== 'failed')} onChange={event => update({ platforms: event.target.checked ? [...draft.platforms, channel.id] : draft.platforms.filter(platform => platform !== channel.id) })} className="accent-primary" /><span className="min-w-0"><span className="type-body-sm block truncate">{channel.label}</span>{accountReady(channel.id) && <span className="type-caption block truncate text-stage-muted">{connections[channel.id]?.platform_username || 'Connected account'}</span>}</span></label>{!accountReady(channel.id) && <Button className={cn(SECONDARY, 'shrink-0 px-3')} onClick={() => void connect(channel.id)}>{needsReconnect(channel.id) ? 'Reconnect' : 'Connect'}</Button>}</div>)}</div>}</section>
            {!vertical && <section className="rounded-control bg-stage-foreground/[0.06] p-4"><RecipeSectionLabel>Vertical video needed</RecipeSectionLabel><p className="type-body-sm mb-3 text-stage-muted">Make a 9:16 centre crop for this posting flow. Your original stays in your library. No generation credits are charged.</p>{previewError && <p role="alert" className="type-body-sm mb-3 break-words text-stage-destructive">The preview could not be loaded. You can still make a vertical copy from the saved video.</p>}<Button className={cn(SECONDARY, 'w-full whitespace-normal')} disabled={(!dimensions && !previewError) || Boolean(busy)} onClick={() => void crop()}>{busy === 'crop' ? 'Preparing vertical copy…' : 'Use vertical crop'}</Button></section>}
            <section><RecipeSectionLabel>Cover</RecipeSectionLabel>{selectedCover && <img src={selectedCover} alt="Selected cover" className="mb-3 h-24 w-16 rounded-control object-cover" />}<div className="flex gap-2 overflow-x-auto">{frames.map(frame => <PlainButton type="button" key={frame.seconds} aria-label={`Cover at ${frame.seconds.toFixed(1)} seconds`} aria-pressed={!draft.cover_path && draft.cover_seconds === frame.seconds} onClick={() => { update({ cover_seconds: frame.seconds, cover_path: null }); setCoverUrl(null) }} className={cn('relative h-20 w-14 shrink-0 overflow-hidden rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent', !draft.cover_path && draft.cover_seconds === frame.seconds && 'ring-2 ring-stage-accent')}><img src={frame.url} alt="" className="size-full object-cover" /><span className="type-caption absolute inset-x-0 bottom-0 bg-black/70 py-0.5 text-white">{frame.seconds.toFixed(1)}s</span></PlainButton>)}</div>
              <label className="type-body-sm mt-3 block text-stage-muted" htmlFor="creator-cover-time">Frame time (seconds)</label><Input id="creator-cover-time" type="number" min={0} max={dimensions ? Math.max(0, dimensions.duration - 0.05) : undefined} step={0.1} value={draft.cover_seconds} onChange={event => { update({ cover_seconds: Number(event.target.value), cover_path: null }); setCoverUrl(null) }} className={cn(FIELD, 'mt-2')} />
              <input ref={coverInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-label="Upload cover image" onChange={event => { const file = event.target.files?.[0]; if (file) void uploadCover(file); event.target.value = '' }} /><Button className={cn(SECONDARY, 'mt-3 w-full')} onClick={() => coverInput.current?.click()}><Upload />Upload cover</Button><p className="type-caption mt-2 text-stage-muted">JPG, PNG or WebP under 1.5 MB. Cover support varies by channel.</p>
            </section>
            <details className="rounded-control bg-stage-foreground/[0.06] p-4"><summary className="type-body-sm cursor-pointer">Post settings</summary><div className="mt-4 space-y-4">{draft.platforms.includes('youtube') && <><label className="type-body-sm block">YouTube title<Input maxLength={100} value={draft.settings.youtube.title} onChange={event => update({ settings: { ...draft.settings, youtube: { ...draft.settings.youtube, title: event.target.value } } })} className={cn(FIELD, 'mt-2')} /></label><label className="type-body-sm block">YouTube visibility<select aria-label="YouTube visibility" className={cn(FIELD, 'mt-2 h-10 w-full rounded-control px-3')} value={draft.settings.youtube.privacy} onChange={event => update({ settings: { ...draft.settings, youtube: { ...draft.settings.youtube, privacy: event.target.value as DraftInput['settings']['youtube']['privacy'] } } })}><option value="public">Public</option><option value="unlisted">Unlisted</option><option value="private">Private</option></select></label></>}{draft.platforms.includes('tiktok') && <><label className="type-body-sm block">TikTok privacy<select aria-label="TikTok privacy" className={cn(FIELD, 'mt-2 h-10 w-full rounded-control px-3')} value={draft.settings.tiktok.privacy} onChange={event => update({ settings: { ...draft.settings, tiktok: { ...draft.settings.tiktok, privacy: event.target.value as DraftInput['settings']['tiktok']['privacy'] } } })}><option value="PUBLIC_TO_EVERYONE">Everyone</option><option value="MUTUAL_FOLLOW_FRIENDS">Friends</option><option value="SELF_ONLY">Only me</option></select></label>{(['allow_comment', 'allow_duet', 'allow_stitch'] as const).map(setting => <label key={setting} className="type-body-sm flex items-center justify-between gap-2">{setting === 'allow_comment' ? 'Allow comments' : setting === 'allow_duet' ? 'Allow Duet' : 'Allow Stitch'}<input type="checkbox" checked={draft.settings.tiktok[setting]} onChange={event => update({ settings: { ...draft.settings, tiktok: { ...draft.settings.tiktok, [setting]: event.target.checked } } })} className="accent-primary" /></label>)}<p className="type-caption text-stage-muted">Labelled as AI generated on TikTok.</p></>}</div></details>
          </fieldset>}
          {phoneOptions && <section aria-label="Share on your phone" className="space-y-2"><RecipeSectionLabel>Share on your phone</RecipeSectionLabel><p className="type-body-sm text-stage-muted">Download the video and copy your caption, then post from your preferred app.</p><Button className={cn(SECONDARY, 'w-full')} disabled={!source || Boolean(busy)} onClick={() => void downloadFile(source!, `video-${item.id.slice(0, 8)}.mp4`)}><Download />Download MP4</Button><Button className={cn(SECONDARY, 'w-full')} disabled={Boolean(busy)} onClick={() => void copyCaption()}><Copy />Copy caption</Button><Button className={cn(SECONDARY, 'w-full')} disabled={Boolean(busy)} onClick={() => void nativeShare()}><Smartphone />Share from this device</Button></section>}
        </div>
        <footer className="relative shrink-0 space-y-3 bg-stage-card px-6 pb-[max(24px,env(safe-area-inset-bottom))] pt-4">
          {busy && <p role="status" className="type-body-sm flex items-center gap-2 text-stage-muted"><Loader2 className="size-4 animate-spin" />{busy === 'crop' ? 'Preparing your vertical video…' : busy === 'connect' ? 'Saving your draft and opening account connection…' : busy === 'cover' ? 'Uploading cover…' : busy === 'post' ? 'Sending your video…' : busy === 'share' ? 'Preparing device sharing…' : 'Saving…'}</p>}
          {active || allCompleted ? <Button kind="primary" className={cn('w-full whitespace-normal')} onClick={goLibrary}>{active ? 'Back to library' : 'See in library'}</Button> : <><p className="type-caption text-stage-muted">{vertical ? '9:16 video' : 'Vertical copy needed'} · {draft.platforms.length ? `${draft.platforms.length} selected channel${draft.platforms.length > 1 ? 's' : ''}` : 'Select a channel'}</p><div className="grid grid-cols-2 gap-2"><Button className={cn(SECONDARY, 'w-full min-w-0 whitespace-normal px-3')} disabled={!hydrated || loading || Boolean(busy)} onClick={() => void run('save', async () => { await save(); toast.success('Draft saved'); goLibrary() })}>Save to drafts</Button><Button kind="primary" className={cn('w-full min-w-0 whitespace-normal px-3')} disabled={!ready} onClick={() => void post(eligiblePlatforms)}><Send />{completed.length > 0 ? 'Post remaining' : 'Post now'}</Button></div></>}
          <Button className={cn(SECONDARY, 'w-full whitespace-normal')} onClick={() => setPhoneOptions(current => !current)}><Smartphone />Share on phone</Button>
        </footer>
      </div>
      {source && <video key={`frames:${source}`} ref={framesVideo} src={source} crossOrigin="anonymous" preload="auto" muted playsInline aria-hidden="true" className="hidden" onLoadedMetadata={() => void drawFrames()} />}
    </RecipeDialogFrame>
  )
}
