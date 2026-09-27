'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

type ProjectListItem = {
  id: string
  name: string
  templateId: string | null
  createdAt: string
  updatedAt: string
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
    setProjects(body.projects)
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

  return (
    <section aria-label="Power Studio projects" className="flex min-h-0 flex-1 flex-col gap-4 p-1">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">Projects</p>
          <h1 className="text-xl font-semibold tracking-[-0.02em] text-foreground">Power Studio</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Open a saved canvas or start a new one. Graphs autosave while you edit.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {saveUnavailable ? (
            <a
              href="/dashboard/power-studio/local"
              className="rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground hover:bg-muted"
            >
              Open canvas without saving
            </a>
          ) : null}
          <button
            type="button"
            className="rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-50"
            onClick={() => void createProject()}
            disabled={creating || saveUnavailable}
          >
            {creating ? 'Creating…' : 'New project'}
          </button>
        </div>
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {saveUnavailable ? (
        <p className="text-sm text-muted-foreground">
          Project save is waiting on the staging migration. You can still open a local canvas and Run models.
        </p>
      ) : null}

      {projects === null ? (
        <p className="text-sm text-muted-foreground">Loading projects…</p>
      ) : projects.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {saveUnavailable
            ? 'No saved projects yet.'
            : 'No projects yet. Create one to open the canvas.'}
        </p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {projects.map(project => {
            const busy = busyId === project.id
            const renaming = renamingId === project.id
            return (
              <li key={project.id} className="flex flex-wrap items-center gap-3 py-3">
                {renaming ? (
                  <form
                    className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
                    onSubmit={event => {
                      event.preventDefault()
                      void saveRename(project.id)
                    }}
                  >
                    <label className="min-w-0 flex-1">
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
                  </form>
                ) : (
                  <>
                    <a
                      href={`/dashboard/power-studio/${project.id}`}
                      className="min-w-0 flex-1 text-sm font-medium text-foreground hover:underline"
                    >
                      {project.name}
                    </a>
                    <span className="text-xs text-muted-foreground">
                      Updated {new Date(project.updatedAt).toLocaleString()}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                        onClick={() => startRename(project)}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-destructive disabled:opacity-50"
                        onClick={() => void deleteProject(project)}
                      >
                        Delete
                      </button>
                    </div>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
