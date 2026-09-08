import type { AiVideoGeneration } from './ai-video-models'

export type AiVideoMetadataRow = {
  generation_id: string
  display_name: string | null
  is_favorite: boolean
}

export function mergeAiVideoMetadata(
  videos: AiVideoGeneration[],
  metadata: AiVideoMetadataRow[],
): AiVideoGeneration[] {
  const byGeneration = new Map(metadata.map(row => [row.generation_id, row]))
  return videos.map(video => {
    const row = byGeneration.get(video.id)
    return row ? { ...video, display_name: row.display_name, is_favorite: row.is_favorite } : video
  })
}
