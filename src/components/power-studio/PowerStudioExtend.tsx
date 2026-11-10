'use client'

import { PlainButton } from '@/components/ui/plain-button'
import { useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import type { Edge } from '@xyflow/react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  EXTEND_LENGTHS,
  EXTEND_PROMPT,
  EXTEND_TEMPLATE_ID,
  EXTEND_TEMPLATE_NAME,
  extendBoardGraph,
  extendClipError,
  type ExtendLength,
} from '@/lib/power-studio/extend-graph'
import { deserializeGraphState } from '@/lib/power-studio/graph-state'
import { cn } from '@/lib/utils'
import { CatalogSidebar } from './CatalogSidebar'
import type { CatalogCategory, CatalogEntry } from './power-studio-catalog'
import type { PowerStudioNode } from './power-studio-graph'
import { estimateRunCredits } from './power-studio-run-credits'

const PowerStudioCanvas = dynamic(
  () => import('./PowerStudioCanvas').then(module => module.PowerStudioCanvas),
  { ssr: false, loading: () => <p className="p-4 text-sm text-muted-foreground">Opening the blocks…</p> },
)

type RailTab = 'fill' | 'blocks'

type ProjectClip = {
  id: string
  label: string
  previewUrl: string
  durationSec: number | null
}

/** Clips sitting on this project's Upload video blocks. Not the account-wide finished-video list. */
function uploadedClips(nodes: PowerStudioNode[] | undefined): ProjectClip[] {
  if (!nodes) return []
  const clips: ProjectClip[] = []
  for (const node of nodes) {
    if (node.data.kind !== 'uploadVideo') continue
    const previewUrl = node.data.previewUrl?.trim() ?? ''
    if (!previewUrl) continue
    const durationSec = node.data.durationSec
    clips.push({
      id: node.id,
      label: node.data.label.trim() || 'Uploaded clip',
      previewUrl,
      durationSec: typeof durationSec === 'number' && Number.isFinite(durationSec) ? durationSec : null,
    })
  }
  return clips
}

function lengthLabel(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return 'No length'
  return `${Math.round(seconds)} s`
}

function railFromNodes(nodes: PowerStudioNode[] | undefined) {
  const promptNode = nodes?.find(node => node.id === 'prompt-1')
  const video = nodes?.find(node => node.id === 'video-1')
  const text = promptNode?.data.text
  const rawDuration = video?.data.options?.duration
  const duration = typeof rawDuration === 'number' ? rawDuration : Number(rawDuration)
  const knownLength = duration === 5 || duration === 10
  return {
    prompt: typeof text === 'string' && text.trim() ? text : EXTEND_PROMPT,
    addedSeconds: (duration === 10 ? 10 : 5) as ExtendLength,
    pushDuration: rawDuration == null || knownLength,
  }
}

