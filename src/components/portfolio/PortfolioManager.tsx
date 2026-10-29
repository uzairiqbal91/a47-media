'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { reorderPieces, savePieceText, setPieceVisible, setStarPiece, type PortfolioActionResult } from '@/app/internal/portfolio/actions'
import { pieceLabel, PORTFOLIO_LIMITS, WORK_TYPE_SUGGESTIONS, type PortfolioPieceView } from '@/lib/portfolio/pieces'
import { createClient as createBrowserClient } from '@/lib/supabase/client'
import { withUploadType } from '@/lib/storage/typed-file'

/**
 * ENG-1783 — the staff list behind a47media.com/showcase. Add a video or picture with its wall
 * label, then edit, hide, move or star it. Every change shows on the public page straight away.
 */

const ACCEPT = 'video/mp4,video/quicktime,video/webm,image/jpeg,image/png,image/webp'
/** Converting a long film on the server can take a few minutes. */
const FINALIZE_TIMEOUT_MS = 14 * 60 * 1000

async function postJson<T>(url: string, body: unknown, timeoutMs = 60_000): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null
  if (!res.ok) throw new RequestFailed(json?.error || `Request failed (${res.status})`, res.status)
  return json as T
}

/** An answer the server gave; a timeout or lost connection is a plain Error instead. */
class RequestFailed extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

function contentTypeOf(file: File): string {
  if (file.type) return file.type === 'image/jpg' ? 'image/jpeg' : file.type
  const ext = file.name.split('.').pop()?.toLowerCase()
  return ext === 'mov' ? 'video/quicktime' : ext === 'webm' ? 'video/webm' : ext === 'mp4' ? 'video/mp4' : ''
}

function AddPiece({ onAdded }: { onAdded: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [workType, setWorkType] = useState('')
  const [description, setDescription] = useState('')
  const [stage, setStage] = useState<'idle' | 'uploading' | 'converting'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [fileKey, setFileKey] = useState(0)
  // The file already sent for this pick. Trying again finishes it rather than uploading a second
  // copy: finalizing twice ends in one piece, so a lost answer never makes a duplicate.
  const [uploaded, setUploaded] = useState<{ file: File; path: string } | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!file || !title.trim()) return
    setError(null)
    const contentType = contentTypeOf(file)
    try {
      let path = uploaded?.file === file ? uploaded.path : null
      if (!path) {
        setStage('uploading')
        const slot = await postJson<{ bucket: string; path: string; token: string }>('/api/portfolio/uploads', { contentType, bytes: file.size })
        const { error: uploadError } = await createBrowserClient()
          .storage.from(slot.bucket)
          .uploadToSignedUrl(slot.path, slot.token, withUploadType(file, contentType))
        if (uploadError) throw new Error(`The upload stopped: ${uploadError.message}. Try again.`)
        path = slot.path
        setUploaded({ file, path })
      }
      setStage('converting')
      try {
        await postJson('/api/portfolio/uploads/finalize', { path, title, description, workType }, FINALIZE_TIMEOUT_MS)
      } catch (err) {
        // Refused (a 4xx): that upload is gone, so the next try sends the file again.
        if (err instanceof RequestFailed && err.status < 500) setUploaded(null)
        throw err
      }
      setUploaded(null)
      setFile(null)
      setFileKey((k) => k + 1)
      setTitle('')
      setWorkType('')
      setDescription('')
      onAdded()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That piece could not be added. Try again.')
    } finally {
      setStage('idle')
    }
  }

  const busy = stage !== 'idle'
  return (
    <form onSubmit={submit} className="grid gap-4 rounded-card border border-border bg-card p-5" aria-labelledby="add-piece-heading">
      <h2 id="add-piece-heading" className="type-title-lg">Add a piece</h2>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5">
          <span className="type-label-md">Video or picture</span>
          <input
            key={fileKey}
            id="portfolio-file"
            type="file"
            accept={ACCEPT}
            disabled={busy}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="type-body-md file:mr-3 file:rounded-control file:border file:border-input file:bg-card file:px-3 file:py-1.5"
          />
          <span className="type-body-sm text-muted-foreground">MP4, MOV or WebM up to 200 MB and 5 minutes; JPEG, PNG or WebP up to 30 MB.</span>
        </label>
        <label className="grid gap-1.5">
          <span className="type-label-md">Title</span>
          <Input id="portfolio-title" value={title} maxLength={PORTFOLIO_LIMITS.title} onChange={(e) => setTitle(e.target.value)} placeholder="Evenings at the Estate" disabled={busy} required />
          <span className="type-body-sm text-muted-foreground">No client or brand names.</span>
        </label>
        <label className="grid gap-1.5">
          <span className="type-label-md">Kind of work</span>
          <Input id="portfolio-work-type" list="portfolio-work-types" value={workType} maxLength={PORTFOLIO_LIMITS.workType} onChange={(e) => setWorkType(e.target.value)} placeholder="Brand film" disabled={busy} />
          <datalist id="portfolio-work-types">
            {WORK_TYPE_SUGGESTIONS.map((t) => <option key={t} value={t} />)}
          </datalist>
        </label>
        <label className="grid gap-1.5 md:col-span-2">
          <span className="type-label-md">Short description</span>
          <Textarea id="portfolio-description" value={description} maxLength={PORTFOLIO_LIMITS.description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="One or two sentences a visitor reads under the piece." disabled={busy} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" kind="primary" disabled={busy || !file || !title.trim()}>
          {stage === 'uploading' ? 'Uploading…' : stage === 'converting' ? 'Preparing for the web…' : 'Add to showcase'}
        </Button>
        {stage === 'converting' && <span className="type-body-sm text-muted-foreground">A long film takes a few minutes. Keep this tab open.</span>}
        {error && <span role="alert" className="type-body-sm text-destructive">{error}</span>}
      </div>
    </form>
  )
}

