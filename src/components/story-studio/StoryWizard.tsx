'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { toastReferenceStale } from '@/lib/story-studio/toast-reference-stale'
import { WizardAccordion, type WizardStep as AccordionStep } from '@/components/ui/wizard-accordion'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Step2Beats } from './Step2Beats'
import { Step3Script } from './Step3Script'
import { Step4References } from './Step4References'
import { Step5Storyboard } from './Step5Storyboard'
import { Step6Shots } from './Step6Shots'
import {
  GENRE_LABELS, DEFAULT_VISUAL_STYLE, RICH_IDEA_CHARS,
  type Beat, type BeatSheet, type StoryGenre, type StoryReferenceAsset, type ShotTransition,
  type StorySceneWithMeta, type ShotWithMeta, type VisualStyle, type WizardStep, type NarrationVoice,
  type Brief, type BriefLength, type BriefEnding, type BriefTone,
} from '@/types/story-studio'
import { StepBrief } from './StepBrief'
import { NarrationPanel } from './NarrationPanel'
import { useEpisodeStatus } from '@/lib/story-studio/useEpisodeStatus'
import { fetchEpisodeState } from '@/lib/story-studio/episode-state'

// Re-exported from the canonical location so existing imports
// (Step3Script/Step5Storyboard/Step6Shots) keep working unchanged.
export type { StorySceneWithMeta, ShotWithMeta } from '@/types/story-studio'

interface StoryWizardProps {
  project: { id: string; name: string; genre: StoryGenre; visual_style: VisualStyle | null; aspect_ratio: string | null; narration_voice: NarrationVoice | null; idea_text: string }
  episode: { id: string; current_step: WizardStep; beat_sheet: BeatSheet | null; brief: Brief | null }
  initialScenes: StorySceneWithMeta[]
  initialReferences: StoryReferenceAsset[]
  initialShots: ShotWithMeta[]
}

const STEPS: AccordionStep[] = [
  { id: 'idea', title: 'Idea', description: 'Your story input and genre' },
  { id: 'brief', title: 'Brief', description: 'Shape and confirm the story before beats' },
  { id: 'beats', title: 'Beat sheet', description: 'Story structure with narrative roles' },
  { id: 'script', title: 'Script', description: 'Per-scene descriptions and spoken lines' },
  { id: 'references', title: 'Characters & world', description: 'Reference images that keep characters consistent' },
  { id: 'storyboard', title: 'Storyboard', description: 'Approve keyframes before any video credits are spent' },
  { id: 'shots', title: 'Shots', description: 'Rendered 9:16 clips, individually downloadable' },
]

const STEP_INDEX: Record<WizardStep, number> = {
  idea: 0, brief: 1, beats: 2, script: 3, references: 4, storyboard: 5, shots: 6, done: 6,
}

const AUTOSAVE_DEBOUNCE_MS = 800

interface SceneSaveState {
  timer: ReturnType<typeof setTimeout> | null
  inFlight: Promise<void> | null
  dirty: Partial<Record<'script_text' | 'description', string>>
}

// Bounded concurrency: run `fn` over `ids`, max `size` at a time. The per-shot fns
// handle their own errors (never throw), so one failure can't abort the batch.
async function runPool(ids: string[], fn: (id: string) => Promise<void>, size = 3) {
  let next = 0
  const worker = async () => { while (next < ids.length) await fn(ids[next++]) }
  await Promise.all(Array.from({ length: Math.min(size, ids.length) }, worker))
}

