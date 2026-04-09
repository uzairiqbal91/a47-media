/**
 * Vector store helpers wrapping Supabase Vector Buckets API.
 *
 * Bucket: brand-knowledge
 * Index:  document-chunks (1536 dims, cosine distance)
 * Key:    {user_id}_{document_id}_{chunk_index}
 *
 * Metadata schema (abbreviated keys for Supabase string-only metadata):
 *   doc_id  - brand_documents.id
 *   uid     - user_id
 *   fname   - file_name
 *   ftype   - file_type (pdf, url, image, etc.)
 *   ctype   - chunk_type: 'content' | 'analysis'
 *   stype   - section_type slug (from SECTION_TYPE_MAP in analysis-chunks.ts)
 *   content - chunk text (truncated to 4000 chars)
 */

import { createServiceClient } from '@/lib/supabase/server'
import type { Chunk } from './chunker'
import type { RAGSearchResult } from '@/types/brand-rag'

const BUCKET_NAME = 'brand-knowledge'
const INDEX_NAME = 'document-chunks'
const DIMENSIONS = 1536
const MAX_BATCH_SIZE = 500
const MAX_CONTENT_METADATA_CHARS = 4000

interface ChunkMeta {
  document_id: string
  user_id: string
  file_name: string
  file_type: string
}

/**
 * Initialize the vector index (creates bucket + index if needed).
 * Called once per serverless function lifecycle via cached promise.
 */
async function initVectorIndex() {
  const supabase = await createServiceClient()

  // Ensure bucket exists (no-op if already created)
  const { error: bucketError } = await supabase.storage.vectors.createBucket(BUCKET_NAME)
  if (bucketError && !bucketError.message?.includes('already exists')) {
    console.warn('[VectorStore] createBucket warning:', bucketError.message)
  }

  const bucket = supabase.storage.vectors.from(BUCKET_NAME)

  // Ensure index exists
  const { error: indexError } = await bucket.createIndex({
    indexName: INDEX_NAME,
    dataType: 'float32',
    dimension: DIMENSIONS,
    distanceMetric: 'cosine',
  })
  if (indexError && !indexError.message?.includes('already exists')) {
    console.warn('[VectorStore] createIndex warning:', indexError.message)
  }

  return bucket.index(INDEX_NAME)
}

/** Cached index promise — avoids redundant createBucket/createIndex calls. */
let indexPromise: ReturnType<typeof initVectorIndex> | null = null

async function getVectorIndex() {
  if (!indexPromise) {
    indexPromise = initVectorIndex().catch(err => {
      indexPromise = null // Reset on failure so next call retries
      throw err
    })
  }
  return indexPromise
}

/**
 * Convert all metadata values to strings only.
 * Supabase Vector Buckets metadata schema only accepts string | boolean | string[].
 */
function toStringMetadata(obj: Record<string, unknown>): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(obj)) {
    result[key] = String(value)
  }
  return result
}

/**
 * Store chunk embeddings in the Vector Bucket.
 * Batches in groups of 500 (API limit).
 */
export async function storeChunkVectors(
  chunks: Chunk[],
  embeddings: number[][],
  docMeta: ChunkMeta,
  indexOffset: number = 0,
  chunkType: 'content' | 'analysis' = 'content'
) {
  const index = await getVectorIndex()

  const vectors = chunks.map((chunk, i) => {
    if (chunk.content.length > MAX_CONTENT_METADATA_CHARS) {
      console.warn(`[VectorStore] Chunk ${i} truncated from ${chunk.content.length} to ${MAX_CONTENT_METADATA_CHARS} chars (doc: ${docMeta.file_name})`)
    }

    const meta: Record<string, unknown> = {
      content: chunk.content.slice(0, MAX_CONTENT_METADATA_CHARS),
      doc_id: docMeta.document_id,
      uid: docMeta.user_id,
      fname: docMeta.file_name,
      ftype: docMeta.file_type,
      ctype: chunkType,
    }
    if (chunk.metadata.section_type) {
      meta.stype = chunk.metadata.section_type
    }
    return {
      key: `${docMeta.user_id}_${docMeta.document_id}_${chunk.metadata.chunk_index + indexOffset}`,
      data: {
        float32: embeddings[i],
      },
      metadata: toStringMetadata(meta),
    }
  })

  for (let i = 0; i < vectors.length; i += MAX_BATCH_SIZE) {
    const batch = vectors.slice(i, i + MAX_BATCH_SIZE)
    const { error } = await index.putVectors({ vectors: batch })
    if (error) {
      console.error('[VectorStore] putVectors error detail:', JSON.stringify(error))
      throw new Error(`Failed to store vectors (batch ${i}): ${error.message}`)
    }
  }

  return vectors.length
}

