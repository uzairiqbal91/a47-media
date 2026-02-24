import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { extractText } from '@/lib/rag/extractors'
import { chunkText } from '@/lib/rag/chunker'
import { generateEmbeddingsBatched } from '@/lib/rag/embeddings'
import type { DocumentFileType } from '@/types/brand-rag'

interface ProcessableDocument {
  id: string
  file_type: DocumentFileType
  file_name: string
  storage_path: string | null
  source_url: string | null
  metadata: Record<string, unknown>
  status: string
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Process a brand document: extract -> chunk -> embed -> store
 * POST /api/rag/process
 * Body: { document_id: string }
 *
 * Uses service client for chunk insertion to bypass RLS.
 * Uses next/server `after()` to keep execution alive after response.
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { document_id } = await request.json()

    if (!document_id || !UUID_REGEX.test(document_id)) {
      return NextResponse.json({ error: 'Invalid document_id' }, { status: 400 })
    }

    // Fetch the document (RLS ensures ownership)
    const { data: doc, error: docError } = await supabase
      .from('brand_documents')
      .select('id, file_type, file_name, storage_path, source_url, metadata, status')
      .eq('id', document_id)
      .single()

    if (docError || !doc) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 })
    }

    if (doc.status === 'processing') {
      return NextResponse.json({ error: 'Document is already being processed' }, { status: 409 })
    }

    // Mark as processing
    await supabase
      .from('brand_documents')
      .update({ status: 'processing', error_message: null })
      .eq('id', document_id)

    // Use after() to keep the serverless function alive after response
    after(async () => {
      try {
        await processDocument(doc as ProcessableDocument, user.id)
      } catch (err) {
        console.error('Document processing failed:', err)
        try {
          const serviceClient = await createServiceClient()
          await serviceClient
            .from('brand_documents')
            .update({
              status: 'failed',
              error_message: err instanceof Error ? err.message : 'Processing failed',
            })
            .eq('id', document_id)
        } catch (updateErr) {
          console.error('Failed to mark document as failed:', updateErr)
        }
      }
    })

    return NextResponse.json({ success: true, status: 'processing' }, { status: 202 })
  } catch (error) {
    console.error('Process route error:', error)
    return NextResponse.json(
      { error: 'Processing failed' },
      { status: 500 }
    )
  }
}

async function processDocument(doc: ProcessableDocument, userId: string) {
  const serviceClient = await createServiceClient()

  try {
    // 0. Clean up any partial chunks from a previous failed attempt
    await serviceClient
      .from('document_chunks')
      .delete()
      .eq('document_id', doc.id)

    // 1. Extract text
    let input: Buffer | string

    if (doc.file_type === 'pdf' || doc.file_type === 'docx') {
      // Download from storage
      const { data: fileData, error: downloadError } = await serviceClient.storage
        .from('brand-documents')
        .download(doc.storage_path!)

      if (downloadError || !fileData) {
        throw new Error(`Failed to download file: ${downloadError?.message}`)
      }

      input = Buffer.from(await fileData.arrayBuffer())
    } else {
      // URL or YouTube
      input = doc.source_url!
    }

    console.log(`[RAG Process] Extracting text from ${doc.file_type}: ${doc.file_name}`)
    const extraction = await extractText(doc.file_type, input)

    if (!extraction.text || extraction.text.trim().length === 0) {
      throw new Error('No text could be extracted from the document')
    }

    console.log(`[RAG Process] Extracted ${extraction.text.length} chars from ${doc.file_name}`)

    // 2. Chunk the text
    const chunks = chunkText(extraction.text, {
      chunkSize: 1000,
      chunkOverlap: 200,
      sourceFile: doc.file_name,
    })

    if (chunks.length === 0) {
      throw new Error('No chunks generated from extracted text')
    }

    // 3. Generate embeddings in batches
    console.log(`[RAG Process] Generating embeddings for ${chunks.length} chunks...`)
    const chunkTexts = chunks.map(c => c.content)
    const embeddings = await generateEmbeddingsBatched(chunkTexts, 20)
    console.log(`[RAG Process] Generated ${embeddings.length} embeddings (${embeddings[0]?.length || 0} dims each)`)

    // 4. Store chunks with embeddings
    const chunkRows = chunks.map((chunk, i) => ({
      document_id: doc.id,
      user_id: userId,
      content: chunk.content,
      embedding: JSON.stringify(embeddings[i]),
      chunk_index: chunk.metadata.chunk_index,
      char_start: chunk.metadata.char_start,
      char_end: chunk.metadata.char_end,
      metadata: {
        ...chunk.metadata,
        ...extraction.metadata,
      },
    }))

    // Insert in batches of 25 to avoid payload limits
    for (let i = 0; i < chunkRows.length; i += 25) {
      const batch = chunkRows.slice(i, i + 25)
      const { error: insertError } = await serviceClient
        .from('document_chunks')
        .insert(batch)

      if (insertError) {
        throw new Error(`Failed to insert chunks: ${insertError.message}`)
      }
    }

    console.log(`[RAG Process] Successfully stored ${chunks.length} chunks for ${doc.file_name}`)

    // 5. Update document status
    await serviceClient
      .from('brand_documents')
      .update({
        status: 'completed',
        chunk_count: chunks.length,
        metadata: {
          ...(doc.metadata as Record<string, unknown>),
          extraction: extraction.metadata,
          total_characters: extraction.text.length,
        },
      })
      .eq('id', doc.id)

  } catch (error) {
    // Update status to failed
    await serviceClient
      .from('brand_documents')
      .update({
        status: 'failed',
        error_message: error instanceof Error ? error.message : 'Processing failed',
      })
      .eq('id', doc.id)

    throw error // Re-throw for the caller
  }
}
