'use client'

import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { X, RefreshCw, Check, Play, Link2, User, Clapperboard, FileText, ListOrdered, Lightbulb } from 'lucide-react'
import {
  GENRE_LABELS, IMAGE_PROMPT_MAX_CHARS, SHOT_DURATION_MIN, SHOT_DURATION_MAX, VIDEO_PROMPT_MAX_CHARS,
  type Beat, type ShotWithMeta, type StoryProject, type StoryReferenceAsset, type StoryScene, type StorySceneWithMeta,
} from '@/types/story-studio'
// (Beat / Project read-only views read from node.data, not props.)
import type { StoryActions } from '@/lib/story-studio/useStoryActions'
import type { StoryNode, RefThumb } from '@/lib/story-studio/canvas-types'
import type { ShotRefLink } from '@/lib/story-studio/build-graph'

// Figma-Weave-style property panel: select a node → its full settings open here.
// Shot + Reference are fully editable (prompts, duration, attached refs, regen);
// Beat / Scene / Project show their full text read-only (edit those in the
// Wizard, which owns their cascade/staleness logic).

interface Props {
  node: StoryNode
  shots: ShotWithMeta[]
  references: StoryReferenceAsset[]
  scenes: StorySceneWithMeta[]
  links: ShotRefLink[]
  shotReferences: Map<string, RefThumb[]>
  actions: StoryActions
  linkingReference: { id: string; name: string } | null
  onStartLinking: (referenceId: string, name: string) => void
  onStopLinking: () => void
  onRemoveLink: (referenceId: string, shotId: string) => void
  onClose: () => void
}

const KIND_ICON = { character: User, environment: FileText, style: Lightbulb } as const

export function StoryInspector(props: Props) {
  const { node, onClose } = props
  const d = node.data
  return (
    <aside className="flex h-full w-80 flex-col border-l border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {d.nodeType === 'episode-output' ? 'Episode' : d.nodeType} settings
        </span>
        <button onClick={onClose} className="rounded p-1 text-muted-foreground hover:bg-muted" aria-label="Close inspector">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {d.nodeType === 'shot' && <ShotInspector {...props} shotId={d.shotId} sceneId={d.sceneId} shotNumber={d.shotNumber} vinRole={d.vinRole} />}
        {d.nodeType === 'reference' && <ReferenceInspector {...props} reference={d.reference} />}
        {d.nodeType === 'scene' && <ReadOnlyScene scene={d.scene} />}
        {d.nodeType === 'beat' && <ReadOnlyBeat beat={d.beat} />}
        {d.nodeType === 'project' && <ReadOnlyProject project={d.project} />}
        {d.nodeType === 'episode-output' && (
          <p className="text-sm text-muted-foreground">Rendered shots assemble into the final episode here (M2).</p>
        )}
      </div>
    </aside>
  )
}

