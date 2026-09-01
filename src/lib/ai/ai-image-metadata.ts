import type { AiImageGeneration } from './ai-image-models'

export type AiImageMetadataRow = {
  generation_id: string
  display_name: string | null
  is_favorite: boolean
}

export function mergeAiImageMetadata(
  images: AiImageGeneration[],
  metadata: AiImageMetadataRow[],
): AiImageGeneration[] {
  const byGeneration = new Map(metadata.map(row => [row.generation_id, row]))
  return images.map((image) => {
    const row = byGeneration.get(image.id)
    return row ? {
      ...image,
      display_name: row.display_name,
      is_favorite: row.is_favorite,
    } : image
  })
}
