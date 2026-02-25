import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse, BRAND_SYNTHESIS_SYSTEM_PROMPT } from '@/lib/ai'
import { generateEmbedding } from '@/lib/rag/embeddings'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import type { LensData } from '@/components/lens/StructuredLensEditor'

export const maxDuration = 60

interface LensVersionRow {
  id: string
  json_payload: Record<string, unknown>
}

/**
 * Generate or retrieve brand knowledge synthesis.
 *
 * GET  /api/rag/synthesis           — returns cached synthesis from publishers.brand_synthesis
 * POST /api/rag/synthesis           — regenerates synthesis from RAG chunks + lens, stores in publishers.brand_synthesis
 * Body: { lens_id?: string }
 */
export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: publisher, error } = await supabase
      .from('publishers')
      .select('brand_synthesis')
      .eq('id', user.id)
      .single()

    if (error) {
      return NextResponse.json({ error: 'Failed to fetch synthesis' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      synthesis: publisher?.brand_synthesis || null,
    })
  } catch (error) {
    console.error('[BrandSynthesis] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch synthesis' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json().catch(() => ({}))
    const lensId = body.lens_id as string | undefined

    // 1. Fetch all brand document chunks via RAG
    const serviceClient = await createServiceClient()

    // Get a broad embedding from a general brand query to pull diverse chunks
    let brandChunks: { content: string; file_name: string }[] = []
    try {
      const queryEmbedding = await generateEmbedding(
        'brand identity voice values audience content guidelines themes'
      )

      const { data: ragResults } = await serviceClient
        .rpc('search_brand_knowledge', {
          query_embedding: JSON.stringify(queryEmbedding),
          match_user_id: user.id,
          match_count: 20,
          match_threshold: 0.15, // Lower threshold to get broader coverage
        })

      if (ragResults && ragResults.length > 0) {
        brandChunks = ragResults.map((r: { content: string; file_name: string }) => ({
          content: r.content,
          file_name: r.file_name,
        }))
      }
    } catch (err) {
      console.warn('[BrandSynthesis] RAG query failed:', err)
    }

    if (brandChunks.length === 0) {
      return NextResponse.json(
        { error: 'No brand documents found. Upload documents first.' },
        { status: 400 }
      )
    }

    // 2. Fetch lens data (optional but enriches synthesis)
    let lensMarkdown = ''
    if (lensId) {
      const { data: lenses } = await supabase
        .from('lenses')
        .select(`
          id, name,
          lens_versions!inner (
            id, json_payload
          )
        `)
        .eq('publisher_id', user.id)
        .eq('id', lensId)
        .eq('lens_versions.is_current', true)
        .eq('lens_versions.is_definitive', true)
        .limit(1)

      if (lenses && lenses.length > 0) {
        const lensVersion = (lenses[0].lens_versions as LensVersionRow[])?.[0]
        const lensData = lensVersion?.json_payload as unknown as LensData | undefined
        if (lensData) {
          lensMarkdown = lensDataToMarkdown(lensData)
        }
      }
    }

    // 3. Build input for synthesis
    const documentSections = brandChunks
      .map((chunk, i) => `### Document ${i + 1} (${chunk.file_name})\n${chunk.content}`)
      .join('\n\n')

    // Cap at 8000 chars to avoid prompt bloat
    const cappedDocuments = documentSections.length > 8000
      ? documentSections.slice(0, 8000) + '\n\n[... additional documents truncated]'
      : documentSections

    const userInput = `## Uploaded Brand Documents\n\n${cappedDocuments}${
      lensMarkdown ? `\n\n## House Lens (Brand Voice Profile)\n\n${lensMarkdown}` : ''
    }\n\nAnalyze these brand documents and produce a structured brand knowledge profile.`

    console.log(`[BrandSynthesis] Synthesizing from ${brandChunks.length} chunks${lensMarkdown ? ' + lens' : ''}`)

    // 4. Call Claude for synthesis
    const response = await callOpenRouter(
      BRAND_SYNTHESIS_SYSTEM_PROMPT,
      userInput,
      { temperature: 0.3, maxTokens: 2048 }
    )

    let synthesis: Record<string, unknown>
    try {
      synthesis = parseAIResponse(response) as Record<string, unknown>
    } catch {
      // Fallback: try to extract JSON from response
      const jsonMatch = response.match(/\{[\s\S]*\}/)
      if (jsonMatch) {
        synthesis = JSON.parse(jsonMatch[0])
      } else {
        console.error('[BrandSynthesis] Failed to parse response:', response.substring(0, 500))
        return NextResponse.json({ error: 'Failed to parse synthesis' }, { status: 500 })
      }
    }

    // Add metadata
    synthesis.generated_at = new Date().toISOString()
    synthesis.document_count = brandChunks.length
    synthesis.lens_used = !!lensMarkdown

    // 5. Store in publishers.brand_synthesis
    const { error: updateError } = await supabase
      .from('publishers')
      .update({ brand_synthesis: synthesis })
      .eq('id', user.id)

    if (updateError) {
      console.error('[BrandSynthesis] Failed to store:', updateError)
      return NextResponse.json({ error: 'Failed to store synthesis' }, { status: 500 })
    }

    console.log('[BrandSynthesis] Synthesis stored successfully')

    return NextResponse.json({
      success: true,
      synthesis,
    })
  } catch (error) {
    console.error('[BrandSynthesis] POST error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Synthesis failed' },
      { status: 500 }
    )
  }
}