export function PowerStudioExtend({
  projectId,
  embedded = false,
  initialNodes,
  initialEdges,
  onGraphChange,
  onVideoJobsStarted,
}: {
  projectId?: string
  /** Project page already shows the name and Saved line. */
  embedded?: boolean
  initialNodes?: PowerStudioNode[]
  initialEdges?: Edge[]
  onGraphChange?: (nodes: PowerStudioNode[], edges: Edge[]) => void
  onVideoJobsStarted?: (nodeId: string, generationIds: string[]) => void
} = {}) {
  const [seed] = useState(() => railFromNodes(initialNodes))
  const [projectClips, setProjectClips] = useState(() => uploadedClips(initialNodes))
  const [addedSeconds, setAddedSeconds] = useState<ExtendLength>(seed.addedSeconds)
  const [pushDuration, setPushDuration] = useState(seed.pushDuration)
  const [prompt, setPrompt] = useState(seed.prompt)
  const [runToken, setRunToken] = useState(0)
  const [tab, setTab] = useState<RailTab>('fill')
  const [catalogCategory, setCatalogCategory] = useState<CatalogCategory>('tools')
  const [catalogAdd, setCatalogAdd] = useState<{ token: number; entry: CatalogEntry } | null>(null)
  const catalogToken = useRef(0)
  const promptRef = useRef(seed.prompt)
  /** Text the rail last wrote onto the prompt block. A late graph event still carrying the old line must not pull the rail backwards. */
  const echoedPrompt = useRef(seed.prompt)
  const seenNodePrompt = useRef<string | null>(seed.prompt)
  const fallbackBoard = useMemo(() => deserializeGraphState(extendBoardGraph()), [])
  const boardNodes = initialNodes ?? fallbackBoard.nodes
  const boardEdges = initialEdges ?? fallbackBoard.edges

  /** First clip Seedance can extend (4 to 30 seconds). Run waits for one. */
  const usableClip = projectClips.find(clip => extendClipError(clip.durationSec) === null) ?? null
  const videoBlock = boardNodes.find(node => node.id === 'video-1')
  const runCost =
    usableClip && videoBlock
      ? estimateRunCredits(
          {
            ...videoBlock.data,
            options: { ...videoBlock.data.options, extendTask: true, duration: addedSeconds },
          },
          { sourceSeconds: usableClip.durationSec },
        )
      : null
  const canRun = Boolean(projectId && usableClip)

  const title = projectClips[0]
    ? `Extend +${addedSeconds} · ${projectClips[0].label}`
    : `Extend +${addedSeconds}`
  promptRef.current = prompt
  echoedPrompt.current = prompt

  const boardSync = useMemo(
    () => ({
      token: `${pushDuration ? addedSeconds : 'keep'}|${prompt}|extend`,
      patches: [
        { id: 'prompt-1', data: { text: prompt } },
        {
          id: 'video-1',
          data: {
            options: {
              extendTask: true,
              ...(pushDuration ? { duration: addedSeconds } : {}),
            },
          },
        },
      ],
    }),
    [addedSeconds, prompt, pushDuration],
  )

  return (
    <form
      aria-label="Extend a clip"
      className="flex min-h-0 flex-1 flex-col bg-background"
      onSubmit={event => {
        event.preventDefault()
        if (canRun) setRunToken(token => token + 1)
      }}
    >
      {embedded ? null : (
        <header className="flex min-h-14 items-center gap-3 border-b border-border px-4">
          <Link href="/dashboard/power-studio" className="type-label-sm text-muted-foreground hover:text-foreground">
            ‹ Power Studio
          </Link>
          <h1 className="type-label-md min-w-0 truncate text-foreground">{title}</h1>
        </header>
      )}

      <div className="grid min-h-0 flex-1 lg:grid-cols-[312px_minmax(0,1fr)]">
        <aside className="flex h-full min-h-0 flex-col gap-5 overflow-y-auto border-border bg-card px-6 py-4 lg:border-r">
          <div className="flex gap-6 border-b border-border">
            <PlainButton
              type="button"
              aria-pressed={tab === 'fill'}
              className={cn(
                'type-label-sm -mb-px border-b-2 pb-2',
                tab === 'fill' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground',
              )}
              onClick={() => setTab('fill')}
            >
              Fill in
            </PlainButton>
            <PlainButton
              type="button"
              aria-pressed={tab === 'blocks'}
              className={cn(
                'type-label-sm -mb-px border-b-2 pb-2',
                tab === 'blocks' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground',
              )}
              onClick={() => setTab('blocks')}
            >
              Add blocks
            </PlainButton>
          </div>

          {tab === 'blocks' ? (
            <CatalogSidebar
              bare
              category={catalogCategory}
              onCategoryChange={setCatalogCategory}
              onAdd={entry => {
                catalogToken.current += 1
                setCatalogAdd({ token: catalogToken.current, entry })
              }}
            />
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {projectId
                  ? 'Add the clip you want to keep going. Nothing runs until you press Run. Your board saves as you work.'
                  : 'Pick a finished clip. It shows on the Upload video block. Nothing runs until this opens as a saved canvas.'}
              </p>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="type-label-sm text-foreground">1 · Your clip</p>
                  <span className="type-label-sm text-muted-foreground">Required</span>
                </div>
                {projectClips.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No clip yet. Drop a video on the Upload video block and it shows up here.
                  </p>
                ) : (
                  <ul aria-label="Clips on this project" className="flex max-h-52 flex-col gap-1 overflow-auto">
                    {projectClips.map(clip => {
                      const reason = extendClipError(clip.durationSec)
                      return (
                        <li key={clip.id} className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left">
                          <span className="h-10 w-10 shrink-0 overflow-hidden rounded-control bg-muted" aria-hidden>
                            <video src={clip.previewUrl} muted playsInline preload="metadata" className="h-full w-full object-cover" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm text-foreground">{clip.label}</span>
                            {reason ? <span className="block text-xs text-muted-foreground">{reason}</span> : null}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground">{lengthLabel(clip.durationSec)}</span>
                        </li>
                      )
                    })}
                  </ul>
                )}
                <p className="text-xs text-muted-foreground">A finished clip between 4 and 30 seconds.</p>
              </div>

              <div className="flex flex-col gap-2">
                <p className="type-label-sm text-foreground">2 · New clip length</p>
                <div className="flex gap-2" role="group" aria-label="New seconds">
                  {EXTEND_LENGTHS.map(seconds => {
                    const on = pushDuration && addedSeconds === seconds
                    return (
                      <PlainButton
                        key={seconds}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          setAddedSeconds(seconds)
                          setPushDuration(true)
                        }}
                        className={cn(
                          'type-label-sm min-h-10 flex-1 rounded-control border',
                          on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-foreground',
                        )}
                      >
                        +{seconds} s
                      </PlainButton>
                    )
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  Seedance continues this clip. The result is your original plus {addedSeconds} new seconds.
                </p>
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="type-label-sm text-foreground">3 · What happens next</span>
                {/* Blank shows the default as a hint; the run still falls back to it (extendPromptText). */}
                <textarea
                  value={prompt === EXTEND_PROMPT ? '' : prompt}
                  maxLength={5000}
                  rows={4}
                  placeholder="Optional. Say what happens next, or leave it and Seedance carries on."
                  onChange={event => setPrompt(event.target.value.trim() ? event.target.value : EXTEND_PROMPT)}
                  className="w-full resize-none rounded-control border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-placeholder"
                />
              </label>
            </>
          )}
          <div className="flex flex-col gap-2">
            <PlainButton
              type="submit"
              disabled={!canRun}
              aria-label={runCost ? `Run Model · ${runCost.label}` : 'Run Model'}
              className="type-label-md flex min-h-12 w-full items-center justify-between rounded-control bg-primary px-4 text-primary-foreground disabled:opacity-40"
            >
              <span>Run Model</span>
              {runCost ? <span className="text-sm opacity-90">{runCost.label}</span> : null}
            </PlainButton>
            <p className="text-xs text-muted-foreground">
              {canRun
                ? 'Held while it runs. Unused usage comes back when the job settles.'
                : 'Add a clip first. The cost shows here before anything runs.'}
            </p>
          </div>
        </aside>

        <div className="flex min-h-[28rem] min-w-0 flex-col lg:h-full lg:min-h-0 lg:overflow-hidden">
          <PowerStudioCanvas
            initialNodes={boardNodes}
            initialEdges={boardEdges}
            hideRail
            templateId={projectId ? EXTEND_TEMPLATE_ID : null}
            boardSync={boardSync}
            catalogAdd={catalogAdd}
            runRequest={projectId ? { token: runToken } : null}
            onVideoJobsStarted={onVideoJobsStarted}
            onGraphChange={(nodes, edges) => {
              const nextClips = uploadedClips(nodes)
              setProjectClips(prev => (JSON.stringify(prev) === JSON.stringify(nextClips) ? prev : nextClips))
              const text = nodes.find(node => node.id === 'prompt-1')?.data.text
              if (typeof text === 'string') {
                if (text === echoedPrompt.current) {
                  seenNodePrompt.current = text
                } else if (text !== seenNodePrompt.current) {
                  seenNodePrompt.current = text
                  echoedPrompt.current = text
                  promptRef.current = text
                  setPrompt(text)
                }
              }
              onGraphChange?.(nodes, edges)
            }}
          />
        </div>
      </div>
    </form>
  )
}

