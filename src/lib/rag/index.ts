// Text extraction
export { extractText, validateExternalURL, checkSocialMediaBlocklist } from './extractors'

// Text chunking
export { chunkText } from './chunker'

// Embeddings
export { generateEmbedding, generateEmbeddingsBatched } from './embeddings'

// Vector store (Supabase Vector Buckets)
export { storeChunkVectors, searchBrandKnowledge, deleteDocumentVectors } from './vector-store'

// Brand context for AI prompts
export { fetchBrandContext, getOrCacheBrandContext } from './brand-context'

// Errors
export { ExtractionError } from './errors'
export type { ExtractionErrorCode } from './errors'
