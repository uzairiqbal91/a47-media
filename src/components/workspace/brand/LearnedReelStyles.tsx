'use client'

/**
 * ENG-1174 — Brand Setup · learned reel styles. A person adds 2–6 example reels in one style (links
 * or uploaded files), the AI learns the look (what repeats across them), and a sample drawn in the
 * brand's colours, logo and font is shown to confirm ("Yes, that's it") before the style can be used
 * or made the default.
 *
 * Pattern (Mobbin, 9 Oct): Gemini Notebook's "paste any links, one per line" box, fal's "from your
 * computer" beside it, and Recraft's "test it, then save the style".
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, Loader2, Upload } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { uploadChatVideo } from '@/lib/workspace/upload-chat-video'

export interface LearnedStyleSummary {
  id: string
  name: string
  status: 'learning' | 'ready' | 'confirmed' | 'failed'
  description: string | null
  error: string | null
  isDefault: boolean
  examples: number
  examplesRead: number
}

interface StyleDetail {
  preview: { portrait: string; landscape: string } | null
  description: string | null
}

const EXAMPLES_MIN = 2
const EXAMPLES_MAX = 6

export function LearnedReelStyles({
  workspaceId,
  canEdit,
  styles,
  onChanged,
  defaultRef,
}: {
  workspaceId: string
  canEdit: boolean
  styles: LearnedStyleSummary[]
  defaultRef: string | null
  onChanged: () => void
}) {
  const [details, setDetails] = useState<Record<string, StyleDetail>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const loadDetail = useCallback(async (id: string) => {
    const res = await fetch(`/api/w/${workspaceId}/brand-kit/reel-styles/${id}`, { cache: 'no-store' }).catch(() => null)
    if (!res?.ok) return
    const data = (await res.json()) as StyleDetail
    setDetails((all) => ({ ...all, [id]: { preview: data.preview, description: data.description } }))
  }, [workspaceId])

  useEffect(() => {
    for (const style of styles) {
      if ((style.status === 'ready' || style.status === 'confirmed') && !details[style.id]) void loadDetail(style.id)
    }
  }, [styles, details, loadDetail])

  async function act(id: string, body: Record<string, string> | null, method: 'POST' | 'DELETE' = 'POST', done?: string) {
    setBusy(id)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/reel-styles/${id}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(data.error ?? 'That could not be saved. Try again.')
      if (done) toast.success(done)
      onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'That could not be saved. Try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-3">
      {styles.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {styles.map((style) => {
            const detail = details[style.id]
            const isDefault = defaultRef === style.id
            return (
              <div key={style.id} className={`relative rounded-lg border p-2.5 ${isDefault ? 'border-foreground ring-1 ring-foreground' : 'border-border'}`}>
                {isDefault && (
                  <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-foreground text-background">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                )}
                {style.status === 'learning' && (
                  <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Watching your {style.examples} examples…
                  </p>
                )}
                {detail?.preview && (
                  <div className="flex gap-1.5" aria-hidden="true">
                    {(['portrait', 'landscape'] as const).map((shape) => (
                      <figure key={shape} className="w-1/2">
                        {/* eslint-disable-next-line @next/next/no-img-element -- a data URL drawn by the server */}
                        <img src={detail.preview![shape]} alt="" className="aspect-[9/16] w-full rounded" />
                        <figcaption className="mt-1 text-center text-[11px] text-muted-foreground">{shape === 'portrait' ? 'Upright video' : 'Wide video'}</figcaption>
                      </figure>
                    ))}
                  </div>
                )}
                <p className="mt-2 text-sm font-semibold text-foreground">{style.name}</p>
                {(detail?.description ?? style.description) && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{detail?.description ?? style.description}</p>}
                {style.status === 'ready' && (
                  <p className="mt-1 text-xs text-foreground">Does this look like your examples? Confirm it to use it.</p>
                )}
                {style.status === 'failed' && <p role="alert" className="mt-1 text-xs text-red-700">{style.error ?? 'This style could not be learned.'}</p>}
                {style.examplesRead > 0 && style.examplesRead < style.examples && style.status !== 'failed' && (
                  <p className="mt-1 text-[11px] text-muted-foreground">Learned from {style.examplesRead} of {style.examples} examples.</p>
                )}
                {canEdit && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {style.status === 'ready' && (
                      <Button type="button" size="sm" disabled={busy !== null} onClick={() => void act(style.id, { action: 'confirm' }, 'POST', `${style.name} confirmed`)}>Yes, that’s it</Button>
                    )}
                    {style.status === 'confirmed' && !isDefault && (
                      <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void act(style.id, { action: 'make_default' }, 'POST', `New videos will use ${style.name}`)}>Use for new videos</Button>
                    )}
                    {style.status !== 'learning' && (
                      <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => void act(style.id, null, 'DELETE', `${style.name} deleted`)}>Delete</Button>
                    )}
                    {busy === style.id && <Loader2 className="h-4 w-4 animate-spin self-center" aria-hidden="true" />}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      {canEdit && <LearnStyleForm workspaceId={workspaceId} onStarted={onChanged} />}
    </div>
  )
}

