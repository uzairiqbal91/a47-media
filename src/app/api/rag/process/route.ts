import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { extractText } from '@/lib/rag/extractors'
import { chunkText } from '@/lib/rag/chunker'
import { generateEmbeddingsBatched } from '@/lib/rag/embeddings'
import { storeChunkVectors } from '@/lib/rag/vector-store'
import { callOpenRouter, callOpenRouterVision, parseAIResponse } from '@/lib/ai/openrouter'
import { DOCUMENT_IMAGE_ANALYSIS_PROMPT, DOCUMENT_SYNTHESIS_PROMPT } from '@/lib/ai/document-prompts'
import type { DocumentFileType } from '@/types/brand-rag'
import type { DocumentVisualAnalysis, DocumentSynthesis, DocumentAnalysis } from '@/types/brand-rag'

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

    if (doc.file_type === 'pdf' || doc.file_type === 'docx' || doc.file_type === 'pptx' || doc.file_type === 'image') {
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

    // Images may have no text — that's ok, vision will analyze them
    const hasText = extraction.text && extraction.text.trim().length > 0

    if (!hasText && doc.file_type !== 'image') {
      throw new Error('No text could be extracted from the document')
    }

    console.log(`[RAG Process] Extracted ${extraction.text.length} chars from ${doc.file_name}`)

    let storedCount = 0

    if (hasText) {
      // 2. Chunk the text
      const chunks = chunkText(extraction.text, {
        chunkSize: 1000,
        chunkOverlap: 200,
        sourceFile: doc.file_name,
      })

      if (chunks.length > 0) {
        // 3. Generate embeddings in batches
        console.log(`[RAG Process] Generating embeddings for ${chunks.length} chunks...`)
        const chunkTexts = chunks.map(c => c.content)
        const embeddings = await generateEmbeddingsBatched(chunkTexts, 20)
        console.log(`[RAG Process] Generated ${embeddings.length} embeddings (${embeddings[0]?.length || 0} dims each)`)

        // 4. Store chunks with embeddings in Vector Bucket
        storedCount = await storeChunkVectors(chunks, embeddings, {
          document_id: doc.id,
          user_id: userId,
          file_name: doc.file_name,
          file_type: doc.file_type,
        })

        console.log(`[RAG Process] Successfully stored ${storedCount} vectors for ${doc.file_name}`)
      }
    }

    // For images: store a placeholder chunk with file reference so RAG can find it
    if (doc.file_type === 'image' && storedCount === 0) {
      const placeholderText = `[Image: ${doc.file_name}] Brand image uploaded for visual analysis.`
      const placeholderChunks = chunkText(placeholderText, {
        chunkSize: 1000,
        chunkOverlap: 0,
        sourceFile: doc.file_name,
      })
      const placeholderEmbeddings = await generateEmbeddingsBatched(
        placeholderChunks.map(c => c.content), 1
      )
      storedCount = await storeChunkVectors(placeholderChunks, placeholderEmbeddings, {
        document_id: doc.id,
        user_id: userId,
        file_name: doc.file_name,
        file_type: doc.file_type,
      })
    }

    // 5. Build metadata for extraction
    const extractionMetadata: Record<string, unknown> = { ...extraction.metadata }
    // Don't store large base64 images in metadata — remove before saving
    delete extractionMetadata.image_base64
    delete extractionMetadata.embedded_images

    const updatedMetadata: Record<string, unknown> = {
      ...(doc.metadata as Record<string, unknown>),
      extraction: extractionMetadata,
      total_characters: extraction.text.length,
      // NOTE: No longer storing image_base64 or embedded_images in metadata.
      // Analysis runs inline during processing using the file buffer directly,
      // so we don't need to persist large base64 blobs in the DB.
    }

    // 6. Run AI analysis (vision + synthesis) BEFORE marking as completed
    // This ensures the frontend sees analysis data as soon as status becomes 'completed'
    let totalChunks = storedCount
    try {
      const fileBuffer = (doc.file_type === 'pdf' || doc.file_type === 'docx' || doc.file_type === 'pptx' || doc.file_type === 'image')
        ? input as Buffer : null

      const embeddedImages = doc.file_type === 'pptx'
        ? (extraction.metadata.embedded_images as Array<{ base64: string; mimeType: string }> | undefined)
        : undefined
      const analysis = await analyzeDocument(doc, fileBuffer, extraction.text, embeddedImages, userId, storedCount)

      if (analysis) {
        updatedMetadata.document_analysis = analysis
        totalChunks += analysis._analysis_chunks_stored || 0
        console.log(`[RAG Process] Analysis complete for ${doc.file_name}`)
      }
    } catch (analysisErr) {
      // Analysis is optional — don't fail the whole process
      console.error(`[RAG Process] Analysis failed for ${doc.file_name}:`, analysisErr)
    }

    // 7. Mark as completed with all data (extraction + analysis) in one write
    await serviceClient
      .from('brand_documents')
      .update({
        status: 'completed',
        chunk_count: totalChunks,
        metadata: updatedMetadata,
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

/**
 * Run AI analysis on a document: vision (for images/pptx) + synthesis + store in vector store.
 * Returns the DocumentAnalysis object with an extra _analysis_chunks_stored count.
 */
async function analyzeDocument(
  doc: ProcessableDocument,
  fileBuffer: Buffer | null,
  textContent: string,
  pptxImages: Array<{ base64: string; mimeType: string }> | undefined,
  userId: string,
  vectorIndexOffset: number = 0
): Promise<(DocumentAnalysis & { _analysis_chunks_stored: number }) | null> {
  const fileType = doc.file_type as string
  let visualAnalysis: DocumentVisualAnalysis | null = null
  let analysisText: string | null = textContent && textContent.trim().length > 0 ? textContent : null

  // --- Visual Analysis (Llama Vision) ---
  if (fileType === 'image' && fileBuffer) {
    const ext = doc.file_name.split('.').pop()?.toLowerCase() || 'png'
    const mimeMap: Record<string, string> = {
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
    }
    const base64 = fileBuffer.toString('base64')

    console.log(`[RAG Analyze] Running vision on image: ${doc.file_name}`)
    const visionResult = await callOpenRouterVision(
      DOCUMENT_IMAGE_ANALYSIS_PROMPT,
      [{ base64, mimeType: mimeMap[ext] || 'image/png' }],
      'Analyze this brand image for visual elements, colors, typography, layout, and mood.',
      { maxTokens: 4096, temperature: 0.3 }
    )
    visualAnalysis = parseAIResponse(visionResult) as DocumentVisualAnalysis
  } else if (fileType === 'pptx') {
    const embeddedImages = pptxImages
    if (embeddedImages && embeddedImages.length > 0) {
      const imagesToAnalyze = embeddedImages.slice(0, 5)
      console.log(`[RAG Analyze] Running vision on ${imagesToAnalyze.length} PPTX images`)
      const visionResult = await callOpenRouterVision(
        DOCUMENT_IMAGE_ANALYSIS_PROMPT,
        imagesToAnalyze.map(img => ({ base64: img.base64, mimeType: img.mimeType })),
        `Analyze these ${imagesToAnalyze.length} presentation slide images as a cohesive brand asset.`,
        { maxTokens: 4096, temperature: 0.3 }
      )
      visualAnalysis = parseAIResponse(visionResult) as DocumentVisualAnalysis
    }
  }

  // --- Synthesis (Claude) ---
  console.log(`[RAG Analyze] Running synthesis for: ${doc.file_name}`)
  const synthesisInput = [
    `Document: ${doc.file_name} (${fileType})`,
    analysisText ? `\n--- EXTRACTED TEXT ---\n${analysisText.slice(0, 8000)}` : '\n[No text content — image-only document]',
    visualAnalysis ? `\n--- VISUAL ANALYSIS ---\n${JSON.stringify(visualAnalysis, null, 2)}` : '',
  ].join('\n')

  const synthesisResult = await callOpenRouter(
    DOCUMENT_SYNTHESIS_PROMPT,
    synthesisInput,
    { maxTokens: 4096, temperature: 0.3 }
  )
  const synthesis = parseAIResponse(synthesisResult) as DocumentSynthesis

  // --- Store analysis insights as vector chunks for RAG search ---
  const analysisChunks: string[] = []

  if (synthesis.summary) {
    analysisChunks.push(`[Document Analysis: ${doc.file_name}]\nSummary: ${synthesis.summary}`)
  }
  if ((synthesis.key_insights?.length ?? 0) > 0) {
    analysisChunks.push(`[Key Insights: ${doc.file_name}]\n${synthesis.key_insights!.map((ins: string) => `- ${ins}`).join('\n')}`)
  }
  if (synthesis.brand_elements) {
    const be = synthesis.brand_elements
    const parts: string[] = []
    if (be.voice_and_tone && be.voice_and_tone !== 'Not applicable') parts.push(`Voice & Tone: ${be.voice_and_tone}`)
    if (be.visual_identity && be.visual_identity !== 'Not applicable') parts.push(`Visual Identity: ${be.visual_identity}`)
    if (be.key_messaging && be.key_messaging !== 'Not applicable') parts.push(`Key Messaging: ${be.key_messaging}`)
    if (be.target_audience && be.target_audience !== 'Not applicable') parts.push(`Target Audience: ${be.target_audience}`)
    if (parts.length > 0) {
      analysisChunks.push(`[Brand Elements: ${doc.file_name}]\n${parts.join('\n')}`)
    }
  }
  if (visualAnalysis) {
    const vaParts: string[] = []
    if (visualAnalysis.description) vaParts.push(`Description: ${visualAnalysis.description}`)
    if (visualAnalysis.content_summary) vaParts.push(`Content Summary: ${visualAnalysis.content_summary}`)
    if ((visualAnalysis.brand_colors?.length ?? 0) > 0) vaParts.push(`Brand Colors: ${visualAnalysis.brand_colors!.join(', ')}`)
    if (visualAnalysis.color_analysis) vaParts.push(`Color Analysis: ${visualAnalysis.color_analysis}`)
    if (visualAnalysis.typography) vaParts.push(`Typography: ${visualAnalysis.typography}`)
    if (visualAnalysis.logos_and_icons) vaParts.push(`Logos & Icons: ${visualAnalysis.logos_and_icons}`)
    if (visualAnalysis.layout_style) vaParts.push(`Layout: ${visualAnalysis.layout_style}`)
    if (visualAnalysis.imagery_style) vaParts.push(`Imagery Style: ${visualAnalysis.imagery_style}`)
    if (visualAnalysis.mood_and_tone) vaParts.push(`Mood & Tone: ${visualAnalysis.mood_and_tone}`)
    if (visualAnalysis.brand_personality) vaParts.push(`Brand Personality: ${visualAnalysis.brand_personality}`)
    if (visualAnalysis.emotional_impact) vaParts.push(`Emotional Impact: ${visualAnalysis.emotional_impact}`)
    if ((visualAnalysis.key_text_detected?.length ?? 0) > 0) vaParts.push(`Key Text: ${visualAnalysis.key_text_detected!.join(', ')}`)
    if ((visualAnalysis.style_keywords?.length ?? 0) > 0) vaParts.push(`Style Keywords: ${visualAnalysis.style_keywords!.join(', ')}`)
    if (visualAnalysis.suggested_use_cases) vaParts.push(`Suggested Use Cases: ${visualAnalysis.suggested_use_cases}`)
    if (vaParts.length > 0) {
      analysisChunks.push(`[Visual Analysis: ${doc.file_name}]\n${vaParts.join('\n')}`)
    }
  }
  if ((synthesis.brand_personality_traits?.length ?? 0) > 0 || synthesis.style_direction) {
    const sdParts: string[] = []
    if ((synthesis.brand_personality_traits?.length ?? 0) > 0) sdParts.push(`Brand Personality Traits: ${synthesis.brand_personality_traits!.join(', ')}`)
    if (synthesis.style_direction) sdParts.push(`Style Direction: ${synthesis.style_direction}`)
    if (sdParts.length > 0) {
      analysisChunks.push(`[Brand Style & Personality: ${doc.file_name}]\n${sdParts.join('\n')}`)
    }
  }
  if ((synthesis.recommendations?.length ?? 0) > 0) {
    analysisChunks.push(`[Recommendations: ${doc.file_name}]\n${synthesis.recommendations!.map((r: string) => `- ${r}`).join('\n')}`)
  }
  if ((synthesis.actionable_takeaways?.length ?? 0) > 0) {
    analysisChunks.push(`[Takeaways: ${doc.file_name}]\n${synthesis.actionable_takeaways!.map((t: string) => `- ${t}`).join('\n')}`)
  }

  let analysisChunksStored = 0
  if (analysisChunks.length > 0) {
    console.log(`[RAG Analyze] Storing ${analysisChunks.length} analysis chunks for ${doc.file_name}`)
    const allChunks = analysisChunks.flatMap(text =>
      chunkText(text, { chunkSize: 1000, chunkOverlap: 100, sourceFile: doc.file_name })
    )
    const embeddings = await generateEmbeddingsBatched(allChunks.map(c => c.content), 20)
    // Offset analysis chunk indices to avoid key collision with text/placeholder chunks
    try {
      analysisChunksStored = await storeChunkVectors(allChunks, embeddings, {
        document_id: doc.id,
        user_id: userId,
        file_name: doc.file_name,
        file_type: doc.file_type,
      }, vectorIndexOffset)
      console.log(`[RAG Analyze] Stored ${analysisChunksStored} analysis vectors for ${doc.file_name} (offset: ${vectorIndexOffset})`)
    } catch (vecErr) {
      // Vector storage failure shouldn't block analysis — the analysis data is still saved in metadata
      console.error(`[RAG Analyze] Vector storage failed for ${doc.file_name}, continuing:`, vecErr instanceof Error ? vecErr.message : vecErr)
    }
  }

  const textStats = analysisText ? {
    characters: analysisText.length,
    words: analysisText.split(/\s+/).filter(Boolean).length,
  } : null

  return {
    file_name: doc.file_name,
    file_type: doc.file_type,
    text_content: analysisText ? analysisText.slice(0, 10000) : null,
    text_stats: textStats,
    visual_analysis: visualAnalysis,
    synthesis,
    analyzed_at: new Date().toISOString(),
    _analysis_chunks_stored: analysisChunksStored,
  }
}
