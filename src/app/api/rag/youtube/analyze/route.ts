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
    let visualAnalysis: Record<string, any> | null = null

    if (framesData && framesData.frames.length > 0) {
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
 * then fetches the actual transcript XML.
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

  // Extract captions data from the player response
  const playerMatch = html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});/)
    || html.match(/"captions":\s*(\{.+?\}),\s*"videoDetails"/)

  if (!playerMatch) {
    // Try alternate pattern
    const captionsMatch = html.match(/"captionTracks":\s*(\[.+?\])/)
    if (!captionsMatch) throw new Error('No captions data found in page')

    const tracks = JSON.parse(captionsMatch[1])
    if (tracks.length === 0) throw new Error('No caption tracks available')

    return await fetchCaptionTrack(tracks[0].baseUrl)
  }

  try {
    const playerData = JSON.parse(playerMatch[1])
    const captionTracks = playerData?.captions?.playerCaptionsTracklistRenderer?.captionTracks

    if (!captionTracks || captionTracks.length === 0) {
      throw new Error('No caption tracks in player response')
    }

    // Prefer English, then first available
    const enTrack = captionTracks.find((t: any) =>
      t.languageCode === 'en' || t.languageCode?.startsWith('en')
    )
    const track = enTrack || captionTracks[0]

    return await fetchCaptionTrack(track.baseUrl)
  } catch (parseErr: any) {
    // If JSON parse fails, try regex for captionTracks directly
    const captionsMatch = html.match(/"captionTracks":\s*(\[.+?\])/)
    if (!captionsMatch) throw parseErr

    const tracks = JSON.parse(captionsMatch[1])
    if (tracks.length === 0) throw new Error('No caption tracks found')

    return await fetchCaptionTrack(tracks[0].baseUrl)
  }
}

async function fetchCaptionTrack(baseUrl: string): Promise<{ text: string; segments: number }> {
  // baseUrl may or may not have fmt=srv3 — ensure we get XML
  const captionUrl = baseUrl.includes('fmt=') ? baseUrl : `${baseUrl}&fmt=srv3`

  const captionRes = await fetch(captionUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    },
    signal: AbortSignal.timeout(10_000),
  })

  if (!captionRes.ok) throw new Error(`Caption fetch returned ${captionRes.status}`)

  const xml = await captionRes.text()

  // Parse the XML transcript — extract text from <text> tags
  const textMatches = xml.match(/<text[^>]*>([\s\S]*?)<\/text>/g)
  if (!textMatches || textMatches.length === 0) {
    throw new Error('No text segments found in caption XML')
  }

  const segments = textMatches.map((match) => {
    const content = match.replace(/<[^>]+>/g, '')
    return decodeHTMLEntities(content).trim()
  }).filter(Boolean)

  if (segments.length === 0) throw new Error('All caption segments were empty')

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
  analysis: any,
  serviceClient: any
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

  await serviceClient
    .from('brand_documents')
    .update({ status: 'completed', chunk_count: chunks.length })
    .eq('id', documentId)

  console.log(`[YouTube RAG] Indexed ${chunks.length} chunks for "${title}"`)
}
