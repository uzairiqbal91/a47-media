'use client'

import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Spinner } from '@/components/ui/spinner'
import { X, RefreshCw, Check, Play, Link2, Plus, Download, User, Clapperboard, FileText, ListOrdered, Lightbulb } from 'lucide-react'
import { useState } from 'react'
import {
  GENRE_LABELS, IMAGE_PROMPT_MAX_CHARS, SHOT_DURATION_MIN, SHOT_DURATION_MAX, VIDEO_PROMPT_MAX_CHARS, VIN_ROLES,
  STORY_TRANSITIONS, TRANSITION_LABELS,
  type Beat, type ShotTransition, type ShotWithMeta, type StoryProject, type StoryReferenceAsset, type StorySceneWithMeta,
} from '@/types/story-studio'

const BEAT_DURATION_MAX = 60 // beatSchema cap (per-beat); shots cap at 15
import type { StoryActions } from '@/lib/story-studio/useStoryActions'
import { STORY_RENDER_MODELS, STORY_RENDER_MODEL_LABELS, STORY_RENDER_MODEL_GUIDE_URLS, isCopyrightError, type StoryRenderModel } from '@/lib/story-studio/model-routing'
import { ShotVersions } from '../ShotVersions'
import { RefineCopyrightButton } from '../RefineCopyrightButton'
import { MotionBoard } from '../MotionBoard'
import type { StoryNode, RefThumb } from '@/lib/story-studio/canvas-types'
import type { ShotRefLink } from '@/lib/story-studio/build-graph'
import { aspectBoxClass } from '@/lib/story-studio/aspect'

// Figma-Weave-style property panel: select a node → its full settings open here.
// Shot + Reference are fully editable (prompts, duration, attached refs, regen);
// Beat / Scene / Project show their full text read-only (edit those in the
// Wizard, which owns their cascade/staleness logic).

interface Props {
  node: StoryNode
  shots: ShotWithMeta[]
  references: StoryReferenceAsset[]
  scenes: StorySceneWithMeta[]
  beats: Beat[]
  projectName: string
  links: ShotRefLink[]
  shotReferences: Map<string, RefThumb[]>
  aspectRatio: string | null
  actions: StoryActions
  linkingReference: { id: string; name: string } | null
  onStartLinking: (referenceId: string, name: string) => void
  onStopLinking: () => void
  onAddLink: (referenceId: string, shotId: string) => void
  onRemoveLink: (referenceId: string, shotId: string) => void
  onDownloadShot: (shotId: string) => void
  onEditScene: (sceneId: string, field: 'description' | 'scriptText', value: string) => void
  onEditBeat: (beatId: string, patch: Partial<Beat>) => void
  onEditProjectName: (name: string) => void
  onVariantChosen: (shot: Partial<ShotWithMeta> & { id: string }) => void
  onClose: () => void
}

const MAX_REFS_PER_SHOT = 4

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
        {d.nodeType === 'scene' && <SceneInspector {...props} sceneId={d.scene.id} />}
        {d.nodeType === 'beat' && <BeatInspector {...props} beatId={d.beat.id ?? ''} fallback={d.beat} />}
        {d.nodeType === 'project' && <ProjectInspector {...props} project={d.project} />}
        {d.nodeType === 'episode-output' && (
          <p className="text-sm text-muted-foreground">Rendered shots assemble into the final episode here (M2).</p>
        )}
      </div>
    </aside>
  )
}

