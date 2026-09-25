/**
 * Attached pictures as a request sends them, checked against what the chosen model can take.
 * Shared by Generate and Enhance (ENG-829), so Enhance never writes around a picture the model
 * would not receive.
 */

import { extractLinks, linkSite } from './links'
import { catalogueModel, findFeaturedModel, type StudioModel } from './models'
import type { StudioInput, StudioKind } from './types'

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
    const role = o.role === 'start' || o.role === 'end' || o.role === 'reference' ? o.role : null
    if (!role) return { inputs: [], error: 'Attached pictures are malformed.' }
    inputs.push({ assetId: o.assetId, role })
  }
  const starts = inputs.filter((i) => i.role === 'start').length
  const ends = inputs.filter((i) => i.role === 'end').length
  const refs = inputs.filter((i) => i.role === 'reference').length
  if (starts > 1 || ends > 1) return { inputs: [], error: 'Only one start and one end picture.' }
  if (starts > 0 && !model.supports.startFrame) return { inputs: [], error: `${model.title} does not take a start picture.` }
  if (ends > 0 && !model.supports.endFrame) return { inputs: [], error: `${model.title} does not take an end picture.` }
  if (ends > 0 && starts === 0) return { inputs: [], error: 'An end picture needs a start picture.' }
  if (refs > model.supports.references) {
    return { inputs: [], error: model.supports.references === 0 ? `${model.title} does not take reference pictures.` : `${model.title} takes up to ${model.supports.references} reference pictures.` }
  }
  if (model.id === 'kling-3.0' && refs > 0 && starts > 0) {
    return { inputs: [], error: 'Kling takes either a start picture or reference pictures, not both.' }
  }
  return { inputs, error: null }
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
): { prompt: string; error: null } | { prompt: null; error: string } {
  const links = extractLinks(prompt)
  if (links.length === 0) return { prompt, error: null }
  const refs = inputs.filter((i) => i.role === 'reference')
  const pointers: { url: string; bare: string; named: string }[] = []
  for (const url of links) {
    const refIndex = refs.findIndex((i) => linkByAsset.get(i.assetId)?.url === url)
    if (refIndex < 0) {
      return { prompt: null, error: `Studio hasn't read the ${linkSite(url)} link yet. Press Enhance or Generate in Studio so it can fetch the item's picture first.` }
    }
    const title = plainTitle(linkByAsset.get(refs[refIndex].assetId)?.title ?? null)
    const bare = model.guide === 'grok' ? `<IMAGE_${refIndex}>` : `the item in reference picture ${refIndex + 1}`
    pointers.push({ url, bare, named: title ? `${bare} (${title})` : bare })
  }
  const withNames = swapLinks(prompt, pointers, 'named')
  if (withNames.length <= model.promptMaxChars) return { prompt: withNames, error: null }
  const bare = swapLinks(prompt, pointers, 'bare')
  if (bare.length <= model.promptMaxChars) return { prompt: bare, error: null }
  return { prompt: null, error: `Once its links point at their pictures, the prompt is ${bare.length - model.promptMaxChars} characters over ${model.title}'s limit. Shorten it a little.` }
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
