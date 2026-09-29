'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { timeAgo } from '@/components/ai-videos/utils'
import { cn } from '@/lib/utils'
import type {
  ProjectPreviewEdge,
  ProjectPreviewNode,
} from '@/lib/power-studio/project-list-insights'

const SHOWCASES = [
  {
    id: 'ugc',
    title: 'UGC ad',
    line: 'A person on a phone, talking, with the product in their hand.',
    action: 'Start a UGC ad',
    href: '/dashboard/ai-videos#ugc-ad',
  },
  {
    id: 'product',
    title: 'Product',
    line: 'The product only. A slow shot. No face and no talking.',
    action: 'Start a product shot',
    href: '/dashboard/ai-videos#product-hero',
  },
  {
    id: 'extend',
    title: 'Extend',
    line: 'Add 5 or 10 seconds onto a clip you already finished.',
    action: 'Extend a clip',
    href: '/dashboard/power-studio/extend',
  },
] as const

type ShowcaseId = (typeof SHOWCASES)[number]['id']

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'ugc', label: 'UGC' },
  { id: 'product', label: 'Product' },
  { id: 'extend', label: 'Extend' },
] as const

type ReelFilter = (typeof FILTERS)[number]['id']

const SHOWREEL: { id: string; use: ShowcaseId; title: string; src: string }[] = [
  { id: 'ugc-phone', use: 'ugc', title: 'Phone in hand', src: '/power-studio/showreel/ugc-phone.jpg' },
  { id: 'ugc-talk', use: 'ugc', title: 'Talking to camera', src: '/power-studio/showreel/ugc-talk.jpg' },
  { id: 'product-bottle', use: 'product', title: 'Serum on stone', src: '/power-studio/showreel/product-bottle.jpg' },
  { id: 'product-can', use: 'product', title: 'Can splash', src: '/power-studio/showreel/product-can.jpg' },
  { id: 'product-jar', use: 'product', title: 'Cream jar', src: '/power-studio/showreel/product-jar.jpg' },
  { id: 'extend-step', use: 'extend', title: 'Next step', src: '/power-studio/showreel/extend-step.jpg' },
]

const HERO_STILL: Record<ShowcaseId, string> = {
  ugc: '/power-studio/showreel/ugc-phone.jpg',
  product: '/power-studio/showreel/product-bottle.jpg',
  extend: '/power-studio/showreel/extend-step.jpg',
}

type ProjectListItem = {
  id: string
  name: string
  templateId: string | null
  createdAt: string
  updatedAt: string
  preview: {
    nodes: ProjectPreviewNode[]
    edges: ProjectPreviewEdge[]
    cubeCount: number
  }
  coverUrls: string[]
}

/** Approximate on-canvas cube size so the miniature matches the real board. */
const NODE_W = 220
const NODE_H = 140
const PAD = 48

