import { FigmaCanvasTemplate, DraftFigmaTemplate, Layer } from './types'

// --- Backend response types ---

export interface BackendLayer {
  node_id: string
  name: string
  type: 'text' | 'image' | 'decorative'
  position: {
    x: number
    y: number
  }
  dimensions: {
    width: number
    height: number
  }
  input_required?: boolean
  input_name?: string
  font?: {
    family: string
    weight: number
    size: number
    line_height?: number
    local_path?: string
  }
  color?: string
  text_align?: string
  word_count_guideline?: {
    min?: number
    max?: number
    max_characters?: number
  }
  asset_url?: string
  rotation?: number
  visible?: boolean
  locked?: boolean
  letter_spacing?: number
  fill_color?: string
  border_radius?: number
}

export interface BackendInputField {
  name: string
  type: string
  label: string
  placeholder?: string
  required: boolean
  limits?: {
    min?: number
    max?: number
    max_characters?: number
  }
}

export interface BackendTemplate {
  template_id: string
  name: string
  template_data: {
    name: string
    has_base_image: boolean
    frame: {
      node_id: string
      width: number
      height: number
      background?: {
        type: string
        color?: string
        stops?: { position: number; color: string }[]
      }
    }
    layers: Record<string, BackendLayer>
    layer_order: string[]
    inputs_required: Record<string, { type: string; layer: string; required: boolean }>
    preview_url?: string
    _template_id?: string
  }
  input_fields: BackendInputField[]
  word_limits: Record<string, {
    min?: number
    max?: number
    max_characters?: number
  }>
}

export interface BackendTemplateListItem {
  template_id: string
  name: string
  input_fields: BackendInputField[]
  word_limits: Record<string, {
    min?: number
    max?: number
    max_characters?: number
  }>
}

export interface ConvertResponse {
  templates_created: number
  templates: BackendTemplateListItem[]
  warnings: string[]
  _fillColorMap?: Record<string, string>
  _borderRadiusMap?: Record<string, number>
}

export interface RenderResponse {
  image_url: string
}

// --- Error handling ---

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

async function handleResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `Request failed with status ${response.status}`
    try {
      const body = await response.json()
      message = body.detail || body.message || body.error || message
    } catch {}
    throw new ApiError(response.status, message)
  }
  return response.json()
}

// --- Type mapping ---

export function mapBackendToTemplate(backend: BackendTemplate): FigmaCanvasTemplate {
  const layers: Layer[] = []
  const layerOrder = backend.template_data.layer_order || Object.keys(backend.template_data.layers)

  const inputFieldNames = new Set(backend.input_fields.map(f => f.name))

  // Cache-bust asset URLs so browser doesn't serve stale images from a previous template import
  const cacheBuster = `v=${Date.now()}`

  for (const layerKey of layerOrder) {
    const bl = backend.template_data.layers[layerKey]
    if (!bl) continue

    const isInput = bl.input_required ||
      inputFieldNames.has(bl.input_name || layerKey) ||
      (backend.template_data.inputs_required?.[layerKey]?.required ?? false)

    const layerGuideline = bl.word_count_guideline
    const topLevelLimits = backend.word_limits?.[layerKey] || backend.word_limits?.[bl.input_name || '']

    // Append cache-buster to asset URLs to prevent browser from showing old images
    const assetUrl = bl.asset_url
      ? `${bl.asset_url}${bl.asset_url.includes('?') ? '&' : '?'}${cacheBuster}`
      : undefined

    const layer: Layer = {
      id: layerKey,
      name: bl.name || layerKey,
      type: bl.type,
      x: bl.position.x,
      y: bl.position.y,
      width: bl.dimensions.width,
      height: bl.dimensions.height,
      opacity: 1,
      requiresInput: !!isInput,
      inputName: bl.input_name || (isInput ? layerKey : undefined),
      assetUrl,
      rotation: bl.rotation,
      textContent: bl.type === 'text' ? (bl.name || layerKey) : undefined,
      visible: bl.visible !== false,
      locked: bl.locked === true,
      fillColor: bl.fill_color,
      borderRadius: bl.border_radius,
    }

    if (bl.type === 'text') {
      layer.fontFamily = bl.font?.family
      layer.fontWeight = bl.font?.weight
      layer.fontSize = bl.font?.size
      layer.textColor = bl.color
      layer.textAlign = bl.text_align as Layer['textAlign'] || undefined
      layer.lineHeight = bl.font?.line_height
      layer.letterSpacing = bl.letter_spacing
      console.log('[mapBackendToTemplate] Text layer:', layer.name, 'color:', bl.color, '→ textColor:', layer.textColor)
      const limits = layerGuideline || topLevelLimits
      if (limits) {
        layer.minWords = limits.min
        layer.maxWords = limits.max
        layer.maxCharacters = limits.max_characters
      }
    }

    layers.push(layer)
  }

  const previewUrl = backend.template_data.preview_url
    ? `${backend.template_data.preview_url}${backend.template_data.preview_url.includes('?') ? '&' : '?'}${cacheBuster}`
    : undefined

  return {
    id: backend.template_id,
    name: backend.name,
    width: backend.template_data.frame.width,
    height: backend.template_data.frame.height,
    previewUrl,
    background: backend.template_data.frame.background,
    layers,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    userId: '',
  }
}

