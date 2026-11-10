'use client'

import { Button } from '@/components/ui/button'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, Pencil } from 'lucide-react'
import dynamic from 'next/dynamic'
import type { Edge } from '@xyflow/react'
import { useDebouncedSave } from '@/lib/clients/use-debounced-save'
import {
  DEFAULT_GRAPH_STATE,
  EMPTY_FOREIGN_GRAPH,
  deserializeGraphState,
  serializeGraphState,
  withForeignGraph,
  withPendingVideoJobs,
  type ForeignGraphPart,
  type PowerGraphState,
  type StoredGraphState,
} from '@/lib/power-studio/graph-state'
import {
  PROJECT_SAVE_TIMEOUT_MS,
  isRequestTimeout,
  recoverProjectSave,
} from '@/lib/power-studio/project-save-recovery'
import { hydrateNodePreviews } from '@/lib/power-studio/hydrate-previews'
import { EXTEND_TEMPLATE_ID, UGC_AD_GRAPH_STATE } from '@/lib/power-studio/templates'
import { cn } from '@/lib/utils'
import { PowerStudioExtend } from './PowerStudioExtend'

/** Power Studio is desktop-first (Figma PS-09 · Phone). Phones get the way back, not a squeezed canvas. */
function PhoneExplainer() {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex flex-1 flex-col justify-center gap-4 px-6 py-16 lg:hidden">
      <h2 className="type-heading-sm text-foreground">Power Studio needs a bigger screen</h2>
      <p className="text-sm text-muted-foreground">
        Open this canvas on a laptop or desktop. Everything is saved, so you can pick up where you left off.
      </p>
      <Button
        type="button"
        kind="secondary"
        onClick={() => {
          void navigator.clipboard?.writeText(window.location.href).then(() => setCopied(true))
        }}
      >
        {copied ? 'Link copied' : 'Copy link'}
      </Button>
      <a href="/dashboard/ai-videos" className="type-label-md w-fit text-primary hover:underline">
        Make a video on this phone →
      </a>
    </div>
  )
}
import type { PowerStudioNode } from './power-studio-graph'

const PowerStudioCanvas = dynamic(
  () => import('./PowerStudioCanvas').then(module => module.PowerStudioCanvas),
  { ssr: false, loading: () => <p className="text-sm text-muted-foreground">Opening the canvas…</p> },
)

const AUTOSAVE_MS = 600

type ProjectPayload = {
  id: string
  name: string
  templateId: string | null
  graphState: unknown
  createdAt: string
  updatedAt: string
}

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'conflict'

function sameGraph(a: StoredGraphState | null, b: StoredGraphState): boolean {
  return a !== null && JSON.stringify(a) === JSON.stringify(b)
}

type ProjectPatchBody = { graphState: StoredGraphState } | { name: string }

/** Every save for one project, run one at a time through the workspace's queue. */
type PatchProject = (body: ProjectPatchBody) => Promise<void>

/** Mounted only after load so the hydrated graph is the debounce "first" value (no spurious PATCH). */
function GraphAutosave({ snapshot, patchProject }: { snapshot: StoredGraphState; patchProject: PatchProject }) {
  useDebouncedSave(snapshot, state => patchProject({ graphState: state }), AUTOSAVE_MS)
  return null
}

/** Debounced rename — same PATCH route and queue as graph autosave, name only. */
function NameAutosave({
  name,
  fallbackName,
  patchProject,
}: {
  name: string
  fallbackName: string
  patchProject: PatchProject
}) {
  useDebouncedSave(
    name,
    raw => {
      const trimmed = raw.trim().slice(0, 100)
      if (!trimmed || trimmed === fallbackName) return
      return patchProject({ name: trimmed })
    },
    AUTOSAVE_MS,
  )
  return null
}

function LocalCanvasWorkspace({ graph, templateId }: { graph: PowerGraphState; templateId?: string | null }) {
  // Stabilize once — re-deserializing the seed every render remounted the
  // dynamic canvas after parent credit/nav updates and felt like a full page reload.
  const [seed] = useState(() => deserializeGraphState(graph))
  return (
    <section aria-label="Power Studio canvas" className="flex min-h-0 flex-1 flex-col gap-3 lg:overflow-hidden">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">Canvas</p>
        <h1 className="text-xl font-semibold tracking-[-0.02em] text-foreground">Untitled (not saved)</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Local canvas — project save needs the staging migration. Image and video Run still work.
        </p>
      </div>
      <PowerStudioCanvas initialNodes={seed.nodes} initialEdges={seed.edges} templateId={templateId ?? null} />
    </section>
  )
}

