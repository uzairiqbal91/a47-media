'use client'

import { memo, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Handle, Position, NodeResizeControl, type NodeProps } from '@xyflow/react'
import { Lightbulb, ListOrdered, FileText, User, Clapperboard, Film, RefreshCw, Check, Play, Loader2, Link2, X, Plus } from 'lucide-react'
import { NodeShell, type NodeTone } from './NodeShell'
import { useStoryCanvas } from './StoryCanvasContext'
import { GENRE_LABELS } from '@/types/story-studio'
import type { StoryNode } from '@/lib/story-studio/canvas-types'

// Compact node action button (nodrag so clicks don't pan/drag the canvas).
function NodeBtn({ onClick, disabled, busy, icon, children, primary }: {
  onClick: () => void; disabled?: boolean; busy?: boolean; icon: React.ReactNode; children: React.ReactNode; primary?: boolean
}) {
  return (
    <button
      type="button"
      onClick={e => { e.stopPropagation(); onClick() }}
      disabled={disabled || busy}
      className={`nodrag flex w-full items-center justify-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 ${
        primary ? 'border-primary bg-primary text-primary-foreground hover:bg-primary/90' : 'border-border text-foreground hover:bg-muted'
      }`}
    >
      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : icon}
      {children}
    </button>
  )
}

// Read-only node renderers (Phase 1). Structural data comes from node.data;
// live shot status comes from the StoryCanvasContext status map (keyed by
// shotId) so the graph object set stays stable across status polls.

type Extract_<T extends StoryNode['data']['nodeType']> = Extract<StoryNode['data'], { nodeType: T }>

const handleStyle = '!h-2 !w-2 !border !border-border !bg-muted-foreground'

// Single bottom-right resize grip (replaces NodeResizer's full handle set —
// the corner/edge dots are visually noisy). Drag the corner to resize.
function ResizeGrip({ minWidth, minHeight }: { minWidth: number; minHeight: number }) {
  return (
    <NodeResizeControl
      position="bottom-right"
      minWidth={minWidth}
      minHeight={minHeight}
      style={{ background: 'transparent', border: 'none' }}
    >
      <div className="absolute bottom-1 right-1 h-2.5 w-2.5 cursor-se-resize rounded-[2px] border-b-2 border-r-2 border-muted-foreground/50 transition-colors hover:border-primary" />
    </NodeResizeControl>
  )
}

// Click-to-zoom image: compact object-cover thumbnail in the node; click opens
// the FULL image (object-contain) in a fixed overlay. Dismiss by click or Esc.
function ZoomableImage({ src, alt, className = '' }: { src: string; alt: string; className?: string }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src} alt={alt}
        onClick={e => { e.stopPropagation(); setOpen(true) }}
        title="Click to view full image"
        className={`nodrag cursor-zoom-in ${className}`}
      />
      {open && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-6"
          onClick={() => setOpen(false)}
          role="dialog"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={alt} className="max-h-full max-w-full rounded object-contain shadow-2xl" onClick={e => e.stopPropagation()} />
          <button onClick={() => setOpen(false)} className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>,
        document.body,
      )}
    </>
  )
}

