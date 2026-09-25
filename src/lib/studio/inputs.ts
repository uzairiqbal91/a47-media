/**
 * Attached pictures as a request sends them, checked against what the chosen model can take.
 * Shared by Generate and Enhance (ENG-829), so Enhance never writes around a picture the model
 * would not receive.
 */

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
