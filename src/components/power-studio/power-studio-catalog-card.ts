/**
 * What the add list's hover card shows (ENG-1147): families, and the setting chips for one model.
 * Resolution and Length come from the model registry, so the card always matches the block.
 */

import { AI_VIDEO_MODELS, type ModelId } from '@/lib/ai/ai-video-models'
import { defaultOptionsForModel, type CatalogCategory, type CatalogEntry } from './power-studio-catalog'
import { CATALOG_FAMILIES, type CatalogChipSet, type CatalogFamily } from './power-studio-catalog-copy'
import { SEEDANCE_25_CANVAS_RESOLUTIONS } from './power-studio-run-video'

export type CatalogGroup = { family: CatalogFamily | null; entries: CatalogEntry[] }

/**
 * The add list in family order. A family with one model, or a model in no family, is a plain tile.
 * Models missing from `CATALOG_FAMILIES` still show, last, so a new model is never hidden.
 */
export function catalogGroups(category: CatalogCategory, entries: CatalogEntry[]): CatalogGroup[] {
  const byId = new Map(entries.map(entry => [entry.id, entry]))
  const placed = new Set<string>()
  const groups: CatalogGroup[] = []
  for (const family of CATALOG_FAMILIES) {
    if (family.category !== category) continue
    const members = family.members.flatMap(id => {
      const entry = byId.get(id)
      return entry ? [entry] : []
    })
    if (members.length === 0) continue
    members.forEach(entry => placed.add(entry.id))
    groups.push({ family: members.length > 1 ? family : null, entries: members })
  }
  for (const entry of entries) {
    if (!placed.has(entry.id)) groups.push({ family: null, entries: [entry] })
  }
  return groups
}

function resolutionLabel(modelId: string, value: string): string {
  if (modelId === 'seedance-2-5') {
    return SEEDANCE_25_CANVAS_RESOLUTIONS.find(item => item.value === value)?.label ?? value
  }
  return value.replace(/P$/, 'p').replace(/k$/, 'K')
}

/** Settings a person can pick on this block, as chips. `start` is what a new block starts on. */
export function cardChipSets(entry: CatalogEntry): CatalogChipSet[] {
  const sets: CatalogChipSet[] = []
  const modelId = entry.modelId
  if (entry.boxKind === 'videoGen' && modelId && modelId in AI_VIDEO_MODELS) {
    const options = AI_VIDEO_MODELS[modelId as ModelId].options as Record<
      string,
      { choices?: readonly string[]; min?: number; max?: number }
    >
    const start = defaultOptionsForModel(modelId)
    const resolution = options.resolution?.choices
    if (resolution && resolution.length > 1) {
      sets.push({
        label: 'Resolution',
        chips: resolution.map(value => resolutionLabel(modelId, value)),
        start: typeof start.resolution === 'string' ? resolutionLabel(modelId, start.resolution) : undefined,
      })
    }
    const duration = options.duration
    if (
      !entry.card?.lengthFollowsClip &&
      duration &&
      typeof duration.min === 'number' &&
      typeof duration.max === 'number' &&
      duration.min !== duration.max
    ) {
      sets.push({ label: 'Length', chips: [`${duration.min}–${duration.max} s`] })
    }
  }
  return [...sets, ...(entry.card?.settings ?? [])]
}
