'use client'

import { useEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { ChevronLeft, ImagePlus, Loader2, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { clipAcceptTypes } from '@/lib/studio/clips'
import { checkInputAssets, grokPictureName, jobMedia } from '@/lib/studio/inputs'
import { extractLinks, linkSite } from '@/lib/studio/links'
import {
  catalogueModel,
  clipFitsModel,
  clipRange,
  motionClipRefusal,
  motionSecondsLimit,
  defaultOptions,
  enhanceRelevantOptions,
  previewUsd,
  referenceLimit,
  seedanceReferenceTokens,
  shapeFollowsStartFrame,
  videoReferenceRules,
  KLING_30,
  type StudioModel,
  type StudioOptions,
} from '@/lib/studio/models'
import { isSourceRole, type StudioAssetKind, type StudioAssetView, type StudioInputRole, type StudioJobView, type StudioOverview } from '@/lib/studio/types'
import { formatUsd, pressIdFor, StudioAnswerLost, studioApi, type CatalogueEntry, type UnconfirmedPress } from './api'
import { MediaPreview } from './MediaPreview'
import { PlainButton } from './PlainButton'
import { ui } from './theme'
import { HEIC_ACCEPT } from '@/lib/media/heic-shared'

/** An Enhance or Generate in progress, and the link it is reading, if any. */
export interface StudioActivity {
  kind: 'enhance' | 'generate'
  readingLink: string | null
}

export interface DraftInput {
  asset: StudioAssetView
  role: StudioInputRole
}

/**
 * The input tabs of a model whose start/end pictures and references are separate modes (ENG-831):
 * Text sends none, Start & end sends frames, References sends pictures and clips. Edit and Extend
 * (ENG-832) send one video to change or continue, with pictures as its references.
 */
export type InputTab = 'text' | 'frames' | 'references' | 'edit' | 'extend'

export interface ComposerDraft {
  mode: 'image' | 'video'
  /** The chosen input tab; absent means it follows the inputs (a Remix, a start frame from the gallery). */
  tab?: InputTab
  modelId: string
  catalogue: CatalogueEntry | null
  prompt: string
  promptOriginal: string | null
  /** What Enhance understood, and the model, settings and pictures it was written for. */
  enhanced: { note: string; signature: string; pictures: string[]; model: string } | null
  options: StudioOptions
  inputs: DraftInput[]
}

/**
 * Changes whenever something Enhance wrote the prompt for changes: the model, the pictures, and the
 * settings that shape the writing. Quality and Pro do not, so changing them keeps the prompt valid.
 */
export function draftSignature(draft: ComposerDraft, model: StudioModel | null): string {
  const relevant = model ? enhanceRelevantOptions(model, draft.options, kinds(draft.inputs)) : draft.options
  const options = Object.keys(relevant)
    .sort()
    .map((k) => [k, relevant[k]])
  return JSON.stringify([draft.catalogue?.slug ?? draft.modelId, options, pictureKeys(draft)])
}

/**
 * Links in `text` with no reference picture yet. Only a REFERENCE counts as reading a link: Generate
 * points a link at its reference picture, so a link picture reused as a start frame does not.
 */
function unreadLinksIn(text: string, draft: ComposerDraft): string[] {
  return extractLinks(text).filter((url) => !draft.inputs.some((i) => i.role === 'reference' && i.asset.sourceUrl === url))
}

function modelKey(draft: ComposerDraft): string {
  return draft.catalogue?.slug ?? draft.modelId
}

/** Where a job handed back for a repeated press stands, in a few plain words. */
const REPLAYED_STATUS: Record<StudioJobView['status'], string> = {
  waiting: 'still in line',
  rendering: 'still rendering',
  saving: 'nearly done',
  ready: 'it is ready',
  failed: 'it failed',
  canceled: 'it was canceled',
  unconfirmed: 'Higgsfield never confirmed it',
}

/**
 * Everything a press of Enhance or Generate sends, except the link pictures that press attaches:
 * if this differs when a link read finishes, the person changed the request meanwhile.
 */
function pressKey(draft: ComposerDraft): string {
  const options = Object.keys(draft.options)
    .sort()
    .map((k) => [k, draft.options[k]])
  const inputs = draft.inputs.filter((i) => i.asset.source !== 'link').map((i) => `${i.role}:${i.asset.id}`)
  return JSON.stringify([modelKey(draft), draft.prompt, draft.promptOriginal, options, inputs])
}

function pictureKeys(draft: ComposerDraft): string[] {
  return draft.inputs.map((i) => `${i.role}:${i.asset.id}`)
}

/** What an enhanced prompt was written for, recorded when it is written (or restored by Remix). */
export function enhancementBasis(draft: ComposerDraft, model: StudioModel | null): { signature: string; pictures: string[]; model: string } {
  return { signature: draftSignature(draft, model), pictures: pictureKeys(draft), model: modelKey(draft) }
}

/**
 * An enhanced prompt refers to its pictures by position, by tag or in words ("the second reference
 * picture"). Removing or reordering one shifts every reference after it; adding one at the end
 * does not. So a shifted list makes the prompt wrong, not just stale.
 */
function picturesShifted(draft: ComposerDraft): boolean {
  const before = draft.enhanced?.pictures ?? []
  const now = pictureKeys(draft)
  return before.some((key, i) => now[i] !== key)
}

/** Models with separate frame and reference modes show them as tabs. */
export function hasInputTabs(model: StudioModel | null): boolean {
  return !!model && !!model.supports.framesOrReferences && model.supports.startFrame && model.supports.references > 0
}

/** The tab a draft is on: the chosen one, or the one its inputs belong to. */
export function inputTab(draft: ComposerDraft): InputTab {
  if (draft.tab) return draft.tab
  const source = draft.inputs.find((i) => isSourceRole(i.role))
  if (source && isSourceRole(source.role)) return source.role
  if (draft.inputs.some((i) => i.role === 'start' || i.role === 'end')) return 'frames'
  return draft.inputs.some((i) => i.role === 'reference') ? 'references' : 'text'
}

/**
 * The inputs a model (and tab) can take, in order: frames only as pictures and only where the model
 * takes them, references up to each kind's limit. Switching keeps what still fits, never more.
 */
export function compatibleInputs(inputs: readonly DraftInput[], model: StudioModel, tab: InputTab | null): DraftInput[] {
  const used: Record<StudioAssetKind, number> = { image: 0, video: 0, audio: 0 }
  const sourceTab = tab === 'edit' || tab === 'extend'
  // Beside a reference video Kling takes fewer pictures, and only a clip of the length it uses (ENG-833).
  const clipFits = (i: DraftInput) => clipFitsModel(model, i.asset.durationSeconds)
  const withVideo = !sourceTab && inputs.some((i) => i.role === 'reference' && i.asset.kind === 'video' && clipFits(i))
  return inputs.filter((i) => {
    if (i.role === 'start' || i.role === 'end') {
      const frameOk = i.asset.kind === 'image' && (i.role === 'start' ? model.supports.startFrame : model.supports.endFrame)
      return frameOk && (tab === null || tab === 'frames')
    }
    // The video to edit or extend belongs to its own tab (or to a model with no tabs that edits).
    if (isSourceRole(i.role)) return !!model.supports.videoEdit && i.asset.kind === 'video' && (tab === null || tab === i.role)
    if (tab !== null && tab !== 'references' && !sourceTab) return false
    // An edit or extension takes pictures as its references, not other clips.
    if (sourceTab && i.asset.kind !== 'image') return false
    if (i.asset.kind === 'video' && !clipFits(i)) return false
    used[i.asset.kind] += 1
    return used[i.asset.kind] <= referenceLimit(model, i.asset.kind, withVideo)
  })
}

/** Why an attachment does not fit the model (and tab), in plain words: the server's own reason when it has one. */
function misfitMessage(asset: StudioAssetView, role: StudioInputRole, next: readonly DraftInput[], model: StudioModel): string {
  const noun = asset.kind === 'image' ? 'picture' : asset.kind === 'video' ? 'video clip' : 'sound clip'
  if (role === 'reference') {
    const refs = next.filter((i) => i.role === 'reference')
    const reason = checkInputAssets(
      refs.map((i) => ({ assetId: i.asset.id, role: i.role })),
      model,
      new Map(refs.map((i) => [i.asset.id, { kind: i.asset.kind, durationSeconds: i.asset.durationSeconds }])),
    )
    if (reason) return `The ${noun} is saved, but it can’t be used here. ${reason}`
  }
  const where = `${model.title}${hasInputTabs(model) ? ' on this tab' : ''}`
  return `The ${noun} is saved, but ${where} can’t take it${role === 'reference' ? ` (up to ${referenceLimit(model, asset.kind)} of this kind)` : ''}.`
}

/** The chip label of each Seedance reference: the name the prompt uses for it (@Image 1, @Video 1, @Audio 1). */
function seedanceTokens(inputs: readonly DraftInput[]): Map<string, string> {
  const refs = inputs.filter((i) => i.role === 'reference')
  const tokens = seedanceReferenceTokens(refs.map((i) => i.asset.kind))
  const out = new Map(refs.map((i, n) => [i.asset.id, tokens[n]]))
  // The video an edit or extension works on is @Video 1 in its prompt.
  const source = inputs.find((i) => isSourceRole(i.role))
  if (source) out.set(source.asset.id, '@Video 1')
  return out
}

/** The chip label of each Grok reference picture: the name its prompt shows for it (Picture 1, and the link's site). */
export function grokTokens(inputs: readonly DraftInput[]): Map<string, string> {
  const pictures = inputs.filter((i) => i.role === 'reference' && i.asset.kind === 'image')
  return new Map(pictures.map((i, n) => [i.asset.id, i.asset.sourceUrl ? `${grokPictureName(n)} · ${linkSite(i.asset.sourceUrl)}` : grokPictureName(n)]))
}

/** Each input's role and kind, as the model rules read them. */
function kinds(inputs: readonly DraftInput[]): { role: StudioInputRole; kind: StudioAssetKind }[] {
  return inputs.map((i) => ({ role: i.role, kind: i.asset.kind }))
}

/**
 * The inputs a draft sends: on a model with tabs, only the ones its tab owns. Generate, Enhance, the
 * estimate and the chips all use this list, so what goes out is what the person sees.
 */
export function sendableInputs(draft: ComposerDraft, model: StudioModel | null): DraftInput[] {
  return model && hasInputTabs(model) ? compatibleInputs(draft.inputs, model, inputTab(draft)) : draft.inputs
}

/** The model a draft is set to, as the composer resolves it. */
function draftModel(draft: ComposerDraft, featured: readonly StudioModel[]): StudioModel | null {
  if (draft.catalogue) return catalogueModel(draft.catalogue.slug, draft.catalogue.title, draft.catalogue.outputType, draft.catalogue.operationTypes)
  return featured.find((m) => m.id === draft.modelId) ?? null
}

const PICTURE_TYPES = `image/jpeg,image/png,image/webp,${HEIC_ACCEPT}`
const VIDEO_TYPES = clipAcceptTypes('video')
const KIND_TYPES: Record<StudioAssetKind, string> = { image: PICTURE_TYPES, video: VIDEO_TYPES, audio: clipAcceptTypes('audio') }

/**
 * The References add box in words, from the kinds that still have room (ENG-834): each model takes
 * its own mix (Seedance all three, Kling pictures or one video clip, Grok video pictures only).
 */
export function referenceWords(kinds: readonly StudioAssetKind[]): { label: string; upload: string } {
  const has = (k: StudioAssetKind) => kinds.includes(k)
  if (has('image') && has('video') && has('audio')) return { label: 'Picture, clip or sound', upload: 'a picture, video clip or sound clip' }
  if (has('image') && has('video')) return { label: 'Picture or video clip', upload: 'a picture or a video clip' }
  if (has('image') && has('audio')) return { label: 'Picture or sound', upload: 'a picture or a sound clip' }
  if (has('video') && has('audio')) return { label: 'Clip or sound', upload: 'a video clip or a sound clip' }
  if (has('video')) return { label: 'Video clip', upload: 'a video clip' }
  if (has('audio')) return { label: 'Sound clip', upload: 'a sound clip' }
  return { label: 'Reference picture', upload: 'a picture (JPEG, PNG, WebP, HEIC)' }
}

export function emptyDraft(featured: StudioModel[]): ComposerDraft {
  const model = featured.find((m) => m.kind === 'video') ?? featured[0]
  return {
    mode: model?.kind ?? 'video',
    modelId: model?.id ?? 'seedance-2.5',
    catalogue: null,
    prompt: '',
    promptOriginal: null,
    enhanced: null,
    options: model ? defaultOptions(model) : {},
    inputs: [],
  }
}


export function Composer({
  featured,
  catalogue,
  overview,
  draft,
  onDraft,
  currentDraft,
  activity,
  onActivity,
  recentImages,
  recentVideos,
  onSubmitted,
  unconfirmedPress,
  onSendUncertain,
}: {
  featured: StudioModel[]
  catalogue: CatalogueEntry[]
  overview: StudioOverview | null
  draft: ComposerDraft
  onDraft: (next: ComposerDraft) => void
  /** The draft as it is now. Owned by the shell, so it survives this panel closing and reopening. */
  currentDraft: () => ComposerDraft | null
  /** What Enhance or Generate is doing right now; owned by the shell for the same reason. */
  activity: StudioActivity | null
  onActivity: Dispatch<SetStateAction<StudioActivity | null>>
  recentImages: StudioAssetView[]
  /** Finished Studio videos and uploaded clips, for Edit and Extend (ENG-832). */
  recentVideos: StudioAssetView[]
  onSubmitted: (job: StudioJobView) => void
  /** Owned by the shell, so pressing Generate again after reopening this panel still reuses the id. */
  unconfirmedPress: RefObject<UnconfirmedPress | null>
  /** Refresh the job list now: a Generate that did not come back with its job may already be in it. */
  onSendUncertain: () => void
}) {
  const [showCatalogue, setShowCatalogue] = useState(false)
  const [catalogueQuery, setCatalogueQuery] = useState('')
  const [picker, setPicker] = useState<StudioInputRole | null>(null)
  const enhancing = activity?.kind === 'enhance'
  const submitting = activity?.kind === 'generate'
  const busy = activity !== null
  // What is uploading: a picture is quick, a clip is checked and converted (ENG-838).
  const [uploading, setUploading] = useState<false | 'picture' | 'clip'>(false)
  /** The link being read right now, and the last one that could not be (ENG-829). */
  const readingLink = activity?.readingLink ?? null
  const setReadingLink = (url: string | null) => onActivity((a) => (a ? { ...a, readingLink: url } : a))
  const [linkError, setLinkError] = useState<{ url: string; message: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const pendingRoleRef = useRef<StudioInputRole>('reference')

  // Only the model id and catalogue entry decide it, so the model object is stable while the draft is edited.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const model: StudioModel | null = useMemo(() => draftModel(draft, featured), [draft.catalogue, draft.modelId, featured])

  const modeModels = featured.filter((m) => m.kind === draft.mode)
  const tabs = hasInputTabs(model)
  const tab = tabs ? inputTab(draft) : null
  // What is shown, priced and sent is one list: the inputs the model and tab own.
  const inputs = sendableInputs(draft, model)
  const hasStart = inputs.some((i) => i.role === 'start')
  const hasEnd = inputs.some((i) => i.role === 'end')
  const refs = inputs.filter((i) => i.role === 'reference').length
  const refsOf = (kind: StudioAssetKind) => inputs.filter((i) => i.role === 'reference' && i.asset.kind === kind).length
  const takesVideo = !!model && referenceLimit(model, 'video') > 0
  const takesSound = !!model && referenceLimit(model, 'audio') > 0
  const takesClips = takesVideo || takesSound
  // Kling beside a reference video: fewer pictures, up to 10 s, no new sound (ENG-833).
  const clipRules = model?.supports.videoReferenceRules ?? null
  const withVideo = model ? videoReferenceRules(model, kinds(inputs)) : null
  // On Edit and Extend, pictures are the only references. A clip is offered only while one can be
  // added: not beside more pictures than Kling takes with a clip, so no one waits on a clip it refuses.
  const referenceKinds: readonly StudioAssetKind[] = tab === 'edit' || tab === 'extend' ? ['image'] : ['image', 'video', 'audio']
  const roomFor = (k: StudioAssetKind) =>
    !!model && referenceKinds.includes(k) && refsOf(k) < referenceLimit(model, k, !!withVideo) && (k !== 'video' || !clipRules || refsOf('image') <= clipRules.pictures)
  const roomKinds = referenceKinds.filter(roomFor)
  const referenceRoom = roomKinds.length > 0
  const clipRoom = roomFor('video') || roomFor('audio')
  const words = referenceWords(roomKinds)
  // Recent Studio assets the open picker can add: videos to edit, extend or (where only a video fits,
  // as on Motion Control) take moves from; pictures while one fits.
  const pickVideos = picker === 'edit' || picker === 'extend' || (picker === 'reference' && roomKinds.length === 1 && roomKinds[0] === 'video')
  // A reference video must be a length the model takes (Motion Control: 3–30 s, 10 s facing like the picture).
  const fitsAsReference = (a: StudioAssetView) =>
    !model || (clipFitsModel(model, a.durationSeconds) && !motionClipRefusal(model, draft.options, a.durationSeconds ?? 0))
  const pickerAssets = pickVideos
    ? picker === 'reference'
      ? recentVideos.filter(fitsAsReference)
      : recentVideos
    : picker === 'reference' && !roomFor('image')
      ? []
      : recentImages
  const tokens = model?.guide === 'seedance' ? seedanceTokens(inputs) : model?.guide === 'grok' ? grokTokens(inputs) : new Map<string, string>()
  // The video an edit or extension works on (ENG-832): billed as input, in its own shape.
  const source = inputs.find((i) => isSourceRole(i.role))
  const sourceTab = tab === 'edit' || tab === 'extend'
  const inputRefs = inputs.map((i) => ({ assetId: i.asset.id, role: i.role }))
  // The same media rule the server prices with (jobMedia): clip lengths as measured when saved.
  const media = jobMedia(inputRefs, new Map(inputs.map((i) => [i.asset.id, { kind: i.asset.kind, durationSeconds: i.asset.durationSeconds, width: i.asset.width, height: i.asset.height }])))
  const estimate = model ? previewUsd(model, draft.options, inputRefs, media) : 0
  const mineAtCap = overview ? overview.slots.mineActive >= overview.slots.perPersonMax : false
  /** A hint, never a block: the balance is a running estimate an admin confirms by hand. */
  const beyondBalance = overview?.balance ? estimate > overview.balance.estimatedUsd : false
  const lineFull = overview ? overview.slots.busy >= overview.slots.max : false

  useEffect(() => {
    if (!model) return
    const allowed = new Set(Object.keys(model.options))
    const trimmed: StudioOptions = {}
    let changed = false
    for (const [k, v] of Object.entries(draft.options)) {
      if (allowed.has(k)) trimmed[k] = v
      else changed = true
    }
    for (const [k, spec] of Object.entries(model.options)) {
      if (!(k in trimmed)) {
        trimmed[k] = spec.default
        changed = true
      }
    }
    // Beside a reference video, Kling makes up to 10 s (ENG-833).
    const rules = videoReferenceRules(model, kinds(sendableInputs(draft, model)))
    if (rules && Number(trimmed.duration) > rules.maxDuration) {
      trimmed.duration = rules.maxDuration
      changed = true
    }
    if (changed) onDraft({ ...draft, options: trimmed })
  }, [model, draft, onDraft])

  /**
   * Switch to a model (or tab), keeping only the inputs it can take. What was left out is named, with
   * an Undo: a clip takes a minute to upload again, and the recent-pictures list does not hold clips.
   */
  function keepFitting(next: ComposerDraft, m: StudioModel): ComposerDraft {
    const before = draft
    const kept = compatibleInputs(next.inputs, m, hasInputTabs(m) ? inputTab(next) : null)
    const dropped = next.inputs.length - kept.length
    if (dropped > 0) {
      toast(`${dropped === 1 ? 'One attachment was' : `${dropped} attachments were`} left out: ${m.title}${hasInputTabs(m) ? ' on this tab' : ''} can’t use ${dropped === 1 ? 'it' : 'them'}.`, {
        action: { label: 'Undo', onClick: () => onDraft(before) },
      })
    }
    return { ...next, inputs: kept }
  }

  function pickMode(mode: 'image' | 'video') {
    const next = featured.find((m) => m.kind === mode)
    if (!next) return
    // A new model starts from the tab its inputs belong to, not one chosen for another model.
    onDraft(keepFitting({ ...draft, mode, tab: undefined, modelId: next.id, catalogue: null, options: defaultOptions(next), inputs: draft.inputs.filter((i) => i.role === 'reference' || mode === 'video') }, next))
  }

  function pickModel(m: StudioModel) {
    onDraft(keepFitting({ ...draft, tab: undefined, modelId: m.id, catalogue: null, options: { ...defaultOptions(m), ...pickCompatible(draft.options, m) } }, m))
  }

  function pickTab(next: InputTab) {
    if (!model || next === tab) return
    // Between Edit and Extend the loaded video moves with the person, as the other task's video.
    const moved = (next === 'edit' || next === 'extend') ? draft.inputs.map((i) => (isSourceRole(i.role) ? { ...i, role: next } : i)) : draft.inputs
    onDraft(keepFitting({ ...draft, tab: next, inputs: moved }, model))
    setPicker(null)
  }

  function pickCatalogue(entry: CatalogueEntry) {
    const m = catalogueModel(entry.slug, entry.title, entry.outputType, entry.operationTypes)
    onDraft({ ...draft, mode: entry.outputType, modelId: m.id, catalogue: entry, options: defaultOptions(m), inputs: [] })
    setShowCatalogue(false)
  }

  function setOption(key: string, value: string | number | boolean) {
    onDraft({ ...draft, options: { ...draft.options, [key]: value } })
  }

  function addInput(asset: StudioAssetView, role: StudioInputRole) {
    // The draft, model and tab as they are now: a clip upload can take a minute, and the person may
    // have switched model or tab meanwhile. It is added only where it can be seen and sent.
    const now = currentDraft() ?? draft
    const nowModel = draftModel(now, featured)
    if (!nowModel) return
    const replaces = (r: StudioInputRole) => r === role || (isSourceRole(role) && isSourceRole(r))
    const without = role === 'reference' ? now.inputs : now.inputs.filter((i) => !replaces(i.role))
    const next = [...without, { asset, role }]
    const fits = compatibleInputs(next, nowModel, hasInputTabs(nowModel) ? inputTab(now) : null).length === next.length
    if (!fits) {
      toast.error(misfitMessage(asset, role, next, nowModel))
      return
    }
    onDraft({ ...now, inputs: next })
    setPicker(null)
  }

  function removeInput(assetId: string, role: StudioInputRole) {
    onDraft({ ...draft, inputs: draft.inputs.filter((i) => !(i.asset.id === assetId && i.role === role)) })
  }

  async function onFileChosen(file: File | null) {
    if (!file) return
    // A video or sound clip goes straight to storage and is converted there (ENG-831).
    const isClip = /^(video|audio)\//.test(file.type) || /\.(mov|m4v|mp4|webm|mp3|wav|m4a)$/i.test(file.name)
    setUploading(isClip ? 'clip' : 'picture')
    try {
      const { asset } = await (isClip ? studioApi.uploadClip(file) : studioApi.upload(file))
      addInput(asset, pendingRoleRef.current)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed.')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  /**
   * Turn every link in the prompt that is not yet a picture into a reference picture, before Enhance
   * or Generate. Returns the draft with them attached, or null after telling the person why a link
   * could not be used — Studio never goes ahead on the words alone.
   */
  async function readUnreadLinks(sends: (d: ComposerDraft) => string, pressed: string): Promise<ComposerDraft | null> {
    const start = currentDraft() ?? draft
    const pending = unreadLinksIn(sends(start), start)
    if (pending.length === 0 || !model) return start
    // Link pictures are pictures: they count against the picture limit only, not against the clips.
    const refs = start.inputs.filter((i) => i.role === 'reference' && i.asset.kind === 'image').length
    const pictureCap = referenceLimit(model, 'image', !!videoReferenceRules(model, kinds(start.inputs)))
    const refusal =
      model.supports.references === 0
        ? model.supports.motionControl
          ? `${model.title} takes the person’s picture as a file, not a link. Add it with the Person box, or take the link out.`
          : `${model.title} can’t use a picture from a link yet. Switch to Grok or Kling, or take the link out.`
        : model.supports.framesOrReferences && start.inputs.some((i) => i.role === 'start' || i.role === 'end')
          ? `${model.title} takes ${model.supports.endFrame ? 'start and end pictures' : 'a start picture'} or references, not both. A link becomes a reference picture: remove the ${model.supports.endFrame ? 'start and end pictures' : 'start picture'}, or take the link out.`
          : refs + pending.length > pictureCap
            ? `${model.title} takes up to ${pictureCap} reference pictures${pictureCap < model.supports.references ? ' beside a video clip' : ''}, and the links would add ${pending.length} more.`
            : null
    if (refusal) {
      setLinkError({ url: pending[0], message: refusal })
      return null
    }
    const added: DraftInput[] = []
    try {
      for (const url of pending) {
        setReadingLink(url)
        const { asset } = await studioApi.readLink(url)
        added.push({ asset, role: 'reference' })
      }
      setLinkError(null)
      return keepAdded(added, pressed)
    } catch (err) {
      setLinkError({ url: pending[added.length], message: err instanceof Error ? err.message : 'Studio could not read that link.' })
      keepAdded(added, pressed)
      return null
    } finally {
      setReadingLink(null)
    }
  }

  /**
   * Attach link pictures to the draft as it is now, but only while it is still the request that was
   * pressed. A model switch, a new idea or a Remix during a minute-long read means the pictures were
   * read for a different request: they are left out (reading again costs cents), never slipped in.
   */
  function keepAdded(added: DraftInput[], pressed: string): ComposerDraft {
    const now = currentDraft() ?? draft
    if (added.length === 0 || pressKey(now) !== pressed) return now
    const next = {
      ...now,
      // A link picture is a reference: a model with tabs shows it on References.
      // (On Edit and Extend it is one of the edit's reference pictures, and the tab stays.)
      ...(hasInputTabs(model) && inputTab(now) !== 'edit' && inputTab(now) !== 'extend' ? { tab: 'references' as const } : {}),
      inputs: [...now.inputs, ...added.filter((a) => !now.inputs.some((i) => i.asset.id === a.asset.id))],
    }
    onDraft(next)
    return next
  }

  /** The request goes out exactly as pressed (plus its link pictures), or not at all. */
  function unchangedSincePress(ready: ComposerDraft, pressed: string): boolean {
    if (pressKey(ready) === pressed) return true
    toast('You changed your idea, settings or pictures while Studio was reading the link, so nothing was sent. Press again.')
    return false
  }

  async function enhance() {
    if (!model || draft.prompt.trim().length < 3 || busy) return
    onActivity({ kind: 'enhance', readingLink: null })
    const pressed = pressKey(draft)
    // Enhance sends the person's own words, so those are where a link must be looked for.
    const ready = await readUnreadLinks((d) => d.promptOriginal ?? d.prompt, pressed)
    if (!ready || !unchangedSincePress(ready, pressed)) {
      onActivity(null)
      return
    }
    // Enhancing again starts from the person's own words, not from the last rewrite.
    const idea = ready.promptOriginal ?? ready.prompt
    const askedWith = { prompt: ready.prompt, basis: enhancementBasis(ready, model) }
    try {
      const { prompt, note } = await studioApi.enhance({
        modelId: ready.catalogue ? undefined : model.id,
        catalogue: ready.catalogue ?? undefined,
        prompt: idea,
        options: ready.options,
        inputs: sendableInputs(ready, draftModel(ready, featured)).map((i) => ({ assetId: i.asset.id, role: i.role })),
      })
      const now = currentDraft()
      if (!now || now.prompt !== askedWith.prompt) {
        toast('Your idea changed while Enhance was working, so this rewrite was not applied.')
        return
      }
      // Merge onto what the person has now; the basis stays the one the rewrite was made for, so
      // anything they changed meanwhile shows as "Enhance again".
      onDraft({ ...now, promptOriginal: idea, prompt, enhanced: { note, ...askedWith.basis } })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Enhance did not work.')
    } finally {
      onActivity(null)
    }
  }

  async function generate() {
    if (!model || busy) return
    onActivity({ kind: 'generate', readingLink: null })
    const pressed = pressKey(draft)
    const ready = await readUnreadLinks((d) => d.prompt, pressed)
    // A paid job goes out exactly as it was when Generate was pressed, plus the link pictures.
    if (!ready || !unchangedSincePress(ready, pressed)) {
      onActivity(null)
      return
    }
    const body = {
      modelId: ready.catalogue ? undefined : model.id,
      catalogue: ready.catalogue ?? undefined,
      prompt: ready.prompt,
      promptOriginal: ready.promptOriginal ?? undefined,
      options: ready.options,
      inputs: sendableInputs(ready, draftModel(ready, featured)).map((i) => ({ assetId: i.asset.id, role: i.role })),
    }
    // Until a job confirms it, a press keeps its id, whatever went wrong: a lost answer, a timeout
    // or a server error may each follow a job that was made and paid for. Pressing the same job
    // again then returns that job instead of starting a second.
    const key = JSON.stringify([pressKey(ready), body.inputs.map((i) => `${i.role}:${i.assetId}`)])
    try {
      const clientRequestId = pressIdFor(unconfirmedPress.current, key)
      unconfirmedPress.current = { key, id: clientRequestId }
      const { job, replayed } = await studioApi.create({ ...body, clientRequestId })
      if (!job) throw new StudioAnswerLost()
      unconfirmedPress.current = null
      onSubmitted(job)
      if (replayed) toast(`That press already made this job (${REPLAYED_STATUS[job.status]}). Press Generate again for a new one.`)
      else toast(job.status === 'waiting' ? `In line: ${job.queuePosition ? `you're ${ordinal(job.queuePosition)}` : 'waiting for a slot'}` : 'Sent to Higgsfield')
    } catch (err) {
      onSendUncertain()
      if (err instanceof StudioAnswerLost) {
        toast.warning('Studio lost the connection while sending, so the job may have started. Check Your recent. Pressing Generate again won’t start it twice.')
      } else {
        toast.error(err instanceof Error ? err.message : 'Could not start the job.')
      }
    } finally {
      onActivity(null)
    }
  }

  const promptLen = draft.prompt.length
  const unreadLinks = unreadLinksIn(draft.prompt, draft)
  const enhancedStale = draft.enhanced !== null && draftSignature(draft, model) !== draft.enhanced.signature
  // A Grok picture name (Picture 1, sent as <IMAGE_0>) means nothing to another model: switching model pauses Generate too.
  const tagsPointAtOldPictures =
    picturesShifted(draft) || (draft.enhanced !== null && draft.enhanced.model !== modelKey(draft) && /<IMAGE_\d+>|Picture \d|@(?:Image|Video|Audio) ?\d/.test(draft.prompt))
  const endWithoutStart = hasEnd && !hasStart
  const missingSource = sourceTab && !source
  // Motion Control needs both, and facing like the picture uses up to 10 s of the video (ENG-834).
  const motion = !!model?.supports.motionControl
  const missingMotion = motion && (!hasStart || refsOf('video') === 0)
  const motionTooLong = model ? motionClipRefusal(model, draft.options, media.referenceVideoSeconds ?? 0) : null
  const canGenerate =
    !!model &&
    draft.prompt.trim().length > 0 &&
    promptLen <= model.promptMaxChars &&
    !submitting &&
    // Both read the prompt's links first; running them together would read (and pay for) each twice.
    !enhancing &&
    !tagsPointAtOldPictures &&
    !endWithoutStart &&
    !missingSource &&
    !missingMotion &&
    !motionTooLong &&
    !uploading &&
    (overview?.configured ?? true)

  return (
    <div className={cn('flex h-full w-full flex-col gap-4 overflow-y-auto border-r p-5 lg:w-[440px] lg:shrink-0', ui.line)}>
      <input
        ref={fileRef}
        type="file"
        accept={
          picker === 'edit' || picker === 'extend'
            ? VIDEO_TYPES
            : picker === 'reference' && clipRoom && !sourceTab
              ? roomKinds.map((k) => KIND_TYPES[k]).join(',')
              : PICTURE_TYPES
        }
        className="hidden"
        onChange={(e) => void onFileChosen(e.target.files?.[0] ?? null)}
      />

      <div className={ui.segment}>
        <Button type="button" kind="ghost" onClick={() => pickMode('image')} className={cn(draft.mode === 'image' ? ui.segmentOn : ui.segmentOff, 'flex-1 py-2')}>
          Image
        </Button>
        <Button type="button" kind="ghost" onClick={() => pickMode('video')} className={cn(draft.mode === 'video' ? ui.segmentOn : ui.segmentOff, 'flex-1 py-2')}>
          Video
        </Button>
      </div>

      {/* Model */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between">
          <div className={ui.label}>Model</div>
          {draft.catalogue ? (
            <PlainButton type="button" onClick={() => pickMode(draft.mode)} className={cn('flex items-center gap-1 text-xs [&_svg]:size-3', ui.muted, 'hover:text-foreground')}>
              <ChevronLeft /> Back to featured
            </PlainButton>
          ) : (
            <PlainButton type="button" onClick={() => setShowCatalogue((v) => !v)} className={cn('text-xs', ui.muted, 'hover:text-foreground')}>
              {showCatalogue ? 'Hide' : 'More models'}
            </PlainButton>
          )}
        </div>
        {draft.catalogue ? (
          <div className={cn('rounded-xl px-3.5 py-3', ui.cardActive)}>
            <div className="text-sm font-semibold">{draft.catalogue.title}</div>
            <div className={cn('text-xs', ui.muted)}>{draft.catalogue.slug}</div>
            <div className={cn('mt-1 type-micro', ui.rust)}>Priced by Higgsfield when you press Generate</div>
          </div>
        ) : (
          <div className={cn('grid gap-2.5', modeModels.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}>
            {modeModels.map((m) => {
              const on = m.id === draft.modelId
              return (
                <PlainButton key={m.id} type="button" onClick={() => pickModel(m)} className={cn('flex flex-col items-stretch gap-1 rounded-xl px-3.5 py-3', on ? ui.cardActive : ui.card)}>
                  <span className="text-sm font-semibold">{m.title}</span>
                  <span className={cn('text-xs', ui.muted)}>{m.tagline}</span>
                  <span className={cn('mt-1 type-micro', on ? ui.rust : ui.muted)}>{m.priceNote}</span>
                </PlainButton>
              )
            })}
          </div>
        )}
        {showCatalogue && !draft.catalogue ? (
          <div className={cn('flex max-h-64 flex-col gap-2 rounded-xl p-3', ui.card)}>
            <input
              value={catalogueQuery}
              onChange={(e) => setCatalogueQuery(e.target.value)}
              placeholder={`Search ${draft.mode} models`}
              className="rounded-lg border border-border bg-background px-3 py-2 type-label-sm outline-none focus:border-primary"
            />
            <div className="flex-1 overflow-y-auto">
              {catalogue
                .filter((c) => c.outputType === draft.mode)
                .filter((c) => !catalogueQuery || `${c.title} ${c.slug}`.toLowerCase().includes(catalogueQuery.toLowerCase()))
                .map((c) => (
                  <PlainButton key={c.slug} type="button" onClick={() => pickCatalogue(c)} className={cn('flex w-full flex-col items-stretch rounded-lg px-2 py-1.5 hover:bg-background')}>
                    <span className="type-label-sm">{c.title}</span>
                    <span className={cn('type-micro', ui.faint)}>{c.slug}</span>
                  </PlainButton>
                ))}
              {catalogue.length === 0 ? <div className={cn('px-2 py-3 text-xs', ui.muted)}>Loading the catalogue…</div> : null}
            </div>
          </div>
        ) : null}
      </div>

      {/* Prompt */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <label htmlFor="studio-prompt" className={ui.label}>
            Your idea
          </label>
          <Button
            type="button"
            kind="secondary"
            onClick={() => void enhance()}
            disabled={enhancing || submitting || draft.prompt.trim().length < 3}
            className={cn(ui.fitSm, 'min-w-0 max-w-[260px] px-2.5')}
            title={model ? `Enhance for ${model.title}` : undefined}
          >
            {enhancing ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 shrink-0" />}
            {/* The whole name: "Grok" alone is both a picture and a video card (ENG-838). */}
            <span className="truncate">Enhance for {model?.title ?? 'model'}</span>
          </Button>
        </div>
        <textarea
          id="studio-prompt"
          value={draft.prompt}
          onChange={(e) => {
            setLinkError(null)
            onDraft({ ...draft, prompt: e.target.value, promptOriginal: null, enhanced: null })
          }}
          rows={draft.mode === 'video' ? 6 : 5}
          placeholder={
            draft.mode === 'video'
              ? model?.supports.motionControl
                ? 'Where it happens and what they wear: a red tracksuit in a sunny loft…'
                : 'Night market after rain, slow dolly past steaming stalls, a vendor laughs and waves…'
              : 'Editorial portrait by a window, soft morning light, 85mm…'
          }
          className="w-full resize-none rounded-xl border border-border bg-card px-3.5 py-3 text-sm leading-relaxed outline-none focus:border-primary"
        />
        <div className={cn('flex items-center justify-between text-xs', ui.muted)}>
          <span>
            {draft.promptOriginal ? (
              <>
                Enhanced for {model?.title} ·{' '}
                <PlainButton type="button" className="inline text-xs underline" onClick={() => onDraft({ ...draft, prompt: draft.promptOriginal ?? '', promptOriginal: null, enhanced: null })}>
                  undo
                </PlainButton>
              </>
            ) : (
              'Plain words work. Enhance adds camera, light and sound detail.'
            )}
          </span>
          <span className={promptLen > (model?.promptMaxChars ?? 2000) ? ui.rust : undefined}>
            {promptLen.toLocaleString()} / {(model?.promptMaxChars ?? 2000).toLocaleString()}
          </span>
        </div>
        {readingLink ? (
          <div className={cn('flex items-center gap-2 rounded-lg px-3 py-2 text-xs', ui.card)}>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
            Reading {linkSite(readingLink)} for the item’s picture… {/amazon|amzn|a\.co/i.test(readingLink) ? 'Amazon can take up to a minute.' : ''}
          </div>
        ) : linkError ? (
          <div className="flex flex-col gap-1 rounded-lg border border-primary/30 bg-accent px-3 py-2 text-xs text-primary/90">
            <span className="font-semibold">Couldn’t use the {linkSite(linkError.url)} link</span>
            <span>{linkError.message}</span>
          </div>
        ) : unreadLinks.length > 0 ? (
          <div className={cn('text-xs', ui.muted)}>
            {unreadLinks.length === 1 ? `Studio will fetch the item’s picture from ${linkSite(unreadLinks[0])}` : `Studio will fetch the pictures from ${unreadLinks.length} links`} when you press Enhance or Generate.
          </div>
        ) : null}
        {draft.enhanced && (draft.enhanced.note || enhancedStale) ? (
          <div className={cn('flex flex-col gap-1 rounded-lg px-3 py-2 text-xs leading-relaxed', ui.card)}>
            {draft.enhanced.note ? (
              <div>
                <span className="font-semibold">What I understood: </span>
                {draft.enhanced.note}
              </div>
            ) : null}
            {enhancedStale ? (
              <div className={ui.warning}>
                {tagsPointAtOldPictures
                  ? 'This prompt was written for other pictures or another model, so Generate is paused. '
                  : 'You changed the model, settings or pictures since then. '}
                <PlainButton type="button" className="inline text-xs underline" disabled={busy} onClick={() => void enhance()}>
                  Enhance again
                </PlainButton>{' '}
                so the prompt matches.
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Inputs */}
      {model && (model.supports.startFrame || model.supports.references > 0) ? (
        <div className="flex flex-col gap-2">
          {tabs ? (
            <div className={ui.segment} role="tablist" aria-label="What to start from">
              {(
                [
                  ['text', 'Text'],
                  ['frames', model.supports.endFrame ? 'Start & end' : 'Start picture'],
                  ['references', 'References'],
                  ...(model.supports.videoEdit ? ([['edit', 'Edit'], ['extend', 'Extend']] as const) : []),
                ] as const
              ).map(([value, label]) => (
                <Button key={value} type="button" kind="ghost" role="tab" aria-selected={tab === value} onClick={() => pickTab(value)} className={cn(tab === value ? ui.segmentOn : ui.segmentOff, 'flex-1 px-1')}>
                  {label}
                </Button>
              ))}
            </div>
          ) : (
            <div className={ui.label}>{model.kind === 'video' ? (motion ? 'Person & motion video' : 'Start picture & references') : 'Reference pictures'}</div>
          )}
          {tab === 'text' ? (
            <div className={cn('type-micro', ui.faint)}>
              Made from your words alone. Use {model.supports.endFrame ? 'Start & end' : 'Start picture'} or References to give it pictures
              {takesVideo && takesSound ? ', clips or sound' : takesVideo ? ' or a video clip' : takesSound ? ' or a sound clip' : ''}.
            </div>
          ) : (
            <div className="flex flex-wrap gap-2.5">
              {inputs.map((i) => (
                <div key={`${i.role}-${i.asset.id}`} className="relative h-[70px] w-[118px]">
                  <MediaPreview asset={i.asset} showLength className="h-full w-full rounded-card" />
                  <span className="absolute bottom-1.5 left-1.5 max-w-[104px] truncate rounded-md bg-background px-1.5 py-0.5 type-micro" title={i.asset.linkTitle ?? undefined}>
                    {chipLabel(i, model, tokens)}
                  </span>
                  <PlainButton type="button" aria-label="Remove" onClick={() => removeInput(i.asset.id, i.role)} className={cn('absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-foreground text-background [&_svg]:size-3')}>
                    <X />
                  </PlainButton>
                </div>
              ))}
              {model.supports.startFrame && !hasStart && (tab === null ? !(model.supports.framesOrReferences && refs > 0) : tab === 'frames') ? (
                <AddSlot label={motion ? 'Person' : 'Start picture'} onClick={() => setPicker('start')} />
              ) : null}
              {/* On tabs the end box shows from the start; Generate waits for a start picture too. */}
              {model.supports.endFrame && !hasEnd && (tab === null ? hasStart : tab === 'frames') ? <AddSlot label="End picture" onClick={() => setPicker('end')} /> : null}
              {sourceTab && !source ? <AddSlot label={tab === 'edit' ? 'Video to edit' : 'Video to extend'} onClick={() => setPicker(tab)} /> : null}
              {referenceRoom && (tab === null ? !(model.supports.framesOrReferences && hasStart) : tab === 'references' || (sourceTab && !!source)) ? (
                <AddSlot
                  label={model.kind === 'image' ? 'Picture to edit' : sourceTab ? 'Reference picture' : motion ? 'Motion video' : takesClips ? words.label : 'Reference'}
                  onClick={() => setPicker('reference')}
                />
              ) : null}
            </div>
          )}
          {sourceTab ? (
            <div className={cn('type-micro', ui.faint)}>
              {tab === 'edit'
                ? 'Say what to change in the video (replace, add, remove…). It keeps its own length and shape. Up to 30 s.'
                : 'Say what happens next. The new part keeps the video’s shape; Length sets how much is added. Up to a 30 s video.'}
            </div>
          ) : null}
          {endWithoutStart ? <div className={cn('type-micro', ui.rust)}>Add a start picture too: the video runs from the start picture to the end picture.</div> : null}
          {motion ? (
            <div className={cn('type-micro', motionTooLong ? ui.rust : ui.faint)}>
              {motionTooLong ??
                `The person in the picture copies every move of the video (${clipRange(model)?.min}–${clipRange(model)?.max} s; up to ${model.supports.motionControl?.maxSecondsFacingPicture} s facing like the picture). The result is as long as the video. Say what they wear and where it happens.`}
            </div>
          ) : null}
          {tab === 'references' && clipRules ? (
            <div className={cn('type-micro', ui.faint)}>
              {model.id === KLING_30.id ? 'References use Kling O3: up' : 'Up'} to {model.supports.references} pictures, or one {clipRules.clipSeconds.min}–{clipRules.clipSeconds.max} s video clip with up to {clipRules.pictures} pictures.
              {withVideo
                ? ` With a clip it makes up to ${clipRules.maxDuration} s and no new sound: Sound on keeps the clip’s own sound, off makes the video silent. Say what to take from it: the next shot, the shot before, or its camera move or action.`
                : ''}
            </div>
          ) : tab === 'references' && model.guide === 'seedance' ? (
            <div className={cn('type-micro', ui.faint)}>
              Up to {model.supports.references} pictures, {model.supports.videoReferences} video clips and {model.supports.audioReferences} sound clips; up to 30 s of each kind of clip. Name them in your idea as they’re labelled.
            </div>
          ) : tab === 'references' && model.kind === 'video' && model.guide !== 'grok' ? (
            // Words, as Enhance names them for every guide but Grok's tags.
            <div className={cn('type-micro', ui.faint)}>Up to {model.supports.references} pictures. Refer to them in words: “the first picture”, “the second picture”.</div>
          ) : null}
          {picker ? (
            <div className={cn('flex flex-col gap-2 rounded-xl p-3', ui.card)}>
              <div className="flex items-center justify-between">
                <div className="type-label-sm">Add {roleLabel(picker, model).toLowerCase()}</div>
                <PlainButton type="button" aria-label="Close" onClick={() => setPicker(null)} className={ui.muted}>
                  <X />
                </PlainButton>
              </div>
              <Button
                type="button"
                kind="secondary"
                disabled={!!uploading}
                onClick={() => {
                  pendingRoleRef.current = picker
                  fileRef.current?.click()
                }}
                className={cn(ui.fit, 'h-auto min-h-9 justify-start whitespace-normal py-2 text-left')}
              >
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                {uploading
                  ? uploading === 'clip'
                    ? 'Uploading… a clip is checked and converted, which can take a minute'
                    : 'Uploading the picture…'
                  : picker === 'edit' || picker === 'extend'
                    ? 'Upload a video (MP4, MOV or WebM, up to 30 s)'
                    : picker === 'reference' && clipRoom && !sourceTab
                      ? `Upload ${motion ? 'the motion video' : words.upload}${roomFor('video') && clipRange(model) ? ` (${clipRange(model)?.min}–${motionSecondsLimit(model, draft.options) ?? clipRange(model)?.max} s)` : ''}`
                      : 'Upload a picture (JPEG, PNG, WebP, HEIC)'}
              </Button>
              {pickerAssets.length > 0 ? (
                <>
                  <div className={cn(ui.label, 'mt-1')}>{pickVideos ? 'Or pick a recent Studio video' : 'Or pick a recent Studio picture'}</div>
                  <div className="grid max-h-40 grid-cols-4 gap-2 overflow-y-auto">
                    {pickerAssets.slice(0, 24).map((a) => (
                      <PlainButton key={a.id} type="button" onClick={() => addInput(a, picker)} className={cn('block aspect-[4/3] overflow-hidden rounded-lg border border-transparent hover:border-primary')}>
                        <MediaPreview asset={a} className="h-full w-full rounded-lg" />
                      </PlainButton>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Options */}
      {model ? (
        <div className="grid grid-cols-2 gap-3">
          {Object.entries(model.options)
            // An edit or extension keeps the video's shape; an edit keeps its length too (ENG-832).
            // A start picture sets the shape on the models that follow it (ENG-834).
            .filter(
              ([key]) =>
                !((sourceTab || shapeFollowsStartFrame(model, inputs)) && key === 'aspect_ratio') && !(tab === 'edit' && key === 'duration'),
            )
            .map(([key, spec]) => (
            <div key={key} className={cn('flex flex-col gap-1.5', spec.type === 'choice' && spec.choices.length > 4 ? 'col-span-2' : '')}>
              <div className={ui.label}>{spec.label}</div>
              {spec.type === 'choice' ? (
                <div className={cn(ui.segment, 'flex-wrap')}>
                  {spec.choices.map((c) => (
                    <Button key={c} type="button" kind="ghost" onClick={() => setOption(key, c)} className={cn(draft.options[key] === c ? ui.segmentOn : ui.segmentOff, 'flex-1')}>
                      {spec.labels?.[c] ?? c}
                    </Button>
                  ))}
                </div>
              ) : spec.type === 'range' ? (
                <div className="flex items-center gap-2 rounded-lg bg-card px-3 py-1.5">
                  <input
                    type="range"
                    min={spec.min}
                    max={key === 'duration' && withVideo ? Math.min(spec.max, withVideo.maxDuration) : spec.max}
                    step={spec.step}
                    value={Number(draft.options[key] ?? spec.default)}
                    onChange={(e) => setOption(key, Number(e.target.value))}
                    className="flex-1 accent-primary"
                    aria-label={spec.label}
                  />
                  <span className="w-10 text-right text-xs font-medium">
                    {Number(draft.options[key] ?? spec.default)}
                    {spec.suffix}
                  </span>
                </div>
              ) : (
                <PlainButton
                  type="button"
                  role="switch"
                  aria-checked={draft.options[key] === true}
                  onClick={() => setOption(key, !(draft.options[key] === true))}
                  className={cn('flex items-center justify-between rounded-lg border px-3 py-1.5 text-xs', ui.card)}
                  title={spec.help}
                >
                  <span>{draft.options[key] === true ? 'On' : 'Off'}</span>
                  <span className={cn('relative inline-block h-[18px] w-[30px] rounded-full', draft.options[key] === true ? 'bg-success' : 'bg-muted')}>
                    <span className={cn('absolute top-[2px] h-[14px] w-[14px] rounded-full bg-background', draft.options[key] === true ? 'right-[2px]' : 'left-[2px]')} />
                  </span>
                </PlainButton>
              )}
            </div>
          ))}
        </div>
      ) : null}

      <div className="flex-1" />

      <div className="flex flex-col gap-2.5">
        <div className={cn('flex items-center justify-between text-xs', ui.muted)}>
          <span>
            Estimated{' '}
            <strong className={cn('font-semibold', ui.ink)}>
              {model?.id.startsWith('catalogue:')
                ? 'at submit'
                : missingSource
                  ? 'once a video is added'
                  : missingMotion
                    ? 'once both are added'
                    : motion
                      ? `about ${formatUsd(estimate)}`
                      : formatUsd(estimate)}
            </strong>
            {model?.id === 'seedance-2.5' ? ' list price' : ''}
          </span>
          <span className={beyondBalance || lineFull || mineAtCap ? ui.warning : undefined}>
            {beyondBalance ? 'Higgsfield balance may not cover this' : mineAtCap ? `You have ${overview?.slots.mineActive} rendering · this one waits` : lineFull ? 'Line is full · this one waits' : 'Next in line: now'}
          </span>
        </div>
        {overview && !overview.configured ? <div className={cn('text-xs', ui.rust)}>Studio is not connected to Higgsfield yet. Ask Andre to add the API key pair.</div> : null}
        <Button type="button" kind="primary" onClick={() => void generate()} disabled={!canGenerate} className="h-12 w-full">
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {lineFull || mineAtCap ? 'Add to line' : `Generate ${draft.mode}`}
        </Button>
      </div>
    </div>
  )
}

function AddSlot({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <PlainButton type="button" onClick={onClick} className={cn('flex h-[70px] w-[118px] flex-col items-center justify-center gap-1 rounded-card border border-dashed border-foreground/20 text-xs', ui.muted, 'hover:border-primary hover:text-foreground')}>
      <ImagePlus className="h-4 w-4" />
      {label}
    </PlainButton>
  )
}

/** What an attachment's chip says: Seedance's tag, the site a link came from, or what it is (ENG-838). */
export function chipLabel(input: DraftInput, model: StudioModel | null, tokens: ReadonlyMap<string, string>): string {
  const token = tokens.get(input.asset.id)
  if (token) return token
  if (input.role === 'reference' && input.asset.sourceUrl) return `From ${linkSite(input.asset.sourceUrl)}`
  return roleLabel(input.role, model, input.asset.kind)
}

function roleLabel(role: StudioInputRole, model?: StudioModel | null, kind?: StudioAssetKind): string {
  // Motion Control's two inputs are the person and the motion video (ENG-834).
  if (model?.supports.motionControl && (role === 'start' || role === 'reference')) return role === 'start' ? 'Person' : 'Motion video'
  if (role === 'reference' && kind === 'video') return 'Video clip'
  if (role === 'reference' && kind === 'audio') return 'Sound clip'
  return role === 'start' ? 'Start picture' : role === 'end' ? 'End picture' : role === 'edit' ? 'Video to edit' : role === 'extend' ? 'Video to extend' : 'Reference'
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`
}

function pickCompatible(options: StudioOptions, model: StudioModel): StudioOptions {
  const out: StudioOptions = {}
  for (const [k, spec] of Object.entries(model.options)) {
    const v = options[k]
    if (v === undefined) continue
    if (spec.type === 'choice' && typeof v === 'string' && spec.choices.includes(v)) out[k] = v
    if (spec.type === 'range' && typeof v === 'number' && v >= spec.min && v <= spec.max) out[k] = v
    if (spec.type === 'boolean' && typeof v === 'boolean') out[k] = v
  }
  return out
}
