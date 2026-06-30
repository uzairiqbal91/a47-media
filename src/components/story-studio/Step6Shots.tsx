'use client'

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import { Clapperboard, Download, LayoutGrid, PlayCircle, RefreshCw } from 'lucide-react'
import { downloadFile } from '@/components/ai-videos/utils'
import { STORY_RENDER_MODELS, STORY_RENDER_MODEL_LABELS, STORY_RENDER_MODEL_GUIDE_URLS, isCopyrightError, isFaceBlockError, SEAM_CAPABLE_MODEL_LABELS, type StoryRenderModel } from '@/lib/story-studio/model-routing'
import { analyzeSeams } from '@/lib/story-studio/seam-analysis'
import { estimateRenderSeconds, formatRenderEta, perShotRenderSeconds } from '@/lib/story-studio/render-eta'
import { ShotVersions } from './ShotVersions'
import { RefineCopyrightButton } from './RefineCopyrightButton'
import { MotionBoard } from './MotionBoard'
import { ExpandableText } from './ExpandableText'
import { StorySequencePlayer, type SequenceClip } from './StorySequencePlayer'
import { aspectBoxClass } from '@/lib/story-studio/aspect'
import type { StoryScene } from '@/types/story-studio'
import type { ShotWithMeta } from './StoryWizard'

interface Step6ShotsProps {
  shots: ShotWithMeta[]
  scenes: Pick<StoryScene, 'id' | 'scene_number'>[]
  aspectRatio: string | null
  starting: boolean
  error: string | null
  onRenderAll: (model?: StoryRenderModel, includeCompleted?: boolean) => void
  onRenderShot: (shotId: string, model?: StoryRenderModel) => void
  onGenerateAllBoards: () => void
  generatingAllBoards: boolean
  onMotionBoardChange: (shotId: string, url: string | null) => void
  onVariantChosen: (shot: Partial<ShotWithMeta> & { id: string }) => void
}

const STATUS_LABEL: Record<string, string> = {
  none: 'Not rendered',
  queued: 'Queued',
  rendering: 'Rendering…',
  completed: 'Done',
  failed: 'Failed',
}

