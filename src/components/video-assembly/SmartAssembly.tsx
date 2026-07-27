'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { SceneCard, type SceneData } from './SceneCard'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Play, ChevronLeft, ChevronRight, Loader2, Check, CheckCircle2, AlertCircle, Clapperboard, Scissors, RefreshCw } from 'lucide-react'

/** A review scene = the SceneCard data + the editable prompt/narration + render state. */
export interface ReviewScene extends SceneData {
  sceneId: string
  narration: string
  imagePrompt: string
  renderStatus: 'queued' | 'submitted' | 'completed' | 'failed' | null
  narrationUrl: string | null
}

/** The U9 provenance marker — shown so an accepted partial is visibly a partial. */
export interface PartialAcceptMarker {
  droppedIndexes: number[]
  acceptedAt: string
}

interface SmartAssemblyProps {
  contentOutputId: string
  initialVersion: number
  workspaceId: string
  title: string
  scenes: ReviewScene[]
  videoUrl: string | null
  videoStatus: string | null
  videoStage?: string | null
  reviewStatus: string | null
  totalDuration: number
  partialAccept?: PartialAcceptMarker | null
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

const RENDER_BADGE: Record<string, { label: string; className: string }> = {
  queued: { label: 'Queued', className: 'bg-muted text-muted-foreground' },
  submitted: { label: 'Rendering', className: 'bg-amber-500/10 text-amber-600' },
  completed: { label: 'Rendered', className: 'bg-teal-600/10 text-teal-600' },
  failed: { label: 'Failed', className: 'bg-destructive/10 text-destructive' },
}

export function SmartAssembly({
  contentOutputId,
  initialVersion,
  workspaceId,
  title,
  scenes: initialScenes,
  videoUrl,
  videoStatus: initialVideoStatus,
  videoStage: initialVideoStage = null,
  reviewStatus: initialReviewStatus,
  totalDuration,
  partialAccept: initialPartialAccept = null,
}: SmartAssemblyProps) {
  const [scenes, setScenes] = useState(initialScenes)
  const [assemblyVersion, setAssemblyVersion] = useState(initialVersion)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [videoStatus, setVideoStatus] = useState(initialVideoStatus)
  const [videoStage, setVideoStage] = useState(initialVideoStage)
  const [reviewStatus, setReviewStatus] = useState(initialReviewStatus)
  const [partialAccept, setPartialAccept] = useState(initialPartialAccept)
  const [busy, setBusy] = useState(false)
  const [confirmAcceptOpen, setConfirmAcceptOpen] = useState(false)

  // Editable drafts for the selected scene (pre-approval only).
  const [draftNarration, setDraftNarration] = useState('')
  const [draftPrompt, setDraftPrompt] = useState('')
  const [saving, setSaving] = useState(false)
  const [reordering, setReordering] = useState(false)

  const isReviewable = reviewStatus !== 'approved' && reviewStatus !== 'published' && videoStatus === 'storyboarding'
  const isRendering = videoStatus === 'rendering'
  const isStitching = videoStatus === 'stitching'
  const isRendered = videoStatus === 'rendered' || videoStatus === 'completed'

  const selectedScene = scenes[selectedIndex] ?? scenes[0]
  const dirty = draftNarration !== (selectedScene?.narration ?? '') || draftPrompt !== (selectedScene?.imagePrompt ?? '')

  // Seed the drafts whenever the selected scene changes.
  useEffect(() => {
    setDraftNarration(selectedScene?.narration ?? '')
    setDraftPrompt(selectedScene?.imagePrompt ?? '')
  }, [selectedIndex, selectedScene?.narration, selectedScene?.imagePrompt])

  // Poll render progress while a render or stitch is in flight (stops only at a terminal state).
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const pollInFlight = useRef(false)
  useEffect(() => {
    if (!isRendering && !isStitching) return
    const tick = async () => {
      // Skip if a prior request hasn't resolved — a slow response must not clobber fresher state.
      if (pollInFlight.current) return
      pollInFlight.current = true
      try {
        const res = await fetch(`/api/w/${workspaceId}/video/${contentOutputId}/status`)
        if (!res.ok) return
        const data = await res.json()
        setVideoStatus(data.videoStatus)
        setVideoStage(data.videoStage ?? null)
        setReviewStatus(data.reviewStatus)
        if (data.partialAccept) setPartialAccept(data.partialAccept)
        setScenes((prev) =>
          prev.map((s, i) => {
            const u = (data.scenes as Array<{ index: number; renderStatus: ReviewScene['renderStatus']; clipUrl: string | null; narrationUrl?: string | null }>).find((x) => x.index === i)
            return u ? { ...s, renderStatus: u.renderStatus, clipUrl: u.clipUrl ?? s.clipUrl, narrationUrl: u.narrationUrl ?? s.narrationUrl } : s
          }),
        )
      } catch {
        /* transient — keep polling */
      } finally {
        pollInFlight.current = false
      }
    }
    void tick()
    pollRef.current = setInterval(tick, 8000)
    return () => {
      if (pollRef.current) clearInterval(pollRef.current)
    }
  }, [isRendering, isStitching, workspaceId, contentOutputId])

  const refreshAssembly = useCallback(async () => {
    const res = await fetch(`/api/w/${workspaceId}/video/${contentOutputId}/assembly`)
    if (!res.ok) return false
    const data = await res.json()
    if (!Array.isArray(data.scenes) || !Number.isInteger(data.version)) return false
    setScenes(data.scenes as ReviewScene[])
    setAssemblyVersion(data.version)
    setReviewStatus(data.reviewStatus)
    setVideoStatus(data.videoStatus)
    setVideoStage(data.videoStage ?? null)
    setPartialAccept(data.partialAccept ?? null)
    setSelectedIndex((current) => Math.min(current, Math.max(data.scenes.length - 1, 0)))
    return true
  }, [workspaceId, contentOutputId])

  const handleReorder = useCallback(
    async (fromIndex: number, direction: 'left' | 'right') => {
      if (!isReviewable || busy || saving || reordering) return
      const toIndex = direction === 'left' ? fromIndex - 1 : fromIndex + 1
      if (toIndex < 0 || toIndex >= scenes.length) return

      const newScenes = [...scenes]
      ;[newScenes[fromIndex], newScenes[toIndex]] = [newScenes[toIndex], newScenes[fromIndex]]
      const orderedSceneIds = newScenes.map((s) => s.sceneId)
      const reindexed = newScenes.map((s, i) => ({ ...s, index: i }))
      setScenes(reindexed)
      setSelectedIndex(toIndex)
      setReordering(true)
      try {
        const res = await fetch(`/api/w/${workspaceId}/video/${contentOutputId}/reorder`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expectedVersion: assemblyVersion, orderedSceneIds }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          await refreshAssembly()
          toast.error(
            res.status === 409
              ? 'The storyboard changed elsewhere. Refreshed the latest version.'
              : data.error || 'Failed to save scene order',
          )
          return
        }
        setAssemblyVersion(data.version)
      } catch {
        await refreshAssembly()
        toast.error('Failed to save scene order')
      } finally {
        setReordering(false)
      }
    },
    [scenes, isReviewable, busy, saving, reordering, workspaceId, contentOutputId, assemblyVersion, refreshAssembly],
  )

