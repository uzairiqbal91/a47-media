/**
 * ENG-1250 — the Topaz upscale models the Topaz block offers. Every one goes through the same
 * `POST /video/` request; only the filter's `model` and its own settings change.
 *
 * Ids, settings and that Topaz keeps them on the request were checked with free create-only
 * requests on 14 Oct 2026 (a create reserves nothing). Topaz ignores unknown settings silently, so
 * only the settings below are ever sent.
 */

export type TopazFamily = 'proteus' | 'starlight' | 'astra'

export interface TopazModel {
  id: string
  family: TopazFamily
  label: string
  hint: string
  /** Settings this model takes, beyond the output size. */
  settings: Array<'sharpness' | 'creativity' | 'prompt'>
}

export const TOPAZ_FAMILY_LABEL: Record<TopazFamily, string> = {
  proteus: 'Proteus',
  starlight: 'Starlight',
  astra: 'Astra',
}

export const TOPAZ_FAMILY_HINT: Record<TopazFamily, string> = {
  proteus: 'Sharpens what is there. Fast and cheap.',
  starlight: 'Rebuilds detail with AI. Best on soft or low-res clips.',
  astra: 'Adds new detail. You choose how creative it gets.',
}

export const DEFAULT_TOPAZ_MODEL_ID = 'prob-4'

export const TOPAZ_MODELS: TopazModel[] = [
  { id: 'prob-4', family: 'proteus', label: 'Proteus', hint: 'All-round, stays natural', settings: [] },
  { id: 'rhea-1', family: 'proteus', label: 'Rhea', hint: 'Extra fine detail', settings: [] },
  { id: 'thd-3', family: 'proteus', label: 'Theia Detail', hint: 'Crisper texture', settings: [] },
  { id: 'thf-4', family: 'proteus', label: 'Theia Fidelity', hint: 'Closest to the source', settings: [] },
  { id: 'ahq-12', family: 'proteus', label: 'Artemis', hint: 'Clean, high-quality sources', settings: [] },
  { id: 'ghq-5', family: 'proteus', label: 'Gaia', hint: 'Sharp, high-quality sources', settings: [] },
  { id: 'gcg-5', family: 'proteus', label: 'Gaia CG', hint: 'Animation and CGI', settings: [] },
  { id: 'iris-3', family: 'proteus', label: 'Iris', hint: 'Faces', settings: [] },
  { id: 'slp-2.6', family: 'starlight', label: 'Starlight Precise 2.6', hint: 'Most faithful Starlight', settings: ['sharpness'] },
  { id: 'slhq-1', family: 'starlight', label: 'Starlight HQ', hint: 'Highest quality', settings: [] },
  { id: 'slf-3', family: 'starlight', label: 'Starlight Fast 3', hint: 'Quicker', settings: [] },
  { id: 'slf-2', family: 'starlight', label: 'Starlight Fast 2', hint: 'Cheapest Starlight', settings: [] },
  { id: 'slm-1', family: 'starlight', label: 'Starlight Mini', hint: 'Light touch', settings: [] },
  { id: 'ast-2', family: 'astra', label: 'Astra 2', hint: 'Creative upscale', settings: ['creativity', 'prompt'] },
]

/** Topaz rejects a create body over 3,000 bytes, and the signed source link takes much of that. */
export const TOPAZ_PROMPT_MAX_CHARS = 200

export type TopazSettings = { sharpness?: number; creativity?: number; prompt?: string }

export interface TopazChoice {
  modelId: string
  settings: TopazSettings
}

export function findTopazModel(id: string | null | undefined): TopazModel | undefined {
  return TOPAZ_MODELS.find(model => model.id === id)
}

export function topazModelsInFamily(family: TopazFamily): TopazModel[] {
  return TOPAZ_MODELS.filter(model => model.family === family)
}

function clamp(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined
}

/**
 * A model id plus only the settings that model takes, clamped to Topaz's ranges. Null for an id
 * not on the list. A missing id is the default model, so old callers keep Proteus.
 */
export function parseTopazChoice(modelId: unknown, settings: unknown): TopazChoice | null {
  const model = modelId == null ? findTopazModel(DEFAULT_TOPAZ_MODEL_ID) : typeof modelId === 'string' ? findTopazModel(modelId) : undefined
  if (!model) return null
  const raw = settings && typeof settings === 'object' ? (settings as Record<string, unknown>) : {}
  const out: TopazSettings = {}
  if (model.settings.includes('sharpness')) {
    const sharpness = clamp(raw.sharpness, 1, 5)
    if (sharpness != null) out.sharpness = sharpness
  }
  if (model.settings.includes('creativity')) {
    const creativity = clamp(raw.creativity, 0, 1)
    if (creativity != null) out.creativity = creativity
  }
  if (model.settings.includes('prompt') && typeof raw.prompt === 'string' && raw.prompt.trim()) {
    out.prompt = raw.prompt.trim().slice(0, TOPAZ_PROMPT_MAX_CHARS)
  }
  return { modelId: model.id, settings: out }
}

/** The filter object for `POST /video/`. Proteus models run on Topaz's automatic settings. */
export function topazFilter(choice: TopazChoice): Record<string, string | number> {
  const model = findTopazModel(choice.modelId)
  return {
    model: choice.modelId,
    ...(model?.family === 'proteus' ? { auto: 'Auto' } : {}),
    ...choice.settings,
  }
}

export function topazModelLabel(id: string | null | undefined): string {
  return findTopazModel(id)?.label ?? 'Topaz'
}
