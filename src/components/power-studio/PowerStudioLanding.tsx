'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { MoreHorizontal, Plus } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { timeAgo } from '@/components/ai-videos/utils'
import { ProductHeroIntake } from '@/components/power-studio/ProductHeroIntake'
import type { ProjectPreviewEdge, ProjectPreviewNode } from '@/lib/power-studio/project-list-insights'
import { EXTEND_TEMPLATE_ID, EXTEND_TEMPLATE_NAME } from '@/lib/power-studio/extend-graph'
import { UGC_AD_TEMPLATE_ID } from '@/lib/power-studio/templates/ugc-ad'
import { TemplatePage } from '@/components/power-studio/TemplatePage'
import { cn } from '@/lib/utils'
import { StageMesh } from '@/components/shell/stage-mesh'

const MODES = [
  { label: 'Video', href: '/dashboard/ai-videos' },
  { label: 'Image', href: '/dashboard/ai-images' },
  { label: 'Audio', href: '/dashboard/ai-audio' },
  { label: 'Power Studio', href: '/dashboard/power-studio' },
] as const

const TEMPLATES = [
  {
    id: 'ugc',
    title: 'UGC ad',
    line: 'A person holds your product and talks to camera.',
    src: '/power-studio/ugc/dry-hair-girl.mp4',
    poster: '/power-studio/ugc/dry-hair-girl.jpg',
    video: true,
  },
  {
    id: 'product',
    title: 'Product hero',
    line: 'Your product only, in soft light. A slow push-in.',
    src: '/power-studio/showreel/product-hero-tommy.mp4',
    poster: '/power-studio/showreel/product-hero-tommy.jpg',
    video: true,
  },
  {
    id: 'extend',
    title: 'Extend a clip',
    line: 'Keep a finished clip going: your original plus 5 or 10 new seconds.',
    src: '/power-studio/showreel/extend-f1.mp4',
    poster: undefined,
    video: true,
  },
] as const

