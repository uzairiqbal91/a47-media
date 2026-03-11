interface ChunkOptions {
  chunkSize: number
  chunkOverlap: number
  sourceFile: string
}

export interface Chunk {
  content: string
  metadata: {
    chunk_index: number
    char_start: number
    char_end: number
    source_file: string
    section_type?: string
  }
}

/** Short documents below this threshold are stored as a single chunk. */
const SHORT_DOC_THRESHOLD = 800

/**
 * Split text into overlapping chunks for embedding.
 * Short documents (< 800 chars) are stored as a single chunk.
 */
export function chunkText(text: string, options: ChunkOptions): Chunk[] {
  const { chunkSize, chunkOverlap, sourceFile } = options
  const chunks: Chunk[] = []

  if (!text || text.trim().length === 0) return chunks

  // Short documents: store as single chunk without splitting
  const trimmed = text.trim()
  if (trimmed.length <= SHORT_DOC_THRESHOLD) {
    chunks.push({
      content: trimmed,
      metadata: {
        chunk_index: 0,
        char_start: 0,
        char_end: text.length,
        source_file: sourceFile,
      },
    })
    return chunks
  }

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