export function mapListItemToTemplate(item: BackendTemplateListItem): FigmaCanvasTemplate {
  const layers: Layer[] = item.input_fields.map((field) => {
    const wordLimits = item.word_limits?.[field.name]
    return {
      id: field.name,
      name: field.label || field.name,
      type: (field.type === 'image' ? 'image' : 'text') as Layer['type'],
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      opacity: 1,
      requiresInput: true,
      minWords: wordLimits?.min,
      maxWords: wordLimits?.max,
      maxCharacters: wordLimits?.max_characters,
    }
  })

  return {
    id: item.template_id,
    name: item.name,
    width: 0,
    height: 0,
    layers,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    userId: '',
  }
}

// --- Reverse mapping (frontend → backend) ---

export function mapTemplateToBackend(template: FigmaCanvasTemplate): Partial<BackendTemplate> {
  const layers: Record<string, BackendLayer> = {}
  const layerOrder: string[] = []
  const inputsRequired: Record<string, { type: string; layer: string; required: boolean }> = {}
  const inputFields: BackendInputField[] = []
  const wordLimits: Record<string, { min?: number; max?: number; max_characters?: number }> = {}

  for (const layer of template.layers) {
    layerOrder.push(layer.id)

    const backendLayer: BackendLayer = {
      node_id: layer.id,
      name: layer.type === 'text' && layer.textContent ? layer.textContent : layer.name,
      type: layer.type,
      position: { x: layer.x, y: layer.y },
      dimensions: { width: layer.width, height: layer.height },
      input_required: layer.requiresInput,
      input_name: layer.inputName || (layer.requiresInput ? layer.id : undefined),
      asset_url: layer.assetUrl?.replace(/[?&]v=\d+$/, ''),
      rotation: layer.rotation,
      visible: layer.visible !== false ? undefined : false,
      locked: layer.locked === true ? true : undefined,
      fill_color: layer.fillColor,
      border_radius: layer.borderRadius,
    }

    if (layer.type === 'text') {
      if (layer.fontFamily || layer.fontWeight || layer.fontSize) {
        backendLayer.font = {
          family: layer.fontFamily || 'Inter',
          weight: layer.fontWeight || 400,
          size: layer.fontSize || 16,
          line_height: layer.lineHeight,
        }
      }
      if (layer.textColor) {
        backendLayer.color = layer.textColor
      }
      if (layer.textAlign) {
        backendLayer.text_align = layer.textAlign
      }
      if (layer.letterSpacing) {
        backendLayer.letter_spacing = layer.letterSpacing
      }
      if (layer.minWords || layer.maxWords || layer.maxCharacters) {
        backendLayer.word_count_guideline = {
          min: layer.minWords,
          max: layer.maxWords,
          max_characters: layer.maxCharacters,
        }
        wordLimits[layer.inputName || layer.id] = {
          min: layer.minWords,
          max: layer.maxWords,
          max_characters: layer.maxCharacters,
        }
      }
    }

    layers[layer.id] = backendLayer

    if (layer.requiresInput) {
      const inputKey = layer.inputName || layer.id
      inputsRequired[layer.id] = {
        type: layer.type,
        layer: layer.id,
        required: true,
      }
      inputFields.push({
        name: inputKey,
        type: layer.type === 'image' ? 'image_url' : 'text',
        label: layer.name,
        required: true,
        limits: layer.minWords || layer.maxWords || layer.maxCharacters
          ? { min: layer.minWords, max: layer.maxWords, max_characters: layer.maxCharacters }
          : undefined,
      })
    }
  }

  return {
    name: template.name,
    template_data: {
      name: template.name,
      has_base_image: template.layers.some(l => !!l.assetUrl),
      frame: {
        node_id: 'frame',
        width: template.width,
        height: template.height,
        background: template.background as { type: string; color: string } | undefined,
      },
      layers,
      layer_order: layerOrder,
      inputs_required: inputsRequired,
      preview_url: template.previewUrl,
    },
    input_fields: inputFields,
    word_limits: wordLimits,
  }
}

// --- API functions (all calls go through A47 proxy routes) ---

export async function convertTemplate(json: Record<string, unknown>): Promise<ConvertResponse> {
  const response = await fetch('/api/figma/convert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(json),
  })
  return handleResponse<ConvertResponse>(response)
}

export async function convertSvgTemplate(
  template: DraftFigmaTemplate,
  images: { layerId: string; dataUri: string }[],
): Promise<ConvertResponse> {
  const response = await fetch('/api/figma/convert-svg', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ template, images }),
  })
  return handleResponse<ConvertResponse>(response)
}

export async function getTemplates(): Promise<BackendTemplateListItem[]> {
  const response = await fetch('/api/figma/templates')
  const data = await handleResponse<{ templates: BackendTemplateListItem[] }>(response)
  return data.templates
}

export async function getTemplate(id: string): Promise<FigmaCanvasTemplate> {
  const response = await fetch(`/api/figma/templates/${encodeURIComponent(id)}`)
  const data = await handleResponse<BackendTemplate>(response)
  return mapBackendToTemplate(data)
}

export async function updateTemplate(
  id: string,
  data: Partial<BackendTemplate>,
): Promise<BackendTemplate> {
  const response = await fetch(`/api/figma/templates/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  return handleResponse<BackendTemplate>(response)
}

export async function deleteTemplate(id: string): Promise<void> {
  const response = await fetch(`/api/figma/templates/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  if (!response.ok) {
    throw new ApiError(response.status, `Failed to delete template ${id}`)
  }
}

export async function renderTemplate(
  templateId: string,
  inputs: Record<string, string>,
): Promise<RenderResponse> {
  const response = await fetch('/api/figma/render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ template_id: templateId, inputs }),
  })
  return handleResponse<RenderResponse>(response)
}