// ── Shot: the powerhouse panel (prompts, duration, references, render) ──
function ShotInspector({
  shots, references, shotReferences, actions, onAddLink, onRemoveLink, onDownloadShot, onVariantChosen, scenes, aspectRatio,
  shotId, sceneId, shotNumber, vinRole,
}: Props & { shotId: string; sceneId: string; shotNumber: number; vinRole: ShotWithMeta['vin_role'] }) {
  const [picking, setPicking] = useState(false)
  const shot = shots.find(s => s.id === shotId)
  const refs = shotReferences.get(shotId) ?? []
  // 'auto' (default) = server routes per shot (Seedance where safe; HappyHorse for
  // photoreal-character shots Seedance would face-block).
  const [renderModel, setRenderModel] = useState<StoryRenderModel | 'auto'>('auto')
  if (!shot) return <p className="text-sm text-muted-foreground">Shot not found.</p>
  const attachedIds = new Set(refs.map(r => r.id))
  const available = references.filter(r => !attachedIds.has(r.id))
  const sceneNumber = scenes.find(s => s.id === sceneId)?.scene_number
  const busy = actions.busyIds.has(shotId) || shot.keyframe_status === 'generating'
  const isRendering = shot.video_status === 'queued' || shot.video_status === 'rendering'
  const modelLabel = refs.length > 0 ? 'R2V · HappyHorse' : 'I2V · Seedance'
  // continuity toggle only makes sense when a prior shot in this scene exists to
  // anchor on (the first shot in a scene always establishes a fresh look).
  const hasPriorInScene = shots.some(s => s.scene_id === sceneId && s.shot_number < shotNumber)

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
      <div className={`${aspectBoxClass(aspectRatio)} max-h-72 w-full overflow-hidden rounded-md border border-border bg-muted`}>
        {shot.video_status === 'completed' && shot.video_url
          ? <video key={shot.id} src={shot.video_url} poster={shot.keyframe_url ?? undefined} controls playsInline className="h-full w-full object-contain" />
          : shot.keyframe_url
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={shot.keyframe_url} alt={`Shot ${shotNumber}`} className="h-full w-full object-contain" />
            : <div className="flex h-full items-center justify-center text-xs text-muted-foreground">{busy ? <Spinner className="h-5 w-5" /> : 'No keyframe yet'}</div>}
      </div>
      {shot.uiError && <p className="text-xs text-destructive">{shot.uiError}</p>}

      {/* render failure — copyright gets a dedicated refine affordance */}
      {shot.video_status === 'failed' && (
        isCopyrightError(shot.error_message) ? (
          <div>
            <p className="text-[11px] text-destructive">
              Blocked for copyright: the video model detected recognizable IP (a brand, franchise, or character). Credits refunded.
            </p>
            <RefineCopyrightButton shotId={shotId} refined={shot.copyright_refined} />
          </div>
        ) : shot.error_message ? (
          <p className="text-[11px] text-destructive">{shot.error_message} — credits refunded.</p>
        ) : null
      )}

      {/* render versions (compare models that rendered this shot) */}
      {shot.video_status === 'completed' && <ShotVersions shotId={shotId} onChosen={onVariantChosen} aspectRatio={aspectRatio} />}

      {/* per-shot motion board — guides this shot's movement at render */}
      <MotionBoard shotId={shotId} compact onChange={url => actions.setMotionBoard(shotId, url)} />

      {/* keyframe prompt (image) */}
      <Field label={`Keyframe prompt${['ready', 'approved'].includes(shot.keyframe_status) ? ' (editing resets approval)' : ''}`}>
        <Textarea
          value={shot.image_prompt ?? ''} minRows={3} maxRows={8} expandLabel="Edit keyframe prompt" maxLength={IMAGE_PROMPT_MAX_CHARS - 50} disabled={busy || isRendering}
          className="text-xs"
          onChange={e => actions.editShotPrompt(shotId, 'imagePrompt', e.target.value)}
        />
      </Field>

      {/* motion prompt (video) */}
      <Field label="Motion prompt (used at render)">
        <Textarea
          value={shot.video_prompt ?? ''} minRows={4} maxRows={8} expandLabel="Edit motion prompt" maxLength={VIDEO_PROMPT_MAX_CHARS - 100} disabled={isRendering}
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

      {/* how this shot follows the previous one (continuation behaviour) */}
      {hasPriorInScene && (
        <Field label="Transition from previous shot">
          <select
            value={shot.transition} disabled={isRendering} className={inputCls}
            onChange={e => actions.setTransition(shotId, e.target.value as ShotTransition)}
          >
            {STORY_TRANSITIONS.map(t => <option key={t} value={t}>{TRANSITION_LABELS[t]}</option>)}
          </select>
          {shot.transition === 'continuous' && (
            <p className="mt-1 text-[10px] text-muted-foreground">Seamless handoff — chains on Seedance 2.0 or Wan 2.7 (first/last frame); HappyHorse renders without the chain.</p>
          )}
        </Field>
      )}

      {/* attached references (the r2v inputs) — add/remove inline */}
      <Field label={`Reference photos (${refs.length}/${MAX_REFS_PER_SHOT})`}>
        {refs.length === 0 && (
          <p className="mb-1.5 text-[11px] text-muted-foreground">None — this shot renders I2V (keyframe only). Add a reference to switch it to R2V.</p>
        )}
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
        {/* add picker */}
        {refs.length < MAX_REFS_PER_SHOT && available.length > 0 && !isRendering && (
          picking ? (
            <div className="mt-1.5 space-y-1 rounded-md border border-border p-1.5">
              {available.map(r => (
                <button
                  key={r.id}
                  onClick={() => { onAddLink(r.id, shotId); setPicking(false) }}
                  className="flex w-full items-center gap-2 rounded p-1 text-left hover:bg-muted"
                >
                  <div className="h-7 w-7 shrink-0 overflow-hidden rounded bg-muted">
                    {r.image_url
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={r.image_url} alt={r.name} className="h-full w-full object-cover" />
                      : <div className="flex h-full items-center justify-center text-[7px] text-muted-foreground">{r.kind}</div>}
                  </div>
                  <span className="min-w-0 flex-1 truncate text-xs text-foreground">{r.name}</span>
                  <span className="text-[9px] capitalize text-muted-foreground">{r.kind}</span>
                </button>
              ))}
              <button onClick={() => setPicking(false)} className="w-full rounded py-1 text-[11px] text-muted-foreground hover:bg-muted">Cancel</button>
            </div>
          ) : (
            <button
              onClick={() => setPicking(true)}
              className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-md border border-dashed border-border py-1.5 text-[11px] text-muted-foreground hover:bg-muted"
            >
              <Plus className="h-3 w-3" /> Add reference
            </button>
          )
        )}
      </Field>

      {/* actions (mirror the node face + wizard guards) */}
      <div className="space-y-1.5 border-t border-border pt-3">
        {hasPriorInScene && (
          <div className="flex items-center justify-between gap-2 rounded-md border border-border p-2">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-foreground">Continue from previous shot</p>
              <p className="text-[10px] text-muted-foreground">Matches this scene&apos;s look on the next keyframe. Off = fresh angle / cutaway.</p>
            </div>
            <Switch checked={shot.continuity_anchor} onCheckedChange={v => actions.setContinuityAnchor(shotId, v)} disabled={isRendering} />
          </div>
        )}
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
        {shot.stale && (
          <p className="text-[11px] text-amber-700 dark:text-amber-500">
            This shot is outdated — an upstream edit changed it. Regenerate its keyframe to re-enable rendering.
          </p>
        )}
        {shot.keyframe_status === 'approved' && !shot.stale && ['none', 'failed', 'completed'].includes(shot.video_status) && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="block text-[11px] font-medium text-muted-foreground">Render model</label>
              {renderModel !== 'auto' && STORY_RENDER_MODEL_GUIDE_URLS[renderModel] && (
                <a href={STORY_RENDER_MODEL_GUIDE_URLS[renderModel]} target="_blank" rel="noopener noreferrer" className="text-[10px] font-medium text-primary hover:underline">Prompt guide ↗</a>
              )}
            </div>
            <select value={renderModel} onChange={e => setRenderModel(e.target.value as StoryRenderModel | 'auto')} className={inputCls} title="Auto routes per shot: Seedance 2.0 where safe, HappyHorse for photoreal shots with characters.">
              <option value="auto">Auto (recommended)</option>
              {STORY_RENDER_MODELS.map(m => <option key={m} value={m}>{STORY_RENDER_MODEL_LABELS[m]}</option>)}
            </select>
            {/* render cost is duration-only — motion boards are pre-generated
                separately now (not auto-charged at render), so no +1 here. */}
            <Button size="sm" className="w-full" variant={shot.video_status === 'completed' ? 'outline' : 'default'} onClick={() => actions.renderShot(shotId, renderModel === 'auto' ? undefined : renderModel)}>
              <Play className="mr-2 h-3.5 w-3.5" />
              {shot.video_status === 'completed' ? `Re-render — ${shot.duration_sec} cr` : `Render — ${shot.duration_sec} cr`}
            </Button>
          </div>
        )}
        {shot.video_status === 'completed' && shot.video_url && (
          <Button size="sm" variant="outline" className="w-full" onClick={() => onDownloadShot(shotId)}>
            <Download className="mr-2 h-3.5 w-3.5" /> Download clip
          </Button>
        )}
        {isRendering && <p className="text-center text-[11px] text-muted-foreground">Rendering… settings locked until it finishes.</p>}
      </div>

      {/* Ending keyframe — match_cut seam (the storyboard emitted an
          end_image_prompt). This shot is pinned to END on it. */}
      {shot.end_image_prompt && (
        <Field label="Ending keyframe — match cut">
          <p className="mb-1.5 text-[10px] text-muted-foreground">The next shot graphic-matches this closing frame. Generate &amp; approve it so this shot renders ending on it.</p>
          <div className={`${aspectBoxClass(aspectRatio)} max-h-72 w-full overflow-hidden rounded-md border border-border bg-muted`}>
            {shot.end_keyframe_url && shot.end_keyframe_status !== 'none' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shot.end_keyframe_url} alt="Ending keyframe" className="h-full w-full object-contain" />
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-muted-foreground">{busy ? <Spinner className="h-5 w-5" /> : 'No ending keyframe yet'}</div>
            )}
          </div>
          {!isRendering && (
            <Button variant="outline" size="sm" className="mt-1.5 w-full" disabled={busy} onClick={() => actions.generateEndKeyframe(shotId)}>
              {busy ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
              {shot.end_keyframe_url ? 'Regenerate ending — 1 cr' : 'Generate ending — 1 cr'}
            </Button>
          )}
          {shot.end_keyframe_status === 'ready' && !isRendering && (
            <Button size="sm" className="mt-1.5 w-full" disabled={busy} onClick={() => actions.approveEndKeyframe(shotId)}>
              <Check className="mr-2 h-3.5 w-3.5" /> Approve ending keyframe
            </Button>
          )}
          {shot.end_keyframe_status === 'failed' && (
            <p className="mt-1.5 text-[11px] text-destructive">Ending keyframe failed — credit refunded. Retry.</p>
          )}
        </Field>
      )}
    </>
  )
}