// ── Shot: the powerhouse panel (prompts, duration, references, render) ──
function ShotInspector({
  shots, shotReferences, actions, onRemoveLink, scenes,
  shotId, sceneId, shotNumber, vinRole,
}: Props & { shotId: string; sceneId: string; shotNumber: number; vinRole: ShotWithMeta['vin_role'] }) {
  const shot = shots.find(s => s.id === shotId)
  if (!shot) return <p className="text-sm text-muted-foreground">Shot not found.</p>
  const refs = shotReferences.get(shotId) ?? []
  const sceneNumber = scenes.find(s => s.id === sceneId)?.scene_number
  const busy = actions.busyIds.has(shotId) || shot.keyframe_status === 'generating'
  const isRendering = shot.video_status === 'queued' || shot.video_status === 'rendering'
  const modelLabel = refs.length > 0 ? 'R2V · HappyHorse' : 'I2V · Seedance'

  return (
    <>
      <div className="flex items-center gap-2">
        <Clapperboard className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">Shot {shotNumber}</h3>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {sceneNumber ? `Scene ${sceneNumber} · ` : ''}{shot.duration_sec}s · {modelLabel} · {shot.duration_sec} cr
        {vinRole ? ` · ${vinRole}` : ''}
      </p>

      {/* preview */}
      <div className="aspect-[9/16] max-h-72 w-full overflow-hidden rounded-md border border-border bg-muted">
        {shot.video_status === 'completed' && shot.video_url
          ? <video key={shot.id} src={shot.video_url} poster={shot.keyframe_url ?? undefined} controls playsInline className="h-full w-full object-contain" />
          : shot.keyframe_url
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={shot.keyframe_url} alt={`Shot ${shotNumber}`} className="h-full w-full object-contain" />
            : <div className="flex h-full items-center justify-center text-xs text-muted-foreground">{busy ? <Spinner className="h-5 w-5" /> : 'No keyframe yet'}</div>}
      </div>
      {shot.uiError && <p className="text-xs text-destructive">{shot.uiError}</p>}

      {/* keyframe prompt (image) */}
      <Field label={`Keyframe prompt${['ready', 'approved'].includes(shot.keyframe_status) ? ' (editing resets approval)' : ''}`}>
        <Textarea
          value={shot.image_prompt ?? ''} rows={3} maxLength={IMAGE_PROMPT_MAX_CHARS - 50} disabled={busy || isRendering}
          className="text-xs"
          onChange={e => actions.editShotPrompt(shotId, 'imagePrompt', e.target.value)}
        />
      </Field>

      {/* motion prompt (video) */}
      <Field label="Motion prompt (used at render)">
        <Textarea
          value={shot.video_prompt ?? ''} rows={4} maxLength={VIDEO_PROMPT_MAX_CHARS - 100} disabled={isRendering}
          className="text-xs"
          onChange={e => actions.editShotPrompt(shotId, 'videoPrompt', e.target.value)}
        />
      </Field>

      {/* duration */}
      <Field label={`Duration (${SHOT_DURATION_MIN}–${SHOT_DURATION_MAX}s)`}>
        <input
          type="number" min={SHOT_DURATION_MIN} max={SHOT_DURATION_MAX} value={shot.duration_sec} disabled={isRendering}
          onChange={e => {
            const v = Math.max(SHOT_DURATION_MIN, Math.min(SHOT_DURATION_MAX, Number(e.target.value) || SHOT_DURATION_MIN))
            actions.editShotDuration(shotId, v)
          }}
          className="w-20 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground disabled:opacity-50"
        />
      </Field>

      {/* attached references (the r2v inputs) */}
      <Field label={`Reference photos (${refs.length}/4)`}>
        {refs.length === 0
          ? <p className="text-[11px] text-muted-foreground">None. With no references this shot renders I2V (keyframe only). Select a reference node and click “Link to shots” to attach one.</p>
          : (
            <div className="space-y-1.5">
              {refs.map(r => (
                <div key={r.id} className="flex items-center gap-2 rounded-md border border-border p-1.5">
                  <div className="h-9 w-9 shrink-0 overflow-hidden rounded bg-muted">
                    {r.imageUrl
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={r.imageUrl} alt={r.name} className="h-full w-full object-cover" />
                      : <div className="flex h-full items-center justify-center text-[8px] text-muted-foreground">{r.kind}</div>}
                  </div>
                  <span className="min-w-0 flex-1 truncate text-xs text-foreground">{r.name}</span>
                  <button
                    onClick={() => onRemoveLink(r.id, shotId)}
                    disabled={isRendering}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive disabled:opacity-40"
                    aria-label={`Remove ${r.name}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
      </Field>

      {/* actions (mirror the node face + wizard guards) */}
      <div className="space-y-1.5 border-t border-border pt-3">
        {!isRendering && (
          <Button variant="outline" size="sm" className="w-full" disabled={busy || !shot.image_prompt} onClick={() => actions.generateKeyframe(shotId)}>
            {busy ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
            {shot.keyframe_url ? 'Regenerate keyframe — 1 cr' : 'Generate keyframe — 1 cr'}
          </Button>
        )}
        {shot.keyframe_status === 'ready' && !isRendering && (
          <Button size="sm" className="w-full" disabled={busy} onClick={() => actions.approveKeyframe(shotId)}>
            <Check className="mr-2 h-3.5 w-3.5" /> Approve keyframe
          </Button>
        )}
        {shot.keyframe_status === 'approved' && !shot.stale && ['none', 'failed', 'completed'].includes(shot.video_status) && (
          <Button size="sm" className="w-full" variant={shot.video_status === 'completed' ? 'outline' : 'default'} onClick={() => actions.renderShot(shotId)}>
            <Play className="mr-2 h-3.5 w-3.5" />
            {shot.video_status === 'completed' ? `Re-render — ${shot.duration_sec} cr` : `Render — ${shot.duration_sec} cr`}
          </Button>
        )}
        {isRendering && <p className="text-center text-[11px] text-muted-foreground">Rendering… settings locked until it finishes.</p>}
      </div>
    </>
  )
}

// ── Reference: name/kind read-only, description editable, generate + link ──
function ReferenceInspector({ reference: snapshot, references, actions, links, linkingReference, onStartLinking, onStopLinking }: Props & { reference: StoryReferenceAsset }) {
  // resolve the LIVE reference from state (the node-data copy is a build snapshot
  // and goes stale after a description edit / regeneration)
  const reference = references.find(r => r.id === snapshot.id) ?? snapshot
  const Icon = KIND_ICON[reference.kind] ?? User
  const busy = actions.busyIds.has(reference.id) || reference.status === 'generating'
  const armed = linkingReference?.id === reference.id
  const linkedCount = links.filter(l => l.reference_asset_id === reference.id).length

  return (
    <>
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">{reference.name}</h3>
      </div>
      <p className="text-[11px] capitalize text-muted-foreground">{reference.kind} · linked to {linkedCount} shot{linkedCount === 1 ? '' : 's'}</p>

      {reference.image_url && (
        <div className="aspect-[9/16] max-h-72 w-full overflow-hidden rounded-md border border-border bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={reference.image_url} alt={reference.name} className="h-full w-full object-contain" />
        </div>
      )}

      <Field label="Description (used as the image prompt)">
        <Textarea
          value={reference.description} rows={5} maxLength={2000} disabled={busy}
          className="text-xs"
          onChange={e => actions.editReferenceDescription(reference.id, e.target.value)}
        />
      </Field>
      {reference.status === 'failed' && <p className="text-[11px] text-destructive">Generation failed — credit refunded.</p>}

      <div className="space-y-1.5 border-t border-border pt-3">
        <Button variant="outline" size="sm" className="w-full" disabled={busy} onClick={() => actions.generateReference(reference.id)}>
          {busy ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
          {reference.image_url ? 'Regenerate — 1 cr' : 'Generate — 1 cr'}
        </Button>
        <Button
          size="sm" className="w-full" variant={armed ? 'default' : 'outline'}
          onClick={() => (armed ? onStopLinking() : onStartLinking(reference.id, reference.name))}
        >
          {armed ? <><X className="mr-2 h-3.5 w-3.5" /> Done linking</> : <><Link2 className="mr-2 h-3.5 w-3.5" /> Link to shots</>}
        </Button>
        {armed && <p className="text-[11px] text-muted-foreground">Click shots on the canvas to add/remove {reference.name}.</p>}
      </div>
    </>
  )
}

// ── Read-only inspectors (edit these in the Wizard) ──
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  )
}

function ReadOnlyScene({ scene }: { scene: StoryScene }) {
  return (
    <>
      <div className="flex items-center gap-2"><FileText className="h-4 w-4 text-muted-foreground" /><h3 className="text-sm font-semibold text-foreground">Scene {scene.scene_number}</h3></div>
      <Field label="Description"><p className="whitespace-pre-wrap text-xs text-muted-foreground">{scene.description || '—'}</p></Field>
      {scene.script_text && <Field label="Script"><p className="whitespace-pre-wrap text-xs italic text-muted-foreground">“{scene.script_text}”</p></Field>}
      <WizardHint />
    </>
  )
}

function ReadOnlyBeat({ beat }: { beat: Beat }) {
  return (
    <>
      <div className="flex items-center gap-2"><ListOrdered className="h-4 w-4 text-muted-foreground" /><h3 className="text-sm font-semibold text-foreground">Beat {beat.beatNumber}: {beat.title}</h3></div>
      <p className="text-[11px] text-muted-foreground">{beat.vinRole} · {beat.durationSec}s · intensity {beat.emotionalIntensity}/10</p>
      <Field label="Summary"><p className="whitespace-pre-wrap text-xs text-muted-foreground">{beat.summary}</p></Field>
      <WizardHint />
    </>
  )
}

function ReadOnlyProject({ project }: { project: StoryProject }) {
  return (
    <>
      <div className="flex items-center gap-2"><Lightbulb className="h-4 w-4 text-muted-foreground" /><h3 className="text-sm font-semibold text-foreground">{project.name}</h3></div>
      <p className="text-[11px] text-muted-foreground">{GENRE_LABELS[project.genre]}</p>
      <Field label="Idea"><p className="whitespace-pre-wrap text-xs text-muted-foreground">{project.idea_text}</p></Field>
      <WizardHint />
    </>
  )
}

function WizardHint() {
  return <p className="border-t border-border pt-3 text-[11px] text-muted-foreground">Edit beats, scripts, and the idea in the Wizard view — those changes cascade staleness through the pipeline.</p>
}
