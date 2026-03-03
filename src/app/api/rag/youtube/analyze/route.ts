import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, callOpenRouterVision, parseAIResponse } from '@/lib/ai/openrouter'
import { YOUTUBE_FRAME_ANALYSIS_PROMPT, YOUTUBE_SYNTHESIS_PROMPT } from '@/lib/ai/youtube-prompts'
import { chunkText } from '@/lib/rag/chunker'
import { generateEmbeddingsBatched } from '@/lib/rag/embeddings'
import { storeChunkVectors } from '@/lib/rag/vector-store'

const VIDEO_WORKER_URL = process.env.VIDEO_WORKER_URL || 'http://72.62.254.27:3100'
const VIDEO_WORKER_SECRET = process.env.VIDEO_WORKER_SECRET || ''

interface FrameData {
  timestamp: number
  base64: string
}

interface VideoMetadata {
  title: string
  channel: string
  duration: number
  resolution: string
  thumbnail: string
  upload_date: string
  view_count: number
  description: string
}

function isYouTubeUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return (
      parsed.hostname === 'www.youtube.com' ||
      parsed.hostname === 'youtube.com' ||
      parsed.hostname === 'youtu.be' ||
      parsed.hostname === 'm.youtube.com'
    )
  } catch {
    return false
  }
}