// ── Reference: name/kind read-only, description editable, generate + link ──
function ReferenceInspector({ reference: snapshot, references, actions, links, linkingReference, onStartLinking, onStopLinking, aspectRatio }: Props & { reference: StoryReferenceAsset }) {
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
        <div className={`${aspectBoxClass(aspectRatio)} max-h-72 w-full overflow-hidden rounded-md border border-border bg-muted`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={reference.image_url} alt={reference.name} className="h-full w-full object-contain" />
        </div>
      )}

      <Field label="Description (used as the image prompt)">
        <Textarea
          value={reference.description} minRows={5} maxRows={10} expandLabel="Edit reference description" maxLength={2000} disabled={busy}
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

const inputCls = 'w-full rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground disabled:opacity-50'

function SceneInspector({ scenes, onEditScene, sceneId }: Props & { sceneId: string }) {
  const scene = scenes.find(s => s.id === sceneId)
  if (!scene) return <p className="text-sm text-muted-foreground">Scene not found.</p>
  return (
    <>
      <div className="flex items-center gap-2">
        <FileText className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold text-foreground">Scene {scene.scene_number}</h3>
        {scene.saving && <span className="text-[10px] text-muted-foreground">saving…</span>}
      </div>
      {scene.conflict && <p className="text-[11px] text-destructive">Edited elsewhere — reloaded the latest copy.</p>}
      <Field label="Description">
        <Textarea value={scene.description ?? ''} minRows={4} maxRows={10} expandLabel="Edit scene description" maxLength={2000} className="text-xs" onChange={e => onEditScene(sceneId, 'description', e.target.value)} />
      </Field>
      <Field label="Script">
        <Textarea value={scene.script_text ?? ''} minRows={6} maxRows={12} expandLabel="Edit scene script" maxLength={10000} className="text-xs" onChange={e => onEditScene(sceneId, 'scriptText', e.target.value)} />
      </Field>
      <p className="border-t border-border pt-3 text-[11px] text-muted-foreground">Editing a scene marks its shots outdated — regenerate affected keyframes before rendering.</p>
    </>
  )
}

