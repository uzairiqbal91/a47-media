'use client'

/**
 * ENG-1036 — Brand Setup · Reel style. Three layout templates for the morning's reposted videos, each
 * drawn by the real compositor in this brand's own colours, logo and font, upright and wide (the
 * clip's shape decides the layout inside every template). One tap saves the choice; no choice is
 * template 1. Separate from the carousel style sets on purpose (Andre, 5 Oct): a video cannot be
 * repainted like a carousel, so its style is a layout filled with the brand.
 *
 * Pattern: Higgsfield's "Choose a style" row of tall preview tiles, the selected one outlined and
 * ticked (Gemini Notebook's format picker) — Mobbin, 6 Oct.
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, Clapperboard, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import type { ReelTemplateId } from '@/lib/clip-reel/brand-reel-layout'

import { LearnedReelStyles, type LearnedStyleSummary } from './LearnedReelStyles'

interface Preview {
  template: ReelTemplateId
  portrait: string
  landscape: string
}

const REEL_STYLE_ORDER: ReelTemplateId[] = ['headline_top', 'headline_strip', 'brand_frame']

export const REEL_STYLE_COPY: Record<ReelTemplateId, { name: string; line: string }> = {
  headline_top: { name: 'Headline on top', line: 'Your headline in a bar near the top, the video below.' },
  headline_strip: { name: 'Headline strip', line: 'The video fills the screen, with your headline in a strip lower down.' },
  brand_frame: { name: 'Brand frame', line: 'A wide video sits in a frame in your colours; the headline in your accent colour.' },
}

export function ReelStyleSection({ workspaceId, canEdit = true }: { workspaceId: string; canEdit?: boolean }) {
  const [previews, setPreviews] = useState<Preview[] | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [selected, setSelected] = useState<ReelTemplateId>('headline_top')
  const [hasLogo, setHasLogo] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState<ReelTemplateId | null>(null)
  // ENG-1174 — the learned styles, and which style new videos use (a built-in or a learned one).
  const [learned, setLearned] = useState<LearnedStyleSummary[]>([])
  const [defaultRef, setDefaultRef] = useState<string | null>(null)

  const loadLearned = useCallback(async () => {
    const res = await fetch(`/api/w/${workspaceId}/brand-kit/reel-styles`, { cache: 'no-store' }).catch(() => null)
    if (!res?.ok) return
    const data = (await res.json().catch(() => ({}))) as { styles?: unknown; defaultRef?: unknown }
    setLearned(Array.isArray(data.styles) ? (data.styles as LearnedStyleSummary[]) : [])
    setDefaultRef(typeof data.defaultRef === 'string' ? data.defaultRef : null)
  }, [workspaceId])

  useEffect(() => {
    void loadLearned()
  }, [loadLearned])

  // While a style is being learned (about a minute), look again every few seconds.
  useEffect(() => {
    if (!learned.some((style) => style.status === 'learning')) return
    const timer = setInterval(() => void loadLearned(), 5_000)
    return () => clearInterval(timer)
  }, [learned, loadLearned])

  const learnedDefault = learned.find((style) => style.isDefault) ?? null

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/api/w/${workspaceId}/brand-kit/reel-style`, { cache: 'no-store' })
        if (!res.ok) throw new Error('Your reel style could not be loaded.')
        const data = (await res.json()) as { selected: ReelTemplateId; previews: Preview[] | null; logo: boolean }
        if (cancelled) return
        setPreviews(data.previews)
        setSelected(data.selected)
        setHasLogo(data.logo)
        setLoaded(true)
        if (!data.previews) setError('The previews could not be drawn, but you can still pick a style.')
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'The reel styles could not be drawn.')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  async function choose(template: ReelTemplateId) {
    if (!canEdit || (template === selected && !learnedDefault)) return
    setSaving(template)
    try {
      // A learned default steps aside first, or new videos would keep using it.
      if (learnedDefault) {
        const cleared = await fetch(`/api/w/${workspaceId}/brand-kit/reel-styles/${learnedDefault.id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'clear_default' }),
        })
        if (!cleared.ok) throw new Error('The reel style could not be saved.')
      }
      const res = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reel_template: template }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.error || 'The reel style could not be saved.')
      }
      setSelected(template)
      toast.success(`Reel style saved: ${REEL_STYLE_COPY[template].name}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The reel style could not be saved.')
    } finally {
      // Read back what the server now says, whichever step failed.
      await loadLearned()
      setSaving(null)
    }
  }

  return (
    <section className="space-y-3" aria-label="Reel style">
      <div className="flex items-center gap-2">
        <Clapperboard className="h-4 w-4 text-muted-foreground" />
        <h3 className="font-display text-base font-semibold text-foreground">Reel style</h3>
      </div>
      <p className="font-sans text-sm text-muted-foreground">
        How your morning videos look. Each style uses your logo, colours and font, and adapts to upright and wide
        videos. Pick a built-in style, or teach one from reels you like below. Your carousel styles are set separately above.
        {!hasLogo && ' Add a logo above and it will appear on every video.'}
      </p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!loaded && !error && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Drawing your reel styles…
        </p>
      )}
      {loaded && (
        <div role="radiogroup" aria-label="Reel style" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {REEL_STYLE_ORDER.map((template) => {
            const preview = previews?.find((p) => p.template === template) ?? null
            const active = template === selected && !learnedDefault
            const copy = REEL_STYLE_COPY[template]
            return (
              <button
                key={template}
                type="button"
                role="radio"
                aria-checked={active}
                aria-labelledby={`reel-style-${template}-name`}
                aria-describedby={`reel-style-${template}-line`}
                aria-disabled={!canEdit || saving !== null}
                onClick={() => {
                  if (canEdit && saving === null) void choose(template)
                }}
                className={`relative rounded-lg border p-2.5 text-left transition-colors ${
                  active ? 'border-foreground ring-1 ring-foreground' : 'border-border hover:border-foreground/40'
                } ${!canEdit ? 'cursor-default' : ''}`}
              >
                {active && (
                  <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-foreground text-background">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                )}
                {preview && (
                  <div className="flex gap-1.5" aria-hidden="true">
                    {(['portrait', 'landscape'] as const).map((shape) => (
                      <figure key={shape} className="w-1/2">
                        {/* eslint-disable-next-line @next/next/no-img-element -- a data URL drawn by the server */}
                        <img src={preview[shape]} alt="" className="aspect-[9/16] w-full rounded" />
                        <figcaption className="mt-1 text-center text-[11px] text-muted-foreground">{shape === 'portrait' ? 'Upright video' : 'Wide video'}</figcaption>
                      </figure>
                    ))}
                  </div>
                )}
                <p id={`reel-style-${template}-name`} className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  {copy.name}
                  {template === 'headline_top' && <span className="rounded border border-border px-1 text-[10px] font-normal text-muted-foreground">Default</span>}
                  {saving === template && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                </p>
                <p id={`reel-style-${template}-line`} className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{copy.line}</p>
              </button>
            )
          })}
        </div>
      )}
      {loaded && (
        <LearnedReelStyles workspaceId={workspaceId} canEdit={canEdit} styles={learned} defaultRef={learnedDefault?.id ?? defaultRef} onChanged={() => void loadLearned()} />
      )}
    </section>
  )
}
