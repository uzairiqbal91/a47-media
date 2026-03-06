import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { generateStoryboardImage, buildStoryboardPrompt } from '@/lib/ai/dashscope-t2i'

/**
 * POST /api/runs/[id]/storyboard/images
 * Fire-and-forget: generates T2I images for each video beat's visual_description.
 * Updates the storyboard artifact's content.storyboard_images progressively.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params
    const supabase = await createClient()

    // Auth check
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Verify run ownership
    const { data: run, error: runError } = await supabase
      .from('runs')
      .select('id, publisher_id')
      .eq('id', runId)
      .single()

    if (runError || !run) {
      return NextResponse.json({ error: 'Run not found' }, { status: 404 })
    }
    if (run.publisher_id !== user.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Fetch active storyboard artifact
    const { data: artifact, error: artifactError } = await supabase
      .from('artifacts')
      .select('id, content')
      .eq('run_id', runId)
      .eq('artifact_type', 'storyboard')
      .eq('is_active', true)
      .single()

    if (artifactError || !artifact) {
      return NextResponse.json({ error: 'Storyboard not found' }, { status: 404 })
    }

    const storyboard = artifact.content as Record<string, unknown>
    const videoStructure = storyboard?.video_structure as {
      acts?: Array<{
        act_name: string
        beats: Array<{
          beat_number: string
          shot_type?: string
          visual_description: string
        }>
      }>
    } | undefined

    if (!videoStructure?.acts) {
      return NextResponse.json({ error: 'Not a video storyboard' }, { status: 400 })
    }

    // Collect all beats
    const beats: Array<{ key: string; prompt: string }> = []
    for (let actIdx = 0; actIdx < videoStructure.acts.length; actIdx++) {
      const act = videoStructure.acts[actIdx]
      for (let beatIdx = 0; beatIdx < act.beats.length; beatIdx++) {
        const beat = act.beats[beatIdx]
        if (beat.visual_description) {
          beats.push({
            key: `act-${actIdx}-beat-${beatIdx}`,
            prompt: buildStoryboardPrompt(beat.visual_description, beat.shot_type),
          })
        }
      }
    }

    if (beats.length === 0) {
      return NextResponse.json({ success: true, message: 'No beats with visual descriptions' })
    }

    // Return immediately, generate in background
    generateStoryboardImagesBackground(artifact.id, runId, beats)
      .catch(err => console.error('[Storyboard Images] Background generation failed:', err))

    return NextResponse.json({
      success: true,
      totalBeats: beats.length,
      status: 'generating',
    })
  } catch (error) {
    console.error('[Storyboard Images] Error:', error)
    return NextResponse.json(
      { error: 'Failed to start storyboard image generation.' },
      { status: 500 }
    )
  }
}

/**
 * GET /api/runs/[id]/storyboard/images
 * Poll for storyboard image generation progress.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params
    const supabase = await createClient()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: artifact } = await supabase
      .from('artifacts')
      .select('content')
      .eq('run_id', runId)
      .eq('artifact_type', 'storyboard')
      .eq('is_active', true)
      .single()

    if (!artifact) {
      return NextResponse.json({ error: 'Storyboard not found' }, { status: 404 })
    }

    const content = artifact.content as Record<string, unknown>
    const images = (content?.storyboard_images || {}) as Record<string, string>

    return NextResponse.json({ images })
  } catch (error) {
    console.error('[Storyboard Images Poll] Error:', error)
    return NextResponse.json({ error: 'Failed to fetch storyboard images' }, { status: 500 })
  }
}

/** Background: generate images with concurrency limit, update artifact progressively */
async function generateStoryboardImagesBackground(
  artifactId: string,
  runId: string,
  beats: Array<{ key: string; prompt: string }>
): Promise<void> {
  const serviceClient = await createServiceClient()
  const images: Record<string, string> = {}
  const CONCURRENCY = 3

  // Process in batches of CONCURRENCY
  for (let i = 0; i < beats.length; i += CONCURRENCY) {
    const batch = beats.slice(i, i + CONCURRENCY)

    const results = await Promise.allSettled(
      batch.map(async (beat) => {
        try {
          // Generate image via DashScope T2I (1440x1080 = 4:3 landscape)
          const dashscopeUrl = await generateStoryboardImage(beat.prompt, 1440, 1080)

          // Download and upload to Supabase storage
          const imageResponse = await fetch(dashscopeUrl)
          if (!imageResponse.ok) throw new Error(`Failed to download: ${imageResponse.status}`)

          const imageBuffer = await imageResponse.arrayBuffer()
          const storagePath = `storyboard/${runId}/${beat.key}.jpg`

          const { error: uploadError } = await serviceClient.storage
            .from('hero-images')
            .upload(storagePath, new Uint8Array(imageBuffer), {
              contentType: 'image/jpeg',
              upsert: true,
            })

          if (uploadError) {
            console.error(`[Storyboard Images] Upload failed for ${beat.key}:`, uploadError)
            return { key: beat.key, url: null }
          }

          const { data: urlData } = serviceClient.storage
            .from('hero-images')
            .getPublicUrl(storagePath)

          return { key: beat.key, url: urlData.publicUrl }
        } catch (err) {
          console.error(`[Storyboard Images] Failed for ${beat.key}:`, err)
          return { key: beat.key, url: null }
        }
      })
    )

    // Collect successful results
    for (const result of results) {
      if (result.status === 'fulfilled' && result.value.url) {
        images[result.value.key] = result.value.url
      }
    }

    // Update artifact progressively after each batch
    const { data: currentArtifact } = await serviceClient
      .from('artifacts')
      .select('content')
      .eq('id', artifactId)
      .single()

    if (currentArtifact) {
      const updatedContent = {
        ...(currentArtifact.content as Record<string, unknown>),
        storyboard_images: { ...images },
      }

      await serviceClient
        .from('artifacts')
        .update({ content: updatedContent })
        .eq('id', artifactId)
    }
  }

  console.log(`[Storyboard Images] Complete: ${Object.keys(images).length}/${beats.length} images generated for run ${runId}`)
}