let pendingExtendProject: Promise<string> | null = null

/** Lets tests start a fresh lookup. A live visit reuses one in-flight open. */
export function clearExtendEntryCache() {
  pendingExtendProject = null
}

/**
 * `/extend` has no project of its own. Reopen the latest Extend project, or
 * create one, then leave this address for `/dashboard/power-studio/{id}`.
 */
function startExtendProject(): Promise<string> {
  if (pendingExtendProject) return pendingExtendProject
  const run = (async () => {
    const listed = await fetch('/api/power-studio/projects')
    if (listed.ok) {
      const body = (await listed.json()) as { projects?: Array<{ id?: string; templateId?: string | null }> }
      const latest = body.projects?.find(project => project.templateId === EXTEND_TEMPLATE_ID && project.id)
      if (latest?.id) return latest.id
    }
    const res = await fetch('/api/power-studio/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: EXTEND_TEMPLATE_ID, name: EXTEND_TEMPLATE_NAME }),
    })
    const body = (await res.json().catch(() => null)) as { error?: string; project?: { id: string } } | null
    if (!res.ok || !body?.project?.id) {
      throw new Error(body?.error ?? 'Could not save this Extend')
    }
    return body.project.id
  })()
  pendingExtendProject = run
  void run.catch(() => {
    if (pendingExtendProject === run) pendingExtendProject = null
  })
  return run
}

export function PowerStudioExtendEntry() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    startExtendProject()
      .then(id => {
        if (!cancelled) router.replace(`/dashboard/power-studio/${id}`)
      })
      .catch(err => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not save this Extend')
      })
    return () => {
      cancelled = true
    }
  }, [attempt, router])

  return (
    <div className="flex flex-1 flex-col gap-3 p-4">
      {error ? (
        <>
          <p className="text-sm text-destructive">{error}</p>
          <PlainButton
            type="button"
            className="type-label-md w-fit rounded-control bg-primary px-4 py-2 text-primary-foreground"
            onClick={() => {
              setError(null)
              setAttempt(value => value + 1)
            }}
          >
            Try again
          </PlainButton>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Opening your Extend project…</p>
      )}
    </div>
  )
}