export function StoryWizard({ project, episode, initialScenes, initialReferences, initialShots }: StoryWizardProps) {
  const persistedIndex = STEP_INDEX[episode.current_step]
  // Unlock steps from the furthest-progressed DATA too (not just current_step),
  // so progress made on the Canvas doesn't leave wizard steps locked on re-entry.
  const dataIndex = initialShots.length ? STEP_INDEX.shots : initialReferences.length ? STEP_INDEX.references : initialScenes.length ? STEP_INDEX.script : episode.beat_sheet ? STEP_INDEX.beats : episode.brief ? STEP_INDEX.brief : 0
  const [currentStepIndex, setCurrentStepIndex] = useState(persistedIndex)
  const [maxStepReached, setMaxStepReached] = useState(Math.max(persistedIndex, dataIndex))
  const [beatSheet, setBeatSheet] = useState<BeatSheet | null>(episode.beat_sheet)
  const [scenes, setScenes] = useState<StorySceneWithMeta[]>(initialScenes)
  const [references, setReferences] = useState<StoryReferenceAsset[]>(initialReferences)
  // Visual style (the look-lock) — set at creation, adjustable here at the
  // References step; persisted to the project, applied to ref + keyframe images.
  const [visualStyle, setVisualStyle] = useState<VisualStyle>(project.visual_style ?? DEFAULT_VISUAL_STYLE)
  const [styleDirty, setStyleDirty] = useState(false) // existing assets are off-style after a change
  // Render-status engine (poll + single submitter + render triggers) — shared,
  // owns the shots array; surfaces still do optimistic shot edits via setShots.
  const {
    shots, setShots, renderError, startingBatch, renderAll, queueShot,
  } = useEpisodeStatus(episode.id, initialShots)

  // Re-hydrate from DB truth on mount — the initial* props are a page-load
  // snapshot, so a remount (Wizard⇄Canvas toggle) or a cached RSC payload would
  // otherwise show stale/empty state and lose in-session generations.
  useEffect(() => {
    let cancelled = false
    void fetchEpisodeState(episode.id).then(state => {
      if (cancelled || !state) return
      setBeatSheet(state.beatSheet)
      setScenes(state.scenes)
      setReferences(state.references)
      setShots(state.shots)
      const di = state.shots.length ? STEP_INDEX.shots : state.references.length ? STEP_INDEX.references : state.scenes.length ? STEP_INDEX.script : state.beatSheet ? STEP_INDEX.beats : 0
      setMaxStepReached(m => Math.max(m, di))
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episode.id])

  const changeVisualStyle = useCallback((style: VisualStyle) => {
    setVisualStyle(prev => {
      if (style !== prev) {
        // existing keyframes were generated in the old style → mark them stale
        // (server does the same); references are flagged via the UI warning
        setShots(s => s.map(sh => (sh.keyframe_status !== 'none' ? { ...sh, stale: true } : sh)))
        setStyleDirty(true)
      }
      return style
    })
    void fetch(`/api/story-studio/projects/${project.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visualStyle: style }),
    })
  }, [project.id, setShots])
  const [brief, setBrief] = useState<Brief | null>(episode.brief)
  const [generatingBrief, setGeneratingBrief] = useState(false)
  const [briefError, setBriefError] = useState<string | null>(null)
  const [generatingBeats, setGeneratingBeats] = useState(false)
  // Re-shape guard: regenerating beats when a storyboard already exists restales it
  // all (+ dequeues queued renders). Hold the pending action until the user confirms.
  // { brief } = a brief re-confirm (PATCH then regen); 'regen' = a bare beats regen.
  const [pendingReshape, setPendingReshape] = useState<{ brief: Brief } | 'regen' | null>(null)
  const [generatingScript, setGeneratingScript] = useState(false)
  const [proposingRefs, setProposingRefs] = useState(false)
  const [proposingBoard, setProposingBoard] = useState(false)
  // scene_number currently being re-storyboarded (#6), null = none
  const [restoryboardingScene, setRestoryboardingScene] = useState<number | null>(null)
  const [generatingRefIds, setGeneratingRefIds] = useState<Set<string>>(new Set())
  const [busyShotIds, setBusyShotIds] = useState<Set<string>>(new Set())
  const [generatingAllKeyframes, setGeneratingAllKeyframes] = useState(false)
  const [approvingAllKeyframes, setApprovingAllKeyframes] = useState(false)
  const [generatingAllBoards, setGeneratingAllBoards] = useState(false)
  const [approving, setApproving] = useState(false)
  const [beatsError, setBeatsError] = useState<string | null>(null)
  const [scriptError, setScriptError] = useState<string | null>(null)
  const [refsError, setRefsError] = useState<string | null>(null)
  const [boardError, setBoardError] = useState<string | null>(null)

  const saveStates = useRef<Map<string, SceneSaveState>>(new Map())
  const fieldSaveTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const scenesRef = useRef(scenes)
  scenesRef.current = scenes

  const isAnyGenerating = generatingBrief || generatingBeats || generatingScript || proposingRefs || proposingBoard || approving

  // ---------- step persistence ----------

  async function persistStep(step: WizardStep) {
    await fetch(`/api/story-studio/episodes/${episode.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentStep: step }),
    })
  }

  // ---------- idea → brief (guided creation) ----------

  function continueToBrief() {
    void persistStep('brief')
    setMaxStepReached(m => Math.max(m, STEP_INDEX.brief))
    setCurrentStepIndex(STEP_INDEX.brief)
  }

  // Generate the editable brief. ending/tone omitted (rich paste) → inferred server-side.
  // answers = Phase 2 clarify replies, fed into generation.
  async function generateBrief(options: { length: BriefLength; ending?: BriefEnding; tone?: BriefTone; answers?: Array<{ q: string; a: string }> }) {
    setGeneratingBrief(true)
    setBriefError(null)
    try {
      const res = await fetch(`/api/story-studio/episodes/${episode.id}/brief`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      })
      const json = await res.json()
      if (!res.ok) { setBriefError(json.error ?? 'Brief generation failed — please retry'); return }
      setBrief(json.brief)
    } catch {
      setBriefError('Network error — please retry')
    } finally {
      setGeneratingBrief(false)
    }
  }

  // Re-shaping an episode that already has a storyboard regenerates beats AND
  // restales every scene/shot downstream (queued renders dequeued, rendered clips
  // kept). Gate the destructive paths behind a confirm dialog.
  const hasStoryboard = scenes.length > 0 || shots.length > 0

  // Confirm the brief (hard gate) → persist confirmed + generate the beat sheet.
  async function confirmBriefAndBuildBeats(edited: Brief) {
    // No-op re-confirm: nothing was edited since the last confirm (the brief is
    // still `confirmed`) and beats already exist → just return to them, no restale.
    if (edited.confirmed && beatSheet) { setCurrentStepIndex(STEP_INDEX.beats); return }
    // Re-shape with downstream → warn before discarding beat edits + restaling.
    if (hasStoryboard) { setPendingReshape({ brief: edited }); return }
    if (await persistConfirmedBrief(edited)) await runBeatsGeneration()
  }

  // PATCH the brief as confirmed. Returns false (and sets briefError) on failure.
  async function persistConfirmedBrief(edited: Brief): Promise<boolean> {
    setGeneratingBrief(true)
    setBriefError(null)
    try {
      const confirmed = { ...edited, confirmed: true }
      const res = await fetch(`/api/story-studio/episodes/${episode.id}/brief`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(confirmed),
      })
      const json = await res.json()
      if (!res.ok) { setBriefError(json.error ?? 'Failed to save the brief'); return false }
      setBrief(confirmed)
      return true
    } catch {
      setBriefError('Network error — please retry')
      return false
    } finally {
      setGeneratingBrief(false)
    }
  }

  // ---------- beats ----------

  // Step-2 "regenerate beats" entry — same destructive cascade, so guard it too.
  async function generateBeats() {
    if (hasStoryboard) { setPendingReshape('regen'); return }
    await runBeatsGeneration()
  }

  // Run the user-confirmed re-shape (dialog "Re-shape" button).
  async function runPendingReshape() {
    const pending = pendingReshape
    setPendingReshape(null)
    if (!pending) return
    if (pending === 'regen') { await runBeatsGeneration(); return }
    if (await persistConfirmedBrief(pending.brief)) await runBeatsGeneration()
  }

  // POST /beats: regenerate the sheet (server cascades downstream first), then
  // surface the cascade summary so the user knows what was marked outdated.
  async function runBeatsGeneration() {
    setGeneratingBeats(true)
    setBeatsError(null)
    try {
      const res = await fetch(`/api/story-studio/episodes/${episode.id}/beats`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) {
        setBeatsError(json.error ?? 'Generation failed — please retry')
        return
      }
      setBeatSheet(json.beatSheet)
      const c = json.cascade as { shots: number; dequeued: number } | undefined
      if (c && (c.shots > 0 || c.dequeued > 0)) {
        const parts = [`${c.shots} shot${c.shots === 1 ? '' : 's'} marked outdated`]
        if (c.dequeued > 0) parts.push(`${c.dequeued} queued render${c.dequeued === 1 ? '' : 's'} cancelled`)
        toast.info(`Storyboard updated — ${parts.join(', ')}. Regenerate them to apply; rendered clips are kept.`)
      }
      setMaxStepReached(m => Math.max(m, STEP_INDEX.beats))
      setCurrentStepIndex(STEP_INDEX.beats)
    } catch {
      setBeatsError('Network error — please retry')
    } finally {
      setGeneratingBeats(false)
    }
  }

  async function approveBeats() {
    if (!beatSheet) return
    setApproving(true)
    setBeatsError(null)
    try {
      const res = await fetch(`/api/story-studio/episodes/${episode.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beatSheet, currentStep: 'script' }),
      })
      const json = await res.json()
      if (!res.ok) {
        setBeatsError(json.error ?? 'Failed to save beats')
        return
      }
      setMaxStepReached(m => Math.max(m, STEP_INDEX.script))
      setCurrentStepIndex(STEP_INDEX.script)
    } finally {
      setApproving(false)
    }
  }

  // ---------- script: generation ----------

  async function generateScript(sceneNumbers?: number[]) {
    setGeneratingScript(true)
    setScriptError(null)
    try {
      const res = await fetch(`/api/story-studio/episodes/${episode.id}/script`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sceneNumbers ? { sceneNumbers } : {}),
      })
      const json = await res.json()
      if (!res.ok) {
        setScriptError(json.error ?? 'Generation failed — please retry')
        return
      }
      const failures = new Map<number, string>(
        (json.results as Array<{ sceneNumber: number; ok: boolean; error?: string }>)
          .filter(r => !r.ok)
          .map(r => [r.sceneNumber, r.error ?? 'Failed'])
      )
      setScenes((json.scenes as StorySceneWithMeta[]).map(s => ({
        ...s,
        generationError: failures.get(s.scene_number),
      })))
    } catch {
      setScriptError('Network error — please retry')
    } finally {
      setGeneratingScript(false)
    }
  }

  // ---------- script: autosave (one in-flight save per scene, trailing edge) ----------

  const saveScene = useCallback(async (sceneId: string): Promise<void> => {
    const state = saveStates.current.get(sceneId)
    if (!state || Object.keys(state.dirty).length === 0) return
    if (state.inFlight) return state.inFlight.then(() => saveScene(sceneId))

    const payload = { ...state.dirty }
    state.dirty = {}
    const scene = scenesRef.current.find(s => s.id === sceneId)
    if (!scene) return

    setScenes(prev => prev.map(s => (s.id === sceneId ? { ...s, saving: true } : s)))
    state.inFlight = (async () => {
      try {
        const res = await fetch(`/api/story-studio/scenes/${sceneId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(payload.script_text !== undefined && { scriptText: payload.script_text }),
            ...(payload.description !== undefined && { description: payload.description }),
            expectedUpdatedAt: scene.updated_at,
          }),
        })
        const json = await res.json()
        if (res.status === 409) {
          setScenes(prev => prev.map(s => (s.id === sceneId ? { ...s, saving: false, conflict: true } : s)))
          return
        }
        if (res.ok && json.scene) {
          setScenes(prev => prev.map(s =>
            s.id === sceneId ? { ...s, saving: false, conflict: false, updated_at: json.scene.updated_at } : s
          ))
        } else {
          setScenes(prev => prev.map(s => (s.id === sceneId ? { ...s, saving: false } : s)))
        }
      } catch {
        // restore dirty so the next edit or flush retries this payload
        state.dirty = { ...payload, ...state.dirty }
        setScenes(prev => prev.map(s => (s.id === sceneId ? { ...s, saving: false } : s)))
      } finally {
        state.inFlight = null
      }
    })()
    await state.inFlight
    // trailing edge: new edits arrived while saving
    if (Object.keys(state.dirty).length > 0) await saveScene(sceneId)
  }, [])

  function editScene(sceneId: string, field: 'script_text' | 'description', value: string) {
    setScenes(prev => prev.map(s => (s.id === sceneId ? { ...s, [field]: value } : s)))
    let state = saveStates.current.get(sceneId)
    if (!state) {
      state = { timer: null, inFlight: null, dirty: {} }
      saveStates.current.set(sceneId, state)
    }
    state.dirty[field] = value
    if (state.timer) clearTimeout(state.timer)
    state.timer = setTimeout(() => void saveScene(sceneId), AUTOSAVE_DEBOUNCE_MS)
  }

  const flushAllSaves = useCallback(async () => {
    const pending: Promise<void>[] = []
    for (const [sceneId, state] of saveStates.current) {
      if (state.timer) {
        clearTimeout(state.timer)
        state.timer = null
      }
      pending.push(saveScene(sceneId))
    }
    await Promise.allSettled(pending)
  }, [saveScene])

  // pagehide: fire-and-forget keepalive saves so closing the tab mid-debounce loses nothing
  useEffect(() => {
    function onPageHide() {
      for (const [sceneId, state] of saveStates.current) {
        if (Object.keys(state.dirty).length === 0) continue
        const scene = scenesRef.current.find(s => s.id === sceneId)
        if (!scene) continue
        void fetch(`/api/story-studio/scenes/${sceneId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({
            ...(state.dirty.script_text !== undefined && { scriptText: state.dirty.script_text }),
            ...(state.dirty.description !== undefined && { description: state.dirty.description }),
            expectedUpdatedAt: scene.updated_at,
          }),
        })
      }
    }
    window.addEventListener('pagehide', onPageHide)
    const saveStateMap = saveStates.current
    const fieldTimerMap = fieldSaveTimers.current
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      // unmount (Wizard⇄Canvas toggle doesn't fire pagehide): clear pending
      // debounce timers so a trailing save doesn't fetch/setState on a dead tree.
      for (const state of saveStateMap.values()) if (state.timer) clearTimeout(state.timer)
      for (const t of fieldTimerMap.values()) clearTimeout(t)
    }
  }, [])

  async function approveScript() {
    setApproving(true)
    setScriptError(null)
    try {
      await flushAllSaves()
      if (scenesRef.current.some(s => s.conflict)) {
        setScriptError('A scene was modified in another tab — reload the page to sync before approving.')
        return
      }
      await persistStep('references')
      setMaxStepReached(m => Math.max(m, STEP_INDEX.references))
      setCurrentStepIndex(STEP_INDEX.references)
    } finally {
      setApproving(false)
    }
  }

  // ---------- references (Step 4) ----------

  async function proposeReferences() {
    setProposingRefs(true)
    setRefsError(null)
    try {
      const res = await fetch(`/api/story-studio/projects/${project.id}/references`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) {
        // they already exist but our state was stale → hydrate + show them
        if (res.status === 409 && /already exist/i.test(json.error ?? '')) {
          const state = await fetchEpisodeState(episode.id)
          if (state?.references.length) { setReferences(state.references); return }
        }
        setRefsError(json.error ?? 'Proposal failed — please retry')
        return
      }
      setReferences(json.references)
    } catch {
      setRefsError('Network error — please retry')
    } finally {
      setProposingRefs(false)
    }
  }

  function debouncedFieldSave(key: string, save: () => void) {
    const existing = fieldSaveTimers.current.get(key)
    if (existing) clearTimeout(existing)
    fieldSaveTimers.current.set(key, setTimeout(save, AUTOSAVE_DEBOUNCE_MS))
  }

  function editReferenceDescription(id: string, description: string) {
    setReferences(prev => prev.map(r => (r.id === id ? { ...r, description } : r)))
    debouncedFieldSave(`ref:${id}`, () => {
      void fetch(`/api/story-studio/references/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description }),
      })
    })
  }

  async function generateReference(id: string) {
    setGeneratingRefIds(prev => new Set(prev).add(id))
    setRefsError(null)
    try {
      const res = await fetch(`/api/story-studio/references/${id}`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) {
        setReferences(prev => prev.map(r => (r.id === id ? { ...r, status: 'failed' } : r)))
        setRefsError(json.error ?? 'Generation failed')
        return
      }
      setReferences(prev => prev.map(r => (r.id === id ? json.reference : r)))
      if (json.affectedShots > 0) {
        toastReferenceStale(id, json.affectedShots, { inStoryboardStep: true })
      }
    } catch {
      setRefsError('Network error — please retry')
    } finally {
      setGeneratingRefIds(prev => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  // Re-style: regenerate every reference in the new style (sequential → stays
  // under the per-user image concurrency cap). Keyframes are already stale and
  // regenerate per-shot in the storyboard step.
  async function regenerateAllReferences() {
    setStyleDirty(false)
    for (const ref of references) {
      if (ref.status === 'generating') continue
      await generateReference(ref.id)
    }
  }

  // Generate every reference that isn't already done — fills in the whole cast +
  // locations in one click. Sequential to stay under the per-user image cap; skips
  // ready/in-flight ones so it never re-charges an image you already have.
  async function generateAllReferences() {
    for (const ref of references) {
      if (ref.status === 'ready' || ref.status === 'generating' || generatingRefIds.has(ref.id)) continue
      await generateReference(ref.id)
    }
  }

  async function approveReferences() {
    setApproving(true)
    try {
      await persistStep('storyboard')
      setMaxStepReached(m => Math.max(m, STEP_INDEX.storyboard))
      setCurrentStepIndex(STEP_INDEX.storyboard)
    } finally {
      setApproving(false)
    }
  }

  // ---------- storyboard (Step 5) ----------

  async function proposeStoryboard() {
    setProposingBoard(true)
    setBoardError(null)
    try {
      const res = await fetch(`/api/story-studio/episodes/${episode.id}/storyboard`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) {
        setBoardError(json.error ?? 'Storyboard failed — please retry')
        return
      }
      setShots(json.shots)
      const failed = (json.results as Array<{ ok: boolean }>).filter(r => !r.ok)
      if (failed.length > 0) setBoardError(`${failed.length} scene(s) failed to storyboard — regenerate from the script step if needed.`)
    } catch {
      setBoardError('Network error — please retry')
    } finally {
      setProposingBoard(false)
    }
  }

  // Re-storyboard ONE scene (#6): clears its shots server-side and regenerates
  // just that scene (continuity still seeds from neighbours' stored shots).
  async function restoryboardScene(sceneNumber: number) {
    setRestoryboardingScene(sceneNumber)
    setBoardError(null)
    try {
      const res = await fetch(`/api/story-studio/episodes/${episode.id}/storyboard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneNumbers: [sceneNumber] }),
      })
      const json = await res.json()
      if (!res.ok) {
        setBoardError(json.error ?? 'Re-storyboard failed — please retry')
        return
      }
      setShots(json.shots)
      const failed = (json.results as Array<{ ok: boolean }>).filter(r => !r.ok)
      if (failed.length > 0) setBoardError(`Scene ${sceneNumber} failed to re-storyboard — please retry.`)
    } catch {
      setBoardError('Network error — please retry')
    } finally {
      setRestoryboardingScene(null)
    }
  }

  function markShotBusy(id: string, busy: boolean) {
    setBusyShotIds(prev => {
      const next = new Set(prev)
      if (busy) next.add(id)
      else next.delete(id)
      return next
    })
  }

  async function generateKeyframe(shotId: string) {
    markShotBusy(shotId, true)
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, uiError: undefined } : s)))
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}/keyframe`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) {
        setShots(prev => prev.map(s =>
          s.id === shotId ? { ...s, keyframe_status: 'failed', uiError: json.error } : s
        ))
        return
      }
      setShots(prev => prev.map(s => (s.id === shotId ? { ...s, ...json.shot, uiError: undefined } : s)))
    } catch {
      setShots(prev => prev.map(s => (s.id === shotId ? { ...s, uiError: 'Network error — retry' } : s)))
    } finally {
      markShotBusy(shotId, false)
    }
  }

  // Generate keyframes for every shot that still needs one (no keyframe yet or
  // a prior failure) and has an image prompt. Runs through the existing per-shot
  // path with a small concurrency pool — the keyframe route has no server-side
  // concurrency guard and GPT Image 2 is slow, so we avoid firing all at once.
  async function generateAllKeyframes() {
    // Opening keyframes for every shot that still needs one.
    const kfTargets = shots
      .filter(s => (s.keyframe_status === 'none' || s.keyframe_status === 'failed') && !!s.image_prompt && !busyShotIds.has(s.id))
      .map(s => s.id)
    // match_cut ENDING keyframes: a shot with an end_image_prompt is pinned to END on it
    // (the next shot graphic-matches it). Without these a match_cut seam can't chain — so
    // "Generate all keyframes" must cover them too, not just the opening frames.
    const endTargets = shots
      .filter(s => !!s.end_image_prompt && (s.end_keyframe_status === 'none' || s.end_keyframe_status === 'failed') && !busyShotIds.has(s.id))
      .map(s => s.id)
    if (kfTargets.length === 0 && endTargets.length === 0) return
    setGeneratingAllKeyframes(true)
    try {
      // bounded pool (the keyframe route has no server-side concurrency guard, and
      // GPT Image 2 is slow). Openings first, then endings.
      await runPool(kfTargets, generateKeyframe)
      await runPool(endTargets, generateEndKeyframe)
    } finally {
      setGeneratingAllKeyframes(false)
    }
  }

  // Approve every generated-but-unapproved keyframe (openings + match_cut endings) in
  // one click, so a fully-generated storyboard is render-ready (and match_cut seams,
  // which need an APPROVED end keyframe, can chain) without approving each by hand.
  async function approveAllKeyframes() {
    const kfTargets = shots
      .filter(s => s.keyframe_status === 'ready' && !busyShotIds.has(s.id))
      .map(s => s.id)
    const endTargets = shots
      .filter(s => !!s.end_image_prompt && s.end_keyframe_status === 'ready' && !busyShotIds.has(s.id))
      .map(s => s.id)
    if (kfTargets.length === 0 && endTargets.length === 0) return
    setApprovingAllKeyframes(true)
    try {
      await runPool(kfTargets, approveKeyframe)
      await runPool(endTargets, approveEndKeyframe)
    } finally {
      setApprovingAllKeyframes(false)
    }
  }

  // Pre-generate motion boards for approved shots that don't have one yet, so the
  // render submit only CONSUMES a ready board (board gen no longer runs inline at
  // render — that was the orphan cause). Same bounded pool as keyframes.
  async function generateAllMotionBoards() {
    const targets = shots
      .filter(s => s.keyframe_status === 'approved' && !s.stale && !!s.video_prompt && (s.motion_board_status === 'none' || s.motion_board_status === 'failed'))
      .map(s => s.id)
    if (targets.length === 0) return
    setGeneratingAllBoards(true)
    try {
      await runPool(targets, generateOneMotionBoard)
    } finally {
      setGeneratingAllBoards(false)
    }
  }

  // Generate ONE shot's board. Marks 'generating' only when its worker actually
  // starts it (NOT upfront for the whole batch), so queued shots keep their real
  // status — the count stays accurate and an interrupted run (this batch is
  // client-side, no server resume) leaves a clean 'none' to re-click, never a stuck
  // spinner. Errors are handled here (never thrown) so one failure can't abort the pool.
  async function generateOneMotionBoard(id: string) {
    setShots(prev => prev.map(s => s.id === id ? { ...s, motion_board_status: 'generating', uiError: undefined } : s))
    try {
      const res = await fetch(`/api/story-studio/shots/${id}/motion-board`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      setShots(prev => prev.map(s => s.id === id
        ? (res.ok
            ? { ...s, motion_board_url: json.motionBoardUrl ?? s.motion_board_url, motion_board_status: 'ready', uiError: undefined }
            : { ...s, motion_board_status: 'failed', uiError: json.error })
        : s))
    } catch {
      setShots(prev => prev.map(s => s.id === id ? { ...s, motion_board_status: 'failed', uiError: 'Network error — retry' } : s))
    }
  }

  // sync a single shot's board into wizard state (per-shot MotionBoard Generate/Regen/Delete)
  function updateShotBoard(shotId: string, url: string | null) {
    setShots(prev => prev.map(s => s.id === shotId ? { ...s, motion_board_url: url, motion_board_status: url ? 'ready' : 'none' } : s))
  }

  async function approveKeyframe(shotId: string) {
    markShotBusy(shotId, true)
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approveKeyframe: true }),
      })
      const json = await res.json()
      if (res.ok) {
        setShots(prev => prev.map(s => (s.id === shotId ? { ...s, ...json.shot } : s)))
      } else {
        setShots(prev => prev.map(s => (s.id === shotId ? { ...s, uiError: json.error } : s)))
      }
    } finally {
      markShotBusy(shotId, false)
    }
  }

  // ── Ending keyframe (match_cut, Phase 3): the closing still a match_cut seam
  // needs. Only shown for shots that emitted an `end_image_prompt`. ──
  async function generateEndKeyframe(shotId: string) {
    markShotBusy(shotId, true)
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, uiError: undefined } : s)))
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}/end-keyframe`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) {
        setShots(prev => prev.map(s =>
          s.id === shotId ? { ...s, end_keyframe_status: 'failed', uiError: json.error } : s
        ))
        return
      }
      setShots(prev => prev.map(s => (s.id === shotId ? { ...s, ...json.shot, uiError: undefined } : s)))
    } catch {
      setShots(prev => prev.map(s => (s.id === shotId ? { ...s, uiError: 'Network error — retry' } : s)))
    } finally {
      markShotBusy(shotId, false)
    }
  }

  async function approveEndKeyframe(shotId: string) {
    markShotBusy(shotId, true)
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approveEndKeyframe: true }),
      })
      const json = await res.json()
      if (res.ok) {
        setShots(prev => prev.map(s => (s.id === shotId ? { ...s, ...json.shot } : s)))
      } else {
        setShots(prev => prev.map(s => (s.id === shotId ? { ...s, uiError: json.error } : s)))
      }
    } finally {
      markShotBusy(shotId, false)
    }
  }

  function editShotPrompt(shotId: string, field: 'imagePrompt' | 'videoPrompt', value: string) {
    const column = field === 'imagePrompt' ? 'image_prompt' : 'video_prompt'
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, [column]: value } : s)))
    debouncedFieldSave(`shot:${shotId}:${field}`, () => {
      void fetch(`/api/story-studio/shots/${shotId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: value }),
      }).then(async res => {
        const json = await res.json()
        if (res.ok && json.shot) {
          // image-prompt edits reset keyframe approval server-side — reflect it
          setShots(prev => prev.map(s =>
            s.id === shotId ? { ...s, keyframe_status: json.shot.keyframe_status } : s
          ))
        }
      })
    })
  }

  // per-shot keyframe continuity override — affects the next keyframe gen only
  function setContinuityAnchor(shotId: string, value: boolean) {
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, continuity_anchor: value } : s)))
    void fetch(`/api/story-studio/shots/${shotId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ continuityAnchor: value }),
    })
  }

  // per-shot transition (how it follows the previous shot)
  function setTransition(shotId: string, value: ShotTransition) {
    setShots(prev => prev.map(s => (s.id === shotId ? { ...s, transition: value } : s)))
    void fetch(`/api/story-studio/shots/${shotId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transition: value }),
    })
  }

  async function deleteShot(shotId: string) {
    const prev = shots
    setShots(s => s.filter(x => x.id !== shotId))
    const res = await fetch(`/api/story-studio/shots/${shotId}`, { method: 'DELETE' })
    if (!res.ok) setShots(prev)
  }

  async function approveStoryboard() {
    setApproving(true)
    try {
      await persistStep('shots')
      setMaxStepReached(m => Math.max(m, STEP_INDEX.shots))
      setCurrentStepIndex(STEP_INDEX.shots)
    } finally {
      setApproving(false)
    }
  }

  // ---------- summaries ----------

  const selectionSummaries = useMemo(() => {
    const summaries: Record<string, string> = {
      idea: `${GENRE_LABELS[project.genre]} · ${project.idea_text.slice(0, 80)}${project.idea_text.length > 80 ? '…' : ''}`,
    }
    if (beatSheet) {
      const total = beatSheet.beats.reduce((s, b) => s + b.durationSec, 0)
      summaries.beats = `${beatSheet.beats.length} beats · ${total}s`
    }
    if (scenes.length > 0) summaries.script = `${scenes.length} scenes`
    if (references.length > 0) {
      summaries.references = `${references.filter(r => r.status === 'ready').length}/${references.length} generated`
    }
    if (shots.length > 0) {
      summaries.storyboard = `${shots.filter(s => s.keyframe_status === 'approved').length}/${shots.length} keyframes approved`
      const done = shots.filter(s => s.video_status === 'completed').length
      if (done > 0) summaries.shots = `${done} clip${done === 1 ? '' : 's'} rendered`
    }
    return summaries
  }, [project, beatSheet, scenes.length, references, shots])

  function renderContent(stepId: string) {
    switch (stepId) {
      case 'idea':
        return (
          <div className="space-y-3 px-5 py-5">
            <Badge variant="secondary">{GENRE_LABELS[project.genre]}</Badge>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{project.idea_text}</p>
            <p className="text-xs text-muted-foreground">
              The idea is locked at creation in this version — start a new project to change it.
            </p>
            <div className="flex justify-end">
              <Button onClick={continueToBrief} disabled={isAnyGenerating}>
                Continue — shape the brief
              </Button>
            </div>
          </div>
        )
      case 'brief':
        return (
          <StepBrief
            brief={brief}
            generating={generatingBrief}
            error={briefError}
            richInput={project.idea_text.length >= RICH_IDEA_CHARS}
            episodeId={episode.id}
            onGenerate={generateBrief}
            onChange={setBrief}
            onConfirm={confirmBriefAndBuildBeats}
          />
        )
      case 'beats':
        return (
          <Step2Beats
            beats={beatSheet?.beats ?? null}
            generating={generatingBeats}
            error={beatsError}
            onGenerate={generateBeats}
            onBeatsChange={(beats: Beat[]) => setBeatSheet(prev => ({ digest: prev?.digest, beats }))}
            onApprove={approveBeats}
            approving={approving}
          />
        )
      case 'script':
        return (
          <Step3Script
            scenes={scenes}
            expectedSceneCount={beatSheet?.beats.length ?? 0}
            expectedSceneNumbers={beatSheet?.beats.map(b => b.beatNumber) ?? []}
            generating={generatingScript}
            error={scriptError}
            onGenerate={generateScript}
            onEditScene={editScene}
            onApprove={approveScript}
            approving={approving}
          />
        )
      case 'references':
        return (
          <Step4References
            references={references}
            aspectRatio={project.aspect_ratio}
            proposing={proposingRefs}
            error={refsError}
            generatingIds={generatingRefIds}
            onPropose={proposeReferences}
            onEditDescription={editReferenceDescription}
            onGenerate={generateReference}
            onApprove={approveReferences}
            approving={approving}
            visualStyle={visualStyle}
            onChangeVisualStyle={changeVisualStyle}
            styleChanged={styleDirty}
            onRegenerateAll={regenerateAllReferences}
            onGenerateAll={generateAllReferences}
          />
        )
      case 'shots':
        return (
          <>
            <div className="px-5 pt-5">
              <NarrationPanel
                episodeId={episode.id}
                projectId={project.id}
                scenes={scenes}
                setScenes={setScenes}
                initialVoice={project.narration_voice}
                sceneIdsWithShots={new Set(shots.map(s => s.scene_id))}
              />
            </div>
            <Step6Shots
              shots={shots}
              scenes={scenes}
              aspectRatio={project.aspect_ratio}
              starting={startingBatch}
              error={renderError}
              onRenderAll={renderAll}
              onRenderShot={queueShot}
              onGenerateAllBoards={generateAllMotionBoards}
              generatingAllBoards={generatingAllBoards}
              onMotionBoardChange={updateShotBoard}
              onVariantChosen={shot => setShots(prev => prev.map(s => (s.id === shot.id ? { ...s, ...shot } : s)))}
            />
          </>
        )
      case 'storyboard':
        return (
          <Step5Storyboard
            shots={shots}
            scenes={scenes}
            aspectRatio={project.aspect_ratio}
            proposing={proposingBoard}
            error={boardError}
            busyShotIds={busyShotIds}
            onPropose={proposeStoryboard}
            onRestoryboardScene={restoryboardScene}
            restoryboardingScene={restoryboardingScene}
            onGenerateKeyframe={generateKeyframe}
            onGenerateAll={generateAllKeyframes}
            generatingAll={generatingAllKeyframes}
            onApproveAll={approveAllKeyframes}
            approvingAll={approvingAllKeyframes}
            onApproveKeyframe={approveKeyframe}
            onGenerateEndKeyframe={generateEndKeyframe}
            onApproveEndKeyframe={approveEndKeyframe}
            onEditPrompt={editShotPrompt}
            onSetContinuityAnchor={setContinuityAnchor}
            onSetTransition={setTransition}
            onDeleteShot={deleteShot}
            onApprove={approveStoryboard}
            approving={approving}
          />
        )
      default:
        return (
          <div className="px-5 py-8 text-center text-sm text-muted-foreground">
            This step arrives in the next build phase.
          </div>
        )
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl py-4">
      <div className="px-4 pb-2">
        <h1 className="font-serif text-2xl text-foreground">{project.name}</h1>
      </div>
      <WizardAccordion
        steps={STEPS}
        currentStepIndex={currentStepIndex}
        maxStepReached={maxStepReached}
        selectionSummaries={selectionSummaries}
        onStepClick={i => { if (!isAnyGenerating) setCurrentStepIndex(i) }}
        renderContent={renderContent}
        isAnyGenerating={isAnyGenerating}
      />

      {/* Re-shape guard: re-confirming a changed brief (or regenerating beats) when a
          storyboard already exists rebuilds the beats and marks everything downstream
          outdated. Warn before discarding that work — rendered clips are always kept. */}
      <Dialog open={pendingReshape !== null} onOpenChange={open => { if (!open) setPendingReshape(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Re-shape this story?</DialogTitle>
            <DialogDescription>
              This regenerates the beat sheet{pendingReshape !== 'regen' && ' from your edited brief'} and marks your
              scenes, shots and narration <span className="font-medium text-foreground">outdated</span> — including any
              manual beat edits. Already-rendered videos are kept; outdated shots stay until you regenerate them. No
              credits are spent automatically.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPendingReshape(null)}>Cancel</Button>
            <Button onClick={runPendingReshape}>Re-shape &amp; rebuild beats</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