function LearnStyleForm({ workspaceId, onStarted }: { workspaceId: string; onStarted: () => void }) {
  const [name, setName] = useState('')
  const [links, setLinks] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const linkList = links.split(/\s+/).map((l) => l.trim()).filter(Boolean)
  const total = linkList.length + files.length

  async function learn() {
    setError(null)
    if (!name.trim()) return setError('Give the style a name, like “Breaking news”.')
    if (total < EXAMPLES_MIN) return setError(`Add at least ${EXAMPLES_MIN} example reels in this style (3 or more works best).`)
    if (total > EXAMPLES_MAX) return setError(`Use at most ${EXAMPLES_MAX} example reels.`)
    setBusy(true)
    try {
      const uploads: string[] = []
      for (const file of files) {
        const uploaded = await uploadChatVideo(workspaceId, file)
        if (!uploaded.ok) throw new Error(uploaded.error)
        uploads.push(uploaded.path)
      }
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/reel-styles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), links: linkList, uploads }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(data.error ?? 'The style could not be started. Try again.')
      toast.success('Learning your style. This takes about a minute.')
      setName('')
      setLinks('')
      setFiles([])
      onStarted()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The style could not be started. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-dashed border-border p-3">
      <p className="text-sm font-semibold text-foreground">Learn a style from your example reels</p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Add {EXAMPLES_MIN} to {EXAMPLES_MAX} reels that share one look (3 or more works best): links to Instagram, TikTok or X
        posts, or the video files. The AI keeps what repeats across them (the headline box, colours, placement, timing), never
        the footage’s own text, and shows you a sample to confirm.
      </p>
      <Input placeholder="Style name, like “Breaking news”" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      <textarea
        className="min-h-[88px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        placeholder="Paste reel links, one per line"
        value={links}
        onChange={(e) => setLinks(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-input px-3 py-1.5 text-sm">
          <Upload className="h-4 w-4" aria-hidden="true" /> Upload videos
          <input
            type="file"
            accept="video/mp4,video/quicktime,video/webm"
            multiple
            className="sr-only"
            onChange={(e) => {
              setFiles(Array.from(e.target.files ?? []).slice(0, EXAMPLES_MAX))
              // So choosing the same files again still counts as a change.
              e.target.value = ''
            }}
          />
        </label>
        {files.length > 0 && <span className="text-xs text-muted-foreground">{files.length} file{files.length === 1 ? '' : 's'} chosen</span>}
        <span className="text-xs text-muted-foreground">{total} of {EXAMPLES_MIN}–{EXAMPLES_MAX} examples</span>
        <Button type="button" size="sm" className="ml-auto" disabled={busy} onClick={() => void learn()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : 'Learn this style'}
        </Button>
      </div>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  )
}
