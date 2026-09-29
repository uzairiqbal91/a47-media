'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import {
  EXTEND_LENGTHS,
  EXTEND_PROMPT,
  extendClipError,
  type ExtendLength,
} from '@/lib/power-studio/extend-graph'
import { cn } from '@/lib/utils'

type FinishedClip = {
  id: string
  status: string
  prompt: string
  display_name?: string | null
  duration_sec?: number | null
  video_url?: string | null
}

function clipTitle(clip: FinishedClip): string {
  const named = clip.display_name?.trim()
  if (named) return named
  const prompt = clip.prompt.trim()
  return prompt ? prompt.slice(0, 80) : 'Finished clip'
}

export function PowerStudioExtend() {
  const router = useRouter()
  const [clips, setClips] = useState<FinishedClip[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [addedSeconds, setAddedSeconds] = useState<ExtendLength>(5)
  const [prompt, setPrompt] = useState(EXTEND_PROMPT)
  const [opening, setOpening] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      const res = await fetch('/api/v1/ai-videos?offset=0&sort=newest')
      if (!res.ok) {
        if (!cancelled) {
          setLoadError(res.status === 401 ? 'Sign in to extend a clip' : 'Could not load finished clips')
          setClips([])
        }
        return
      }
      const body = (await res.json()) as { videos?: FinishedClip[] }
      const finished = (body.videos ?? []).filter(clip => clip.status === 'completed' && clip.video_url)
      if (!cancelled) setClips(finished)
    }
    void load().catch(() => {
      if (!cancelled) {
        setLoadError('Could not load finished clips')
        setClips([])
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  const selected = clips?.find(clip => clip.id === selectedId) ?? null
  const selectedError = selected ? extendClipError(selected.duration_sec) : null
  const previewUrl = selected && !selectedError ? selected.video_url : null

  async function openCanvas() {
    if (!selected || selectedError) return
    setOpening(true)
    setActionError(null)
    try {
      const res = await fetch('/api/power-studio/extend-canvas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ generationId: selected.id, addedSeconds, prompt }),
      })
      const body = (await res.json().catch(() => null)) as { error?: string; project?: { id: string } } | null
      if (!res.ok || !body?.project?.id) {
        setActionError(body?.error ?? 'Could not open this clip on the canvas')
        return
      }
      router.push(`/dashboard/power-studio/${body.project.id}`)
    } finally {
      setOpening(false)
    }
  }

  return (
    <section aria-label="Extend a clip" className="grid items-start gap-6 lg:grid-cols-[19rem_minmax(0,1fr)]">
      <form
        className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-3"
        onSubmit={event => {
          event.preventDefault()
          void openCanvas()
        }}
      >
        <div className="overflow-hidden rounded-xl bg-muted">
          {previewUrl ? (
            <div className="relative aspect-video">
              <video src={previewUrl} muted playsInline className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="absolute right-2 top-2 rounded-full bg-card/90 px-2.5 py-1 text-xs text-foreground"
              >
                Change
              </button>
            </div>
          ) : (
            <div className="flex aspect-video items-end p-3">
              <p className="type-label-sm text-muted-foreground">Seedance 2.5</p>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-dashed border-border p-3">
          <p className="type-label-md text-foreground">Add a video to extend</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Exactly one finished clip. 2 to 15 seconds.</p>
          {loadError ? <p className="mt-2 text-sm text-destructive">{loadError}</p> : null}
          {clips === null ? (
            <p className="mt-3 text-sm text-muted-foreground">Loading finished clips…</p>
          ) : clips.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              No finished clips yet.{' '}
              <a href="/dashboard/ai-videos" className="text-foreground underline">
                Make one in Video
              </a>
              .
            </p>
          ) : (
            <ul className="mt-3 flex max-h-44 flex-col gap-1.5 overflow-auto">
              {clips.map(clip => {
                const reason = extendClipError(clip.duration_sec)
                const on = clip.id === selectedId
                const seconds = typeof clip.duration_sec === 'number' ? `${clip.duration_sec}s` : 'No length'
                return (
                  <li key={clip.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      disabled={Boolean(reason)}
                      onClick={() => setSelectedId(clip.id)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left',
                        on ? 'border-primary bg-background' : 'border-transparent hover:bg-muted',
                        reason && 'cursor-not-allowed opacity-60',
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-foreground">{clipTitle(clip)}</span>
                        {reason ? <span className="block text-xs text-muted-foreground">{reason}</span> : null}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">{seconds}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="type-label-sm text-muted-foreground">Prompt</span>
          <textarea
            value={prompt}
            maxLength={5000}
            rows={4}
            onChange={event => setPrompt(event.target.value)}
            className="w-full resize-none rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground"
          />
        </label>

        <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5">
          <span className="text-xs text-muted-foreground">Model</span>
          <span className="type-label-sm text-foreground">Seedance 2.5</span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex flex-1 gap-1 rounded-xl border border-border p-1" role="group" aria-label="New seconds">
            {EXTEND_LENGTHS.map(seconds => {
              const on = addedSeconds === seconds
              return (
                <button
                  key={seconds}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setAddedSeconds(seconds)}
                  className={cn(
                    'type-label-sm min-h-10 flex-1 rounded-lg',
                    on ? 'bg-primary text-primary-foreground' : 'text-foreground hover:bg-muted',
                  )}
                >
                  +{seconds}
                </button>
              )
            })}
          </div>
          <span className="type-label-sm rounded-xl border border-border px-3 py-2.5 text-foreground">720p</span>
        </div>

        {actionError ? <p className="text-sm text-destructive">{actionError}</p> : null}

        <button
          type="submit"
          disabled={!selected || Boolean(selectedError) || opening}
          className="type-label-md flex min-h-12 w-full items-center justify-center rounded-xl bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          {opening ? 'Opening…' : 'Open on canvas'}
        </button>
      </form>

      <div className="flex min-w-0 flex-col gap-5 pt-1">
        <div>
          <p className="type-label-sm uppercase tracking-[0.08em] text-muted-foreground">How it works</p>
          <h2 className="type-heading-md mt-2 text-foreground">Add the next seconds in one step</h2>
          <p className="type-body-md mt-2 max-w-xl text-muted-foreground">
            One finished clip. Five or ten new seconds. The board opens with Seedance already wired. Run on the board spends the credits.
          </p>
        </div>
        <ol className="grid gap-3 md:grid-cols-3">
          <StepCard
            index="1"
            title="Add a clip"
            line="A video you already finished, between 2 and 15 seconds."
            art={<ClipArt />}
          />
          <StepCard
            index="2"
            title="Choose a length"
            line="Five or ten new seconds, at 720p."
            art={<LengthArt selected={addedSeconds} />}
          />
          <StepCard
            index="3"
            title="Open the canvas"
            line="The clip and your prompt are already connected. Press Run there."
            art={<CanvasArt />}
          />
        </ol>
      </div>
    </section>
  )
}

function StepCard({
  index,
  title,
  line,
  art,
}: {
  index: string
  title: string
  line: string
  art: ReactNode
}) {
  return (
    <li className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card">
      <div className="relative aspect-[4/3] bg-muted" aria-hidden>
        {art}
      </div>
      <div className="flex flex-col gap-1 p-3">
        <p className="type-label-sm text-muted-foreground">{index}</p>
        <p className="type-label-md text-foreground">{title}</p>
        <p className="text-sm text-muted-foreground">{line}</p>
      </div>
    </li>
  )
}

function ClipArt() {
  return (
    <span className="absolute inset-0 bg-[linear-gradient(160deg,hsl(var(--accent))_0%,hsl(var(--muted))_70%)]">
      <span className="absolute left-[18%] top-[22%] h-[56%] w-[64%] rounded-lg border border-border bg-card shadow-sm" />
    </span>
  )
}

function LengthArt({ selected }: { selected: ExtendLength }) {
  return (
    <span className="absolute inset-0 flex items-center justify-center gap-3 bg-muted">
      {EXTEND_LENGTHS.map(seconds => (
        <span
          key={seconds}
          className={cn(
            'flex h-24 w-16 items-end justify-center rounded-lg pb-2 text-xs',
            seconds === selected ? 'bg-primary text-primary-foreground' : 'bg-card text-muted-foreground shadow-sm',
          )}
        >
          +{seconds}
        </span>
      ))}
    </span>
  )
}

function CanvasArt() {
  return (
    <span className="absolute inset-0 flex items-center justify-center gap-2 bg-[linear-gradient(180deg,hsl(var(--muted))_0%,hsl(var(--card))_100%)] px-4">
      <span className="h-14 w-12 rounded-md border border-border bg-card" />
      <span className="h-10 w-10 rounded-md bg-primary/80" />
    </span>
  )
}
