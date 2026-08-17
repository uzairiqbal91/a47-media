'use client'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Spinner } from '@/components/ui/spinner'
import { Check, Images, LayoutGrid, RefreshCw, Trash2 } from 'lucide-react'
import { STORY_TRANSITIONS, TRANSITION_LABELS, type StoryScene, type ShotTransition } from '@/types/story-studio'
import { aspectBoxClass } from '@/lib/story-studio/aspect'
import type { ShotWithMeta } from './StoryWizard'

interface Step5StoryboardProps {
  shots: ShotWithMeta[]
  scenes: Pick<StoryScene, 'id' | 'scene_number' | 'description'>[]
  aspectRatio: string | null
  proposing: boolean
  error: string | null
  busyShotIds: Set<string>
  onPropose: () => void
  onRestoryboardScene: (sceneNumber: number) => void
  restoryboardingScene: number | null
  onGenerateKeyframe: (shotId: string) => void
  onGenerateAll: () => void
  generatingAll: boolean
  onApproveAll: () => void
  approvingAll: boolean
  onApproveKeyframe: (shotId: string) => void
  onGenerateEndKeyframe: (shotId: string) => void
  onApproveEndKeyframe: (shotId: string) => void
  onEditPrompt: (shotId: string, field: 'imagePrompt' | 'videoPrompt', value: string) => void
  onSetContinuityAnchor: (shotId: string, value: boolean) => void
  onSetTransition: (shotId: string, value: ShotTransition) => void
  onDeleteShot: (shotId: string) => void
  onApprove: () => void
  approving: boolean
}

