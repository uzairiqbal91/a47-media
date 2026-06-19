'use client'

import { useState, useEffect } from 'react'
import { Play } from 'lucide-react'
import { STORY_RENDER_MODEL_LABELS, type StoryRenderModel } from '@/lib/story-studio/model-routing'
import { aspectBoxClass } from '@/lib/story-studio/aspect'
import type { ShotWithMeta } from '@/types/story-studio'

interface Variant { id: string; model: string; video_url: string; created_at: string }

// Per-shot render versions — every completed render of a shot (different models,
// same prompt+refs). Preview each inline, "Use" sets it as the shot's keeper.
// Shared by the canvas inspector and Step 6 (wizard). Self-hides when there's
// nothing to compare (<2 versions). Fetches lazily per shotId.
export function ShotVersions({ shotId, onChosen, aspectRatio }: {
  shotId: string
  onChosen?: (shot: Partial<ShotWithMeta> & { id: string }) => void
  aspectRatio?: string | null
}) {
  const [data, setData] = useState<{ currentGenerationId: string | null; variants: Variant[] } | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    setData(null); setPreview(null)
    fetch(`/api/story-studio/shots/${shotId}/variants`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled) setData(d) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [shotId])

  if (!data || data.variants.length < 2) return null

  const use = async (genId: string) => {
    setBusy(true)
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}/variants`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ generationId: genId }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.ok && json.shot) {
        onChosen?.(json.shot)
        setData(d => (d ? { ...d, currentGenerationId: genId } : d))
        setPreview(null)
      }
    } finally { setBusy(false) }
  }

  return (
    <div className="rounded-md border border-border p-2">
      <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">Versions ({data.variants.length}) — compare models</p>
      {preview && (
        <video key={preview} src={preview} controls autoPlay playsInline className={`mb-2 ${aspectBoxClass(aspectRatio ?? null)} max-h-72 w-full rounded border border-border bg-muted object-contain`} />
      )}
      <div className="space-y-1">
        {data.variants.map(v => {
          const current = v.id === data.currentGenerationId
          return (
            <div key={v.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-xs text-foreground">
                {STORY_RENDER_MODEL_LABELS[v.model as StoryRenderModel] ?? v.model}
              </span>
              {current && <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">current</span>}
              <button onClick={() => setPreview(v.video_url)} title="Preview this version" className="rounded p-1 text-muted-foreground hover:bg-muted">
                <Play className="h-3.5 w-3.5" />
              </button>
              {!current && (
                <button onClick={() => use(v.id)} disabled={busy} className="rounded-md border border-border px-2 py-1 text-[11px] font-medium hover:bg-muted disabled:opacity-40">
                  Use
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
