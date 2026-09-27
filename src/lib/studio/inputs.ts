/**
 * Attached pictures as a request sends them, checked against what the chosen model can take.
 * Shared by Generate and Enhance (ENG-829), so Enhance never writes around a picture the model
 * would not receive.
 */

import { extractLinks, linkSite } from './links'
import { catalogueModel, clipFitsModel, clipRange, findFeaturedModel, referenceLimit, referenceVideoSecondsOf, sourceTask, type SourceClip, type StudioMedia, type StudioModel } from './models'
import { CLIP_MAX_SECONDS } from './clips'
import { isSourceRole, parseInputRole, type StudioAssetKind, type StudioInput, type StudioKind } from './types'

/** How a request names its model: a featured id, or a catalogue entry as the composer holds it. */
export interface RequestedModel {
  modelId?: unknown
  catalogue?: { slug?: unknown; title?: unknown; kind?: unknown; outputType?: unknown; operationTypes?: unknown }
}

/**
 * One resolver for Generate and Enhance, so both check pictures against the same model. A catalogue
 * entry carries its kind as `outputType` (the composer's CatalogueEntry); `kind` is still accepted.
 */
export function resolveRequestedModel(body: RequestedModel): StudioModel | null {
  if (typeof body.modelId === 'string') {
    const featured = findFeaturedModel(body.modelId)
    if (featured) return featured
  }
  const c = body.catalogue
  if (c && typeof c.slug === 'string' && /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)+$/i.test(c.slug)) {
    const kind: StudioKind = (c.outputType ?? c.kind) === 'image' ? 'image' : 'video'
    const ops = Array.isArray(c.operationTypes) ? c.operationTypes.map(String) : []
    return catalogueModel(c.slug, typeof c.title === 'string' ? c.title : c.slug, kind, ops)
  }
  return null
}

export function parseStudioInputs(raw: unknown, model: StudioModel): { inputs: StudioInput[]; error: string | null } {
  if (raw === undefined || raw === null) return { inputs: [], error: null }
  if (!Array.isArray(raw)) return { inputs: [], error: 'Attached pictures are malformed.' }
  const inputs: StudioInput[] = []
  for (const item of raw) {
    const o = item as { assetId?: unknown; role?: unknown }
    if (!o || typeof o.assetId !== 'string' || !/^[0-9a-f-]{36}$/i.test(o.assetId)) {
      return { inputs: [], error: 'Attached pictures are malformed.' }
    }
    const role = parseInputRole(o.role)
    if (!role) return { inputs: [], error: 'Attached pictures are malformed.' }
    inputs.push({ assetId: o.assetId, role })
  }
  const starts = inputs.filter((i) => i.role === 'start').length
  const ends = inputs.filter((i) => i.role === 'end').length
  const refs = inputs.filter((i) => i.role === 'reference').length
  const sources = inputs.filter((i) => isSourceRole(i.role)).length
  if (starts > 1 || ends > 1) return { inputs: [], error: 'Only one start and one end picture.' }
  if (sources > 0) {
    // An edit or extension works on one video, with pictures as its only other references (ENG-832).
    if (!model.supports.videoEdit) return { inputs: [], error: `${model.title} does not edit or extend videos.` }
    if (sources > 1) return { inputs: [], error: 'Edit or extend one video at a time.' }
    if (starts + ends > 0) return { inputs: [], error: 'An edit or extension takes the video and pictures, not start or end frames.' }
  }
  if (starts > 0 && !model.supports.startFrame) return { inputs: [], error: `${model.title} does not take a start picture.` }
  if (ends > 0 && !model.supports.endFrame) return { inputs: [], error: `${model.title} does not take an end picture.` }
  if (ends > 0 && starts === 0) return { inputs: [], error: 'An end picture needs a start picture.' }
  // Each kind's own limit is checked once the assets are known (checkInputAssets); this is the whole.
  const maxRefs = model.supports.references + (model.supports.videoReferences ?? 0) + (model.supports.audioReferences ?? 0)
  if (refs > maxRefs) {
    return { inputs: [], error: maxRefs === 0 ? `${model.title} does not take reference pictures.` : `${model.title} takes up to ${referenceSummary(model)}.` }
  }
  if (model.supports.framesOrReferences && refs > 0 && starts > 0) {
    return { inputs: [], error: `${model.title.split(' ')[0]} takes either a start picture or references, not both.` }
  }
  return { inputs, error: null }
}