  const handleSaveScene = useCallback(async () => {
    if (!isReviewable || saving || busy) return
    setSaving(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/video/${contentOutputId}/scene`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: assemblyVersion,
          sceneId: selectedScene.sceneId,
          narration: draftNarration,
          image_prompt: draftPrompt,
        }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        if (res.status === 409) await refreshAssembly()
        toast.error(
          res.status === 409
            ? 'The storyboard changed elsewhere. Refreshed the latest version.'
            : d.error || 'Failed to save scene',
        )
        return
      }
      const data = await res.json()
      setAssemblyVersion(data.version)
      setScenes((prev) => prev.map((s, i) => (i === selectedIndex ? { ...s, narration: draftNarration, caption: draftNarration, imagePrompt: draftPrompt } : s)))
      toast.success(`Scene ${selectedIndex + 1} saved`)
    } catch {
      await refreshAssembly()
      toast.error('Unable to save scene. Refreshed the latest version.')
    } finally {
      setSaving(false)
    }
  }, [isReviewable, saving, busy, workspaceId, contentOutputId, selectedIndex, selectedScene, draftNarration, draftPrompt, assemblyVersion, refreshAssembly])

  const handleApproveRender = useCallback(async () => {
    if (!isReviewable || busy || saving) return
    // Approve renders against the SAVED prompts; unsaved draft edits would be silently lost.
    if (dirty) {
      toast.error('Save your scene edits before approving.')
      return
    }
    setBusy(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/video/${contentOutputId}/approve-render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Failed to start render')
        return
      }
      toast.success(data.message || 'Approved — rendering started.')
      setReviewStatus('approved')
      setVideoStatus('rendering')
    } finally {
      setBusy(false)
    }
  }, [isReviewable, busy, saving, dirty, workspaceId, contentOutputId])

  const renderedCount = scenes.filter((s) => s.renderStatus === 'completed').length
  const failedCount = scenes.filter((s) => s.renderStatus === 'failed').length
  // #381 — a `rendered` item with ≥1 failed scene can retry JUST the failed scenes (not 'completed',
  // which is already stitched).
  const canRetryFailed = videoStatus === 'rendered' && failedCount > 0
  // U9 — the same held partial can instead be ACCEPTED: stitch the completed scenes, drop the failed
  // ones for good (confirmation dialog states exactly that).
  const canAcceptPartial = canRetryFailed && renderedCount > 0 && reviewStatus === 'approved'
  // U8 — a stitch that failed (recovered to `rendered` with the retryable stage) can be re-dispatched.
  // A partial needs its accept first (the chokepoint enforces this server-side too).
  const isStitchFailedStage = (videoStage ?? '').startsWith('stitch failed')
  const canRetryStitch =
    videoStatus === 'rendered' && isStitchFailedStage && renderedCount > 0 && (failedCount === 0 || Boolean(partialAccept))

  const handleRetryFailed = useCallback(async () => {
    if (!canRetryFailed || busy) return
    setBusy(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/video/${contentOutputId}/approve-render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Failed to retry')
        return
      }
      toast.success(data.message || 'Retrying the failed scenes.')
      setVideoStatus('rendering')
      // Optimistically flip failed scenes back to queued so the UI reflects the retry immediately.
      setScenes((prev) => prev.map((s) => (s.renderStatus === 'failed' ? { ...s, renderStatus: 'queued' } : s)))
    } finally {
      setBusy(false)
    }
  }, [canRetryFailed, busy, workspaceId, contentOutputId])

  const postAcceptPartial = useCallback(
    async (action: 'accept_partial' | 'retry_stitch') => {
      setBusy(true)
      try {
        const res = await fetch(`/api/w/${workspaceId}/video/${contentOutputId}/accept-partial`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          toast.error(data.error || 'Failed to start the stitch')
          return
        }
        toast.success(data.message || 'Stitching started.')
        setVideoStatus('stitching')
        setVideoStage('stitching')
      } finally {
        setBusy(false)
      }
    },
    [workspaceId, contentOutputId],
  )

  const handleConfirmAccept = useCallback(async () => {
    setConfirmAcceptOpen(false)
    await postAcceptPartial('accept_partial')
  }, [postAcceptPartial])

  return (
    <div className="flex flex-col h-full">
      {/* Top bar */}
      <div className="px-6 py-3 bg-card border-b border-black/10 flex items-center gap-4 flex-shrink-0">
        <div className="flex-1 min-w-0">
          <div className="text-[13px] font-semibold truncate">🎬 {title}</div>
          <div className="text-[11px] text-muted-foreground">
            {scenes.length} scenes · {formatDuration(totalDuration)}
            {isReviewable && <span className="ml-2 bg-amber-500/10 text-amber-600 font-semibold px-2 py-0.5 rounded">Review storyboard</span>}
            {isRendering && <span className="ml-2 bg-amber-500/10 text-amber-600 font-semibold px-2 py-0.5 rounded">Rendering {renderedCount}/{scenes.length}</span>}
            {isStitching && <span className="ml-2 bg-amber-500/10 text-amber-600 font-semibold px-2 py-0.5 rounded">Stitching…</span>}
            {/* `rendered` and `completed` are different states — say which one it is. */}
            {videoStatus === 'completed' && <span className="ml-2 bg-teal-600/10 text-teal-600 font-semibold px-2 py-0.5 rounded">Completed</span>}
            {videoStatus === 'rendered' && isStitchFailedStage && (
              <span className="ml-2 bg-destructive/10 text-destructive font-semibold px-2 py-0.5 rounded">Stitch failed · retry available</span>
            )}
            {videoStatus === 'rendered' && !isStitchFailedStage && failedCount > 0 && (
              <span className="ml-2 bg-amber-500/10 text-amber-600 font-semibold px-2 py-0.5 rounded">
                Partial · {failedCount} failed {failedCount === 1 ? 'scene' : 'scenes'}
              </span>
            )}
            {videoStatus === 'rendered' && !isStitchFailedStage && failedCount === 0 && (
              <span className="ml-2 bg-teal-600/10 text-teal-600 font-semibold px-2 py-0.5 rounded">Rendered · awaiting stitch</span>
            )}
            {partialAccept && (
              <span className="ml-2 bg-muted text-muted-foreground font-semibold px-2 py-0.5 rounded">
                Partial accepted · {partialAccept.droppedIndexes.length} {partialAccept.droppedIndexes.length === 1 ? 'scene' : 'scenes'} dropped
              </span>
            )}
          </div>
        </div>
        {isReviewable && (
          <Button size="sm" className="text-[12px]" onClick={handleApproveRender} disabled={busy || saving}>
            {busy ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Clapperboard className="h-3.5 w-3.5 mr-1.5" />}
            Approve &amp; render
          </Button>
        )}
        {isRendering && (
          <span className="flex items-center text-[12px] text-amber-600 font-semibold">
            <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> Rendering scenes…
          </span>
        )}
        {canRetryFailed && (
          <Button size="sm" variant="outline" className="text-[12px]" onClick={handleRetryFailed} disabled={busy}>
            {busy ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <AlertCircle className="h-3.5 w-3.5 mr-1.5" />}
            Retry {failedCount} failed {failedCount === 1 ? 'scene' : 'scenes'}
          </Button>
        )}
        {canAcceptPartial && (
          <Button size="sm" className="text-[12px]" onClick={() => setConfirmAcceptOpen(true)} disabled={busy}>
            {busy ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Scissors className="h-3.5 w-3.5 mr-1.5" />}
            Accept &amp; stitch {renderedCount} {renderedCount === 1 ? 'scene' : 'scenes'}
          </Button>
        )}
        {canRetryStitch && (
          <Button size="sm" variant="outline" className="text-[12px]" onClick={() => void postAcceptPartial('retry_stitch')} disabled={busy}>
            {busy ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 mr-1.5" />}
            Retry stitch
          </Button>
        )}
      </div>

      {/* U9 — accepting a partial is irreversible for the dropped scenes; say so before doing it. */}
      <Dialog open={confirmAcceptOpen} onOpenChange={setConfirmAcceptOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Accept partial video?</DialogTitle>
            <DialogDescription>
              The final video will be stitched from the {renderedCount} completed{' '}
              {renderedCount === 1 ? 'scene' : 'scenes'}. The {failedCount} failed{' '}
              {failedCount === 1 ? 'scene' : 'scenes'} will be dropped for good —{failedCount === 1 ? 'it' : 'they'} will
              not appear in the video. If you want {failedCount === 1 ? 'it' : 'them'}, retry the failed{' '}
              {failedCount === 1 ? 'scene' : 'scenes'} instead.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" className="text-[12px]" onClick={() => setConfirmAcceptOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button className="text-[12px]" onClick={() => void handleConfirmAccept()} disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Scissors className="h-3.5 w-3.5 mr-1.5" />}
              Drop {failedCount} &amp; stitch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Scene strip */}
      <div className="px-6 py-4 bg-background border-b border-black/10 overflow-x-auto flex-shrink-0">
        <div className="flex gap-3">
          {scenes.map((scene) => (
            <div key={scene.index} className="relative">
              <SceneCard scene={scene} isSelected={selectedIndex === scene.index} onSelect={setSelectedIndex} disabled={busy} />
              {scene.renderStatus && RENDER_BADGE[scene.renderStatus] && (
                <span className={cn('absolute top-1 right-1 text-[10px] font-semibold px-1.5 py-0.5 rounded', RENDER_BADGE[scene.renderStatus].className)}>
                  {RENDER_BADGE[scene.renderStatus].label}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Preview + detail */}
      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 bg-black/95 flex flex-col items-center justify-center p-6">
          <div className="w-full max-w-[500px] aspect-[9/16] bg-black rounded-lg flex items-center justify-center mb-4">
            {selectedScene?.clipUrl ? (
              <video key={selectedScene.clipUrl} src={selectedScene.clipUrl} className="w-full h-full rounded-lg object-contain" controls />
            ) : videoUrl ? (
              <video src={videoUrl} className="w-full h-full rounded-lg object-contain" controls />
            ) : (
              <div className="text-white/50 text-center">
                <Play className="h-12 w-12 mx-auto mb-2 opacity-50" />
                <p className="text-sm">{isReviewable ? 'Preview after rendering' : 'Rendering…'}</p>
              </div>
            )}
          </div>
          {selectedScene?.narrationUrl && (
            <audio key={selectedScene.narrationUrl} src={selectedScene.narrationUrl} controls className="w-full max-w-[500px]" />
          )}
        </div>

        {/* Detail panel */}
        <div className="w-[340px] bg-card border-l border-black/10 overflow-y-auto p-5 flex-shrink-0">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-display font-semibold text-base">
              Scene {(selectedScene?.index ?? 0) + 1}: {selectedScene?.title}
            </h3>
            {selectedScene?.renderStatus && RENDER_BADGE[selectedScene.renderStatus] && (
              <span className={cn('text-[11px] font-semibold px-2 py-0.5 rounded inline-flex items-center gap-1', RENDER_BADGE[selectedScene.renderStatus].className)}>
                {selectedScene.renderStatus === 'completed' ? <CheckCircle2 className="h-3 w-3" /> : selectedScene.renderStatus === 'failed' ? <AlertCircle className="h-3 w-3" /> : null}
                {RENDER_BADGE[selectedScene.renderStatus].label}
              </span>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">Duration</div>
              <div className="text-[13px]">{selectedScene?.duration}s</div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">Narration</div>
              <textarea
                value={draftNarration}
                onChange={(e) => setDraftNarration(e.target.value)}
                readOnly={!isReviewable}
                placeholder="Spoken narration for this scene"
                className={cn('w-full border border-black/10 rounded-lg p-3 text-[12px] resize-none h-24', isReviewable ? 'bg-background' : 'bg-muted/30')}
              />
            </div>

            <div>
              <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">Image prompt</div>
              <textarea
                value={draftPrompt}
                onChange={(e) => setDraftPrompt(e.target.value)}
                readOnly={!isReviewable}
                placeholder="The still-frame the scene animates from"
                className={cn('w-full border border-black/10 rounded-lg p-3 text-[12px] resize-none h-24', isReviewable ? 'bg-background' : 'bg-muted/30')}
              />
            </div>

            {isReviewable && (
              <>
                <Button variant="outline" className="w-full text-[12px]" onClick={handleSaveScene} disabled={saving || busy || !dirty}>
                  {saving ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Check className="h-3.5 w-3.5 mr-1.5" />}
                  Save scene
                </Button>
                <div className="flex gap-2">
                   <Button variant="outline" className="flex-1 text-[12px]" disabled={busy || saving || reordering || selectedIndex === 0} onClick={() => void handleReorder(selectedIndex, 'left')}>
                    <ChevronLeft className="h-3.5 w-3.5 mr-1" /> Move left
                  </Button>
                   <Button variant="outline" className="flex-1 text-[12px]" disabled={busy || saving || reordering || selectedIndex === scenes.length - 1} onClick={() => void handleReorder(selectedIndex, 'right')}>
                    Move right <ChevronRight className="h-3.5 w-3.5 ml-1" />
                  </Button>
                </div>
              </>
            )}

            {selectedScene?.renderStatus === 'failed' && selectedScene && (
              <p className="text-[11px] text-destructive">This scene was skipped after a failed render (any charge for it is refunded). The other scenes still combine into the final video.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
