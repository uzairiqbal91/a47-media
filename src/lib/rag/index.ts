// Text extraction
export { extractText } from './extractors'

// Text chunking
export { chunkText } from './chunker'

// Embeddings
export { generateEmbedding, generateEmbeddingsBatched } from './embeddings'

// Vector store (Supabase Vector Buckets)
export { storeChunkVectors, searchBrandKnowledge, deleteDocumentVectors } from './vector-store'