/**
 * What Generate needs before it can send, beyond what fits (ENG-834): Motion Control needs the person
 * and the motion video. Enhance does not: it can write the look and the place from words alone.
 */
export function missingInputs(model: StudioModel, inputs: readonly StudioInput[]): string | null {
  if (!model.supports.motionControl) return null
  const has = (role: StudioInput['role']) => inputs.filter((i) => i.role === role).length === 1
  return has('start') && has('reference') ? null : 'Add a picture of the person and a video of the movement.'
}

/** A model's reference limits in words: "9 pictures, 3 video clips and 3 sound clips". */
function referenceSummary(model: StudioModel): string {
  const parts = [
    ...(model.supports.references ? [`${model.supports.references} ${model.supports.references === 1 ? 'picture' : 'pictures'}`] : []),
    ...(model.supports.videoReferences ? [`${model.supports.videoReferences} video ${model.supports.videoReferences === 1 ? 'clip' : 'clips'}`] : []),
    ...(model.supports.audioReferences ? [`${model.supports.audioReferences} sound ${model.supports.audioReferences === 1 ? 'clip' : 'clips'}`] : []),
  ]
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : `${(parts[0] ?? 'no references').replace('pictures', 'reference pictures')}`
}

/** What the routes know about each attached asset, from its row. */
export interface InputAsset {
  kind: StudioAssetKind
  durationSeconds: number | null
  width?: number | null
  height?: number | null
}

/** An asset row's kind and measured length, as both routes read them. */
export function inputAssetFromRow(row: { kind: string; duration_seconds?: number | string | null; width?: number | null; height?: number | null }): InputAsset {
  const seconds = row.duration_seconds == null ? null : Number(row.duration_seconds)
  return {
    kind: row.kind === 'video' || row.kind === 'audio' ? row.kind : 'image',
    durationSeconds: seconds !== null && Number.isFinite(seconds) ? seconds : null,
    width: row.width ?? null,
    height: row.height ?? null,
  }
}

/**
 * The checks that need each asset's kind and measured length (ENG-831): frames are pictures, each
 * kind of reference within the model's limit, and at most 30 s of each kind of clip in total (what
 * Seedance uses). Kling's one reference clip is 3–10 s, with up to 4 pictures beside it (ENG-833).
 * Null when the inputs fit.
 */