/**
 * Analyze a YouTube video: transcript + frames + vision AI + synthesis
 * POST /api/rag/youtube/analyze
 * Body: { url: string }
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { url } = await request.json()

    if (!url || !isYouTubeUrl(url)) {
      return NextResponse.json(
        { error: 'Please provide a valid YouTube URL' },
        { status: 400 }
      )
    }

    // Create brand_documents record immediately
    const { data: doc, error: dbError } = await supabase
      .from('brand_documents')
      .insert({
        user_id: user.id,
        file_name: `YouTube: ${url.slice(0, 60)}`,
        file_type: 'youtube',
        source_url: url,
        status: 'processing',
      })
      .select()
      .single()

    if (dbError) {
      console.error('DB insert error:', dbError)
      return NextResponse.json({ error: 'Failed to create document record' }, { status: 500 })
    }

    // Run transcript, metadata, and frame extraction in parallel
    const [transcriptResult, oembedResult, framesResult] = await Promise.allSettled([
      fetchTranscript(url),
      fetchOEmbed(url),
      extractFrames(url),
    ])

    const transcript = transcriptResult.status === 'fulfilled' ? transcriptResult.value : null
    const oembed = oembedResult.status === 'fulfilled' ? oembedResult.value : null
    const framesData = framesResult.status === 'fulfilled' ? framesResult.value : null

    if (!transcript && !framesData) {
      // Update doc to failed — we need at least one data source
      const serviceClient = await createServiceClient()
      await serviceClient
        .from('brand_documents')
        .update({ status: 'failed', error_message: 'Could not fetch transcript or extract frames' })
        .eq('id', doc.id)

      return NextResponse.json(
        { error: 'Could not fetch transcript or extract video frames. The video may be private or unavailable.' },
        { status: 422 }
      )
    }

    // Analyze frames with vision AI (if we have frames)
    let visualAnalysis: Record<string, any> | null = null

    if (framesData && framesData.frames.length > 0) {
      // Send up to 12 evenly-spaced frames to vision model
      const selectedFrames = selectEvenFrames(framesData.frames, 12)
      const images = selectedFrames.map((f) => ({ base64: f.base64, mimeType: 'image/jpeg' }))

      const timestamps = selectedFrames.map((f) => `${Math.floor(f.timestamp / 60)}:${String(f.timestamp % 60).padStart(2, '0')}`).join(', ')

      try {
        const visionResponse = await callOpenRouterVision(
          YOUTUBE_FRAME_ANALYSIS_PROMPT,
          images,
          `These ${selectedFrames.length} frames were extracted at timestamps: ${timestamps}. Analyze all frames together.`,
          { maxTokens: 4096, temperature: 0.3 }
        )

        visualAnalysis = parseAIResponse(visionResponse)
      } catch (err) {
        console.error('Vision analysis failed:', err)
        // Continue without visual analysis — transcript alone is still valuable
      }
    }

    // Combine metadata from oembed + worker
    const videoMeta = {
      title: framesData?.metadata?.title || oembed?.title || 'Unknown',
      channel: framesData?.metadata?.channel || oembed?.author_name || 'Unknown',
      duration: framesData?.metadata?.duration || 0,
      resolution: framesData?.metadata?.resolution || '',
      thumbnail: framesData?.metadata?.thumbnail || oembed?.thumbnail_url || '',
      upload_date: framesData?.metadata?.upload_date || '',
      view_count: framesData?.metadata?.view_count || 0,
      description: framesData?.metadata?.description || '',
    }

    // Synthesize everything with Claude
    const synthesisInput = JSON.stringify({
      metadata: videoMeta,
      transcript: transcript ? transcript.text.slice(0, 15000) : '(transcript not available)',
      visual_analysis: visualAnalysis || '(visual analysis not available)',
    })

    let synthesisResult: Record<string, any> | null = null
    try {
      const synthesisResponse = await callOpenRouter(
        YOUTUBE_SYNTHESIS_PROMPT,
        synthesisInput,
        { maxTokens: 4096, temperature: 0.3 }
      )
      synthesisResult = parseAIResponse(synthesisResponse)
    } catch (err) {
      console.error('Synthesis failed:', err)
    }

    // Build the full analysis object
    const analysis = {
      url,
      metadata: videoMeta,
      transcript: transcript ? { text: transcript.text, segments: transcript.segments } : null,
      visual_analysis: visualAnalysis,
      synthesis: synthesisResult,
      frame_count: framesData?.frames.length || 0,
      analyzed_at: new Date().toISOString(),
    }

    // Update the document record with analysis in metadata
    const serviceClient = await createServiceClient()
    await serviceClient
      .from('brand_documents')
      .update({
        file_name: `YouTube: ${videoMeta.title.slice(0, 80)}`,
        metadata: {
          youtube_analysis: analysis,
          source_url: url,
          title: videoMeta.title,
          channel: videoMeta.channel,
          duration: videoMeta.duration,
          thumbnail: videoMeta.thumbnail,
        },
      })
      .eq('id', doc.id)

    // Fire-and-forget: chunk + embed for RAG indexing
    indexYouTubeForRAG(doc.id, user.id, videoMeta.title, analysis, serviceClient).catch((err) => {
      console.error('YouTube RAG indexing failed:', err)
      serviceClient
        .from('brand_documents')
        .update({ status: 'failed', error_message: 'RAG indexing failed' })
        .eq('id', doc.id)
    })

    return NextResponse.json({
      success: true,
      document_id: doc.id,
      analysis,
    })
  } catch (error) {
    console.error('YouTube analysis error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'YouTube analysis failed' },
      { status: 500 }
    )
  }
}

// ── Helpers ────────────────────────────────────────────────────────────

async function fetchTranscript(url: string): Promise<{ text: string; segments: number }> {
  const { YoutubeTranscript } = await import('youtube-transcript')
  const transcript = await YoutubeTranscript.fetchTranscript(url)
  const text = transcript.map((t: any) => t.text).join(' ')
  return { text, segments: transcript.length }
}

async function fetchOEmbed(url: string): Promise<any> {
  const res = await fetch(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
    { signal: AbortSignal.timeout(10_000) }
  )
  if (!res.ok) return null
  return res.json()
}

async function extractFrames(
  url: string
): Promise<{ frames: FrameData[]; metadata: VideoMetadata } | null> {
  try {
    const res = await fetch(`${VIDEO_WORKER_URL}/extract-frames`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${VIDEO_WORKER_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url, interval: 10 }),
      signal: AbortSignal.timeout(180_000),
    })

    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      console.error('Frame extraction worker error:', err)
      return null
    }

    return res.json()
  } catch (err) {
    console.error('Frame extraction request failed:', err)
    return null
  }
}

function selectEvenFrames(frames: FrameData[], maxCount: number): FrameData[] {
  if (frames.length <= maxCount) return frames
  const step = frames.length / maxCount
  const selected: FrameData[] = []
  for (let i = 0; i < maxCount; i++) {
    selected.push(frames[Math.floor(i * step)])
  }
  return selected
}

async function indexYouTubeForRAG(
  documentId: string,
  userId: string,
  title: string,
  analysis: any,
  serviceClient: any
) {
  // Build a text document from the analysis for chunking
  const parts: string[] = []

  parts.push(`YouTube Video: ${title}`)

  if (analysis.metadata) {
    parts.push(`Channel: ${analysis.metadata.channel}`)
    if (analysis.metadata.description) {
      parts.push(`Description: ${analysis.metadata.description}`)
    }
  }

  if (analysis.synthesis) {
    const s = analysis.synthesis
    if (s.summary) parts.push(`Summary: ${s.summary}`)
    if (s.content_analysis) {
      if (s.content_analysis.main_topics) parts.push(`Topics: ${s.content_analysis.main_topics.join(', ')}`)
      if (s.content_analysis.key_points) parts.push(`Key Points:\n${s.content_analysis.key_points.map((p: string) => `- ${p}`).join('\n')}`)
    }
    if (s.brand_elements) {
      if (s.brand_elements.visual_identity) parts.push(`Visual Identity: ${s.brand_elements.visual_identity}`)
      if (s.brand_elements.verbal_identity) parts.push(`Verbal Identity: ${s.brand_elements.verbal_identity}`)
    }
    if (s.key_quotes) parts.push(`Key Quotes:\n${s.key_quotes.map((q: string) => `"${q}"`).join('\n')}`)
    if (s.recommendations) parts.push(`Recommendations:\n${s.recommendations.map((r: string) => `- ${r}`).join('\n')}`)
  }

  if (analysis.transcript?.text) {
    parts.push(`\nTranscript:\n${analysis.transcript.text}`)
  }

  const fullText = parts.join('\n\n')

  const chunks = chunkText(fullText, {
    chunkSize: 1000,
    chunkOverlap: 200,
    sourceFile: `YouTube: ${title}`,
  })

  if (chunks.length === 0) {
    throw new Error('No chunks generated from YouTube analysis')
  }

  const chunkTexts = chunks.map((c) => c.content)
  const embeddings = await generateEmbeddingsBatched(chunkTexts, 20)

  await storeChunkVectors(chunks, embeddings, {
    document_id: documentId,
    user_id: userId,
    file_name: `YouTube: ${title}`,
    file_type: 'youtube',
  })

  await serviceClient
    .from('brand_documents')
    .update({ status: 'completed', chunk_count: chunks.length })
    .eq('id', documentId)

  console.log(`[YouTube RAG] Indexed ${chunks.length} chunks for "${title}"`)
}
