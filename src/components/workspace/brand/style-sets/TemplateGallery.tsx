'use client'

/**
 * ENG-1854 — the reel template gallery (A47 team only): every template a reel can follow, each card
 * playing a few seconds of it in THIS brand's colours, fonts and logo. "Use for this brand" adds it to
 * the brand's video styles with the topics it should be matched to, and (if asked) as the default for
 * new reels. Templates made from a reel sit beside the ready-made ones and can be removed.
 *
 * Mobbin (3 Nov): Higgsfield's "Choose a style and start" (tall moving cards, a name and one line),
 * Browserbase's "Use template" on each card.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { TagPicker } from './TagPicker'

export interface GalleryCard {
  ref: string
  name: string
  kind: 'ready_made' | 'from_reel'
  looks: string
  bestFor: string
  sourceUrl: string | null
  leftOut: string[]
  madeByUs: string[]
  usedBy: string[]
}

function useVisible<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setSeen(true) }, { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [seen])
  return [ref, seen]
}

/** Previews are drawn one at a time (review: six at once on one server ran past its time and memory). */
let previewQueue: Promise<unknown> = Promise.resolve()
function queuedPreview(url: string): Promise<string> {
  const next = previewQueue.then(async () => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(String(res.status))
    return ((await res.json()) as { url: string }).url
  })
  previewQueue = next.catch(() => undefined)
  return next
}

function Preview({ workspaceId, card }: { workspaceId: string; card: GalleryCard }) {
  const [box, visible] = useVisible<HTMLDivElement>()
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!visible || url || failed) return
    let gone = false
    queuedPreview(`/api/w/${workspaceId}/brand-kit/reel-templates/preview?ref=${encodeURIComponent(card.ref)}`)
      .then((u) => { if (!gone) setUrl(u) })
      .catch(() => { if (!gone) setFailed(true) })
    return () => { gone = true }
  }, [visible, url, failed, workspaceId, card.ref])
  return (
    <div ref={box} className="relative aspect-[9/16] w-full overflow-hidden rounded-md border border-border bg-muted">
      {url ? (
        <video src={url} className="h-full w-full object-cover" autoPlay muted loop playsInline aria-label={`${card.name}, drawn in this brand`} data-testid="template-preview" />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-3 text-center type-label-sm text-muted-foreground">
          {failed ? 'The preview could not be drawn.' : (<><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Drawing it in your brand…</>)}
        </div>
      )}
    </div>
  )
}

export function TemplateGallery({ workspaceId }: { workspaceId: string }) {
  const [cards, setCards] = useState<GalleryCard[] | null>(null)
  const [fixedTags, setFixedTags] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [using, setUsing] = useState<GalleryCard | null>(null)
  const [tags, setTags] = useState<string[]>([])
  const [makeDefault, setMakeDefault] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/reel-templates`)
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? 'The templates could not be loaded.')
      setCards(body.templates as GalleryCard[])
      setFixedTags(body.tags as string[])
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The templates could not be loaded.')
    }
  }, [workspaceId])
  useEffect(() => { void load() }, [load])

  async function use() {
    if (!using) return
    setBusy(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/reel-templates`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'use', ref: using.ref, tags, makeDefault }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? 'The template could not be added.')
      toast.success(makeDefault ? `${using.name} is now this brand's reel template.` : `${using.name} added to this brand's video styles.`)
      setUsing(null)
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The template could not be added.')
    } finally {
      setBusy(false)
    }
  }

  async function archive(card: GalleryCard) {
    const res = await fetch(`/api/w/${workspaceId}/brand-kit/reel-templates`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'archive', ref: card.ref }),
    })
    if (!res.ok) { toast.error('That template could not be removed.'); return }
    toast.success(`${card.name} left the gallery. Brands using it keep their copy.`)
    await load()
  }

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-6" data-testid="template-gallery">
      <div className="flex flex-col gap-1">
        <h3 className="type-title-md m-0 text-foreground">Pick a template</h3>
        <p className="m-0 font-sans text-sm text-muted-foreground">Every reel for this brand follows the template its story matches. Each card is drawn in this brand.</p>
      </div>
      {error && <p className="m-0 font-sans text-sm text-destructive" role="alert">{error}</p>}
      {!cards && !error && <p className="m-0 flex items-center gap-2 font-sans text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Loading templates…</p>}
      {cards && (
        <ul className="m-0 grid list-none grid-cols-2 gap-4 p-0 sm:grid-cols-3 lg:grid-cols-4" aria-label="Reel templates">
          {cards.map((card) => (
            <li key={card.ref} className="flex flex-col gap-2" data-testid="template-card">
              <Preview workspaceId={workspaceId} card={card} />
              <div className="flex items-center gap-2">
                <span className="font-sans text-sm font-semibold text-foreground">{card.name}</span>
                {card.usedBy.length > 0 && <Badge variant="secondary">In use</Badge>}
              </div>
              <Badge variant="outline" className="self-start">{card.kind === 'ready_made' ? 'Ready-made' : 'From a reel'}</Badge>
              <p className="m-0 font-sans text-xs text-muted-foreground">{card.looks}</p>
              <p className="m-0 font-sans text-xs text-foreground">Best for: {card.bestFor}</p>
              {card.madeByUs.length > 0 && <p className="m-0 font-sans text-xs text-muted-foreground">Made by us: {card.madeByUs.map((p) => p.replace('reel_', '').replace('_', ' ')).join(', ')}. Check them.</p>}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => { setUsing(card); setTags([]); setMakeDefault(false) }} data-testid="template-use">Use for this brand</Button>
                {card.kind === 'from_reel' && <Button size="sm" variant="ghost" onClick={() => void archive(card)}>Remove</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={Boolean(using)} onOpenChange={(open) => { if (!open) setUsing(null) }}>
        <DialogContent className="theme-creator theme-a47">
          <DialogTitle>Use {using?.name} for this brand</DialogTitle>
          <DialogDescription>Stories with these topics get this template. With none, it is used only as the default or when someone asks for it.</DialogDescription>
          <TagPicker tags={tags} suggestions={[]} fixedTags={fixedTags} onChange={setTags} testId="template-tags" />
          <label className="flex items-center justify-between gap-3 font-sans text-sm text-foreground">
            Make it the default for new reels
            <Switch checked={makeDefault} onCheckedChange={setMakeDefault} aria-label="Make it the default for new reels" />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setUsing(null)} disabled={busy}>Cancel</Button>
            <Button onClick={() => void use()} disabled={busy} data-testid="template-use-confirm">{busy ? 'Adding…' : 'Use it'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