export function PowerStudioWorkspace({
  projectId,
  seedTemplate,
}: {
  projectId?: string
  seedTemplate?: 'ugc_ad' | null
}) {
  const [project, setProject] = useState<ProjectPayload | null>(null)
  const [draftName, setDraftName] = useState('')
  const [initialNodes, setInitialNodes] = useState<PowerStudioNode[] | null>(null)
  const [initialEdges, setInitialEdges] = useState<Edge[] | null>(null)
  const [graphSnapshot, setGraphSnapshot] = useState<StoredGraphState | null>(null)
  // Blocks from a newer build: hidden from the canvas, written back on every save.
  const foreignRef = useRef<ForeignGraphPart>(EMPTY_FOREIGN_GRAPH)
  const [foreignCount, setForeignCount] = useState(0)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle')
  // ENG-1985 — the `updatedAt` this tab last saw. Each save sends it; a 409 means another tab saved first.
  const updatedAtRef = useRef<string | null>(null)
  const graphRef = useRef<StoredGraphState | null>(null)
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const conflictRef = useRef(false)
  graphRef.current = graphSnapshot

  useEffect(() => {
    if (!projectId) return
    let cancelled = false
    async function load() {
      setLoadError(null)
      setProject(null)
      setDraftName('')
      setInitialNodes(null)
      setInitialEdges(null)
      setGraphSnapshot(null)
      foreignRef.current = EMPTY_FOREIGN_GRAPH
      setForeignCount(0)
      setSaveStatus('idle')
      updatedAtRef.current = null
      conflictRef.current = false
      const res = await fetch(`/api/power-studio/projects/${projectId}`)
      if (!res.ok) {
        if (!cancelled) {
          setLoadError(res.status === 404 ? 'Project not found' : 'Failed to load project')
        }
        return
      }
      const body = (await res.json()) as { project: ProjectPayload }
      if (cancelled) return
      const { nodes, edges, foreign } = deserializeGraphState(body.project.graphState)
      const hydrated = await hydrateNodePreviews(nodes)
      if (cancelled) return
      foreignRef.current = foreign
      setForeignCount(foreign.nodes.length)
      updatedAtRef.current = body.project.updatedAt
      setProject(body.project)
      setDraftName(body.project.name)
      setInitialNodes(hydrated)
      setInitialEdges(edges)
      setGraphSnapshot(withForeignGraph(serializeGraphState(hydrated, edges), foreign))
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [projectId])

  const patchProject = useCallback<PatchProject>(
    body => {
      const noteTimedOutSave = async (sent: ProjectPatchBody) => {
        try {
          const check = await fetch(`/api/power-studio/projects/${projectId}`, {
            signal: AbortSignal.timeout(15_000),
          })
          if (!check.ok) {
            setSaveStatus('error')
            return
          }
          const { project: current } = (await check.json()) as { project: ProjectPayload }
          const recovery = recoverProjectSave(updatedAtRef.current, sent, current)
          if (recovery.kind === 'landed') {
            updatedAtRef.current = recovery.updatedAt
            setProject(prev => (prev ? { ...prev, updatedAt: recovery.updatedAt, name: current.name } : prev))
            if ('name' in sent) setDraftName(current.name)
            setSaveStatus('saved')
            return
          }
          if (recovery.kind === 'conflict') {
            conflictRef.current = true
            setSaveStatus('conflict')
            return
          }
          setSaveStatus('error')
        } catch {
          setSaveStatus('error')
        }
      }
      const send = async () => {
        // After a conflict nothing more is sent: this tab's copy is out of date until a reload.
        if (!projectId || conflictRef.current) return
        setSaveStatus('saving')
        try {
          const res = await fetch(`/api/power-studio/projects/${projectId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, expectedUpdatedAt: updatedAtRef.current ?? undefined }),
            signal: AbortSignal.timeout(PROJECT_SAVE_TIMEOUT_MS),
          })
          if (res.status === 409) {
            conflictRef.current = true
            setSaveStatus('conflict')
            return
          }
          if (!res.ok) {
            setSaveStatus('error')
            return
          }
          const saved = (await res.json()) as { project: ProjectPayload }
          updatedAtRef.current = saved.project.updatedAt
          setProject(prev => (prev ? { ...prev, updatedAt: saved.project.updatedAt, name: saved.project.name } : prev))
          if ('name' in body) setDraftName(saved.project.name)
          setSaveStatus('saved')
        } catch (error) {
          if (isRequestTimeout(error)) {
            await noteTimedOutSave(body)
            return
          }
          setSaveStatus('error')
        }
      }
      // One PATCH at a time across name and graph saves, so each sends the `updatedAt` the last one got back.
      const next = saveQueueRef.current.then(send)
      saveQueueRef.current = next.catch(() => {})
      return next
    },
    [projectId],
  )

  const persistVideoJobs = useCallback((nodeId: string, generationIds: string[]) => {
    const current = graphRef.current
    if (!current) return
    const next = withPendingVideoJobs(current, nodeId, generationIds)
    graphRef.current = next
    void patchProject({ graphState: next })
  }, [patchProject])

  const onGraphChange = useCallback((nodes: PowerStudioNode[], edges: Edge[]) => {
    const next = withForeignGraph(serializeGraphState(nodes, edges), foreignRef.current)
    setGraphSnapshot(prev => (sameGraph(prev, next) ? prev : next))
  }, [])

  if (!projectId) {
    const graph = seedTemplate === 'ugc_ad' ? UGC_AD_GRAPH_STATE : DEFAULT_GRAPH_STATE
    return <LocalCanvasWorkspace graph={graph} templateId={seedTemplate} />
  }

  if (loadError) {
    return (
      <section className="flex flex-1 flex-col gap-2 p-4">
        <p className="text-sm text-destructive">{loadError}</p>
        <a href="/dashboard/power-studio" className="text-sm text-foreground underline">
          Back to projects
        </a>
      </section>
    )
  }

  if (!project || !initialNodes || !initialEdges || !graphSnapshot) {
    return <p className="p-4 text-sm text-muted-foreground">Loading project…</p>
  }

  return (
    <section aria-label="Power Studio canvas" className="flex min-h-0 flex-1 flex-col lg:overflow-hidden">
      <header className="flex min-h-14 items-center gap-3 border-b border-border bg-card px-4 lg:px-6">
        <a
          href="/dashboard/power-studio"
          className="type-label-sm inline-flex shrink-0 items-center gap-1 text-primary hover:underline"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
          Power Studio
        </a>
        <span aria-hidden className="h-6 w-px bg-border" />
        <label className="flex min-w-0 items-center gap-2">
          <span className="sr-only">Project name</span>
          <input
            type="text"
            value={draftName}
            maxLength={100}
            aria-label="Project name"
            size={Math.min(Math.max(draftName.length, 8), 40)}
            className="min-w-0 truncate border-0 bg-transparent p-0 type-heading-sm text-foreground outline-none ring-0 placeholder:text-muted-foreground focus-visible:underline"
            placeholder="Untitled canvas"
            onChange={event => setDraftName(event.target.value)}
            onBlur={() => {
              if (!draftName.trim()) setDraftName(project.name)
            }}
          />
          <Pencil className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        </label>
        <p
          className={cn(
            'type-label-sm inline-flex shrink-0 items-center gap-1',
            saveStatus === 'error' ? 'text-destructive' : 'text-muted-foreground',
          )}
          aria-live="polite"
        >
          {saveStatus === 'error' || saveStatus === 'conflict' ? null : <Check className="h-4 w-4" aria-hidden />}
          {saveStatus === 'saving' && 'Saving…'}
          {saveStatus === 'saved' && 'Saved'}
          {saveStatus === 'error' && "Couldn't save. We'll try again on your next change."}
          {saveStatus === 'conflict' && 'Not saved'}
          {saveStatus === 'idle' && 'Saved'}
        </p>
      </header>
      {saveStatus === 'conflict' ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 border-b border-border bg-destructive/10 px-4 py-2 lg:px-6"
        >
          <p className="type-label-sm text-destructive">
            This project changed in another tab or window. Reload to get the latest version. Changes made here since
            then are not saved.
          </p>
          <Button type="button" kind="secondary" size="sm" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      ) : null}
      <PhoneExplainer />
      {foreignCount > 0 ? (
        <p role="status" className="type-label-sm border-b border-border bg-muted px-4 py-2 text-muted-foreground lg:px-6">
          {foreignCount === 1
            ? "1 block from a newer version of Power Studio can't be shown here yet. It stays saved in this project."
            : `${foreignCount} blocks from a newer version of Power Studio can't be shown here yet. They stay saved in this project.`}
        </p>
      ) : null}
      <NameAutosave
        key={`${projectId}-name`}
        name={draftName}
        fallbackName={project.name}
        patchProject={patchProject}
      />
      <GraphAutosave key={`${projectId}-graph`} snapshot={graphSnapshot} patchProject={patchProject} />
      <div className="hidden min-h-0 flex-1 flex-col lg:flex lg:overflow-hidden">
      {project.templateId === EXTEND_TEMPLATE_ID ? (
        <PowerStudioExtend
          embedded
          projectId={projectId}
          initialNodes={initialNodes}
          initialEdges={initialEdges}
          onGraphChange={onGraphChange}
          onVideoJobsStarted={persistVideoJobs}
        />
      ) : (
        <PowerStudioCanvas
          initialNodes={initialNodes}
          initialEdges={initialEdges}
          onGraphChange={onGraphChange}
          onVideoJobsStarted={persistVideoJobs}
          templateId={project.templateId}
        />
      )}
      </div>
    </section>
  )
}
