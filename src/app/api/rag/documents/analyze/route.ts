export const maxDuration = 300

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, callOpenRouterVision, parseAIResponse, VISION_MODEL } from '@/lib/ai/openrouter'
import { DOCUMENT_IMAGE_ANALYSIS_PROMPT, DOCUMENT_SYNTHESIS_PROMPT } from '@/lib/ai/document-prompts'
import { chunkText } from '@/lib/rag/chunker'
import { generateEmbeddingsBatched } from '@/lib/rag/embeddings'
import { storeChunkVectors } from '@/lib/rag/vector-store'
import { buildAnalysisChunks } from '@/lib/rag/analysis-chunks'
import type { DocumentAnalysis, DocumentVisualAnalysis, DocumentSynthesis } from '@/types/brand-rag'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Analyze a brand document with AI (vision + synthesis)
 * POST /api/rag/documents/analyze
 * Body: { document_id: string }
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
      .select('id, file_type, file_name, file_size, storage_path, metadata, status, chunk_count')
      .eq('id', document_id)
      .single()

    if (docError || !doc) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 })
    }

    const fileType = doc.file_type as string
    const metadata = (doc.metadata || {}) as Record<string, unknown>

    // Download file from storage if needed
    let fileBuffer: Buffer | null = null
    if (['pdf', 'docx', 'pptx', 'image'].includes(fileType) && doc.storage_path) {
      const serviceClient = await createServiceClient()
      const { data: fileData, error: downloadError } = await serviceClient.storage
        .from('brand-documents')
        .download(doc.storage_path)

      if (downloadError || !fileData) {
        return NextResponse.json(
          { error: `Failed to download file: ${downloadError?.message}` },
          { status: 500 }
        )
      }
      fileBuffer = Buffer.from(await fileData.arrayBuffer())
    }

    let visualAnalysis: DocumentVisualAnalysis | null = null
    let textContent: string | null = null

    // --- Visual Analysis (Llama Vision) ---
    if (fileType === 'image' && fileBuffer) {
      // Direct image analysis
      const ext = doc.file_name.split('.').pop()?.toLowerCase() || 'png'
      const mimeMap: Record<string, string> = {
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
      }
      const mimeType = mimeMap[ext] || 'image/png'
      const base64 = fileBuffer.toString('base64')

      console.log(`[Doc Analyze] Running vision analysis on image: ${doc.file_name}`)
      const visionResult = await callOpenRouterVision(
        DOCUMENT_IMAGE_ANALYSIS_PROMPT,
        [{ base64, mimeType }],
        'Analyze this brand image for visual elements, colors, typography, layout, and mood.',
        { maxTokens: 4096, temperature: 0.3, model: VISION_MODEL }
      )
      visualAnalysis = parseAIResponse(visionResult) as DocumentVisualAnalysis
    } else if (fileType === 'pptx') {
      // Analyze embedded slide images from PPTX
      const embeddedImages = (metadata.extraction as Record<string, unknown>)?.embedded_images as Array<{ base64: string; mimeType: string }> | undefined
        || (metadata.embedded_images as Array<{ base64: string; mimeType: string }> | undefined)

      if (embeddedImages && embeddedImages.length > 0) {
        // Analyze up to 5 slide images
        const imagesToAnalyze = embeddedImages.slice(0, 5)
        console.log(`[Doc Analyze] Running vision analysis on ${imagesToAnalyze.length} PPTX images`)

        const visionResult = await callOpenRouterVision(
          DOCUMENT_IMAGE_ANALYSIS_PROMPT,
          imagesToAnalyze.map(img => ({ base64: img.base64, mimeType: img.mimeType })),
          `Analyze these ${imagesToAnalyze.length} presentation slide images as a cohesive brand asset. Look for brand colors, typography, logos, and visual style patterns across all slides.`,
          { maxTokens: 4096, temperature: 0.3, model: VISION_MODEL }
        )
        visualAnalysis = parseAIResponse(visionResult) as DocumentVisualAnalysis
      }

      // Get text content from extraction metadata
      textContent = (metadata.extraction as Record<string, unknown>)?.text as string
        || (metadata.total_characters as number) ? null : null
    }

    // For pdf/docx, get text from metadata (already extracted during processing)
    if ((fileType === 'pdf' || fileType === 'docx') && metadata.total_characters) {
      // Re-extract text for synthesis (it's not stored in metadata, only stats)
      if (fileBuffer) {
        const { extractText } = await import('@/lib/rag/extractors')
        const extraction = await extractText(fileType as 'pdf' | 'docx', fileBuffer)
        textContent = extraction.text
      }
    }

    // For PPTX, re-extract text if not already available
    if (fileType === 'pptx' && !textContent && fileBuffer) {
      const { extractText } = await import('@/lib/rag/extractors')
      const extraction = await extractText('pptx', fileBuffer)
      textContent = extraction.text
    }

    // --- Synthesis (Claude) ---
    console.log(`[Doc Analyze] Running synthesis for: ${doc.file_name}`)
    const synthesisInput = [
      `Document: ${doc.file_name} (${fileType})`,
      textContent ? `\n--- EXTRACTED TEXT ---\n${textContent.slice(0, 8000)}` : '\n[No text content — image-only document]',
      visualAnalysis ? `\n--- VISUAL ANALYSIS ---\n${JSON.stringify(visualAnalysis, null, 2)}` : '',
    ].join('\n')

    const synthesisResult = await callOpenRouter(
      DOCUMENT_SYNTHESIS_PROMPT,
      synthesisInput,
      { maxTokens: 4096, temperature: 0.3 }
    )
    const synthesis = parseAIResponse(synthesisResult) as DocumentSynthesis

    // Build analysis object
    const textStats = textContent ? {
      characters: textContent.length,
      words: textContent.split(/\s+/).filter(Boolean).length,
    } : null

    const analysis: DocumentAnalysis = {
      file_name: doc.file_name,
      file_type: fileType as DocumentAnalysis['file_type'],
      text_content: textContent ? textContent.slice(0, 10000) : null,
      text_stats: textStats,
      visual_analysis: visualAnalysis,
      synthesis,
      analyzed_at: new Date().toISOString(),
    }

    // Store analysis in document metadata
    const serviceClient = await createServiceClient()
    await serviceClient
      .from('brand_documents')
      .update({
        metadata: {
          ...metadata,
          document_analysis: analysis,
        },
      })
      .eq('id', document_id)

    // --- Store analysis insights as vector chunks for RAG search ---
    const analysisChunks = buildAnalysisChunks(doc.file_name, synthesis, visualAnalysis)

    if (analysisChunks.length > 0) {
      console.log(`[Doc Analyze] Storing ${analysisChunks.length} analysis chunks in vector store for ${doc.file_name}`)

      // Smart chunking: only split sections that exceed 1200 chars, preserve small ones as-is
      const ANALYSIS_SPLIT_THRESHOLD = 1200
      const allChunks: Array<{ content: string; metadata: { chunk_index: number; char_start: number; char_end: number; section_type?: string; [key: string]: any } }> = []
      let chunkIdx = 0

      for (const text of analysisChunks) {
        // Extract section type from [Section: fileName] header
        const sectionType = extractSectionType(text)

        if (text.length <= ANALYSIS_SPLIT_THRESHOLD) {
          allChunks.push({
            content: text,
            metadata: { chunk_index: chunkIdx, char_start: 0, char_end: text.length, source_file: doc.file_name, section_type: sectionType },
          })
          chunkIdx++
        } else {
          const subChunks = chunkText(text, { chunkSize: 1000, chunkOverlap: 100, sourceFile: doc.file_name })
          for (const sub of subChunks) {
            sub.metadata.chunk_index = chunkIdx
            sub.metadata.section_type = sectionType
            allChunks.push(sub)
            chunkIdx++
          }
        }
      }

      const embeddings = await generateEmbeddingsBatched(allChunks.map(c => c.content), 20)
      // Offset by existing chunk_count to avoid key collisions
      const existingChunks = (doc as any).chunk_count || 0
      const stored = await storeChunkVectors(allChunks, embeddings, {
        document_id: doc.id,
        user_id: user.id,
        file_name: doc.file_name,
        file_type: doc.file_type as string,
      }, existingChunks, 'analysis')
      console.log(`[Doc Analyze] Stored ${stored} analysis vectors for ${doc.file_name}`)

      // Update chunk count to include analysis chunks
      const currentDoc = await serviceClient
        .from('brand_documents')
        .select('chunk_count')
        .eq('id', document_id)
        .single()
      if (currentDoc.data) {
        await serviceClient
          .from('brand_documents')
          .update({ chunk_count: (currentDoc.data.chunk_count || 0) + stored })
          .eq('id', document_id)
      }
    }

    return NextResponse.json({ success: true, analysis, document_id })
  } catch (error) {
    console.error('[Doc Analyze] Error:', error)
    return NextResponse.json(
      { error: 'Document analysis failed. Please try again.' },
      { status: 500 }
    )
  }
}

/** Map [Header: fileName] patterns to section type slugs for vector metadata. */
const SECTION_TYPE_MAP: Record<string, string> = {
  'document analysis': 'summary',
  'document type': 'summary',
  'key topics': 'key_topics',
  'key insights': 'key_insights',
  'brand elements': 'brand_elements',
  'content structure': 'summary',
  'brand style & personality': 'brand_elements',
  'recommendations': 'recommendations',
  'takeaways': 'takeaways',
  'visual analysis': 'visual_analysis',
}

function extractSectionType(chunkText: string): string | undefined {
  const match = chunkText.match(/^\[([^\]:]+?)(?::|\])/)
  if (!match) return undefined
  const header = match[1].trim().toLowerCase()
  return SECTION_TYPE_MAP[header] || header.replace(/\s+/g, '_')
}
