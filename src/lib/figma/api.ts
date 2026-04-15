import { FigmaCanvasTemplate, Layer, LayerType, DbFigmaTemplate, DbFigmaTemplateLayer, mapDbToTemplate, STAGED_PREFIX } from './types'
import { createClient } from '@/lib/supabase/client'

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
  /** Only populated for templates without a rendered preview_url. */
  background_color?: string | null
  /** Only populated for templates without a rendered preview_url. */
  layers?: DbFigmaTemplateLayer[]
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

// --- Client-side image extraction ---

/** Minimum base64 string length to extract (~1KB). Smaller strings are left inline. */
const MIN_EXTRACT_LENGTH = 1000

interface ExtractedBlob {
  path: string
  base64: string
}

/**
 * Walk the plugin JSON tree, extract large base64 strings (exportedImage, layerPreview,
 * imageData in fills, framePreview), upload them to Supabase storage staging area,
 * and replace inline data with storage URLs. This keeps the API payload small enough
 * for Vercel's body size limit.
 */
async function extractAndUploadImages(json: Record<string, unknown>): Promise<Record<string, unknown>> {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new ApiError(401, 'Not authenticated')

  const userId = user.id

  // Deep clone to avoid mutating the original
  const clone = JSON.parse(JSON.stringify(json))

  const blobs: ExtractedBlob[] = []
  const stagingId = `staging-${Date.now()}`

  // Recursively find and collect base64 strings
  function walk(obj: any) {
    if (!obj || typeof obj !== 'object') return

    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) walk(obj[i])
      return
    }

    // Extract known base64 fields
    for (const key of ['exportedImage', 'layerPreview', 'framePreview']) {
      if (typeof obj[key] === 'string' && obj[key].length > MIN_EXTRACT_LENGTH) {
        const blobPath = `${userId}/${stagingId}/${blobs.length}.png`
        blobs.push({ path: blobPath, base64: obj[key] })
        obj[key] = `${STAGED_PREFIX}${blobPath}`
      }
    }

    // Extract imageData inside fills array
    if (Array.isArray(obj.fills)) {
      for (const fill of obj.fills) {
        if (fill && typeof fill.imageData === 'string' && fill.imageData.length > MIN_EXTRACT_LENGTH) {
          const blobPath = `${userId}/${stagingId}/${blobs.length}.png`
          blobs.push({ path: blobPath, base64: fill.imageData })
          fill.imageData = `${STAGED_PREFIX}${blobPath}`
        }
      }
    }

    // Recurse into children
    for (const key of Object.keys(obj)) {
      if (typeof obj[key] === 'object' && obj[key] !== null) {
        walk(obj[key])
      }
    }
  }

  walk(clone)

  // Upload blobs in parallel (batches of 5 to avoid overwhelming the browser)
  if (blobs.length > 0) {
    const BATCH_SIZE = 5
    const failures: string[] = []

    for (let i = 0; i < blobs.length; i += BATCH_SIZE) {
      const batch = blobs.slice(i, i + BATCH_SIZE)
      await Promise.all(
        batch.map(async (blob) => {
          try {
            let b64 = blob.base64
            if (b64.includes(',')) b64 = b64.split(',')[1]
            const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0))

            const { error } = await supabase.storage
              .from('figma_templates')
              .upload(blob.path, bytes, { contentType: 'image/png', upsert: true })

            if (error) {
              failures.push(blob.path)
            }
          } catch {
            failures.push(blob.path)
          }
        })
      )
    }

    if (failures.length > 0) {
      throw new ApiError(
        500,
        `Failed to upload ${failures.length} image(s) to storage. Please try again.`,
      )
    }
  }

  return clone
}


// --- API functions ---

export async function convertTemplate(json: Record<string, unknown>): Promise<ConvertResponse> {
  // Check if the raw JSON is likely too large for Vercel (>4MB)
  const rawBody = JSON.stringify(json)

  let body: string
  if (rawBody.length > 4 * 1024 * 1024) {
    // Extract large base64 images → upload to Supabase storage → replace with URLs
    const payload = await extractAndUploadImages(json)
    body = JSON.stringify(payload)
  } else {
    body = rawBody
  }

  const response = await fetch('/api/figma/convert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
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
