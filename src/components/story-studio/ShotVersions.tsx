'use client'

import { useState, useEffect } from 'react'
import { STORY_RENDER_MODEL_LABELS, type StoryRenderModel } from '@/lib/story-studio/model-routing'
import { aspectBoxClass } from '@/lib/story-studio/aspect'
import type { ShotWithMeta } from '@/types/story-studio'

interface Variant { id: string; model: string; video_url: string; created_at: string }

// Per-shot render versions — every completed render of a shot (different models,
// same prompt+refs) shown SIDE BY SIDE so you can compare and pick the keeper.
// "Use" sets the chosen one as the shot's current video. Shared by the canvas
// inspector and Step 6 (wizard). Self-hides when there's nothing to compare
// (<2 versions). Fetches lazily per shotId.
export function ShotVersions({ shotId, onChosen, aspectRatio }: {
  shotId: string
  onChosen?: (shot: Partial<ShotWithMeta> & { id: string }) => void
  aspectRatio?: string | null
}) {
  const [data, setData] = useState<{ currentGenerationId: string | null; variants: Variant[] } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setData(null)
    fetch(`/api/story-studio/shots/${shotId}/variants`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled) setData(d) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [shotId])

  if (!data || data.variants.length < 2) return null

  const use = async (genId: string) => {
    setBusy(genId)
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}/variants`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ generationId: genId }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.ok && json.shot) {
        onChosen?.(json.shot)
        setData(d => (d ? { ...d, currentGenerationId: genId } : d))
      }
    } finally { setBusy(null) }
  }

  return (
    <div className="rounded-md border border-border p-2">
      <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
        Versions ({data.variants.length}) — compare side by side, then pick the keeper
      </p>
      <div className="grid grid-cols-2 gap-2">
        {data.variants.map(v => {
          const current = v.id === data.currentGenerationId
          return (
            <div key={v.id} className={`rounded-md border p-1.5 ${current ? 'border-primary' : 'border-border'}`}>
              <video
                key={v.video_url}
                src={v.video_url}
                controls
                preload="metadata"
                playsInline
                className={`${aspectBoxClass(aspectRatio ?? null)} w-full rounded bg-muted object-contain`}
              />
              <div className="mt-1 flex items-center justify-between gap-1">
                <span className="min-w-0 truncate text-[11px] text-foreground">
                  {STORY_RENDER_MODEL_LABELS[v.model as StoryRenderModel] ?? v.model}
                </span>
                {current ? (
                  <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">current</span>
                ) : (
                  <button
                    onClick={() => use(v.id)}
                    disabled={busy !== null}
                    className="shrink-0 rounded-md border border-border px-2 py-0.5 text-[11px] font-medium hover:bg-muted disabled:opacity-40"
                  >
                    {busy === v.id ? 'Setting…' : 'Use'}
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