export function Step6Shots({ shots, scenes, aspectRatio, starting, error, onRenderAll, onRenderShot, onGenerateAllBoards, generatingAllBoards, onMotionBoardChange, onVariantChosen }: Step6ShotsProps) {
  // pin media URLs per shot id so background URL swaps (reupload cron) never
  // restart playback mid-watch (VideoLightbox lesson)
  const pinnedUrls = useRef<Map<string, string>>(new Map())
  // shared render-model selector — applies to the batch render + per-shot re-renders
  // 'auto' = let the server route per shot (Seedance where safe, HappyHorse for
  // photoreal-character shots that Seedance would face-block). The default.
  const [renderModel, setRenderModel] = useState<StoryRenderModel | 'auto'>('auto')
  const modelArg = renderModel === 'auto' ? undefined : renderModel          // override passed to render (undefined = auto)
  const modelLabel = renderModel === 'auto' ? 'Auto' : STORY_RENDER_MODEL_LABELS[renderModel]
  const modelForSeam: StoryRenderModel = renderModel === 'auto' ? 'seedance-2-0' : renderModel // auto mostly routes seam-capable
  // in-sequence preview (watch completed shots back-to-back, narrative order)
  const [sequenceOpen, setSequenceOpen] = useState(false)

  // Narrative order = scene order, then shot order within a scene. shot_number
  // resets per scene, so sorting by shot_number alone would interleave scenes.
  const sceneOrder = new Map(scenes.map(s => [s.id, s.scene_number]))
  const byNarrativeOrder = (a: ShotWithMeta, b: ShotWithMeta) =>
    (sceneOrder.get(a.scene_id) ?? 0) - (sceneOrder.get(b.scene_id) ?? 0) || a.shot_number - b.shot_number

  // render cost = duration only. Motion boards are pre-generated separately now
  // (Generate motion boards button / per-shot Generate), NOT auto-charged at render.
  const shotCost = (s: ShotWithMeta) => s.duration_sec
  // approved shots that still need a board (board pre-gen is independent of render)
  const boardPending = shots.filter(s => s.keyframe_status === 'approved' && !s.stale && !!s.video_prompt && (s.motion_board_status === 'none' || s.motion_board_status === 'failed')).length
  const renderable = shots.filter(s => s.keyframe_status === 'approved' && !s.stale && ['none', 'failed'].includes(s.video_status))
  const totalCost = renderable.reduce((s, x) => s + shotCost(x), 0)
  // redo = every approved, non-stale shot the server will actually re-queue.
  // The render route's includeCompleted filter is video_status in
  // (none|failed|completed) — shots already queued/rendering are untouched, so
  // counting them here overstated the re-render count + credit cost.
  const redoable = shots.filter(s => s.keyframe_status === 'approved' && !s.stale && ['none', 'failed', 'completed'].includes(s.video_status))
  const redoCost = redoable.reduce((s, x) => s + shotCost(x), 0)
  const queued = shots.filter(s => s.video_status === 'queued').length
  const rendering = shots.filter(s => s.video_status === 'rendering').length
  const completed = shots.filter(s => s.video_status === 'completed').length
  const eligible = shots.filter(s => s.keyframe_status === 'approved' && !s.stale).sort(byNarrativeOrder)

  // Seam readiness (#9+#10) — a declared continuous/match_cut join renders as a
  // silent hard cut when the model can't chain (HappyHorse, the DEFAULT here) or the
  // pinned keyframe isn't approved. analyzeSeams works over narrative order (matches
  // the server's successor lookup); the banner + per-shot notes surface it.
  const { declaredSeams, modelCantChain, frameNotReady } = analyzeSeams(
    shots.map(s => ({
      id: s.id,
      sceneNumber: sceneOrder.get(s.scene_id) ?? 0,
      shot_number: s.shot_number,
      transition: s.transition,
      keyframe_status: s.keyframe_status,
      end_keyframe_status: s.end_keyframe_status,
    })),
    modelForSeam,
  )
  // Rough "time left" for the pending renders, using the selected model's speed.
  const etaLabel = formatRenderEta(estimateRenderSeconds(queued, rendering, perShotRenderSeconds(modelArg)))

  // completed clips in narrative order — fed to the in-sequence player
  const sequenceClips: SequenceClip[] = shots
    .filter(s => s.video_status === 'completed' && (pinnedUrls.current.get(s.id) ?? s.video_url))
    .sort(byNarrativeOrder)
    .map(s => ({
      id: s.id,
      url: (pinnedUrls.current.get(s.id) ?? s.video_url)!,
      sceneNumber: sceneOrder.get(s.scene_id) ?? 0,
      shotNumber: s.shot_number,
    }))

  if (eligible.length === 0) {
    return (
      <div className="px-5 py-8 text-center text-sm text-muted-foreground">
        Approve at least one keyframe in the storyboard step to unlock rendering.
      </div>
    )
  }

  return (
    <div className="space-y-4 px-5 py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {queued + rendering > 0
            ? `Rendering ${completed}/${eligible.length} done · ${rendering} active · ${queued} queued${etaLabel ? ` · ${etaLabel} left` : ''}`
            : `${completed} of ${eligible.length} shots rendered`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={renderModel}
            onChange={e => setRenderModel(e.target.value as StoryRenderModel | 'auto')}
            title="Video model for rendering. Auto routes per shot: Seedance 2.0 (seam-capable) where safe, HappyHorse for photoreal shots with characters (Seedance blocks real faces)."
            className="rounded-md border border-border bg-background px-2 py-2 text-xs text-foreground"
          >
            <option value="auto">Auto (recommended)</option>
            {STORY_RENDER_MODELS.map(m => <option key={m} value={m}>{STORY_RENDER_MODEL_LABELS[m]}</option>)}
          </select>
          {renderModel !== 'auto' && STORY_RENDER_MODEL_GUIDE_URLS[renderModel] && (
            <a
              href={STORY_RENDER_MODEL_GUIDE_URLS[renderModel]} target="_blank" rel="noopener noreferrer"
              className="text-xs font-medium text-primary hover:underline"
              title={`Prompt guide for ${modelLabel}`}
            >
              Prompt guide ↗
            </a>
          )}
          {sequenceClips.length >= 2 && (
            <Button variant="outline" onClick={() => setSequenceOpen(true)} title="Watch the finished shots play back-to-back in story order">
              <PlayCircle className="mr-2 h-4 w-4" />
              Play in sequence ({sequenceClips.length})
            </Button>
          )}
          {boardPending > 0 && (
            <Button
              variant="outline" onClick={onGenerateAllBoards} disabled={generatingAllBoards}
              title="Generate the motion-board movement guides for every approved shot that doesn't have one yet. Boards are used at render — generate them first for the best motion. Keep this tab open while they generate (boards don't resume in the background like renders do)."
            >
              {generatingAllBoards ? <Spinner className="mr-2 h-4 w-4" /> : <LayoutGrid className="mr-2 h-4 w-4" />}
              {generatingAllBoards ? 'Generating boards…' : `Generate motion boards (${boardPending}) — ${boardPending} cr`}
            </Button>
          )}
          {renderable.length > 0 && (
            <Button onClick={() => onRenderAll(modelArg)} disabled={starting}>
              {starting ? <Spinner className="mr-2 h-4 w-4" /> : <Clapperboard className="mr-2 h-4 w-4" />}
              Render {renderable.length} shot{renderable.length === 1 ? '' : 's'} — {totalCost} credits
            </Button>
          )}
          {completed > 0 && (
            <Button
              variant="outline" disabled={starting}
              title={`Re-render every shot (including the ${completed} already done) in ${modelLabel} — re-charges credits`}
              onClick={() => {
                if (window.confirm(`Re-render all ${redoable.length} shots in ${modelLabel}? This re-charges ${redoCost} credits (the ${completed} completed shots will render again).`)) {
                  onRenderAll(modelArg, true)
                }
              }}
            >
              <RefreshCw className="mr-2 h-4 w-4" />
              Re-render all in {modelLabel} — {redoCost} cr
            </Button>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Clips render two at a time (shared with AI Videos). You can close this tab — rendering resumes when you come back.
      </p>

      {modelCantChain && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          You set up {declaredSeams} seamless join{declaredSeams === 1 ? '' : 's'} (continuous / match-cut) in the storyboard, but{' '}
          <span className="font-semibold">{modelLabel}</span> can&rsquo;t chain shots — they&rsquo;ll render as hard cuts.
          Pick <span className="font-semibold">{SEAM_CAPABLE_MODEL_LABELS.join(' or ')}</span> in the model selector above to render the joins.
        </div>
      )}

      <ol className="space-y-3">
        {eligible.map((shot, index) => {
          const scene = scenes.find(s => s.id === shot.scene_id)
          if (shot.video_status === 'completed' && shot.video_url && !pinnedUrls.current.has(shot.id)) {
            pinnedUrls.current.set(shot.id, shot.video_url)
          }
          const mediaUrl = pinnedUrls.current.get(shot.id) ?? shot.video_url
          // A FAILED re-render keeps the previous good clip (the server never clears
          // video_url on failure), so show that clip rather than hiding a working video
          // behind the failure. A first-render failure has no mediaUrl → keyframe + error.
          const failedKeptVideo = shot.video_status === 'failed' && !!mediaUrl
          const showVideo = !!mediaUrl && (shot.video_status === 'completed' || failedKeptVideo)
          return (
            <li key={shot.id} className="flex gap-4 rounded-lg border border-border p-4">
              <div className="w-28 shrink-0 sm:w-36">
                {showVideo ? (
                  <video
                    key={shot.id}
                    src={mediaUrl}
                    controls
                    playsInline
                    preload="metadata"
                    className={`${aspectBoxClass(aspectRatio)} w-full rounded-md border border-border bg-black object-contain`}
                  />
                ) : shot.keyframe_url ? (
                  <div className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={shot.keyframe_url} alt={`Shot ${shot.shot_number}`} className={`${aspectBoxClass(aspectRatio)} w-full rounded-md border border-border object-contain`} />
                    {(shot.video_status === 'rendering' || shot.video_status === 'queued') && (
                      <div className="absolute inset-0 flex items-center justify-center rounded-md bg-black/40">
                        <Spinner className="h-5 w-5 text-white" />
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground" title="Position in the final sequence">
                    {index + 1}
                  </span>
                  <p className="text-sm font-semibold text-foreground">
                    Scene {scene?.scene_number ?? '?'} · Shot {shot.shot_number}
                  </p>
                  <Badge variant={shot.video_status === 'completed' ? 'default' : 'outline'}>
                    {STATUS_LABEL[shot.video_status]}
                  </Badge>
                  <span className="text-xs text-muted-foreground">{shot.duration_sec}s · {shot.duration_sec} credits</span>
                </div>
                {shot.video_prompt && <ExpandableText text={shot.video_prompt} className="mt-1 text-xs text-muted-foreground" clampThreshold={100} />}
                {shot.video_status === 'failed' && (
                  isCopyrightError(shot.error_message) ? (
                    <div className="mt-1">
                      <p className="text-xs text-destructive">
                        Blocked for copyright: the video model detected recognizable IP (a brand, franchise, or character). Credits refunded.
                      </p>
                      <RefineCopyrightButton shotId={shot.id} refined={shot.copyright_refined} />
                    </div>
                  ) : isFaceBlockError(shot.error_message) ? (
                    <div className="mt-1">
                      <p className="text-xs text-destructive">
                        Seedance blocked a real face in this shot. Re-render on HappyHorse — it doesn&rsquo;t moderate faces. Credits refunded.
                      </p>
                      <Button variant="outline" size="sm" className="mt-1.5" onClick={() => onRenderShot(shot.id, 'happyhorse-1.1-r2v')}>
                        <RefreshCw className="mr-2 h-3.5 w-3.5" />
                        Re-render on HappyHorse — {shotCost(shot)} credits
                      </Button>
                    </div>
                  ) : failedKeptVideo ? (
                    <p className="mt-1 text-xs text-amber-700">
                      Re-render failed — showing your previous render. Credits refunded.
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-destructive">
                      {shot.error_message ?? 'Render failed'} — credits refunded.
                    </p>
                  )
                )}
                {shot.uiError && <p className="mt-1 text-xs text-destructive">{shot.uiError}</p>}
                {frameNotReady.has(shot.id) && (
                  <p className="mt-1 text-xs text-amber-700">{frameNotReady.get(shot.id)}</p>
                )}
                <div className="mt-auto flex gap-2 pt-2">
                  {['none', 'failed', 'completed'].includes(shot.video_status) && (
                    <Button variant="outline" size="sm" onClick={() => onRenderShot(shot.id, modelArg)}
                      title={shot.motion_board_url ? 'Renders with this shot’s motion board' : 'No motion board yet — generate one below first for better motion (optional)'}>
                      <RefreshCw className="mr-2 h-3.5 w-3.5" />
                      {shot.video_status === 'completed' ? `Re-render — ${shotCost(shot)} credits` : `Render — ${shotCost(shot)} credits`}
                    </Button>
                  )}
                  {showVideo && mediaUrl && (
                    <Button variant="ghost" size="sm" onClick={() => downloadFile(mediaUrl, `shot-${shot.shot_number}.mp4`)}>
                      <Download className="mr-2 h-3.5 w-3.5" />
                      Download
                    </Button>
                  )}
                </div>
                {/* per-shot motion board — guides this shot's movement at render.
                    refreshKey re-fetches after a "Generate motion boards" run. */}
                <MotionBoard
                  shotId={shot.id}
                  refreshKey={shot.motion_board_status}
                  busyExternal={shot.motion_board_status === 'generating'}
                  onChange={url => onMotionBoardChange(shot.id, url)}
                />
                {/* compare versions (shows when this shot has 2+ completed renders) */}
                {shot.video_status === 'completed' && (
                  <div className="mt-2">
                    <ShotVersions shotId={shot.id} onChosen={onVariantChosen} aspectRatio={aspectRatio} />
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ol>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {sequenceOpen && (
        <StorySequencePlayer clips={sequenceClips} aspectRatio={aspectRatio} onClose={() => setSequenceOpen(false)} />
      )}
    </div>
  )
}