function EditText({ piece, onDone }: { piece: PortfolioPieceView; onDone: (result: PortfolioActionResult) => void }) {
  const [title, setTitle] = useState(piece.title)
  const [workType, setWorkType] = useState(piece.workType)
  const [description, setDescription] = useState(piece.description)
  const [pending, start] = useTransition()
  return (
    <form
      className="grid gap-3 pt-3"
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => onDone(await savePieceText(piece.id, { title, description, workType })))
      }}
    >
      <div className="grid gap-3 md:grid-cols-2">
        <Input id={`title-${piece.id}`} aria-label="Title" value={title} maxLength={PORTFOLIO_LIMITS.title} onChange={(e) => setTitle(e.target.value)} required />
        <Input id={`work-type-${piece.id}`} aria-label="Kind of work" list="portfolio-work-types" value={workType} maxLength={PORTFOLIO_LIMITS.workType} onChange={(e) => setWorkType(e.target.value)} />
      </div>
      <Textarea id={`description-${piece.id}`} aria-label="Short description" value={description} maxLength={PORTFOLIO_LIMITS.description} onChange={(e) => setDescription(e.target.value)} rows={2} />
      <div className="flex gap-2">
        <Button type="submit" kind="primary" disabled={pending || !title.trim()}>{pending ? 'Saving…' : 'Save'}</Button>
        <Button type="button" kind="ghost" onClick={() => onDone({ ok: true })} disabled={pending}>Cancel</Button>
      </div>
    </form>
  )
}