function BeatInspector({ beats, onEditBeat, beatId, fallback }: Props & { beatId: string; fallback: Beat }) {
  const beat = beats.find(b => b.id === beatId) ?? fallback
  const canEdit = !!beatId
  const clampNum = (v: string, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number(v) || lo))
  return (
    <>
      <div className="flex items-center gap-2"><ListOrdered className="h-4 w-4 text-muted-foreground" /><h3 className="text-sm font-semibold text-foreground">Beat {beat.beatNumber}</h3></div>
      <Field label="Title">
        <input value={beat.title} maxLength={200} disabled={!canEdit} className={inputCls} onChange={e => onEditBeat(beatId, { title: e.target.value })} />
      </Field>
      <Field label="Summary">
        <Textarea value={beat.summary} minRows={4} maxRows={10} expandLabel="Edit beat summary" maxLength={2000} disabled={!canEdit} className="text-xs" onChange={e => onEditBeat(beatId, { summary: e.target.value })} />
      </Field>
      <Field label="Role">
        <select value={beat.vinRole} disabled={!canEdit} className={inputCls} onChange={e => onEditBeat(beatId, { vinRole: e.target.value as Beat['vinRole'] })}>
          {VIN_ROLES.map(r => <option key={r} value={r}>{r}</option>)}
        </select>
      </Field>
      <div className="flex gap-2">
        <Field label="Intensity (1–10)">
          <input type="number" min={1} max={10} value={beat.emotionalIntensity} disabled={!canEdit} className={inputCls} onChange={e => onEditBeat(beatId, { emotionalIntensity: clampNum(e.target.value, 1, 10) })} />
        </Field>
        <Field label={`Duration (${SHOT_DURATION_MIN}–${BEAT_DURATION_MAX}s)`}>
          <input type="number" min={SHOT_DURATION_MIN} max={BEAT_DURATION_MAX} value={beat.durationSec} disabled={!canEdit} className={inputCls} onChange={e => onEditBeat(beatId, { durationSec: clampNum(e.target.value, SHOT_DURATION_MIN, BEAT_DURATION_MAX) })} />
          {beat.durationSec > SHOT_DURATION_MAX && (
            <p className="mt-1 text-[10px] text-muted-foreground" title={`Clips render at most ${SHOT_DURATION_MAX}s each.`}>
              ≈ {Math.ceil(beat.durationSec / SHOT_DURATION_MAX)} shots (split at the storyboard step)
            </p>
          )}
        </Field>
      </div>
      {!canEdit && <p className="text-[11px] text-destructive">This beat predates canvas editing — edit it once in the Wizard to enable it here.</p>}
      <p className="border-t border-border pt-3 text-[11px] text-muted-foreground">Editing a beat marks downstream scenes + shots outdated.</p>
    </>
  )
}

function ProjectInspector({ projectName, onEditProjectName, project }: Props & { project: StoryProject }) {
  return (
    <>
      <div className="flex items-center gap-2"><Lightbulb className="h-4 w-4 text-muted-foreground" /><span className="text-[11px] font-medium text-muted-foreground">Project</span></div>
      <Field label="Name">
        <input value={projectName} maxLength={100} className={inputCls} onChange={e => onEditProjectName(e.target.value)} />
      </Field>
      <p className="text-[11px] text-muted-foreground">{GENRE_LABELS[project.genre]}</p>
      <Field label="Idea"><p className="whitespace-pre-wrap text-xs text-muted-foreground">{project.idea_text}</p></Field>
      <p className="border-t border-border pt-3 text-[11px] text-muted-foreground">The idea + genre are set in the Wizard — changing the idea after beats exist would restructure the whole pipeline, so that stays a Wizard action.</p>
    </>
  )
}
