export const maxDuration = 300

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, callOpenRouterVision, parseAIResponse, YOUTUBE_VISION_MODEL, GEMINI_FLASH_MODEL } from '@/lib/ai'
import { YOUTUBE_FRAME_ANALYSIS_PROMPT, YOUTUBE_SYNTHESIS_PROMPT } from '@/lib/ai/youtube-prompts'
import { YOUTUBE_RECREATION_PROMPT } from '@/lib/ai/document-prompts'
import { chunkText } from '@/lib/rag/chunker'
import { generateEmbeddingsBatched } from '@/lib/rag/embeddings'
import { storeChunkVectors } from '@/lib/rag/vector-store'
import { smartChunkAnalysisTexts } from '@/lib/rag/analysis-chunks'
import type { YouTubeVideoMetadata, YouTubeVisualAnalysis, YouTubeSynthesis, YouTubeAnalysis } from '@/types/brand-rag'
import type { SupabaseClient } from '@supabase/supabase-js'

const VIDEO_WORKER_URL = process.env.VIDEO_WORKER_URL || 'http://72.62.254.27:3100'
const VIDEO_WORKER_SECRET = process.env.VIDEO_WORKER_SECRET || ''

interface FrameData {
  timestamp: number
  base64: string
}

// Re-use YouTubeVideoMetadata from brand-rag types
type VideoMetadata = YouTubeVideoMetadata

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
 * Each data source is INDEPENDENT — we proceed with whatever we can get.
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

    // Clean URL: strip timestamp and other non-essential params
    const cleanedUrl = cleanYouTubeUrl(url)
    const videoId = extractVideoId(cleanedUrl)
    console.log(`[YouTube] Analyzing: ${cleanedUrl} (videoId: ${videoId})`)

    // Run ALL data sources in parallel — each is independent
    const [transcriptResult, oembedResult, framesResult, scraperResult] = await Promise.allSettled([
      fetchTranscriptLibrary(cleanedUrl),
      fetchOEmbed(cleanedUrl),
      extractFrames(cleanedUrl),
      videoId ? fetchTranscriptScrape(videoId) : Promise.reject(new Error('no videoId')),
    ])

    // Gather transcript: prefer library, fallback to scraper
    let transcript: { text: string; segments: number } | null = null
    if (transcriptResult.status === 'fulfilled' && transcriptResult.value) {
      transcript = transcriptResult.value
      console.log(`[YouTube] Transcript from library: ${transcript.segments} segments`)
    } else if (scraperResult.status === 'fulfilled' && scraperResult.value) {
      transcript = scraperResult.value
      console.log(`[YouTube] Transcript from scraper: ${transcript.segments} segments`)
    }

    const oembed = oembedResult.status === 'fulfilled' ? oembedResult.value : null
    const framesData = framesResult.status === 'fulfilled' ? framesResult.value : null

    // Log what we got and what failed
    if (transcriptResult.status === 'rejected') {
      console.warn('[YouTube] Library transcript failed:', transcriptResult.reason?.message || transcriptResult.reason)
    }
    if (scraperResult.status === 'rejected') {
      console.warn('[YouTube] Scraper transcript failed:', scraperResult.reason?.message || scraperResult.reason)
    }
    if (!framesData) {
      console.warn('[YouTube] Frame extraction returned no data')
    }

    console.log(`[YouTube] Data sources: transcript=${!!transcript}, frames=${framesData?.frames.length || 0}, oembed=${!!oembed}`)

    // We proceed with WHATEVER we have — even just oembed metadata
    // Only fail if we truly have nothing at all (not even oembed)
    if (!transcript && !framesData && !oembed) {
      const serviceClient = await createServiceClient()
      await serviceClient
        .from('brand_documents')
        .update({ status: 'failed', error_message: 'Could not access any data from this video' })
        .eq('id', doc.id)

      return NextResponse.json(
        { error: 'Could not access any data from this video. It may be private, age-restricted, or unavailable.' },
        { status: 422 }
      )
    }

    // Analyze frames with vision AI (if we have frames)
    let visualAnalysis: YouTubeVisualAnalysis | null = null

    if (framesData && framesData.frames.length > 0) {
      const selectedFrames = selectEvenFrames(framesData.frames, 12)
      const images = selectedFrames.map((f) => ({ base64: f.base64, mimeType: 'image/jpeg' }))
      const timestamps = selectedFrames.map((f) => `${Math.floor(f.timestamp / 60)}:${String(f.timestamp % 60).padStart(2, '0')}`).join(', ')

      try {
        const visionResponse = await callOpenRouterVision(
          YOUTUBE_FRAME_ANALYSIS_PROMPT,
          images,
          `These ${selectedFrames.length} frames were extracted at timestamps: ${timestamps}. Analyze all frames together.`,
          { maxTokens: 4096, temperature: 0.3, model: YOUTUBE_VISION_MODEL }
        )
        visualAnalysis = parseAIResponse<YouTubeVisualAnalysis>(visionResponse)
      } catch (err) {
        console.error('[YouTube] Vision analysis failed:', err)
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

    // Synthesize everything with Claude — works with any combination of data
    const dataSources: string[] = []
    if (transcript) dataSources.push('transcript')
    if (visualAnalysis) dataSources.push('visual analysis')
    dataSources.push('metadata') // always have at least oembed

    const synthesisInput = JSON.stringify({
      metadata: videoMeta,
      transcript: transcript ? transcript.text.slice(0, 15000) : '(transcript not available — infer content from title, description, and visual analysis if available)',
      visual_analysis: visualAnalysis || '(visual analysis not available — infer visual style from metadata and transcript if available)',
      available_data_sources: dataSources,
      instructions: 'Provide the BEST possible analysis using whatever data is available. Do NOT say "unable to determine" — instead make educated inferences from the available data. If transcript is missing, infer topics from the title and description. If visual analysis is missing, describe likely visual style based on the content type.',
    })

    let synthesisResult: YouTubeSynthesis | null = null
    try {
      const synthesisResponse = await callOpenRouter(
        YOUTUBE_SYNTHESIS_PROMPT,
        synthesisInput,
        { maxTokens: 4096, temperature: 0.3 }
      )
      synthesisResult = parseAIResponse<YouTubeSynthesis>(synthesisResponse)
    } catch (err) {
      console.error('[YouTube] Synthesis failed:', err)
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
    const analysisPayload = {
      youtube_analysis: analysis,
      source_url: url,
      title: videoMeta.title,
      channel: videoMeta.channel,
      duration: videoMeta.duration,
      thumbnail: videoMeta.thumbnail,
    }

    const { error: updateError } = await serviceClient
      .from('brand_documents')
      .update({
        file_name: `YouTube: ${Array.from(videoMeta.title).slice(0, 80).join('')}`,
        status: 'completed',
        metadata: analysisPayload,
      })
      .eq('id', doc.id)

    if (updateError) {
      console.error('[YouTube] Metadata update failed:', updateError.message, updateError.code)
    }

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
      { error: 'YouTube analysis failed. Please try again.' },
      { status: 500 }
    )
  }
}