export function PortfolioManager({ pieces }: { pieces: PortfolioPieceView[] }) {
  const router = useRouter()
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const run = (action: () => Promise<PortfolioActionResult>) =>
    start(async () => {
      const result = await action()
      setError(result.ok ? null : result.error)
      router.refresh()
    })

  const move = (index: number, by: -1 | 1) => {
    const ids = pieces.map((p) => p.id)
    const to = index + by
    if (to < 0 || to >= ids.length) return
    ;[ids[index], ids[to]] = [ids[to], ids[index]]
    run(() => reorderPieces(ids))
  }

  return (
    <main className="mx-auto grid max-w-5xl gap-8 px-4 py-10 md:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <h1 className="type-heading-md">Showcase pieces</h1>
          <p className="type-body-md text-muted-foreground">What visitors see on a47media.com/showcase, in this order. Changes show there straight away.</p>
          <p className="type-body-sm text-muted-foreground">Videos approved on Showcase review join the end of this list by themselves within 15 minutes. Move or hide them like any piece.</p>
        </div>
        <a href="/showcase" target="_blank" rel="noopener noreferrer" className="type-label-md underline underline-offset-4">Open the showcase ↗</a>
      </header>

      <AddPiece onAdded={() => router.refresh()} />

      {error && <p role="alert" className="type-body-md text-destructive">{error}</p>}

      <section aria-labelledby="pieces-heading" className="grid gap-3">
        <h2 id="pieces-heading" className="type-title-lg">{pieces.length} {pieces.length === 1 ? 'piece' : 'pieces'}</h2>
        {pieces.length === 0 && <p className="type-body-md text-muted-foreground">Nothing yet. Add the first piece above.</p>}
        <ol className="grid gap-3" aria-busy={pending}>
          {pieces.map((piece, i) => (
            <li key={piece.id} className={`rounded-card border border-border bg-card p-3 ${piece.isVisible ? '' : 'opacity-60'}`}>
              <div className="flex flex-wrap items-center gap-4">
                {/* eslint-disable-next-line @next/next/no-img-element -- a small still from the public bucket */}
                <img src={piece.posterUrl} alt="" width={96} height={54} className="h-14 w-24 shrink-0 bg-muted object-cover" loading="lazy" />
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <p className="type-title-md truncate">
                    {piece.isStar && <span className="mr-1 text-primary" aria-label="Star piece">★</span>}
                    {piece.title}
                  </p>
                  <p className="type-body-sm truncate text-muted-foreground">
                    {[
                      pieceLabel(piece) || (piece.kind === 'image' ? 'Picture' : 'Video'),
                      piece.suiteStatus === null ? null : 'From the Creative Suite showcase',
                      piece.suiteStatus === 'not_approved' ? 'No longer approved on Showcase review, so not on the page' : null,
                      piece.suiteStatus === 'unknown' ? 'Showcase review couldn’t be checked just now, so not on the page' : null,
                      piece.isVisible ? null : 'Hidden',
                    ].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button kind="icon-ghost" aria-label={`Move ${piece.title} up`} disabled={pending || i === 0} onClick={() => move(i, -1)}>↑</Button>
                  <Button kind="icon-ghost" aria-label={`Move ${piece.title} down`} disabled={pending || i === pieces.length - 1} onClick={() => move(i, 1)}>↓</Button>
                  <Button
                    kind="ghost"
                    disabled={pending || (!piece.isVisible && !piece.isStar)}
                    aria-pressed={piece.isStar}
                    onClick={() => run(() => setStarPiece(piece.isStar ? null : piece.id))}
                  >
                    {piece.isStar ? 'Unstar' : 'Make star'}
                  </Button>
                  <Button kind="ghost" disabled={pending} onClick={() => setEditing(editing === piece.id ? null : piece.id)}>Edit</Button>
                  <label className="flex items-center gap-2 pl-2">
                    <Switch
                      id={`visible-${piece.id}`}
                      checked={piece.isVisible}
                      disabled={pending}
                      onCheckedChange={(on) => run(() => setPieceVisible(piece.id, on))}
                      aria-label={`Show ${piece.title} on the showcase`}
                    />
                    <span className="type-label-sm">{piece.isVisible ? 'Shown' : 'Hidden'}</span>
                  </label>
                </div>
              </div>
              {editing === piece.id && (
                <EditText
                  piece={piece}
                  onDone={(result) => {
                    setError(result.ok ? null : result.error)
                    if (result.ok) setEditing(null)
                    router.refresh()
                  }}
                />
              )}
            </li>
          ))}
        </ol>
      </section>
    </main>
  )
}
