import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { onContentEdited } from '@/lib/compliance/gate'
import { callOpenRouterImageGen, buildHeroImagePrompt } from '@/lib/ai'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'

/**
 * Regenerate hero image for text content (in-place update, no new version).
 * POST /api/runs/[id]/content/hero-image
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

    // Fetch run with related data
    const { data: run, error: runError } = await supabase
      .from('runs')
      .select(`
        *,
        lens_versions!runs_lens_version_id_fkey (id, json_payload),
        format_specs!runs_format_spec_id_fkey (id, spec_name, format),
        news!runs_news_id_fkey (id, title, summary, deep_research_article)
      `)
      .eq('id', runId)
      .single()

    if (runError || !run) {
      return NextResponse.json({ error: 'Run not found' }, { status: 404 })
    }

    if (run.publisher_id !== user.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Fetch current content output
    const { data: currentOutput, error: outputError } = await supabase
      .from('content_outputs')
      .select('id, content, hero_image')
      .eq('run_id', runId)
      .eq('is_current', true)
      .single()

    if (outputError || !currentOutput) {
      return NextResponse.json(
        { error: 'Content not found. Please generate content first.' },
        { status: 404 }
      )
    }

    if (!currentOutput.hero_image) {
      return NextResponse.json(
        { error: 'This content format does not support hero images.' },
        { status: 400 }
      )
    }

    // Set status to generating immediately
    const serviceClient = await createServiceClient()
    await serviceClient
      .from('content_outputs')
      .update({ hero_image: { status: 'generating' } })
      .eq('id', currentOutput.id)

    // Build prompt from run context + generated content
    const news = run.news
    const parsed = currentOutput.content as Record<string, any>
    const lensMarkdown = run.lens_versions?.json_payload
      ? lensDataToMarkdown(run.lens_versions.json_payload)
      : undefined

    const generatedHeadline = parsed?.content?.title
      || parsed?.content?.hook
      || parsed?.content?.subject_line
      || parsed?.content?.thread_hook
      || news?.title || 'Untitled'
    const keyThemes: string[] = parsed?.content?.tags
      || parsed?.content?.keywords
      || parsed?.quality_checks?.key_themes
      || []

    const heroPrompt = buildHeroImagePrompt(
      news?.title || 'Untitled Article',
      news?.summary || news?.deep_research_article?.slice(0, 500) || '',
      generatedHeadline,
      Array.isArray(keyThemes) ? keyThemes : [],
      lensMarkdown ? lensMarkdown.slice(0, 300) : undefined
    )

    // Return immediately, generate in background
    const contentOutputId = currentOutput.id

    // Compliance (R5): regenerating the hero image voids an existing approval (hero_image is in the
    // approved-artifact hash). The new image lands async, but the intent to change is now. Best-effort.
    try {
      await onContentEdited(serviceClient, contentOutputId, user.id)
    } catch (e) {
      console.error('[Hero Image Regen] compliance onContentEdited failed:', (e as Error).message)
    }

    regenerateHeroImageBackground(contentOutputId, runId, heroPrompt)
      .catch(err => console.error('[Hero Image Regen] Background generation failed:', err))

    return NextResponse.json({ success: true, status: 'generating' })
  } catch (error) {
    console.error('[Hero Image Regen] Error:', error)
    return NextResponse.json(
      { error: 'Failed to regenerate hero image.' },
      { status: 500 }
    )
  }
}

async function regenerateHeroImageBackground(
  contentOutputId: string,
  runId: string,
  prompt: string
): Promise<void> {
  try {
    const { base64Data, mimeType } = await callOpenRouterImageGen(prompt, '4:3')

    const imageBuffer = Buffer.from(base64Data, 'base64')
    const imageBytes = new Uint8Array(imageBuffer)

    const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png'
    const storagePath = `${runId}/hero-regen-${Date.now()}.${ext}`

    const serviceClient = await createServiceClient()

    const { error: uploadError } = await serviceClient.storage
      .from('hero-images')
      .upload(storagePath, imageBytes, {
        contentType: mimeType,
        upsert: false,
      })

    if (uploadError) {
      console.error('[Hero Image Regen] Upload failed:', uploadError)
      await serviceClient
        .from('content_outputs')
        .update({ hero_image: { status: 'failed', error: 'Upload failed' } })
        .eq('id', contentOutputId)
      return
    }

    const { data: urlData } = serviceClient.storage
      .from('hero-images')
      .getPublicUrl(storagePath)

    await serviceClient
      .from('content_outputs')
      .update({
        hero_image: {
          status: 'completed',
          image_url: urlData.publicUrl,
          storage_path: storagePath,
          prompt_used: prompt,
          model: 'google/gemini-3-pro-image-preview',
          mime_type: mimeType,
          generated_at: new Date().toISOString(),
        },
      })
      .eq('id', contentOutputId)

    console.log('[Hero Image Regen] Regenerated successfully for:', contentOutputId)
  } catch (error) {
    console.error('[Hero Image Regen] Generation failed:', error)
    try {
      const serviceClient = await createServiceClient()
      await serviceClient
        .from('content_outputs')
        .update({
          hero_image: {
            status: 'failed',
            error: error instanceof Error ? error.message : 'Image generation failed',
          },
        })
        .eq('id', contentOutputId)
    } catch (updateErr) {
      console.error('[Hero Image Regen] Failed to update status:', updateErr)
    }
  }
}