// Clamped text with a Show more/less toggle (nodrag). Only shows the toggle
// when the text is long enough to be clamped. Node grows when expanded —
// xyflow v12 re-measures node height automatically.
function ExpandableText({ text, className = '', clampThreshold = 110 }: { text: string; className?: string; clampThreshold?: number }) {
  const [expanded, setExpanded] = useState(false)
  const long = text.length > clampThreshold
  return (
    <div>
      <p className={`${expanded || !long ? '' : 'line-clamp-2'} ${className}`}>{text}</p>
      {long && (
        <button
          type="button"
          onClick={e => { e.stopPropagation(); setExpanded(v => !v) }}
          className="nodrag mt-0.5 text-[10px] font-medium text-primary hover:underline"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}

function ProjectNode({ data }: NodeProps<StoryNode & { data: Extract_<'project'> }>) {
  const { project } = data
  return (
    <NodeShell title="Idea" icon={<Lightbulb className="h-3.5 w-3.5" />}>
      <p className="text-sm font-medium text-foreground">{project.name}</p>
      <p className="text-[11px] text-muted-foreground">{GENRE_LABELS[project.genre]}</p>
      <ExpandableText text={project.idea_text} className="text-xs text-muted-foreground" />
      <Handle type="source" position={Position.Right} className={handleStyle} isConnectable={false} />
    </NodeShell>
  )
}

function BeatNode({ data }: NodeProps<StoryNode & { data: Extract_<'beat'> }>) {
  const { beat } = data
  return (
    <NodeShell title={`Beat ${beat.beatNumber}`} icon={<ListOrdered className="h-3.5 w-3.5" />} badge={beat.vinRole} tone="idle">
      <p className="text-sm font-medium text-foreground">{beat.title}</p>
      <ExpandableText text={beat.summary} className="text-xs text-muted-foreground" />
      <p className="text-[10px] text-muted-foreground">{beat.durationSec}s · intensity {beat.emotionalIntensity}/10</p>
      <Handle type="target" position={Position.Left} className={handleStyle} isConnectable={false} />
      <Handle type="source" position={Position.Right} className={handleStyle} isConnectable={false} />
    </NodeShell>
  )
}

function SceneNode({ data }: NodeProps<StoryNode & { data: Extract_<'scene'> }>) {
  const { scene } = data
  return (
    <NodeShell title={`Scene ${scene.scene_number}`} icon={<FileText className="h-3.5 w-3.5" />} tone={scene.stale ? 'stale' : 'idle'} badge={scene.stale ? 'outdated' : null}>
      <ExpandableText text={scene.description ?? '—'} className="text-xs text-muted-foreground" />
      {scene.script_text && <ExpandableText text={`“${scene.script_text}”`} className="text-[11px] italic text-muted-foreground" />}
      <Handle type="target" position={Position.Left} className={handleStyle} isConnectable={false} />
      <Handle type="source" position={Position.Right} className={handleStyle} isConnectable={false} />
    </NodeShell>
  )
}

const REF_TONE: Record<string, NodeTone> = { pending: 'idle', generating: 'active', ready: 'done', failed: 'error' }

function ReferenceNode({ data }: NodeProps<StoryNode & { data: Extract_<'reference'> }>) {
  const { reference } = data
  const { onGenerateReference, busyIds, linkingReference, startLinking, stopLinking } = useStoryCanvas()
  const busy = busyIds?.has(reference.id) || reference.status === 'generating'
  const armed = linkingReference?.id === reference.id
  return (
    <NodeShell
      title={reference.kind} icon={<User className="h-3.5 w-3.5" />}
      tone={armed ? 'active' : REF_TONE[reference.status] ?? 'idle'}
      badge={armed ? 'linking' : reference.status === 'generating' ? 'generating' : null}
      className="" fill
      beforeHeader={<ResizeGrip minWidth={150} minHeight={200} />}
    >
      <p className="text-sm font-medium text-foreground">{reference.name}</p>
      {reference.image_url
        ? <ZoomableImage src={reference.image_url} alt={reference.name} className="min-h-0 w-full flex-1 rounded border border-border object-contain" />
        : <ExpandableText text={reference.description} className="text-xs text-muted-foreground" />}
      {reference.status === 'failed' && <p className="text-[10px] text-destructive">Generation failed — credit refunded.</p>}
      {onGenerateReference && (
        <NodeBtn onClick={() => onGenerateReference(reference.id)} busy={busy} icon={<RefreshCw className="h-3 w-3" />}>
          {reference.image_url ? 'Regenerate — 1 cr' : 'Generate — 1 cr'}
        </NodeBtn>
      )}
      {startLinking && (
        armed
          ? <NodeBtn onClick={() => stopLinking?.()} primary icon={<X className="h-3 w-3" />}>Done linking</NodeBtn>
          : <NodeBtn onClick={() => startLinking(reference.id, reference.name)} icon={<Link2 className="h-3 w-3" />}>Link to shots</NodeBtn>
      )}
      {armed && <p className="text-[10px] text-muted-foreground">Click shots to add/remove {reference.name}.</p>}
      {/* drag this handle to a shot, OR use Link-to-shots above */}
      <Handle type="source" position={Position.Right} title="Drag to a shot to assign this reference" className="!h-4 !w-4 !border-2 !border-primary !bg-primary hover:!scale-125 transition-transform" />
    </NodeShell>
  )
}

const KEYFRAME_BADGE: Record<string, string> = { none: 'no keyframe', generating: 'generating', ready: 'review', approved: 'approved', failed: 'failed' }

function ShotNode({ data }: NodeProps<StoryNode & { data: Extract_<'shot'> }>) {
  const { statusMap, shotReferences, busyIds, onGenerateKeyframe, onApproveKeyframe, onRenderShot, linkingReference, toggleShotLink, isShotLinked } = useStoryCanvas()
  const rt = statusMap.get(data.shotId)
  const refs = shotReferences?.get(data.shotId) ?? []
  // model is auto-routed: ≥1 reference → HappyHorse R2V; otherwise Seedance I2V
  const modelLabel = refs.length > 0 ? 'R2V' : 'I2V'
  const videoStatus = rt?.videoStatus ?? 'none'
  const keyframeStatus = rt?.keyframeStatus ?? 'none'
  const busy = busyIds?.has(data.shotId) ?? false
  const isRendering = videoStatus === 'queued' || videoStatus === 'rendering'
  const tone: NodeTone =
    rt?.stale ? 'stale'
    : videoStatus === 'rendering' || keyframeStatus === 'generating' ? 'active'
    : videoStatus === 'completed' || keyframeStatus === 'approved' ? 'done'
    : videoStatus === 'failed' || keyframeStatus === 'failed' ? 'error'
    : 'idle'
  const badge = rt?.stale ? 'outdated'
    : videoStatus === 'completed' ? 'clip ready'
    : videoStatus === 'rendering' ? 'rendering'
    : videoStatus === 'queued' ? 'queued'
    : KEYFRAME_BADGE[keyframeStatus]

  const linking = linkingReference ?? null
  const linkedToArmed = linking ? (isShotLinked?.(linking.id, data.shotId) ?? false) : false

  return (
    <NodeShell
      title={`Shot ${data.shotNumber}`} icon={<Clapperboard className="h-3.5 w-3.5" />}
      tone={tone} badge={badge} errorMessage={rt?.uiError}
      className={linking ? 'ring-2 ring-primary/40 ring-offset-1' : ''} fill
      beforeHeader={<ResizeGrip minWidth={150} minHeight={220} />}
    >
      {/* Click-to-link target: when a reference is armed, add/remove it here */}
      {linking && !isRendering && (
        <NodeBtn
          onClick={() => toggleShotLink?.(linking.id, data.shotId)}
          busy={busy}
          primary={!linkedToArmed}
          icon={linkedToArmed ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
        >
          {linkedToArmed ? `Remove ${linking.name}` : `Add ${linking.name}`}
        </NodeBtn>
      )}
      <div className="min-h-0 w-full flex-1 overflow-hidden rounded border border-border bg-muted">
        {videoStatus === 'completed' && rt?.videoUrl
          ? <video key={data.shotId} src={rt.videoUrl} poster={rt.keyframeUrl ?? undefined} controls playsInline preload="none" className="h-full w-full object-contain" />
          : rt?.keyframeUrl
            ? <ZoomableImage src={rt.keyframeUrl} alt={`Shot ${data.shotNumber}`} className="h-full w-full object-contain" />
            : <div className="flex h-full items-center justify-center text-[10px] text-muted-foreground">no keyframe</div>}
      </div>
      <div className="flex items-center justify-between gap-1">
        <p className="text-[10px] text-muted-foreground">{rt?.durationSec ?? data.durationSec}s{data.vinRole ? ` · ${data.vinRole}` : ''}</p>
        <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-semibold text-muted-foreground" title={refs.length > 0 ? 'Reference-to-video (HappyHorse) — uses the keyframe + attached reference photos' : 'Image-to-video (Seedance) — uses the keyframe only'}>{modelLabel}</span>
      </div>

      {/* Attached R2V inputs — motion board (if any) + reference photos */}
      {(refs.length > 0 || rt?.motionBoardUrl) && (
        <div className="flex flex-wrap gap-1">
          {rt?.motionBoardUrl && (
            <div title="Motion board (movement guide)" className="h-8 w-8 overflow-hidden rounded border-2 border-primary bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={rt.motionBoardUrl} alt="Motion board" className="h-full w-full object-cover" />
            </div>
          )}
          {refs.map(r => (
            <div key={r.id} title={`${r.name} (${r.kind})`} className="h-8 w-8 overflow-hidden rounded border border-border bg-muted">
              {r.imageUrl
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={r.imageUrl} alt={r.name} className="h-full w-full object-cover" />
                : <div className="flex h-full items-center justify-center text-[7px] text-muted-foreground">{r.name.slice(0, 3)}</div>}
            </div>
          ))}
        </div>
      )}

      {/* Motion prompt preview (the text sent to the video model at render) */}
      {rt?.videoPrompt && <ExpandableText text={rt.videoPrompt} className="text-[10px] text-muted-foreground" clampThreshold={80} />}

      {/* Actions mirror the wizard (same M1 routes + guards): keyframe gen →
          approve (credit gate) → render. Keyframe regen blocked while rendering. */}
      {onGenerateKeyframe && (
        <div className="space-y-1">
          {!isRendering && (
            <NodeBtn onClick={() => onGenerateKeyframe(data.shotId)} busy={busy} icon={<RefreshCw className="h-3 w-3" />}>
              {keyframeStatus === 'none' || keyframeStatus === 'failed' ? 'Generate keyframe — 1 cr' : 'Regenerate — 1 cr'}
            </NodeBtn>
          )}
          {keyframeStatus === 'ready' && !isRendering && onApproveKeyframe && (
            <NodeBtn onClick={() => onApproveKeyframe(data.shotId)} busy={busy} primary icon={<Check className="h-3 w-3" />}>Approve keyframe</NodeBtn>
          )}
          {keyframeStatus === 'approved' && !rt?.stale && ['none', 'failed', 'completed'].includes(videoStatus) && onRenderShot && (
            <NodeBtn onClick={() => onRenderShot(data.shotId)} icon={<Play className="h-3 w-3" />} primary={videoStatus !== 'completed'}>
              {videoStatus === 'completed' ? `Re-render — ${data.durationSec} cr` : `Render — ${data.durationSec} cr`}
            </NodeBtn>
          )}
        </div>
      )}

      {/* scene→shot in; reference→shot in (editable, Phase 3); shot→output out */}
      <Handle type="target" position={Position.Left} title="Drop a reference here to assign it" className="!h-4 !w-4 !border-2 !border-primary !bg-primary hover:!scale-125 transition-transform" />
      <Handle type="source" position={Position.Right} className={handleStyle} isConnectable={false} />
    </NodeShell>
  )
}

function EpisodeOutputNode() {
  return (
    <NodeShell title="Episode" icon={<Film className="h-3.5 w-3.5" />} className="w-44">
      <p className="text-xs text-muted-foreground">Rendered shots assemble here (M2).</p>
      <Handle type="target" position={Position.Left} className={handleStyle} isConnectable={false} />
    </NodeShell>
  )
}

// Module-scope stable map — never recreate inline (xyflow remount footgun).
export const storyNodeTypes = {
  project: memo(ProjectNode),
  beat: memo(BeatNode),
  scene: memo(SceneNode),
  reference: memo(ReferenceNode),
  shot: memo(ShotNode),
  'episode-output': memo(EpisodeOutputNode),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as Record<string, React.ComponentType<any>>
