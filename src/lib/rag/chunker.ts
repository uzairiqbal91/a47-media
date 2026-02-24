interface ChunkOptions {
  chunkSize: number
  chunkOverlap: number
  sourceFile: string
}

interface Chunk {
  content: string
  metadata: {
    chunk_index: number
    char_start: number
    char_end: number
    source_file: string
  }
}

/**
 * Split text into overlapping chunks for embedding.
 */
export function chunkText(text: string, options: ChunkOptions): Chunk[] {
  const { chunkSize, chunkOverlap, sourceFile } = options
  const chunks: Chunk[] = []

  if (!text || text.trim().length === 0) return chunks

  let start = 0
  let chunkIndex = 0

  while (start < text.length) {
    let end = Math.min(start + chunkSize, text.length)

    // Try to break at a sentence or paragraph boundary
    if (end < text.length) {
      const searchStart = Math.max(end - 100, start)
      const searchRegion = text.slice(searchStart, end)

      // Prefer paragraph breaks, then sentence endings
      const paragraphBreak = searchRegion.lastIndexOf('\n\n')
      const sentenceBreak = Math.max(
        searchRegion.lastIndexOf('. '),
        searchRegion.lastIndexOf('.\n'),
        searchRegion.lastIndexOf('? '),
        searchRegion.lastIndexOf('! ')
      )

      if (paragraphBreak > 20) {
        end = searchStart + paragraphBreak + 2
      } else if (sentenceBreak > 20) {
        end = searchStart + sentenceBreak + 2
      }
    }

    const content = text.slice(start, end).trim()
    if (content.length > 0) {
      chunks.push({
        content,
        metadata: {
          chunk_index: chunkIndex,
          char_start: start,
          char_end: end,
          source_file: sourceFile,
        },
      })
      chunkIndex++
    }

    start = end - chunkOverlap
    if (start >= text.length) break
    if (end === text.length) break
  }

  return chunks
}