// ── Helpers ────────────────────────────────────────────────────────────

/**
 * Clean YouTube URL: extract video ID and rebuild a canonical URL.
 */
function cleanYouTubeUrl(url: string): string {
  try {
    const parsed = new URL(url)

    if (parsed.hostname === 'youtu.be') {
      const videoId = parsed.pathname.slice(1).split('/')[0]
      if (videoId && videoId.length === 11) {
        return `https://www.youtube.com/watch?v=${videoId}`
      }
    }

    const videoId = parsed.searchParams.get('v')
    if (videoId) {
      return `https://www.youtube.com/watch?v=${videoId}`
    }

    const embedMatch = parsed.pathname.match(/\/(?:embed|v)\/([^/?]+)/)
    if (embedMatch?.[1]) {
      return `https://www.youtube.com/watch?v=${embedMatch[1]}`
    }

    return url
  } catch {
    return url
  }
}

function extractVideoId(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.searchParams.get('v') || null
  } catch {
    return null
  }
}

/**
 * Method 1: youtube-transcript library (works for most videos with captions)
 */
async function fetchTranscriptLibrary(url: string): Promise<{ text: string; segments: number }> {
  const { YoutubeTranscript } = await import('youtube-transcript')

  // Try default language first
  try {
    const transcript = await YoutubeTranscript.fetchTranscript(url)
    if (transcript.length === 0) throw new Error('Empty transcript returned')
    const text = transcript.map((t: any) => t.text).join(' ')
    return { text, segments: transcript.length }
  } catch (firstError: any) {
    console.warn(`[YouTube] Library default lang failed: ${firstError.message}`)

    // Try common language codes as fallback
    for (const lang of ['en', 'en-US', 'ar', 'hi', 'es', 'fr', 'de', 'pt', 'ja', 'ko', 'zh']) {
      try {
        const transcript = await YoutubeTranscript.fetchTranscript(url, { lang })
        if (transcript.length > 0) {
          const text = transcript.map((t: any) => t.text).join(' ')
          console.log(`[YouTube] Library got transcript with lang=${lang} (${transcript.length} segments)`)
          return { text, segments: transcript.length }
        }
      } catch {
        // Try next language
      }
    }

    throw firstError
  }
}

/**
 * Method 2: Direct YouTube page scrape for transcript data.
 * Fetches the watch page HTML, extracts captions URL from ytInitialPlayerResponse,
 * then fetches the actual transcript XML/JSON.
 */