function CanvasMiniature({
  nodes,
  edges,
  cubeCount,
}: {
  nodes: ProjectPreviewNode[]
  edges: ProjectPreviewEdge[]
  cubeCount: number
}) {
  const layout = useMemo(() => {
    if (nodes.length === 0) return null
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const node of nodes) {
      minX = Math.min(minX, node.x)
      minY = Math.min(minY, node.y)
      maxX = Math.max(maxX, node.x + NODE_W)
      maxY = Math.max(maxY, node.y + NODE_H)
    }
    const width = Math.max(maxX - minX + PAD * 2, 320)
    const height = Math.max(maxY - minY + PAD * 2, 220)
    const byId = new Map(nodes.map(node => [node.id, node]))
    return { minX, minY, width, height, byId }
  }, [nodes])

  if (!layout || nodes.length === 0) {
    return (
      <div
        aria-hidden
        className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[radial-gradient(circle_at_1px_1px,hsl(var(--border))_1px,transparent_0)] bg-[length:12px_12px]"
      >
        <span className="rounded-md border border-dashed border-border bg-background/80 px-2 py-1 text-[11px] text-muted-foreground">
          {cubeCount === 0 ? 'Empty canvas' : `${cubeCount} cubes`}
        </span>
      </div>
    )
  }

  const { minX, minY, width, height, byId } = layout

  return (
    <div
      aria-hidden
      className="relative h-full w-full overflow-hidden bg-[radial-gradient(circle_at_1px_1px,hsl(var(--border))_1px,transparent_0)] bg-[length:14px_14px]"
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="absolute inset-0 h-full w-full"
        preserveAspectRatio="xMidYMid meet"
      >
        {edges.map(edge => {
          const source = byId.get(edge.source)
          const target = byId.get(edge.target)
          if (!source || !target) return null
          const x1 = source.x - minX + PAD + NODE_W
          const y1 = source.y - minY + PAD + NODE_H / 2
          const x2 = target.x - minX + PAD
          const y2 = target.y - minY + PAD + NODE_H / 2
          const mid = (x1 + x2) / 2
          return (
            <path
              key={edge.id}
              d={`M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`}
              fill="none"
              stroke="hsl(var(--muted-foreground) / 0.45)"
              strokeWidth={3}
              strokeLinecap="round"
            />
          )
        })}
        {nodes.map(node => {
          const x = node.x - minX + PAD
          const y = node.y - minY + PAD
          return (
            <g key={node.id} transform={`translate(${x} ${y})`}>
              <rect
                width={NODE_W}
                height={NODE_H}
                rx={14}
                fill="hsl(var(--background))"
                stroke="hsl(var(--border))"
                strokeWidth={2}
              />
              <text
                x={12}
                y={22}
                className="fill-foreground"
                style={{ fontSize: 16, fontWeight: 600 }}
              >
                {node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label}
              </text>
              {node.previewUrl ? (
                <foreignObject x={10} y={34} width={NODE_W - 20} height={NODE_H - 46}>
                  <div className="h-full w-full overflow-hidden rounded-md bg-black/80">
                    {node.previewKind === 'video' ? (
                      <video
                        src={node.previewUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element -- signed CDN thumbs
                      <img
                        src={node.previewUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    )}
                  </div>
                </foreignObject>
              ) : (
                <rect
                  x={10}
                  y={34}
                  width={NODE_W - 20}
                  height={NODE_H - 46}
                  rx={8}
                  fill="hsl(var(--muted))"
                />
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export function PowerStudioLanding() {
  const router = useRouter()
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [saveUnavailable, setSaveUnavailable] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [showcase, setShowcase] = useState<ShowcaseId>('product')
  const [reel, setReel] = useState<ReelFilter>('all')

  const load = useCallback(async () => {
    setError(null)
    setSaveUnavailable(false)
    const res = await fetch('/api/power-studio/projects')
    if (!res.ok) {
      setError(res.status === 401 ? 'Sign in to see your projects' : 'Failed to load projects')
      setSaveUnavailable(res.status !== 401)
      setProjects([])
      return
    }
    const body = (await res.json()) as { projects: ProjectListItem[] }
    const listed = body.projects.map(project => ({
      ...project,
      preview: project.preview ?? { nodes: [], edges: [], cubeCount: 0 },
      coverUrls: Array.isArray(project.coverUrls) ? project.coverUrls : [],
    }))
    setProjects(listed)

    const urls = [...new Set(listed.flatMap(project => project.coverUrls))].slice(0, 40)
    if (urls.length === 0) return

    try {
      const resign = await fetch('/api/power-studio/resign-previews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls }),
      })
      if (!resign.ok) return
      const signed = (await resign.json()) as { urls?: Record<string, string> }
      const map = signed.urls ?? {}
      if (Object.keys(map).length === 0) return
      setProjects(prev =>
        prev
          ? prev.map(project => ({
              ...project,
              coverUrls: project.coverUrls.map(url => map[url] ?? url),
              preview: {
                ...project.preview,
                nodes: project.preview.nodes.map(node => ({
                  ...node,
                  previewUrl: node.previewUrl ? (map[node.previewUrl] ?? node.previewUrl) : null,
                })),
              },
            }))
          : prev,
      )
    } catch {
      // Keep durable URLs if resign fails.
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function createProject() {
    setCreating(true)
    setError(null)
    try {
      const res = await fetch('/api/power-studio/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Untitled project' }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        setError(body?.error ?? 'Failed to create project')
        return
      }
      const body = (await res.json()) as { project: { id: string } }
      router.push(`/dashboard/power-studio/${body.project.id}`)
    } finally {
      setCreating(false)
    }
  }

  function startRename(project: ProjectListItem) {
    setError(null)
    setRenamingId(project.id)
    setRenameDraft(project.name)
  }

  function cancelRename() {
    setRenamingId(null)
    setRenameDraft('')
  }

  async function saveRename(projectId: string) {
    const name = renameDraft.trim().slice(0, 100)
    if (!name) {
      setError('Name cannot be empty')
      return
    }
    setBusyId(projectId)
    setError(null)
    try {
      const res = await fetch(`/api/power-studio/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        setError(body?.error ?? 'Failed to rename project')
        return
      }
      const body = (await res.json()) as { project: ProjectListItem }
      setProjects(prev =>
        prev
          ? prev.map(item =>
              item.id === projectId
                ? { ...item, name: body.project.name, updatedAt: body.project.updatedAt }
                : item,
            )
          : prev,
      )
      cancelRename()
    } finally {
      setBusyId(null)
    }
  }

  async function deleteProject(project: ProjectListItem) {
    const ok = window.confirm(`Delete “${project.name}”? This cannot be undone.`)
    if (!ok) return
    setBusyId(project.id)
    setError(null)
    try {
      const res = await fetch(`/api/power-studio/projects/${project.id}`, { method: 'DELETE' })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        setError(body?.error ?? 'Failed to delete project')
        return
      }
      setProjects(prev => (prev ? prev.filter(item => item.id !== project.id) : prev))
      if (renamingId === project.id) cancelRename()
    } finally {
      setBusyId(null)
    }
  }

  const selected = SHOWCASES.find(item => item.id === showcase) ?? SHOWCASES[1]

  return (
    <section aria-label="Power Studio" className="flex min-h-0 flex-1 flex-col gap-10 p-1">
      <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-6 pt-2">
        <div className="flex w-full items-end justify-center gap-3 sm:gap-4" role="group" aria-label="Ways to start">
          {SHOWCASES.map(item => {
            const on = item.id === showcase
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setShowcase(item.id)
                  setReel(item.id)
                }}
                className={cn(
                  'flex min-w-0 flex-col gap-2 text-left transition-transform',
                  on ? 'z-10 w-[38%] max-w-[280px] -translate-y-2' : 'w-[28%] max-w-[200px]',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'relative block aspect-video overflow-hidden rounded-xl border bg-card',
                    on
                      ? 'border-primary shadow-[0_16px_40px_rgba(222,82,22,0.14)]'
                      : 'border-border shadow-[0_8px_24px_rgba(23,23,23,0.06)]',
                  )}
                >
                  <img src={HERO_STILL[item.id]} alt="" className="absolute inset-0 h-full w-full object-cover" />
                </span>
                <span className={cn('type-label-md px-0.5', on ? 'text-primary' : 'text-foreground')}>
                  {item.title}
                </span>
              </button>
            )
          })}
        </div>

        <div className="max-w-xl text-center">
          <h2 className="type-heading-md text-foreground">Start from a product, or keep a clip going</h2>
          <p className="type-body-md mt-2 text-muted-foreground">{selected.line}</p>
          <a
            href={selected.href}
            className="type-label-md mt-5 inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-primary-foreground hover:opacity-90"
          >
            {selected.action}
          </a>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="type-title-lg text-foreground">My projects</h3>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {saveUnavailable ? (
          <p className="text-sm text-muted-foreground">
            Project save is waiting on the staging migration.{' '}
            <a href="/dashboard/power-studio/local" className="text-foreground underline">
              Open a canvas without saving
            </a>
            .
          </p>
        ) : null}
        {projects === null ? (
          <p className="text-sm text-muted-foreground">Loading projects…</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <li>
              <button
                type="button"
                className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-card text-foreground hover:bg-muted disabled:opacity-50"
                onClick={() => void createProject()}
                disabled={creating || saveUnavailable}
              >
                <Plus className="h-5 w-5 text-muted-foreground" aria-hidden />
                <span className="type-label-md">{creating ? 'Creating…' : 'New canvas'}</span>
              </button>
            </li>
            {projects.map(project => {
              const busy = busyId === project.id
              const renaming = renamingId === project.id
              const cubeCount = project.preview.cubeCount
              return (
                <li key={project.id} className="group flex flex-col gap-2">
                  {renaming ? (
                    <form
                      className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3"
                      onSubmit={event => {
                        event.preventDefault()
                        void saveRename(project.id)
                      }}
                    >
                      <label>
                        <span className="sr-only">Rename project</span>
                        <input
                          type="text"
                          value={renameDraft}
                          maxLength={100}
                          autoFocus
                          disabled={busy}
                          aria-label="Project name"
                          className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                          onChange={event => setRenameDraft(event.target.value)}
                        />
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          disabled={busy}
                          className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground hover:bg-muted disabled:opacity-50"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          className="rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
                          onClick={cancelRename}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <a
                        href={`/dashboard/power-studio/${project.id}`}
                        className={cn(
                          'block overflow-hidden rounded-xl border border-border bg-background',
                          'transition-colors hover:border-foreground/25',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        )}
                        aria-label={`Open project ${project.name}`}
                      >
                        <div className="aspect-[4/3] w-full overflow-hidden">
                          <CanvasMiniature
                            nodes={project.preview.nodes}
                            edges={project.preview.edges}
                            cubeCount={cubeCount}
                          />
                        </div>
                      </a>
                      <div className="flex min-w-0 items-start justify-between gap-2 px-0.5">
                        <div className="min-w-0">
                          <a
                            href={`/dashboard/power-studio/${project.id}`}
                            className="type-label-md block truncate text-foreground hover:underline"
                          >
                            {project.name}
                          </a>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            Last edited {timeAgo(project.updatedAt)}
                            {cubeCount > 0
                              ? ` · ${cubeCount} cube${cubeCount === 1 ? '' : 's'}`
                              : ''}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                          <button
                            type="button"
                            disabled={busy}
                            className="rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                            onClick={() => startRename(project)}
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            className="rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-destructive disabled:opacity-50"
                            onClick={() => void deleteProject(project)}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-4">
        <h3 className="type-title-lg text-foreground">Use cases</h3>
        <div role="tablist" aria-label="Use cases" className="flex flex-wrap gap-2">
          {FILTERS.map(filter => {
            const on = reel === filter.id
            return (
              <button
                key={filter.id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setReel(filter.id)}
                className={cn(
                  'inline-flex min-h-9 items-center rounded-full border px-3 text-sm',
                  on
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border bg-card text-foreground hover:bg-muted',
                )}
              >
                {filter.label}
              </button>
            )
          })}
        </div>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {SHOWREEL.filter(item => reel === 'all' || item.use === reel).map(item => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  setShowcase(item.use)
                  setReel(item.use)
                }}
                className="flex w-full flex-col gap-2 text-left"
              >
                <span className="relative block aspect-[3/4] overflow-hidden rounded-xl border border-border bg-muted">
                  <img src={item.src} alt="" className="absolute inset-0 h-full w-full object-cover" />
                </span>
                <span className="type-label-sm text-foreground">{item.title}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
