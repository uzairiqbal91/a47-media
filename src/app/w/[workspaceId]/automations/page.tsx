'use client'

import { useViewport } from '@/hooks/useIsPhoneViewport'
import { DesktopHandoffScreen } from '@/components/dashboard/DesktopHandoffScreen'

import { useState, useEffect, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { PlainButton } from '@/components/ui/plain-button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import type { AutomationWithRelations } from '@/types/database'
import { AutomationCard } from '@/components/automations/AutomationCard'
import { WorkspaceAutomationCreateDialog } from '@/components/automations/WorkspaceAutomationCreateDialog'
import { activateDialogTitle, runNowDialogTitle } from '@/lib/automation/output-type-labels'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'
import { Loader2, AlertCircle, CheckCircle, X, RefreshCw, Info, Plus, Trash2 } from 'lucide-react'
import { WorkspacePage, WorkspacePageTitle } from '@/components/workspace/WorkspacePage'

const MAX_AUTOMATIONS = 10

export default function WorkspaceAutomationsPage() {
  const viewport = useViewport()
  const { workspace } = useWorkspace()
  const [automations, setAutomations] = useState<AutomationWithRelations[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [runningId, setRunningId] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<AutomationWithRelations | null>(null)
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const [activateTarget, setActivateTarget] = useState<{ id: string; line: string; outputType: string } | null>(null)
  const [runTarget, setRunTarget] = useState<{ id: string; line: string; outputType: string } | null>(null)

  const fetchAutomations = useCallback(async () => {
    try {
      const response = await fetch(`/api/automations?workspace_id=${workspace.id}`)
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to fetch automations')
      }

      setAutomations(data.automations || [])
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to fetch automations'
      setError(message)
    } finally {
      setLoading(false)
    }
  }, [workspace.id])

  useEffect(() => {
    fetchAutomations()
  }, [fetchAutomations])

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('automation')
    setHighlightId(id)
  }, [])

  useEffect(() => {
    if (!highlightId || loading) return
    document.getElementById(`automation-${highlightId}`)?.scrollIntoView({ block: 'center' })
  }, [highlightId, loading, automations])

  const handleToggle = async (id: string, confirmSpend = false) => {
    try {
      const response = await fetch(`/api/automations/${id}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(confirmSpend ? { confirm_spend: true } : {}),
      })
      const data = await response.json()

      if (data?.needs_confirm === true && typeof data.line === 'string') {
        const row = automations.find((item) => item.id === id)
        setActivateTarget({ id, line: data.line, outputType: row?.output_type ?? 'ad' })
        return
      }

      if (!response.ok) {
        throw new Error(data.error || 'Failed to toggle automation')
      }
      setActivateTarget(null)

      setAutomations(prev =>
        prev.map(a => (a.id === id ? data.automation : a))
      )
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to toggle automation'
      setError(message)
    }
  }

  const handleDeleteClick = (id: string) => {
    setDeleteTargetId(id)
  }

  const handleDeleteConfirm = async () => {
    if (!deleteTargetId) return
    setIsDeleting(true)
    try {
      const response = await fetch(`/api/automations/${deleteTargetId}`, {
        method: 'DELETE',
      })

      if (!response.ok) {
        const data = await response.json()
        throw new Error(data.error || 'Failed to delete automation')
      }

      setAutomations(prev => prev.filter(a => a.id !== deleteTargetId))
      setDeleteTargetId(null)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to delete automation'
      setError(message)
    } finally {
      setIsDeleting(false)
    }
  }

  // "Run now" is a BACKGROUND job (U11): the route returns 202 immediately and the agent turn runs
  // out-of-request. We surface a started→done state rather than blocking on the multi-minute turn.
  const handleRunNow = async (id: string, confirmSpend = false) => {
    setRunningId(id)
    setError(null)
    setSuccessMessage(null)

    try {
      const start = (runOnA47: boolean) => fetch(`/api/automations/${id}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runOnA47,
          ...(confirmSpend ? { confirm_spend: true } : {}),
        }),
      })
      let response = await start(false)
      let result = await response.json().catch(() => ({}))
      if (result?.needs_confirm === true && typeof result.line === 'string') {
        const row = automations.find((item) => item.id === id)
        setRunTarget({ id, line: result.line, outputType: row?.output_type ?? 'ad' })
        return
      }
      // ENG-1144 — the client is out of usage. Staff may choose to run it on A47; everyone else is told.
      if (response.status === 402 && result.canRunOnA47 && window.confirm(result.error || 'Run anyway on A47?')) {
        response = await start(true)
        result = await response.json().catch(() => ({}))
      }

      if (response.ok && result.started) {
        setRunTarget(null)
        const row = automations.find((item) => item.id === id)
        const videoRun = row?.output_type === 'ad' || row?.output_type === 'story'
        setSuccessMessage(row?.output_type === 'story'
          ? 'Run started. The story video is saving to the library. If 2 videos are already being made, it waits for a free slot and starts by itself. Nothing is posted.'
          : row?.output_type === 'ad'
            ? 'Run started. The ad is saving to the library. If 2 videos are already being made, it waits for a free slot and starts by itself. Nothing is posted.'
            : 'Run started — the agent is drafting in the background. Check the Content feed shortly.')
        // Refresh so last_run_at reflects the claim stamp. A video run decides in the background whether it
        // waits for a video slot (ENG-2243), so look again shortly for the card's waiting line.
        fetchAutomations()
        if (videoRun) setTimeout(() => { fetchAutomations() }, 8000)
      } else {
        setError(result.error || 'Automation run failed to start')
      }
    } catch {
      setError('Failed to start automation run')
    } finally {
      setRunningId(null)
    }
  }

  const handleSaved = (saved: AutomationWithRelations) => {
    setAutomations((prev) =>
      prev.some((a) => a.id === saved.id)
        ? prev.map((a) => (a.id === saved.id ? saved : a))
        : [saved, ...prev],
    )
    setSuccessMessage(editTarget ? 'Automation updated.' : 'Automation created.')
  }

  const openCreate = () => {
    if (automations.length >= MAX_AUTOMATIONS) {
      setError(`Maximum ${MAX_AUTOMATIONS} automations allowed. Please delete an existing automation first.`)
      return
    }
    setEditTarget(null)
    setDialogOpen(true)
  }

  const openEdit = (id: string) => {
    const target = automations.find((a) => a.id === id)
    if (target) {
      setEditTarget(target)
      setDialogOpen(true)
    }
  }

  const activeCount = automations.filter(a => a.status === 'active').length
  const totalRunCount = automations.reduce((sum, a) => sum + (a.run_count || 0), 0)

  // ENG-439 U13 (R20) — the honest wall. Placed AFTER every hook so the early return cannot
  // change hook order, and gated on `isResolved` rather than `isPhone` alone: `isPhone` reads false
  // for the first client render, which is long enough to mount the wide surface this keeps off a
  // phone. The overflow control already marks this route "Desktop" before it is tapped; this is
  // what the tap lands on.
  // A desktop-only spacer, not `null` — the same reason `DesktopOnly` uses one: the page column carries
  // `empty:hidden`, so returning nothing during the unresolved pass collapses the whole column and
  // ships a blank body to a desktop viewer until the effect lands.
  if (!viewport.isResolved) return <div className="hidden lg:block min-h-[40vh]" aria-hidden />
  if (viewport.isPhone) {
    return (
      <div className="px-4 py-6">
        <DesktopHandoffScreen
          title="Automations need a bigger screen"
          body="A schedule, what it makes, and its run history sit on one wide page. A phone can show you one column at a time."
          resumeHref={`/w/${workspace.id}/automations`}
        />
      </div>
    )
  }

  if (loading) {
    return (
      <WorkspacePage>
        <div className="flex items-center justify-center h-64">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
        </div>
      </WorkspacePage>
    )
  }

  return (
    <WorkspacePage>
      <WorkspacePageTitle
        description="Set up automatic content generation workflows"
        actions={
          <Button
            disabled={automations.length >= MAX_AUTOMATIONS}
            className="gap-2"
            onClick={openCreate}
          >
            <Plus className="w-4 h-4" />
            Create Automation
          </Button>
        }
      >
        Automations
      </WorkspacePageTitle>

      {successMessage && (
        <div className="mb-6 p-4 rounded-lg border border-primary/20 bg-primary/5 text-primary">
          <div className="flex items-start gap-3">
            <CheckCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
            <p className="text-sm font-medium">{successMessage}</p>
            <PlainButton onClick={() => setSuccessMessage(null)} aria-label="Dismiss" className="ml-auto hover:opacity-70">
              <X className="w-4 h-4" />
            </PlainButton>
          </div>
        </div>
      )}

      {error && (
        <div className="mb-6 p-4 rounded-lg border border-destructive/20 bg-destructive/5 text-destructive">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
            <p className="text-sm font-medium">{error}</p>
            <PlainButton onClick={() => setError(null)} aria-label="Dismiss" className="ml-auto hover:opacity-70">
              <X className="w-4 h-4" />
            </PlainButton>
          </div>
        </div>
      )}

      <div className="grid grid-cols-3 gap-4 mb-8">
        <div className="rounded-lg border bg-card p-4">
          <p className="text-sm text-muted-foreground mb-1">Total Automations</p>
          <p className="text-2xl font-bold text-foreground">{automations.length} / {MAX_AUTOMATIONS}</p>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <p className="text-sm text-muted-foreground mb-1">Active</p>
          <p className="text-2xl font-bold text-primary">{activeCount}</p>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <p className="text-sm text-muted-foreground mb-1">Total Runs</p>
          <p className="text-2xl font-bold text-foreground">{totalRunCount}</p>
        </div>
      </div>

      {automations.length === 0 ? (
        <div className="rounded-lg border bg-card p-12 text-center">
          <div className="w-16 h-16 bg-muted rounded-full flex items-center justify-center mx-auto mb-4">
            <RefreshCw className="w-8 h-8 text-muted-foreground/40" />
          </div>
          <p className="text-foreground text-lg font-semibold mb-2">No automations yet</p>
          <p className="text-muted-foreground text-sm mb-6">Create your first automation to start generating content automatically</p>
          <Button className="gap-2" onClick={openCreate}>
            <Plus className="w-4 h-4" />
            Create Automation
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {automations.map((automation) => (
            <AutomationCard
              key={automation.id}
              automation={automation}
              highlighted={highlightId === automation.id}
              onToggle={handleToggle}
              onDelete={handleDeleteClick}
              onEdit={openEdit}
              onRunNow={handleRunNow}
              isRunning={runningId === automation.id}
            />
          ))}
        </div>
      )}

      {automations.length > 0 && automations.length < MAX_AUTOMATIONS && (
        <div className="mt-8 p-4 rounded-lg border border-primary/20 bg-primary/5">
          <div className="flex items-start gap-3">
            <Info className="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-foreground">How Automations Work</p>
              <p className="text-sm text-muted-foreground mt-1">
                A post automation drops one unpublished draft in the feed. An ad automation makes one
                video from a product page, or from the brand website when no product page is set, and
                saves it in the library. A story video automation invents a fresh episode from the series
                theme each run, using that brand&apos;s photos and voice, and saves it in the library.
                If a video fails, the card says why and the usage comes back. Run now on an ad or story
                video asks you to confirm the price before it starts. Run now in the hour before a daily
                or weekly run counts as that day&apos;s run, so it does not run twice. Earlier than that,
                Run now is an extra run and the scheduled run still happens. If a scheduled run is held up, the card says
                why. Nothing is posted on its own.
              </p>
            </div>
          </div>
        </div>
      )}

      <WorkspaceAutomationCreateDialog
        workspaceId={workspace.id}
        open={dialogOpen}
        onOpenChange={(o) => { setDialogOpen(o); if (!o) setEditTarget(null) }}
        onSaved={handleSaved}
        automation={editTarget}
      />

      <Dialog open={!!runTarget} onOpenChange={(open) => !open && setRunTarget(null)}>
        <DialogContent className="theme-creator theme-a47 sm:max-w-md bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold text-foreground">
              {runNowDialogTitle(runTarget?.outputType)}
            </DialogTitle>
            <DialogDescription className="font-sans text-foreground">
              {runTarget?.line}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex gap-3 sm:justify-end">
            <Button variant="outline" onClick={() => setRunTarget(null)}>Cancel</Button>
            <Button onClick={() => runTarget && handleRunNow(runTarget.id, true)}>Run</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!activateTarget} onOpenChange={(open) => !open && setActivateTarget(null)}>
        <DialogContent className="theme-creator theme-a47 sm:max-w-md bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold text-foreground">
              {activateDialogTitle(activateTarget?.outputType)}
            </DialogTitle>
            <DialogDescription className="font-sans text-foreground">
              {activateTarget?.line}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex gap-3 sm:justify-end">
            <Button variant="outline" onClick={() => setActivateTarget(null)}>Cancel</Button>
            <Button onClick={() => activateTarget && handleToggle(activateTarget.id, true)}>Turn on</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleteTargetId} onOpenChange={(open) => !open && !isDeleting && setDeleteTargetId(null)}>
        <DialogContent className="theme-creator theme-a47 sm:max-w-md bg-card border-border">
          <DialogHeader>
            <div className="flex justify-center mb-2">
              <div className="w-12 h-12 rounded-full bg-destructive/10 flex items-center justify-center">
                <Trash2 className="w-6 h-6 text-destructive" />
              </div>
            </div>
            <DialogTitle className="text-center text-xl font-bold text-foreground">
              Delete this automation?
            </DialogTitle>
            <DialogDescription className="text-center font-sans text-muted-foreground">
              Are you sure you want to delete this automation? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex gap-3 sm:justify-center">
            <Button
              variant="outline"
              onClick={() => setDeleteTargetId(null)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteConfirm}
              disabled={isDeleting}
            >
              {isDeleting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Deleting...
                </>
              ) : (
                'Delete'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </WorkspacePage>
  )
}