async function fetchTranscriptScrape(videoId: string): Promise<{ text: string; segments: number }> {
  // Fetch the YouTube watch page
  const pageRes = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(15_000),
  })

  if (!pageRes.ok) throw new Error(`YouTube page returned ${pageRes.status}`)

  const html = await pageRes.text()

  // Strategy 1: Extract captionTracks from the page (most reliable regex)
  const captionTracksMatch = html.match(/"captionTracks"\s*:\s*(\[.*?\])/)
  if (captionTracksMatch) {
    try {
      const tracks = JSON.parse(captionTracksMatch[1])
      if (tracks.length > 0) {
        // Prefer English, then auto-generated, then first available
        const enTrack = tracks.find((t: any) => t.languageCode === 'en' || t.languageCode?.startsWith('en'))
        const autoTrack = tracks.find((t: any) => t.kind === 'asr')
        const track = enTrack || autoTrack || tracks[0]

        console.log(`[YouTube] Found caption track: lang=${track.languageCode}, kind=${track.kind || 'manual'}`)
        return await fetchCaptionTrack(track.baseUrl)
      }
    } catch (e) {
      console.warn('[YouTube] Failed to parse captionTracks:', e)
    }
  }

  // Strategy 2: Extract full ytInitialPlayerResponse and dig into captions
  // Use a greedy match up to the closing pattern
  const playerMatch = html.match(/ytInitialPlayerResponse\s*=\s*(\{.*?\});\s*(?:var|let|const|<\/script)/)
  if (playerMatch) {
    try {
      const playerData = JSON.parse(playerMatch[1])
      const captionTracks = playerData?.captions?.playerCaptionsTracklistRenderer?.captionTracks

      if (captionTracks && captionTracks.length > 0) {
        const enTrack = captionTracks.find((t: any) =>
          t.languageCode === 'en' || t.languageCode?.startsWith('en')
        )
        const track = enTrack || captionTracks[0]
        return await fetchCaptionTrack(track.baseUrl)
      }
    } catch {
      // JSON too large or malformed — fall through
    }
  }

  // Strategy 3: Try YouTube's timedtext API directly (works for auto-generated captions)
  for (const lang of ['en', 'ar', 'hi', 'es', 'fr']) {
    try {
      const ttResult = await fetchTimedText(videoId, lang)
      if (ttResult) return ttResult
    } catch {
      // Try next
    }
  }

  throw new Error('No captions found via any scrape method')
}

/**
 * Fetch captions via YouTube's timedtext API (works for auto-generated captions)
 */
async function fetchTimedText(videoId: string, lang: string): Promise<{ text: string; segments: number } | null> {
  // Try json3 format first (more reliable parsing)
  const jsonUrl = `https://www.youtube.com/api/timedtext?v=${videoId}&lang=${lang}&fmt=json3`
  try {
    const res = await fetch(jsonUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(8_000),
    })
    if (res.ok) {
      const data = await res.json()
      if (data.events && data.events.length > 0) {
        const segments = data.events
          .filter((e: any) => e.segs && e.segs.length > 0)
          .map((e: any) => e.segs.map((s: any) => s.utf8 || '').join(''))
          .filter((t: string) => t.trim())
        if (segments.length > 0) {
          console.log(`[YouTube] Got timedtext json3 lang=${lang}: ${segments.length} segments`)
          return { text: segments.join(' '), segments: segments.length }
        }
      }
    }
  } catch {
    // Fall through to XML format
  }

  // Fallback to XML format
  const xmlUrl = `https://www.youtube.com/api/timedtext?v=${videoId}&lang=${lang}`
  try {
    const res = await fetch(xmlUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(8_000),
    })
    if (res.ok) {
      const xml = await res.text()
      const result = parseCaptionXML(xml)
      if (result) {
        console.log(`[YouTube] Got timedtext XML lang=${lang}: ${result.segments} segments`)
        return result
      }
    }
  } catch {
    // No luck
  }

  return null
}

async function fetchCaptionTrack(baseUrl: string): Promise<{ text: string; segments: number }> {
  // Try json3 format first — much more reliable than XML parsing
  const json3Url = baseUrl.includes('fmt=') ? baseUrl.replace(/fmt=[^&]+/, 'fmt=json3') : `${baseUrl}&fmt=json3`

  try {
    const jsonRes = await fetch(json3Url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(10_000),
    })

    if (jsonRes.ok) {
      const data = await jsonRes.json()
      if (data.events && data.events.length > 0) {
        const segments = data.events
          .filter((e: any) => e.segs && e.segs.length > 0)
          .map((e: any) => e.segs.map((s: any) => s.utf8 || '').join(''))
          .filter((t: string) => t.trim())

        if (segments.length > 0) {
          return { text: segments.join(' '), segments: segments.length }
        }
      }
    }
  } catch {
    // Fall through to XML
  }

  // Fallback: fetch as XML
  const xmlUrl = baseUrl.includes('fmt=') ? baseUrl.replace(/fmt=[^&]+/, '') : baseUrl

  const captionRes = await fetch(xmlUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    signal: AbortSignal.timeout(10_000),
  })

  if (!captionRes.ok) throw new Error(`Caption fetch returned ${captionRes.status}`)

  const xml = await captionRes.text()
  const result = parseCaptionXML(xml)
  if (!result) throw new Error('Could not parse caption response')
  return result
}

