import {
  SEEDREAM_ENDPOINT,
  SEEDREAM_PRO_MODEL,
  isAllowedImageHost,
} from '@/lib/ai/ai-image-models'

export const SEEDREAM_LAYER_SIZES = ['auto', '1K', '1.5K', '2K'] as const
export type SeedreamLayerSize = (typeof SEEDREAM_LAYER_SIZES)[number]

export type SeedreamBoundingBox = {
  absolute: [number, number, number, number]
  normalized: [number, number, number, number]
}

export type SeedreamLayerAsset = {
  url: string
  size: string
  outputFormat: 'png' | 'jpeg'
  zIndex: number
  name?: string
  description?: string
  boundingBox?: SeedreamBoundingBox
}

export type SeedreamLayerDecomposition = {
  created?: number
  model?: string
  base: SeedreamLayerAsset & { zIndex: 0 }
  layers: Array<SeedreamLayerAsset & { zIndex: number; boundingBox: SeedreamBoundingBox }>
  usage?: {
    generatedImages?: number
    inputImages?: number
    outputTokens?: number
    totalTokens?: number
  }
}

export class SeedreamLayerRequestError extends Error {
  constructor(message: string, readonly outcome: 'rejected' | 'unknown') {
    super(message)
    this.name = 'SeedreamLayerRequestError'
  }
}

type JsonRecord = Record<string, unknown>

function record(value: unknown, field: string): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Invalid Seedream layer response: ${field} must be an object`)
  }
  return value as JsonRecord
}

function integer(value: unknown, field: string): number {
  if (!Number.isInteger(value)) throw new Error(`Invalid Seedream layer response: ${field} must be an integer`)
  return value as number
}

function tuple(value: unknown, field: string, min: number, max?: number): [number, number, number, number] {
  if (!Array.isArray(value) || value.length !== 4) {
    throw new Error(`Invalid Seedream layer response: ${field} must contain four coordinates`)
  }
  const parsed = value.map((entry, index) => integer(entry, `${field}[${index}]`)) as [number, number, number, number]
  if (parsed.some(entry => entry < min || (max !== undefined && entry > max))) {
    throw new Error(`Invalid Seedream layer response: ${field} is out of range`)
  }
  if (parsed[0] >= parsed[2] || parsed[1] >= parsed[3]) {
    throw new Error(`Invalid Seedream layer response: ${field} has inverted bounds`)
  }
  return parsed
}

function optionalInteger(value: unknown, field: string): number | undefined {
  return value === undefined ? undefined : integer(value, field)
}

function parseAsset(value: unknown, index: number): SeedreamLayerAsset {
  const item = record(value, `data[${index}]`)
  if (typeof item.url !== 'string' || !isAllowedImageHost(item.url)) {
    throw new Error(`Invalid Seedream layer response: data[${index}].url is not allowlisted`)
  }
  if (typeof item.size !== 'string' || !/^\d+x\d+$/.test(item.size)) {
    throw new Error(`Invalid Seedream layer response: data[${index}].size is invalid`)
  }
  if (item.output_format !== 'png' && item.output_format !== 'jpeg') {
    throw new Error(`Invalid Seedream layer response: data[${index}].output_format is invalid`)
  }
  const zIndex = integer(item.z_index, `data[${index}].z_index`)
  let boundingBox: SeedreamBoundingBox | undefined
  if (item.bounding_box !== undefined) {
    const box = record(item.bounding_box, `data[${index}].bounding_box`)
    boundingBox = {
      absolute: tuple(box.absolute, `data[${index}].bounding_box.absolute`, 0),
      normalized: tuple(box.normalized, `data[${index}].bounding_box.normalized`, 0, 1000),
    }
  }
  return {
    url: item.url,
    size: item.size,
    outputFormat: item.output_format,
    zIndex,
    ...(typeof item.name === 'string' ? { name: item.name } : {}),
    ...(typeof item.description === 'string' ? { description: item.description } : {}),
    ...(boundingBox ? { boundingBox } : {}),
  }
}

export function parseSeedreamLayerResponse(value: unknown): SeedreamLayerDecomposition {
  const body = record(value, 'response')
  if (!Array.isArray(body.data) || body.data.length < 2 || body.data.length > 17) {
    throw new Error('Invalid Seedream layer response: expected one base and 1-16 layers')
  }
  const assets = body.data.map(parseAsset)
  const bases = assets.filter(asset => asset.zIndex === 0)
  if (bases.length !== 1 || bases[0].boundingBox) {
    throw new Error('Invalid Seedream layer response: expected exactly one base without a bounding box')
  }
  const layers = assets.filter(asset => asset.zIndex !== 0)
  if (layers.some(layer => layer.zIndex < 1 || !layer.boundingBox)) {
    throw new Error('Invalid Seedream layer response: every layer requires a positive z_index and bounding box')
  }
  const indexes = new Set(assets.map(asset => asset.zIndex))
  if (indexes.size !== assets.length) throw new Error('Invalid Seedream layer response: duplicate z_index')

  const usage = body.usage === undefined ? undefined : record(body.usage, 'usage')
  return {
    created: optionalInteger(body.created, 'created'),
    model: typeof body.model === 'string' ? body.model : undefined,
    base: bases[0] as SeedreamLayerAsset & { zIndex: 0 },
    layers: layers
      .sort((left, right) => left.zIndex - right.zIndex)
      .map(layer => layer as SeedreamLayerAsset & { zIndex: number; boundingBox: SeedreamBoundingBox }),
    ...(usage ? {
      usage: {
        generatedImages: optionalInteger(usage.generated_images, 'usage.generated_images'),
        inputImages: optionalInteger(usage.input_images, 'usage.input_images'),
        outputTokens: optionalInteger(usage.output_tokens, 'usage.output_tokens'),
        totalTokens: optionalInteger(usage.total_tokens, 'usage.total_tokens'),
      },
    } : {}),
  }
}

export async function decomposeSeedreamImage(input: {
  imageUrls: string[]
  prompt?: string
  size?: SeedreamLayerSize
  timeoutMs: number
  fetchImpl?: typeof fetch
}): Promise<SeedreamLayerDecomposition> {
  if (input.imageUrls.length !== 1) throw new Error('Seedream layer decomposition requires exactly one image')
  const size = input.size ?? 'auto'
  if (!SEEDREAM_LAYER_SIZES.includes(size)) throw new Error('Invalid Seedream layer decomposition size')
  const apiKey = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
  if (!apiKey) throw new Error('Seedream layer decomposition is not configured')

  let response: Response
  try {
    response = await (input.fetchImpl ?? fetch)(SEEDREAM_ENDPOINT, {
      method: 'POST',
      signal: AbortSignal.timeout(input.timeoutMs),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: SEEDREAM_PRO_MODEL,
        image: input.imageUrls[0],
        prompt: input.prompt?.trim() || undefined,
        layer_decomposition: true,
        size,
        response_format: 'url',
        output_format: 'png',
        watermark: false,
      }),
    })
  } catch (error) {
    throw new SeedreamLayerRequestError(
      `Seedream layer submission outcome is unknown: ${error instanceof Error ? error.message : String(error)}`,
      'unknown',
    )
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => 'Unknown error')
    const definitive = response.status >= 400 && response.status < 500
      && ![408, 409, 425, 429].includes(response.status)
    throw new SeedreamLayerRequestError(
      `Seedream layer decomposition error ${response.status}: ${detail.slice(0, 200)}`,
      definitive ? 'rejected' : 'unknown',
    )
  }
  return parseSeedreamLayerResponse(await response.json())
}