export function checkInputAssets(inputs: readonly StudioInput[], model: StudioModel, assets: ReadonlyMap<string, InputAsset>): string | null {
  const count = { image: 0, video: 0, audio: 0 }
  const seconds = { video: 0, audio: 0 }
  const task = sourceTask(inputs)
  for (const input of inputs) {
    const asset = assets.get(input.assetId)
    if (!asset) return 'One of the attached pictures could not be found.'
    if (isSourceRole(input.role)) {
      if (asset.kind !== 'video') return `The video to ${input.role} has to be a video.`
      if (asset.durationSeconds === null) return 'The video has no measured length. Pick another, or upload it again.'
      if (asset.durationSeconds > CLIP_MAX_SECONDS + 0.5) {
        return `That video is ${Math.round(asset.durationSeconds)} s long. Seedance can ${input.role} a video of up to ${CLIP_MAX_SECONDS} s.`
      }
      continue
    }
    if (input.role !== 'reference') {
      if (asset.kind !== 'image') return 'Start and end frames have to be pictures.'
      continue
    }
    if (task && asset.kind !== 'image') return `An ${task === 'edit' ? 'edit' : 'extension'} takes pictures as references, not other clips.`
    count[asset.kind] += 1
    if (asset.kind !== 'image') {
      // A clip is priced and capped by its measured length: one without it is not sent on a guess.
      if (asset.durationSeconds === null) return 'One of the clips has no measured length. Remove it and add it again.'
      seconds[asset.kind] += asset.durationSeconds
      const clip = clipRange(model)
      if (asset.kind === 'video' && clip && !clipFitsModel(model, asset.durationSeconds)) {
        return `That video clip is ${asset.durationSeconds.toFixed(1)} s. ${model.title} takes a clip of ${clip.min}–${clip.max} s.`
      }
    }
  }
  const pictures = referenceLimit(model, 'image', count.video > 0)
  if (count.image > pictures) {
    if (pictures === 0) return `${model.title} does not take reference pictures.`
    return pictures < model.supports.references
      ? `${model.title} takes up to ${pictures} pictures beside a video clip.`
      : `${model.title} takes up to ${pictures} reference pictures.`
  }
  for (const [kind, noun] of [
    ['video', 'video clips'],
    ['audio', 'sound clips'],
  ] as const) {
    const max = referenceLimit(model, kind)
    if (count[kind] > max) return max === 0 ? `${model.title} does not take ${noun}.` : `${model.title} takes up to ${max} ${max === 1 ? noun.slice(0, -1) : noun}.`
    if (seconds[kind] > CLIP_MAX_SECONDS + 0.5) {
      return `The ${noun} add up to ${Math.round(seconds[kind])} s. ${model.title} uses up to ${CLIP_MAX_SECONDS} s of them, so remove one.`
    }
  }
  return null
}

/** The video an edit or extension works on, with its measured facts, which price the job (ENG-832). */
export function sourceClip(inputs: readonly StudioInput[], assets: ReadonlyMap<string, InputAsset>): SourceClip | null {
  const input = inputs.find((i) => isSourceRole(i.role))
  const asset = input ? assets.get(input.assetId) : undefined
  if (!input || !isSourceRole(input.role) || !asset || asset.durationSeconds === null) return null
  return { task: input.role, seconds: asset.durationSeconds, width: asset.width ?? null, height: asset.height ?? null }
}

/** What a stored or requested job's price needs to know about its clips (ENG-831, ENG-832, ENG-833). */
export function jobMedia(inputs: readonly StudioInput[], assets: ReadonlyMap<string, InputAsset>): StudioMedia {
  const referencesOf = (kind: string) => inputs.filter((i) => i.role === 'reference' && assets.get(i.assetId)?.kind === kind).length
  return {
    referencePictures: referencesOf('image'),
    referenceVideos: referencesOf('video'),
    referenceVideoSeconds: referenceVideoSeconds(inputs, assets),
    source: sourceClip(inputs, assets),
  }
}

/** Measured seconds of reference video, which Seedance bills as input (ENG-831). */
export function referenceVideoSeconds(inputs: readonly StudioInput[], assets: ReadonlyMap<string, InputAsset>): number {
  return referenceVideoSecondsOf(
    inputs.flatMap((i) => {
      const asset = assets.get(i.assetId)
      return asset ? [{ role: i.role, ...asset }] : []
    }),
  )
}

/**
 * Generate's guard for pasted links (ENG-829): every link in the prompt must already be a reference
 * picture (the composer reads links before sending), and the link's text becomes a pointer to that
 * picture, because a model cannot open a web address. A link that was never read refuses the job:
 * Studio never generates from the words alone.
 */
