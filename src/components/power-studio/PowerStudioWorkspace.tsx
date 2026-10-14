'use client'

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
  type ForeignGraphPart,
  type PowerGraphState,
  type StoredGraphState,
} from '@/lib/power-studio/graph-state'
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
      <button
        type="button"
        className="type-label-md min-h-11 rounded-control border border-input bg-card text-foreground"
        onClick={() => {
          void navigator.clipboard?.writeText(window.location.href).then(() => setCopied(true))
        }}
      >
        {copied ? 'Link copied' : 'Copy link'}
      </button>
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

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

function sameGraph(a: StoredGraphState | null, b: StoredGraphState): boolean {
  return a !== null && JSON.stringify(a) === JSON.stringify(b)
}

type ProjectSavedPatch = {
  updatedAt: string
  name?: string
}

/** Mounted only after load so the hydrated graph is the debounce "first" value (no spurious PATCH). */
function GraphAutosave({
  projectId,
  snapshot,
  onStatus,
  onSaved,
}: {
  projectId: string
  snapshot: StoredGraphState
  onStatus: (status: SaveStatus) => void
  onSaved: (patch: ProjectSavedPatch) => void
}) {
  const saveGraph = useCallback(
    async (state: StoredGraphState) => {
      onStatus('saving')
      try {
        const res = await fetch(`/api/power-studio/projects/${projectId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ graphState: state }),
        })
        if (!res.ok) {
          onStatus('error')
          return
        }
        const body = (await res.json()) as { project: ProjectPayload }
        onSaved({ updatedAt: body.project.updatedAt })
        onStatus('saved')
      } catch {
        onStatus('error')
      }
    },
    [projectId, onSaved, onStatus],
  )

  useDebouncedSave(snapshot, state => {
    void saveGraph(state)
  }, AUTOSAVE_MS)

  return null
}

/** Debounced rename — same PATCH route as graph autosave, name only. */
function NameAutosave({
  projectId,
  name,
  fallbackName,
  onStatus,
  onSaved,
}: {
  projectId: string
  name: string
  fallbackName: string
  onStatus: (status: SaveStatus) => void
  onSaved: (patch: ProjectSavedPatch) => void
}) {
  const saveName = useCallback(
    async (raw: string) => {
      const trimmed = raw.trim().slice(0, 100)
      if (!trimmed || trimmed === fallbackName) return
      onStatus('saving')
      try {
        const res = await fetch(`/api/power-studio/projects/${projectId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: trimmed }),
        })
        if (!res.ok) {
          onStatus('error')
          return
        }
        const body = (await res.json()) as { project: ProjectPayload }
        onSaved({ updatedAt: body.project.updatedAt, name: body.project.name })
        onStatus('saved')
      } catch {
        onStatus('error')
      }
    },
    [fallbackName, onSaved, onStatus, projectId],
  )

  useDebouncedSave(name, value => {
    void saveName(value)
  }, AUTOSAVE_MS)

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

  const onSaved = useCallback((patch: ProjectSavedPatch) => {
    setProject(prev => {
      if (!prev) return prev
      return {
        ...prev,
        updatedAt: patch.updatedAt,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
      }
    })
    if (patch.name !== undefined) setDraftName(patch.name)
  }, [])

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
          {saveStatus === 'error' ? null : <Check className="h-4 w-4" aria-hidden />}
          {saveStatus === 'saving' && 'Saving…'}
          {saveStatus === 'saved' && 'Saved'}
          {saveStatus === 'error' && "Couldn't save. We'll keep trying."}
          {saveStatus === 'idle' && 'Saved'}
        </p>
      </header>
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
        projectId={projectId}
        name={draftName}
        fallbackName={project.name}
        onStatus={setSaveStatus}
        onSaved={onSaved}
      />
      <GraphAutosave
        key={`${projectId}-graph`}
        projectId={projectId}
        snapshot={graphSnapshot}
        onStatus={setSaveStatus}
        onSaved={onSaved}
      />
      <div className="hidden min-h-0 flex-1 flex-col lg:flex lg:overflow-hidden">
      {project.templateId === EXTEND_TEMPLATE_ID ? (
        <PowerStudioExtend
          embedded
          projectId={projectId}
          initialNodes={initialNodes}
          initialEdges={initialEdges}
          onGraphChange={onGraphChange}
        />
      ) : (
        <PowerStudioCanvas
          initialNodes={initialNodes}
          initialEdges={initialEdges}
          onGraphChange={onGraphChange}
          templateId={project.templateId}
        />
      )}
      </div>
    </section>
  )
}
