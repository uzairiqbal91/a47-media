import { FigmaCanvasTemplate, Layer, LayerType, FormatOverrides } from './types'

const STORAGE_PREFIX = 'figma_template_'
const MIGRATION_KEY = 'figma_storage_v2'

const CURRENT_VERSION = 4 // Bumped to clear stale overrides with wrong textContent

export interface TemplateOverrides {
  version?: number
  name?: string
  layers: Layer[]
  formatOverrides?: FormatOverrides
}

interface AutomationEntry {
  id: string
  n: string  // inputName
  t: LayerType  // type
}

// --- One-time migration: clear all pre-v2 overrides ---

function runMigrationIfNeeded(): void {
  if (typeof window === 'undefined') return
  if (localStorage.getItem(MIGRATION_KEY)) return

  const keysToRemove: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key?.startsWith(STORAGE_PREFIX)) {
      keysToRemove.push(key)
    }
  }
  keysToRemove.forEach(k => localStorage.removeItem(k))
  localStorage.setItem(MIGRATION_KEY, '1')
}

// --- localStorage ---

export function saveTemplateOverrides(templateId: string, overrides: TemplateOverrides): void {
  runMigrationIfNeeded()
  const stamped = { ...overrides, version: CURRENT_VERSION }
  localStorage.setItem(`${STORAGE_PREFIX}${templateId}`, JSON.stringify(stamped))
}

export function loadTemplateOverrides(templateId: string): TemplateOverrides | null {
  runMigrationIfNeeded()
  const raw = localStorage.getItem(`${STORAGE_PREFIX}${templateId}`)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as TemplateOverrides
    if (!parsed.version || parsed.version < CURRENT_VERSION) {
      localStorage.removeItem(`${STORAGE_PREFIX}${templateId}`)
      return null
    }
    return parsed
  } catch {
    localStorage.removeItem(`${STORAGE_PREFIX}${templateId}`)
    return null
  }
}

export function clearTemplateOverrides(templateId: string): void {
  localStorage.removeItem(`${STORAGE_PREFIX}${templateId}`)
}

export function mergeTemplateWithOverrides(
  template: FigmaCanvasTemplate,
  overrides: TemplateOverrides,
): FigmaCanvasTemplate {
  const backendIds = new Set(template.layers.map(l => l.id))
  const overrideIds = new Set(overrides.layers.map(l => l.id))
  const structureChanged =
    backendIds.size !== overrideIds.size ||
    Array.from(backendIds).some(id => !overrideIds.has(id))

  if (structureChanged) {
    clearTemplateOverrides(template.id)
    return template
  }

  // Merge layers: use overrides but preserve backend-only properties (like textColor)
  const backendLayerMap = new Map(template.layers.map(l => [l.id, l]))
  const mergedLayers = overrides.layers.map(overrideLayer => {
    const backendLayer = backendLayerMap.get(overrideLayer.id)
    if (backendLayer) {
      // Backend layer is base, override layer properties take precedence
      return { ...backendLayer, ...overrideLayer }
    }
    return overrideLayer
  })

  return {
    ...template,
    name: overrides.name || template.name,
    layers: mergedLayers,
    formatOverrides: overrides.formatOverrides || template.formatOverrides,
  }
}

// --- Flatten metadata (fill colors & border radii from nested frames) ---

const FLATTEN_PREFIX = 'figma_flatten_'

export interface FlattenMetadata {
  fillColorMap?: Record<string, string>
  borderRadiusMap?: Record<string, number>
}

export function saveFlattenMetadata(templateId: string, metadata: FlattenMetadata): void {
  localStorage.setItem(`${FLATTEN_PREFIX}${templateId}`, JSON.stringify(metadata))
}

export function loadFlattenMetadata(templateId: string): FlattenMetadata | null {
  const raw = localStorage.getItem(`${FLATTEN_PREFIX}${templateId}`)
  if (!raw) return null
  try {
    return JSON.parse(raw) as FlattenMetadata
  } catch {
    localStorage.removeItem(`${FLATTEN_PREFIX}${templateId}`)
    return null
  }
}

export function clearFlattenMetadata(templateId: string): void {
  localStorage.removeItem(`${FLATTEN_PREFIX}${templateId}`)
}

/**
 * Apply fill colors and border radii from flatten metadata to template layers.
 * Matches by Figma node ID — tries exact match, then colon→underscore normalization.
 */
export function applyFlattenMetadata(
  template: FigmaCanvasTemplate,
  metadata: FlattenMetadata,
): FigmaCanvasTemplate {
  const { fillColorMap, borderRadiusMap } = metadata
  if (!fillColorMap && !borderRadiusMap) return template

  const layerIdSet = new Set(template.layers.map(l => l.id))

  // Build ID lookup: figmaId → actual layer id in template
  const resolveId = (figmaId: string): string | null => {
    if (layerIdSet.has(figmaId)) return figmaId
    const normalized = figmaId.replace(/:/g, '_')
    if (layerIdSet.has(normalized)) return normalized
    return null
  }

  const layers = template.layers.map(layer => {
    let updated = layer
    if (fillColorMap) {
      for (const [figmaId, color] of Object.entries(fillColorMap)) {
        const resolvedId = resolveId(figmaId)
        if (resolvedId === layer.id && !layer.fillColor) {
          updated = { ...updated, fillColor: color }
        }
      }
    }
    if (borderRadiusMap) {
      for (const [figmaId, radius] of Object.entries(borderRadiusMap)) {
        const resolvedId = resolveId(figmaId)
        if (resolvedId === layer.id && !layer.borderRadius) {
          updated = { ...updated, borderRadius: radius }
        }
      }
    }
    return updated
  })

  return { ...template, layers }
}

// --- URL config encoding (for shareable links) ---

export function encodeAutomationConfig(layers: Layer[]): string {
  const automated: AutomationEntry[] = layers
    .filter(l => l.requiresInput)
    .map(l => ({ id: l.id, n: l.inputName || l.id, t: l.type }))

  return btoa(JSON.stringify(automated))
}

export function decodeAutomationConfig(encoded: string): AutomationEntry[] | null {
  try {
    return JSON.parse(atob(encoded)) as AutomationEntry[]
  } catch {
    return null
  }
}

export function applyAutomationConfig(
  template: FigmaCanvasTemplate,
  config: AutomationEntry[],
): FigmaCanvasTemplate {
  const configMap = new Map(config.map(c => [c.id, c]))

  return {
    ...template,
    layers: template.layers.map(layer => {
      const entry = configMap.get(layer.id)
      if (entry) {
        return { ...layer, requiresInput: true, inputName: entry.n }
      }
      return { ...layer, requiresInput: false, inputName: undefined }
    }),
  }
}