export function Step5Storyboard({
  shots, scenes, aspectRatio, proposing, error, busyShotIds,
  onPropose, onRestoryboardScene, restoryboardingScene, onGenerateKeyframe, onGenerateAll, generatingAll, onApproveAll, approvingAll, onApproveKeyframe, onGenerateEndKeyframe, onApproveEndKeyframe, onEditPrompt, onSetContinuityAnchor, onSetTransition, onDeleteShot, onApprove, approving,
}: Step5StoryboardProps) {
  if (shots.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
        <p className="max-w-md text-sm text-muted-foreground">
          Each scene becomes 1–4 shots, each with a still keyframe you approve before any video credits are spent. Keyframes cost 1 credit each; approving here is what unlocks rendering.
        </p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button onClick={onPropose} disabled={proposing}>
          {proposing ? <Spinner className="mr-2 h-4 w-4" /> : <LayoutGrid className="mr-2 h-4 w-4" />}
          {proposing ? 'Storyboarding…' : 'Build storyboard'}
        </Button>
      </div>
    )
  }

  const approvedCount = shots.filter(s => s.keyframe_status === 'approved').length
  const scenesWithShots = new Set(shots.map(s => s.scene_id))
  const missingScenes = scenes.filter(s => !scenesWithShots.has(s.id))
  // Shots that still need a keyframe (none yet or a prior failure) and can generate.
  const pendingCount = shots.filter(s => (s.keyframe_status === 'none' || s.keyframe_status === 'failed') && !!s.image_prompt).length
  // generated-but-unapproved keyframes (openings + match_cut endings) — only approved
  // shots render, and a match_cut seam needs its ending keyframe approved to chain.
  const approvableCount =
    shots.filter(s => s.keyframe_status === 'ready').length +
    shots.filter(s => !!s.end_image_prompt && s.end_keyframe_status === 'ready').length

  return (
    <div className="space-y-6 px-5 py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {approvedCount} of {shots.length} keyframes approved · only approved shots render in the next step
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {missingScenes.length > 0 && (
            <Button variant="outline" size="sm" onClick={onPropose} disabled={proposing || generatingAll}>
              {proposing ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <LayoutGrid className="mr-2 h-3.5 w-3.5" />}
              Storyboard remaining {missingScenes.length} scene{missingScenes.length === 1 ? '' : 's'}
            </Button>
          )}
          {pendingCount > 0 && (
            <Button size="sm" onClick={onGenerateAll} disabled={generatingAll || proposing}>
              {generatingAll ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <Images className="mr-2 h-3.5 w-3.5" />}
              {generatingAll ? 'Generating keyframes…' : `Generate all keyframes (${pendingCount}) · ${pendingCount} credit${pendingCount === 1 ? '' : 's'}`}
            </Button>
          )}
          {approvableCount > 0 && (
            <Button variant="outline" size="sm" onClick={onApproveAll} disabled={approvingAll || generatingAll}>
              {approvingAll ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <Check className="mr-2 h-3.5 w-3.5" />}
              {approvingAll ? 'Approving…' : `Approve all keyframes (${approvableCount})`}
            </Button>
          )}
        </div>
      </div>

      {scenes.map(scene => {
        const sceneShots = shots.filter(s => s.scene_id === scene.id)
        if (sceneShots.length === 0) return null
        // mirror the server guard: re-storyboard 409s if any shot is in flight.
        const sceneRendering = sceneShots.some(s => s.video_status === 'queued' || s.video_status === 'rendering')
        const sceneBusy = restoryboardingScene === scene.scene_number
        return (
          <section key={scene.id}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">Scene {scene.scene_number}</h3>
              <Button
                variant="ghost" size="sm" className="text-muted-foreground"
                disabled={sceneBusy || sceneRendering || generatingAll || proposing || restoryboardingScene !== null}
                title={sceneRendering
                  ? 'A shot in this scene is rendering — wait for it to finish'
                  : 'Discard this scene’s shots and keyframes and regenerate them from the scene description'}
                onClick={() => {
                  if (window.confirm(`Re-storyboard Scene ${scene.scene_number}? This deletes its current shots and keyframes (including approvals and any renders for this scene) and regenerates them from the scene description.`)) {
                    onRestoryboardScene(scene.scene_number)
                  }
                }}
              >
                {sceneBusy ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
                {sceneBusy ? 'Re-storyboarding…' : 'Re-storyboard'}
              </Button>
            </div>
            <div className="mt-2 grid gap-4 sm:grid-cols-2">
              {sceneShots.map((shot, shotIdx) => {
                // mirror the server preconditions: PATCH /shots, /keyframe,
                // /end-keyframe and DELETE all 409 when the shot is queued or
                // rendering. Disabling here turns those surprise errors into a
                // clearly-locked card instead of a silent failed PATCH.
                const isRendering = shot.video_status === 'queued' || shot.video_status === 'rendering'
                const busy = busyShotIds.has(shot.id) || shot.keyframe_status === 'generating' || isRendering
                const isApproved = shot.keyframe_status === 'approved'
                return (
                  <div key={shot.id} className={`rounded-lg border p-4 ${isApproved ? 'border-primary/40' : 'border-border'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-muted-foreground">
                        Shot {shot.shot_number} · {shot.duration_sec}s
                      </p>
                      <div className="flex items-center gap-1.5">
                        {shot.vin_role && <Badge variant="outline">{shot.vin_role}</Badge>}
                        {shot.stale && <Badge variant="secondary">outdated</Badge>}
                        <Button
                          variant="ghost" size="icon" className="h-7 w-7"
                          disabled={busy}
                          onClick={() => onDeleteShot(shot.id)}
                          aria-label="Delete shot"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    <div className={`relative mt-2 ${aspectBoxClass(aspectRatio)} mx-auto max-h-80 w-full overflow-hidden rounded-md border border-border bg-muted`}>
                      {shot.keyframe_url && shot.keyframe_status !== 'none' ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={shot.keyframe_url} alt={`Shot ${shot.shot_number} keyframe`} className="h-full w-full object-contain" />
                      ) : (
                        <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                          {busy ? <Spinner className="h-5 w-5" /> : 'No keyframe yet'}
                        </div>
                      )}
                      {isApproved && (
                        <span className="absolute right-2 top-2 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-white">
                          Approved
                        </span>
                      )}
                    </div>

                    <label className="mt-2 block text-[11px] font-medium text-muted-foreground">
                      Keyframe prompt {isApproved ? '(editing resets approval)' : ''}
                    </label>
                    <Textarea
                      value={shot.image_prompt ?? ''}
                      minRows={2}
                      maxRows={10}
                      expandLabel="Edit keyframe prompt"
                      maxLength={950}
                      className="mt-1 text-xs"
                      disabled={busy}
                      onChange={e => onEditPrompt(shot.id, 'imagePrompt', e.target.value)}
                    />
                    <label className="mt-2 block text-[11px] font-medium text-muted-foreground">Motion prompt (used at render)</label>
                    <Textarea
                      value={shot.video_prompt ?? ''}
                      minRows={2}
                      maxRows={10}
                      expandLabel="Edit motion prompt"
                      maxLength={4500}
                      className="mt-1 text-xs"
                      disabled={busy}
                      onChange={e => onEditPrompt(shot.id, 'videoPrompt', e.target.value)}
                    />

                    {shotIdx > 0 && (
                      <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-border p-2">
                        <div className="min-w-0">
                          <p className="text-[11px] font-medium text-foreground">Continue from previous shot</p>
                          <p className="text-[10px] text-muted-foreground">Matches this scene&apos;s look on the next keyframe. Off = fresh angle / cutaway.</p>
                        </div>
                        <Switch checked={shot.continuity_anchor} onCheckedChange={v => onSetContinuityAnchor(shot.id, v)} disabled={busy} />
                      </div>
                    )}

                    <div className="mt-2">
                      <label className="block text-[11px] font-medium text-muted-foreground">Transition from previous shot</label>
                      <select
                        value={shot.transition} disabled={busy}
                        onChange={e => onSetTransition(shot.id, e.target.value as ShotTransition)}
                        className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground disabled:opacity-50"
                      >
                        {STORY_TRANSITIONS.map(t => <option key={t} value={t}>{TRANSITION_LABELS[t]}</option>)}
                      </select>
                      {shot.transition === 'continuous' && (
                        <p className="mt-1 text-[10px] text-muted-foreground">Seamless handoff from the previous shot — chains on Seedance 2.0 or Wan 2.7 (first/last frame). HappyHorse renders without the chain.</p>
                      )}
                    </div>

                    {/* Ending keyframe — only for shots a match_cut follows (the
                        storyboard emitted an end_image_prompt). This shot is
                        pinned to END on it; the next shot graphic-matches it. */}
                    {shot.end_image_prompt && (
                      <div className="mt-3 rounded-md border border-dashed border-border p-2">
                        <p className="text-[11px] font-medium text-foreground">Ending keyframe — match cut</p>
                        <p className="text-[10px] text-muted-foreground">The next shot graphic-matches this closing frame. Generate &amp; approve it so this shot renders ending on it.</p>
                        <div className={`relative mt-2 ${aspectBoxClass(aspectRatio)} mx-auto max-h-72 w-full overflow-hidden rounded-md border border-border bg-muted`}>
                          {shot.end_keyframe_url && shot.end_keyframe_status !== 'none' ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={shot.end_keyframe_url} alt={`Shot ${shot.shot_number} ending`} className="h-full w-full object-contain" />
                          ) : (
                            <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                              {busy ? <Spinner className="h-5 w-5" /> : 'No ending keyframe yet'}
                            </div>
                          )}
                          {shot.end_keyframe_status === 'approved' && (
                            <span className="absolute right-2 top-2 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-white">Approved</span>
                          )}
                        </div>
                        <div className="mt-2 flex gap-2">
                          <Button
                            variant="outline" size="sm" className="flex-1"
                            disabled={busy}
                            onClick={() => onGenerateEndKeyframe(shot.id)}
                          >
                            {busy ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
                            {shot.end_keyframe_url ? 'Regenerate — 1 credit' : 'Generate — 1 credit'}
                          </Button>
                          {shot.end_keyframe_status === 'ready' && (
                            <Button size="sm" className="flex-1" disabled={busy} onClick={() => onApproveEndKeyframe(shot.id)}>
                              <Check className="mr-2 h-3.5 w-3.5" />
                              Approve
                            </Button>
                          )}
                        </div>
                        {shot.end_keyframe_status === 'failed' && (
                          <p className="mt-1 text-xs text-destructive">Ending keyframe failed — credit refunded. Retry.</p>
                        )}
                      </div>
                    )}

                    <div className="mt-2 flex gap-2">
                      <Button
                        variant="outline" size="sm" className="flex-1"
                        disabled={busy || generatingAll || !shot.image_prompt}
                        onClick={() => onGenerateKeyframe(shot.id)}
                      >
                        {busy ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
                        {shot.keyframe_url ? 'Regenerate — 1 credit' : 'Generate — 1 credit'}
                      </Button>
                      {shot.keyframe_status === 'ready' && (
                        <Button size="sm" className="flex-1" disabled={busy} onClick={() => onApproveKeyframe(shot.id)}>
                          <Check className="mr-2 h-3.5 w-3.5" />
                          Approve
                        </Button>
                      )}
                    </div>
                    {shot.keyframe_status === 'failed' && (
                      <p className="mt-1 text-xs text-destructive">
                        Keyframe failed — credit refunded. Adjust the prompt and retry.
                      </p>
                    )}
                    {shot.uiError && <p className="mt-1 text-xs text-destructive">{shot.uiError}</p>}
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}

      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex items-center justify-end gap-3">
        <p className="text-xs text-muted-foreground">
          You can continue with a subset — only approved shots render.
        </p>
        <Button onClick={onApprove} disabled={approvedCount === 0 || approving}>
          {approving ? <Spinner className="mr-2 h-4 w-4" /> : null}
          Continue to rendering ({approvedCount} shot{approvedCount === 1 ? '' : 's'})
        </Button>
      </div>
    </div>
  )
}