/**
 * Search brand knowledge by vector similarity, filtered to a specific user.
 */
export async function searchBrandKnowledge(
  queryEmbedding: number[],
  userId: string,
  matchCount: number = 5,
  matchThreshold: number = 0.3,
  metadataFilter?: Record<string, string>
): Promise<RAGSearchResult[]> {
  const index = await getVectorIndex()

  const { data, error } = await index.queryVectors({
    queryVector: { float32: queryEmbedding },
    topK: matchCount,
    filter: { ...metadataFilter, uid: userId },
    returnDistance: true,
    returnMetadata: true,
  })

  if (error) {
    throw new Error(`Vector search failed: ${error.message}`)
  }

  if (!data?.vectors) return []

  // Convert cosine distance to similarity (1 - distance) and filter by threshold
  return data.vectors
    .map((v: any) => {
      const similarity = 1 - (v.distance ?? 0)
      const meta = v.metadata ?? {}
      return {
        id: v.key,
        document_id: meta.doc_id ?? '',
        content: meta.content ?? '',
        similarity,
        metadata: meta,
        chunk_index: Number(meta.cidx ?? 0),
        file_name: meta.fname ?? '',
        file_type: meta.ftype ?? 'pdf',
      } as RAGSearchResult
    })
    .filter((r) => r.similarity >= matchThreshold)
}

/**
 * List all stored vectors for a user by retrieving keys from brand_documents.
 * Since Vector Buckets don't have a "list all by filter" API, we reconstruct keys
 * from known documents and fetch them.
 */
export async function listUserVectors(userId: string) {
  const supabase = await createServiceClient()

  let index: Awaited<ReturnType<typeof getVectorIndex>>
  try {
    index = await getVectorIndex()
  } catch (err) {
    console.error('[VectorStore] Failed to get vector index:', err)
    throw new Error(`Vector storage unavailable: ${err instanceof Error ? err.message : String(err)}`)
  }

  // Get all completed documents for this user
  const { data: docs, error: docsError } = await supabase
    .from('brand_documents')
    .select('id, file_name, file_type, chunk_count')
    .eq('user_id', userId)
    .eq('status', 'completed')

  if (docsError) {
    console.error('[VectorStore] Failed to query brand_documents:', docsError)
    throw new Error(`Failed to query documents: ${docsError.message}`)
  }

  if (!docs || docs.length === 0) return []

  const allVectors: Array<{
    key: string
    document_id: string
    file_name: string
    file_type: string
    content: string
    has_embedding: boolean
  }> = []

  for (const doc of docs) {
    if (!doc.chunk_count || doc.chunk_count <= 0) continue

    const keys = Array.from({ length: doc.chunk_count }, (_, i) => `${userId}_${doc.id}_${i}`)

    // Fetch vectors by key in batches
    for (let i = 0; i < keys.length; i += MAX_BATCH_SIZE) {
      const batch = keys.slice(i, i + MAX_BATCH_SIZE)
      const { data, error } = await index.getVectors({ keys: batch, returnMetadata: true })

      if (error) {
        console.warn(`[VectorStore] getVectors error for doc ${doc.id}:`, error.message)
        continue
      }

      if (!data?.vectors || !Array.isArray(data.vectors)) continue

      for (const v of data.vectors) {
        if (!v) continue
        allVectors.push({
          key: v.key,
          document_id: doc.id,
          file_name: v.metadata?.fname ?? doc.file_name,
          file_type: v.metadata?.ftype ?? doc.file_type,
          content: v.metadata?.content ?? '',
          has_embedding: true,
        })
      }
    }
  }

  return allVectors
}

/**
 * Delete all vectors belonging to a document.
 * Reconstructs keys from userId + documentId + chunkCount (known from brand_documents).
 */
export async function deleteDocumentVectors(
  documentId: string,
  userId: string,
  chunkCount: number
) {
  if (chunkCount <= 0) return

  const index = await getVectorIndex()

  // Reconstruct keys: {user_id}_{document_id}_{chunk_index}
  const keys = Array.from({ length: chunkCount }, (_, i) => `${userId}_${documentId}_${i}`)

  // Delete in batches of 500
  for (let i = 0; i < keys.length; i += MAX_BATCH_SIZE) {
    const batch = keys.slice(i, i + MAX_BATCH_SIZE)
    const { error } = await index.deleteVectors({ keys: batch })
    if (error) {
      console.error(`Failed to delete vector batch: ${error.message}`)
    }
  }

  console.log(`[VectorStore] Deleted ${keys.length} vectors for document ${documentId}`)
}
