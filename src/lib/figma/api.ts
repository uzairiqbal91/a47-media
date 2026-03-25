import { FigmaCanvasTemplate, Layer, LayerType, DbFigmaTemplate, DbFigmaTemplateLayer, mapDbToTemplate } from './types'

// --- API response types ---

export interface TemplateListItem {
  id: string
  name: string
  template_slug: string
  width: number
  height: number
  preview_url: string | null
  input_field_count: number
  created_at: string
  updated_at: string
}

export interface ConvertResponse {
  templates_created: number
  templates: { id: string; name: string; layerCount: number; inputFieldCount: number }[]
  warnings: string[]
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
    } catch {
      // Response body wasn't JSON (e.g. Vercel infrastructure error page)
      if (response.status === 413) {
        message = 'File is too large to upload. Try exporting fewer frames from Figma, or reduce the number/size of embedded images in your design.'
      }
    }
    throw new ApiError(response.status, message)
  }
  return response.json()
}

// --- API functions ---

export async function convertTemplate(json: Record<string, unknown>): Promise<ConvertResponse> {
  const response = await fetch('/api/figma/convert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(json),
  })
  return handleResponse<ConvertResponse>(response)
}

export async function getTemplates(): Promise<TemplateListItem[]> {
  const response = await fetch('/api/figma/templates')
  const data = await handleResponse<{ templates: TemplateListItem[] }>(response)
  return data.templates
}

export async function getTemplate(id: string): Promise<FigmaCanvasTemplate> {
  const response = await fetch(`/api/figma/templates/${encodeURIComponent(id)}`)
  const data = await handleResponse<{
    template: DbFigmaTemplate
    layers: DbFigmaTemplateLayer[]
  }>(response)
  return mapDbToTemplate(data.template, data.layers)
}

export async function updateTemplate(
  id: string,
  updates: {
    name?: string
    width?: number
    height?: number
    layers?: Partial<DbFigmaTemplateLayer>[]
  },
): Promise<void> {
  const response = await fetch(`/api/figma/templates/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  })
  await handleResponse<{ success: boolean }>(response)
}

export async function deleteTemplate(id: string): Promise<void> {
  const response = await fetch(`/api/figma/templates/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  if (!response.ok) {
    throw new ApiError(response.status, `Failed to delete template ${id}`)
  }
}

/** Upload a client-rendered PNG to Supabase storage */
export async function uploadRenderedImage(
  templateId: string,
  dataUrl: string,
): Promise<string> {
  const response = await fetch('/api/figma/render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ template_id: templateId, image_data_url: dataUrl }),
  })
  const data = await handleResponse<{ image_url: string }>(response)
  return data.image_url
}

// --- Helper: Convert frontend Layer[] to DB layer update format ---

export function layersToDbFormat(layers: Layer[]): Partial<DbFigmaTemplateLayer>[] {
  return layers.map((layer, index) => ({
    layer_key: layer.id,
    layer_order: index,
    name: layer.name,
    layer_type: layer.type,
    x: layer.x,
    y: layer.y,
    width: layer.width,
    height: layer.height,
    opacity: layer.opacity,
    rotation: layer.rotation || 0,
    visible: layer.visible !== false,
    requires_input: layer.requiresInput,
    input_name: layer.inputName || null,
    fill_color: layer.fillColor || null,
    border_radius: layer.borderRadius || null,
    gradient_stops: layer.gradientStops || null,
    font_family: layer.fontFamily || null,
    font_weight: layer.fontWeight || null,
    font_size: layer.fontSize || null,
    text_color: layer.textColor || null,
    text_align: layer.textAlign || null,
    line_height: layer.lineHeight || null,
    letter_spacing: layer.letterSpacing || null,
    text_content: layer.textContent || null,
    min_words: layer.minWords || null,
    max_words: layer.maxWords || null,
    max_characters: layer.maxCharacters || null,
  }))
}