type TemplateId = (typeof TEMPLATES)[number]['id']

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
        className="flex h-full w-full items-center justify-center bg-stage-card"
      >
        <span className="rounded-control border border-dashed border-stage-border px-2 py-1 text-xs text-stage-muted">
          {cubeCount === 0 ? 'Empty canvas' : `${cubeCount} blocks`}
        </span>
      </div>
    )
  }

  const { minX, minY, width, height, byId } = layout

  return (
    <div
      aria-hidden
      className="relative h-full w-full overflow-hidden bg-stage-card"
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
              stroke="hsl(var(--stage-accent) / 0.6)"
              strokeWidth={3}
              strokeLinecap="round"
            />
          )
        })}
        {nodes.map(node => {
          const x = node.x - minX + PAD
          const y = node.y - minY + PAD
          const label = node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label
          return (
            <g key={node.id} transform={`translate(${x} ${y})`}>
              <rect
                width={NODE_W}
                height={NODE_H}
                rx={12}
                fill="hsl(var(--stage))"
                stroke="hsl(var(--stage-foreground) / 0.12)"
                strokeWidth={2}
              />
              <text x={12} y={24} fill="hsl(var(--stage-foreground))" style={{ fontSize: 16, fontWeight: 600 }}>
                {label}
              </text>
              {node.previewUrl ? (
                <foreignObject x={10} y={34} width={NODE_W - 20} height={NODE_H - 46}>
                  <div className="h-full w-full overflow-hidden rounded-control bg-black/80">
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
                      <img src={node.previewUrl} alt="" className="h-full w-full object-cover" />
                    )}
                  </div>
                </foreignObject>
              ) : (
                <rect x={10} y={34} width={NODE_W - 20} height={NODE_H - 46} rx={8} fill="hsl(var(--stage-deep))" />
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

function Cover({ src, video, poster, className }: { src: string; video?: boolean; poster?: string; className: string }) {
  if (video || src.endsWith('.mp4')) {
    return (
      <video
        src={src}
        poster={poster}
        muted
        loop
        autoPlay
        playsInline
        preload="metadata"
        className={cn(className, 'motion-reduce:hidden')}
      />
    )
  }
  // eslint-disable-next-line @next/next/no-img-element -- static template stills
  return <img src={src} alt="" className={className} />
}

/** First finished output on the project, or null when the board has none yet. */
function projectCover(project: ProjectListItem): string | null {
  return project.coverUrls.find(url => url.trim().length > 0) ?? null
}

export function PowerStudioLanding({
  initialProjects,
  newDirection = false,
}: { initialProjects?: ProjectListItem[]; newDirection?: boolean } = {}) {
  const router = useRouter()
  const [projects, setProjects] = useState<ProjectListItem[] | null>(initialProjects ?? null)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [saveUnavailable, setSaveUnavailable] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [preview, setPreview] = useState<TemplateId | null>(null)
  const [heroIntakeOpen, setHeroIntakeOpen] = useState(false)

  const resignCovers = useCallback(async (listed: ProjectListItem[]) => {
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
      // Keep the durable URLs if resign fails. The layout still shows.
    }
  }, [])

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
    await resignCovers(listed)
  }, [resignCovers])

  useEffect(() => {
    if (initialProjects) {
      void resignCovers(initialProjects)
      return
    }
    void load()
  }, [initialProjects, load, resignCovers])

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

  async function openSavedTemplate(templateId: string, name: string, failure: string) {
    setCreating(true)
    setError(null)
    try {
      const res = await fetch('/api/power-studio/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId, name }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        setError(body?.error ?? failure)
        return
      }
      const body = (await res.json()) as { project: { id: string } }
      router.push(`/dashboard/power-studio/${body.project.id}`)
    } finally {
      setCreating(false)
    }
  }

  const selected = TEMPLATES.find(item => item.id === preview) ?? null
  const projectCount = projects?.length ?? 0
  const atProjectLimit =
    (projects !== null && projectCount >= 50) || Boolean(error?.includes('Project limit reached'))

  function startTemplate(id: TemplateId) {
    if (atProjectLimit) return
    if (id === 'ugc') void openSavedTemplate(UGC_AD_TEMPLATE_ID, 'UGC ad', 'Could not open the UGC canvas')
    else if (id === 'product') setHeroIntakeOpen(true)
    else void openSavedTemplate(EXTEND_TEMPLATE_ID, EXTEND_TEMPLATE_NAME, 'Could not open Extend')
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* With New Direction on, the sidebar lists Video / Image / Audio / Power, so desktop drops this row. */}
      <div className={cn('flex items-center gap-2 border-b border-border bg-background px-4 py-3', newDirection && 'lg:hidden')}>
        <nav aria-label="Creation mode" className="min-w-0 overflow-x-auto">
          <ul className="flex min-w-max items-center gap-2">
            {MODES.map(mode => {
              const current = mode.href === '/dashboard/power-studio'
              return (
                <li key={mode.href}>
                  <Link
                    href={mode.href}
                    aria-current={current ? 'page' : undefined}
                    className={cn(
                      'type-tab inline-flex min-h-9 items-center rounded-full px-4',
                      current
                        ? 'border border-primary text-primary'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {mode.label}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>
      </div>

      <section
        aria-label="Power Studio"
        className="theme-creator theme-a47 stage-surface flex min-h-0 flex-1 flex-col overflow-hidden text-stage-foreground"
      >
        <StageMesh />
        {/* The scroll lives inside the stage so the mesh layer stays put behind it. */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8 lg:px-16 lg:py-12">
        {selected && selected.id !== 'extend' ? (
          <TemplatePage
            templateId={selected.id}
            onBack={() => setPreview(null)}
            onUse={id => startTemplate(id)}
            onStartBlank={() => void createProject()}
            busy={creating || atProjectLimit}
            error={error}
          />
        ) : selected ? (
          <div className="flex w-full max-w-6xl flex-col gap-6">
            <button
              type="button"
              className="type-label-md w-fit text-stage-muted hover:text-stage-foreground"
              onClick={() => setPreview(null)}
            >
              ← Templates
            </button>
            <div className="grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
              <div className="relative aspect-[4/3] overflow-hidden rounded-card bg-stage-card">
                <Cover src={selected.src} video={selected.video} poster={selected.poster} className="absolute inset-0 h-full w-full object-cover" />
              </div>
              <div className="flex flex-col gap-4">
                <p className="type-eyebrow text-stage-accent">Template preview</p>
                <h1 className="type-heading-md text-stage-foreground">{selected.title}</h1>
                <p className="type-body-lg text-stage-foreground">{selected.line}</p>
                <p className="type-body-sm text-stage-muted">
                  Nothing runs until you press Run on the canvas. Fill in the photos first.
                </p>
                <button
                  type="button"
                  disabled={creating || atProjectLimit}
                  className="type-label-md mt-2 inline-flex min-h-11 w-fit items-center rounded-full bg-primary px-5 text-primary-foreground hover:opacity-90 disabled:opacity-60"
                  onClick={() => startTemplate(selected.id)}
                >
                  {selected.id === 'extend' ? 'Open Extend' : 'Fill in this template'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex w-full max-w-6xl flex-col gap-12">
            <div>
              <p className="type-eyebrow text-stage-accent">Power Studio</p>
              <h1 className="type-heading-md mt-2 text-stage-foreground">
                Start from a template, or a blank canvas.
              </h1>
              <p className="type-body-md mt-2 max-w-3xl text-stage-muted">
                A template opens a canvas that’s already wired. Add your photos, then run each block. Nothing runs until you press Run.
              </p>
            </div>

            <div>
              <p className="type-body-sm text-stage-muted">
                <span className="text-stage-foreground">Templates</span>
                {' '}· Image and video. More are coming.
              </p>
              <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {TEMPLATES.map(template => (
                  <li key={template.id}>
                    <article className="flex h-full flex-col overflow-hidden rounded-card bg-stage-card">
                      <div className="relative aspect-[4/3]">
                        <Cover src={template.src} video={template.video} poster={template.poster} className="absolute inset-0 h-full w-full object-cover" />
                        {template.poster ? (
                          // eslint-disable-next-line @next/next/no-img-element -- reduced-motion still
                          <img src={template.poster} alt="" className="absolute inset-0 hidden h-full w-full object-cover motion-reduce:block" />
                        ) : null}
                      </div>
                      <div className="flex flex-1 flex-col gap-2 p-4">
                        <h2 className="type-title-lg text-stage-foreground">{template.title}</h2>
                        <p className="type-body-sm text-stage-muted">
                          {template.line}
                        </p>
                        <button
                          type="button"
                          className="type-label-md mt-auto pt-3 text-left text-stage-accent hover:underline"
                          onClick={() => setPreview(template.id)}
                        >
                          Create this style
                        </button>
                      </div>
                    </article>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <div className="flex items-baseline gap-3">
                <h2 className="type-title-lg text-stage-foreground">My projects</h2>
                <p className="type-body-sm text-stage-muted">
                  {projects === null ? 'Loading…' : `${projectCount} of 50 · saved as you work`}
                </p>
              </div>
              {atProjectLimit ? (
                <div className="mt-3 rounded-card border border-border bg-background px-3 py-2" aria-label="You have 50 canvases">
                  <p className="type-label-md text-foreground">You have 50 canvases</p>
                  <p className="type-body-sm text-muted-foreground">
                    That's the most we keep for now. Delete one you don't need, then start a new one.
                  </p>
                </div>
              ) : error ? (
                <p className="mt-3 text-sm text-destructive">{error}</p>
              ) : null}
              {projects !== null && projectCount === 0 ? (
                <p className="type-body-sm mt-3 text-stage-muted">Nothing started yet. Templates stay up above.</p>
              ) : null}
              {saveUnavailable ? (
                <p className="type-body-sm mt-3 text-stage-muted">
                  Project save is waiting on the staging migration.{' '}
                  <a href="/dashboard/power-studio/local" className="text-stage-foreground underline">
                    Open a canvas without saving
                  </a>
                  .
                </p>
              ) : null}
              <ul className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                <li>
                  <button
                    type="button"
                    className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 rounded-card border border-dashed border-stage-border text-stage-foreground hover:bg-stage-card disabled:opacity-50"
                    onClick={() => void createProject()}
                    disabled={creating || saveUnavailable || atProjectLimit}
                  >
                    <Plus className="h-5 w-5" aria-hidden />
                    <span className="type-label-md">{creating ? 'Creating…' : 'Blank canvas'}</span>
                  </button>
                  <p className="type-title-md mt-2 text-stage-foreground">New canvas</p>
                  <p className="type-caption text-stage-muted">A prompt, an image and a video block</p>
                </li>
                {projects?.map(project => {
                  const busy = busyId === project.id
                  const renaming = renamingId === project.id
                  return (
                    <li key={project.id}>
                      {renaming ? (
                        <form
                          className="flex flex-col gap-2 rounded-card border border-stage-border bg-stage-card p-3"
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
                              className="w-full rounded-control border border-stage-border bg-background px-2 py-1.5 text-sm text-foreground"
                              onChange={event => setRenameDraft(event.target.value)}
                            />
                          </label>
                          <div className="flex gap-2">
                            <button type="submit" disabled={busy} className="type-label-sm text-stage-foreground">
                              Save
                            </button>
                            <button type="button" disabled={busy} className="type-label-sm text-stage-muted" onClick={cancelRename}>
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <a
                            href={`/dashboard/power-studio/${project.id}`}
                            className="relative block aspect-[4/3] overflow-hidden rounded-card bg-stage-card"
                            aria-label={`Open project ${project.name}`}
                          >
                            {projectCover(project) ? (
                              /\.(mp4|mov|webm)(\?|$)/i.test(projectCover(project) ?? '') ? (
                                <video
                                  src={projectCover(project) ?? undefined}
                                  muted
                                  playsInline
                                  preload="metadata"
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                // eslint-disable-next-line @next/next/no-img-element -- signed CDN thumbs
                                <img src={projectCover(project) ?? undefined} alt="" className="h-full w-full object-cover" />
                              )
                            ) : (
                              <CanvasMiniature
                                nodes={project.preview.nodes}
                                edges={project.preview.edges}
                                cubeCount={project.preview.cubeCount}
                              />
                            )}
                          </a>
                          <div className="mt-2 flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="type-title-md truncate text-stage-foreground">{project.name}</p>
                              <p className="type-caption text-stage-muted" suppressHydrationWarning>
                                Edited {timeAgo(project.updatedAt)} · {project.preview.cubeCount} blocks
                              </p>
                            </div>
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                disabled={busy}
                                aria-label={`More for ${project.name}`}
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-stage-muted hover:bg-stage-card hover:text-stage-foreground"
                              >
                                <MoreHorizontal className="h-4 w-4" aria-hidden />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="theme-creator theme-a47">
                                <DropdownMenuItem onSelect={() => startRename(project)}>Rename</DropdownMenuItem>
                                <DropdownMenuItem
                                  className="text-destructive focus:text-destructive"
                                  onSelect={() => void deleteProject(project)}
                                >
                                  Delete
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          </div>
        )}
        </div>
      </section>
      <ProductHeroIntake open={heroIntakeOpen} onOpenChange={setHeroIntakeOpen} />
    </div>
  )
}