export function pointLinksAtPictures(
  prompt: string,
  model: StudioModel,
  inputs: readonly StudioInput[],
  linkByAsset: ReadonlyMap<string, { url: string; title: string | null }>,
  /** Each attached asset's kind: a link is always a picture, numbered among the pictures only. */
  kindOf: (assetId: string) => StudioAssetKind = () => 'image',
): { prompt: string; error: null } | { prompt: null; error: string } {
  const links = extractLinks(prompt)
  if (links.length === 0) return { prompt, error: null }
  const refs = inputs.filter((i) => i.role === 'reference' && kindOf(i.assetId) === 'image')
  const pointers: { url: string; bare: string; named: string }[] = []
  for (const url of links) {
    const refIndex = refs.findIndex((i) => linkByAsset.get(i.assetId)?.url === url)
    if (refIndex < 0) {
      return { prompt: null, error: `Studio hasn't read the ${linkSite(url)} link yet. Press Enhance or Generate in Studio so it can fetch the item's picture first.` }
    }
    const title = plainTitle(linkByAsset.get(refs[refIndex].assetId)?.title ?? null)
    const bare =
      model.guide === 'grok' ? `<IMAGE_${refIndex}>` : model.guide === 'seedance' ? `@Image ${refIndex + 1}` : `the item in reference picture ${refIndex + 1}`
    pointers.push({ url, bare, named: title ? `${bare} (${title})` : bare })
  }
  const withNames = swapLinks(prompt, pointers, 'named')
  if (withNames.length <= model.promptMaxChars) return { prompt: withNames, error: null }
  const bare = swapLinks(prompt, pointers, 'bare')
  if (bare.length <= model.promptMaxChars) return { prompt: bare, error: null }
  return { prompt: null, error: `Once its links point at their pictures, the prompt is ${bare.length - model.promptMaxChars} characters over ${model.title}'s limit. Shorten it a little.` }
}

/** The name a Grok reference picture goes by on its chip and in the prompt people read: "Picture 1". */
export function grokPictureName(refIndex: number): string {
  return `Picture ${refIndex + 1}`
}

/**
 * Grok binds each reference picture by its tag, <IMAGE_0> for the first (xAI's multi-picture
 * editing), so the tag is what Higgsfield must receive. People never see it: every prompt shown to
 * them (the idea box after Enhance, the result, the gallery) names the picture as its chip does.
 */
export function promptForPeople(prompt: string, model: StudioModel | null | undefined): string {
  if (model?.guide !== 'grok') return prompt
  return prompt.replace(/<IMAGE_(\d+)>/gi, (_, n: string) => grokPictureName(Number(n)))
}

/**
 * Generate turns each name back into its tag. Only a name of an attached picture counts: words
 * like "picture 3" with two pictures attached, or any with none, stay words.
 */
export function promptForModel(prompt: string, model: StudioModel, pictures: number): string {
  if (model.guide !== 'grok' || pictures === 0) return prompt
  return prompt.replace(/\bpicture (\d+)\b/gi, (name, n: string) => {
    const no = Number(n)
    return no >= 1 && no <= pictures ? `<IMAGE_${no - 1}>` : name
  })
}

/**
 * A page title or post caption as plain words for the pointer: text anyone can write, so no tags or
 * braces, no web addresses (a caption's link would reach the model, or be read as a new link on a
 * Remix), and cut by characters rather than UTF-16 units so an emoji is never split in half.
 */
function plainTitle(title: string | null): string {
  const words = (title ?? '').replace(/https?:\/\/\S+/gi, '').replace(/[<>{}[\]\\`]/g, '').replace(/\s+/g, ' ').trim()
  return Array.from(words).slice(0, 80).join('').trim()
}

/**
 * Replace each whole link with its pointer in one pass, longest link first, so a link that is the
 * start of another (`/dress` and `/dress-belt`) never rewrites inside the longer one.
 */
function swapLinks(prompt: string, pointers: readonly { url: string; bare: string; named: string }[], use: 'bare' | 'named'): string {
  const byUrl = new Map(pointers.map((p) => [p.url, p[use]]))
  const alternatives = [...byUrl.keys()].sort((a, b) => b.length - a.length).map((u) => u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const pattern = new RegExp(`(${alternatives.join('|')})(?![^\\s<>"'\`)\\].,;:!?])`, 'g')
  return prompt.replace(pattern, (url) => byUrl.get(url) ?? url)
}