/**
 * Parse caption XML/transcript in various YouTube formats
 */
function parseCaptionXML(xml: string): { text: string; segments: number } | null {
  // Format 1: <text start="..." dur="...">content</text>
  let textMatches = xml.match(/<text[^>]*>([^<]*)<\/text>/g)

  // Format 2: <p t="..." d="...">content</p> (srv3 format)
  if (!textMatches || textMatches.length === 0) {
    textMatches = xml.match(/<p[^>]*>([^<]*)<\/p>/g)
  }

  // Format 3: <s p="...">content</s>
  if (!textMatches || textMatches.length === 0) {
    textMatches = xml.match(/<s[^>]*>([^<]*)<\/s>/g)
  }

  if (!textMatches || textMatches.length === 0) {
    return null
  }

  const segments = textMatches.map((match) => {
    const content = match.replace(/<[^>]+>/g, '')
    return decodeHTMLEntities(content).trim()
  }).filter(Boolean)

  if (segments.length === 0) return null

  return { text: segments.join(' '), segments: segments.length }
}

function decodeHTMLEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/\n/g, ' ')
}

interface OEmbedResponse {
  title?: string
  author_name?: string
  thumbnail_url?: string
}

async function fetchOEmbed(url: string): Promise<OEmbedResponse | null> {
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
      console.error('[YouTube] Frame extraction worker error:', res.status, err)
      return null
    }

    const data = await res.json()
    if (!data.frames || data.frames.length === 0) {
      console.warn('[YouTube] Worker returned 0 frames')
      return null
    }

    return data
  } catch (err) {
    console.error('[YouTube] Frame extraction request failed:', err)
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
  analysis: YouTubeAnalysis,
  serviceClient: SupabaseClient
) {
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

  let totalChunks = chunks.length

  // Generate recreation prompts from visual analysis (if available)
  if (analysis.visual_analysis) {
    try {
      console.log(`[YouTube RAG] Generating recreation prompts for "${title}"`)
      const recreationInput = [
        `Video: ${title}`,
        `\n--- VISUAL ANALYSIS ---\n${JSON.stringify(analysis.visual_analysis, null, 2)}`,
      ].join('\n')

      const recreationResult = await callOpenRouter(
        YOUTUBE_RECREATION_PROMPT,
        recreationInput,
        { maxTokens: 2048, temperature: 0.4, model: GEMINI_FLASH_MODEL }
      )
      const parsed = parseAIResponse(recreationResult) as { image_prompt?: string; video_prompt?: string } | null

      if (parsed && (parsed.image_prompt || parsed.video_prompt)) {
        // Build recreation chunks with [Visual/Video Recreation Prompt: ...] headers
        // These get stype='visual_prompt' via SECTION_TYPE_MAP in analysis-chunks.ts
        const recreationChunkTexts: string[] = []
        if (parsed.image_prompt) {
          recreationChunkTexts.push(`[Visual Recreation Prompt: YouTube: ${title}]\n${parsed.image_prompt}`)
        }
        if (parsed.video_prompt) {
          recreationChunkTexts.push(`[Video Recreation Prompt: YouTube: ${title}]\n${parsed.video_prompt}`)
        }

        const recChunks = smartChunkAnalysisTexts(recreationChunkTexts, `YouTube: ${title}`)
        const recEmbeddings = await generateEmbeddingsBatched(recChunks.map(c => c.content), 5)
        const recStored = await storeChunkVectors(recChunks, recEmbeddings, {
          document_id: documentId,
          user_id: userId,
          file_name: `YouTube: ${title}`,
          file_type: 'youtube',
        }, chunks.length, 'analysis')

        totalChunks += recStored
        console.log(`[YouTube RAG] Recreation prompts stored: ${recStored} chunks (image=${!!parsed.image_prompt}, video=${!!parsed.video_prompt})`)
      }
    } catch (recErr) {
      // Recreation prompts are optional — don't fail YouTube indexing
      console.warn('[YouTube RAG] Recreation prompt generation failed:', recErr instanceof Error ? recErr.message : recErr)
    }
  }

  await serviceClient
    .from('brand_documents')
    .update({ status: 'completed', chunk_count: totalChunks })
    .eq('id', documentId)

  console.log(`[YouTube RAG] Indexed ${totalChunks} chunks for "${title}"`)
}
