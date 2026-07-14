import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse, GENERATE_STORYBOARD, buildVideoStoryboardPrompt } from '@/lib/ai'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { parseDurationSeconds } from '@/lib/ai/duration-parser'

/**
 * Generate storyboard for a run based on selected angle and style
 * POST /api/runs/[id]/storyboard
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params
    const supabase = await createClient()

    // Fetch run with all related data
    const { data: run, error: runError } = await supabase
      .from('runs')
      .select(`
        *,
        news!runs_news_id_fkey (
          news_id,
          title,
          deep_research_article,
          sources,
          date
        ),
        lens_versions!runs_lens_version_id_fkey (
          id,
          json_payload,
          lenses!lens_versions_lens_id_fkey (
            id,
            name
          )
        ),
        format_specs!runs_format_spec_id_fkey (
          id,
          spec_name,
          format,
          spec_details
        ),
        video_types (*),
        presenters (*)
      `)
      .eq('id', runId)
      .single()

    if (runError || !run) {
      return NextResponse.json(
        { error: 'Run not found' },
        { status: 404 }
      )
    }

    // Auth + ownership check
    const { data: { user } } = await supabase.auth.getUser()
    if (!user || run.publisher_id !== user.id) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      )
    }

    // Fetch angles artifact
    const { data: anglesArtifact, error: anglesError } = await supabase
      .from('artifacts')
      .select('content')
      .eq('run_id', runId)
      .eq('artifact_type', 'angles')
      .order('created_at', { ascending: false })
      .limit(1)
      .single()

    if (anglesError || !anglesArtifact) {
      return NextResponse.json(
        { error: 'Angles not found. Please generate angles first.' },
        { status: 404 }
      )
    }

    // Get selected angle
    const angles = anglesArtifact.content as any
    const selectedAngleIndex = run.selected_angle_index

    if (selectedAngleIndex === null || selectedAngleIndex === undefined) {
      return NextResponse.json(
        { error: 'No angle selected. Please select an angle first.' },
        { status: 400 }
      )
    }

    const selectedAngle = angles.angle_menu?.[selectedAngleIndex] || angles[selectedAngleIndex]

    // Build user prompt
    const article = run.news
    const lensVersion = run.lens_versions
    const format = run.format_specs

    // Convert json_payload to markdown format for AI prompt
    const lensMarkdown = lensVersion.json_payload
      ? lensDataToMarkdown(lensVersion.json_payload)
      : '(No creator lens defined)'

    // Determine format type for storyboard structure
    const formatType = format.format.toLowerCase() // 'video', 'audio', 'text', or 'graphic'

    // Extract target length/duration from spec_details
    const specDetails = format.spec_details || {}
    const targetLength = specDetails.duration || specDetails.length || specDetails.word_count || format.spec_name

    // Compute video-specific beat guidance (only for video format)
    let videoBeatGuidance = ''
    let durationSec = 0
    let totalWords = 0
    let contentDurationSec = 0
    if (formatType === 'video') {
      durationSec = parseDurationSeconds(specDetails as Record<string, unknown>)

      // Scene count range based on duration
      let sceneRange = '3-5'
      if (durationSec <= 35) sceneRange = '2-3'
      else if (durationSec <= 60) sceneRange = '3-5'
      else if (durationSec <= 90) sceneRange = '4-6'
      else sceneRange = '5-8'

      // Subtract transition overhead from content duration
      // Transition clips (~1s each) are inserted between scenes
      const TRANSITION_DURATION_SEC = 1.0
      const maxScenes = parseInt(sceneRange.split('-')[1], 10) || 5
      const transitionOverhead = (maxScenes - 1) * TRANSITION_DURATION_SEC
      contentDurationSec = Math.max(durationSec - transitionOverhead, durationSec * 0.8)
      totalWords = Math.round(contentDurationSec * 2.5)

      videoBeatGuidance = `
VIDEO TIMING CONTRACT:
- Target total duration: ${durationSec}s (including ~${Math.round(transitionOverhead)}s for branded transitions between scenes)
- Content duration: ${contentDurationSec}s (narration + visuals)
- Scene count: ${sceneRange} scenes
- Total word budget: ${totalWords} words (HARD TARGET, ±5% tolerance = ${Math.round(totalWords * 0.95)}-${Math.round(totalWords * 1.05)} words)
- Words per second: 2.5 (TTS calibration rate)
- Per scene: 5-10s duration
- Timestamps MUST be contiguous and sum to EXACTLY ${contentDurationSec}s
- Narration MUST be complete, speakable, TTS-ready text — NOT summaries or outlines

WORD-TO-DURATION TABLE:
| Scene Duration | Target Words |
|---------------|-------------|
| 5s            | 12-13       |
| 6s            | 15          |
| 7s            | 17-18       |
| 8s            | 20          |
| 9s            | 22-23       |
| 10s           | 25          |
`
    }

    // Brand RAG is gone. Its retrieval was scoped to a PUBLISHER, so every document a staff
    // member had uploaded — for ANY client — was pooled into one index. Now that any staff
    // member can act in any client workspace, that pool would bleed one client's brand into
    // another's content.
    //
    // The `brandContext` seam stays. It is what the Editorial Guideline refills, per client,
    // once the brand kit lands — tearing the plumbing out here would only mean rebuilding it.
    const brandContext = ''

    // Build format-specific user prompt
    const isVideo = formatType === 'video'
    const videoType = run.video_types as any

    const userPrompt = isVideo
      ? `
Base Article:
Title: ${article.title}
Sources: ${JSON.stringify(article.sources)}
Published: ${new Date(article.date).toLocaleDateString()}

Full Article Content:
${article.deep_research_article}

---

## CREATOR LENS
${lensMarkdown}
${brandContext ? `\n${brandContext}\n` : ''}
---

Video Format Specification:
Format Name: ${format.spec_name}
Video Style: ${videoType?.name || 'AI Presenter + B-Roll'}
Worker Mode: ${videoType?.worker_mode || 'presenter'}
Detailed Specs: ${JSON.stringify(specDetails, null, 2)}
${videoBeatGuidance}
---

Selected Angle:
${JSON.stringify(selectedAngle, null, 2)}

---

Generate a production-ready video storyboard for this story.

CRITICAL REQUIREMENTS:
1. Design the best narrative structure for this story + angle + creator voice + duration.
2. Write FINAL TTS-ready dialogue in each beat's narration field — every word will be spoken aloud exactly as written by text-to-speech. There is NO expansion step after you.
3. Hit the total word budget within ±5% of ${totalWords} words (= ${contentDurationSec}s content × 2.5 words/sec).
4. Each beat's word count must match its duration at 2.5 words/second. Include word_count per beat.
5. Write all dialogue in the creator's voice from the lens document.
6. Ensure timestamps are contiguous and sum to EXACTLY ${contentDurationSec}s (content duration, excluding transitions).
7. Include presenter name in generation_meta.presenter ("${(run.presenters as any)?.slug || 'ali'}").
8. Include all universal elements (narrative_framework, narrative_strategy, audience_starting_point, key_facts, pacing_notes, quality_checks).
`.trim()
      : `
Base Article:
Title: ${article.title}
Sources: ${JSON.stringify(article.sources)}
Published: ${new Date(article.date).toLocaleDateString()}

Full Article Content:
${article.deep_research_article}

---

## CREATOR LENS
${lensMarkdown}
${brandContext ? `\n${brandContext}\n` : ''}
---

Output Format Specification:
**FORMAT TYPE: ${formatType.toUpperCase()}** (Generate ${formatType}_structure in your response)
Format Name: ${format.spec_name}
Category: ${format.format}
Target Length: ${targetLength}
Detailed Specs: ${JSON.stringify(specDetails, null, 2)}

IMPORTANT: Based on the FORMAT TYPE above, generate the appropriate format-specific structure:
- If AUDIO: Generate "audio_structure" with segments, scripts/points, timing
- If TEXT: Generate "text_structure" with heading hierarchy, word counts
- If GRAPHIC: Generate "graphic_structure" with slides/sections, visual specs

---

Selected Angle:
${JSON.stringify(selectedAngle, null, 2)}

---

Generate a production-ready storyboard blueprint for this ${formatType} format.
First, design the best narrative framework for this story based on the article content, creator lens, selected angle, and format constraints.
Then follow the ${formatType.toUpperCase()} storyboard structure defined in the system prompt.
Include all universal elements (narrative_framework, narrative strategy, audience starting point, key facts, pacing notes, quality checks).
Make it actionable for content creators to execute from.
`.trim()

    // Select system prompt based on format
    // For video: build dynamic prompt from video_types DB rules (falls back to presenter defaults)
    const systemPrompt = isVideo ? buildVideoStoryboardPrompt(videoType) : GENERATE_STORYBOARD

    // Call OpenRouter API (non-streaming)
    // Video storyboards need more tokens due to complex JSON schema (acts, beats, narration, visuals)
    const aiResponse = await callOpenRouter(
      systemPrompt,
      userPrompt,
      {
        temperature: 0.7,
        maxTokens: isVideo ? 8192 : 6144,
        responseFormat: { type: 'json_object' },
      }
    )

    // Parse the AI response
    const parsed = parseAIResponse(aiResponse)
    if (!parsed) {
      console.error('[Storyboard] JSON parse failed. Raw response (first 1000 chars):', aiResponse.substring(0, 1000))
      console.error('[Storyboard] Raw response (last 500 chars):', aiResponse.substring(Math.max(0, aiResponse.length - 500)))
      return NextResponse.json(
        { error: 'Storyboard generation failed: AI returned invalid JSON format' },
        { status: 500 }
      )
    }

    // Log word budget validation for video storyboards
    if (formatType === 'video' && durationSec > 0) {
      const beats = parsed?.video_structure?.acts?.flatMap((a: any) => a.beats) || []
      const actualWords = beats.reduce((sum: number, b: any) => {
        return sum + (b.narration || '').split(/\s+/).filter(Boolean).length
      }, 0)
      const deviation = totalWords > 0 ? Math.abs(actualWords - totalWords) / totalWords : 0
      console.log(`[Storyboard] Word budget: target=${totalWords} (content), actual=${actualWords}, deviation=${(deviation * 100).toFixed(1)}%, beats=${beats.length}, totalDuration=${durationSec}s`)
    }

    // Get existing storyboard versions to determine next version number
    const { data: existingVersions, error: versionsError } = await supabase
      .from('artifacts')
      .select('version_number')
      .eq('run_id', runId)
      .eq('artifact_type', 'storyboard')
      .order('version_number', { ascending: false })

    if (versionsError) {
      console.error('[Storyboard API] Failed to fetch existing versions:', versionsError)
    }

    const maxVersion = existingVersions?.[0]?.version_number || 0
    const newVersionNumber = maxVersion + 1

    // Check max 5 versions limit
    if (newVersionNumber > 5) {
      return NextResponse.json(
        { error: 'Maximum 5 storyboard versions reached. Delete an old version to generate more.' },
        { status: 400 }
      )
    }

    console.log('[Storyboard API] Creating version', newVersionNumber)

    // Mark all existing versions as not active
    if (maxVersion > 0) {
      const { error: deactivateError } = await supabase
        .from('artifacts')
        .update({ is_active: false, superseded_at: new Date().toISOString() })
        .eq('run_id', runId)
        .eq('artifact_type', 'storyboard')

      if (deactivateError) {
        console.error('[Storyboard API] Failed to deactivate old versions:', deactivateError)
        return NextResponse.json(
          { error: 'Failed to update existing versions. Please try again.' },
          { status: 500 }
        )
      }
    }

    // Insert new storyboard artifact with incremented version number
    const { error: artifactError } = await supabase
      .from('artifacts')
      .insert({
        run_id: runId,
        artifact_type: 'storyboard',
        content: parsed,
        version_number: newVersionNumber,
        is_active: true
      })

    if (artifactError) {
      console.error('[Storyboard API] Failed to save storyboard artifact:', artifactError)
      return NextResponse.json(
        { error: 'Failed to save storyboard. Please try again.' },
        { status: 500 }
      )
    }

    console.log('[Storyboard API] Artifact saved successfully as version', newVersionNumber)

    // Fire-and-forget: trigger storyboard image generation for video format
    if (formatType === 'video' && parsed?.video_structure?.acts) {
      const totalBeats = parsed.video_structure.acts.reduce(
        (sum: number, act: any) => sum + (act.beats?.length || 0),
        0
      )
      if (totalBeats > 0) {
        const url = new URL(request.url)
        const baseUrl = `${url.protocol}//${url.host}`
        fetch(`${baseUrl}/api/runs/${runId}/storyboard/images`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Cookie': request.headers.get('cookie') || '',
          },
        }).catch(err => console.error('[Storyboard API] Failed to trigger image generation:', err))
        console.log(`[Storyboard API] Triggered storyboard image generation for ${totalBeats} beats`)
      }
    }

    // Mark run as 'complete' (storyboard approved) so content generation is unblocked
    const { error: statusError } = await supabase
      .from('runs')
      .update({ status: 'complete' })
      .eq('id', runId)

    if (statusError) {
      console.error('[Storyboard API] Failed to update run status:', statusError)
    }

    return NextResponse.json({
      success: true,
      data: parsed,
      version: newVersionNumber
    })
  } catch (error) {
    console.error('Storyboard generation error:', error)
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json(
      { error: `Storyboard generation failed: ${errorMessage}` },
      { status: 500 }
    )
  }
}
