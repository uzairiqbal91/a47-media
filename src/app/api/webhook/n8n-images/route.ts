/**
 * Server-side API route for n8n image generation webhook.
 * Fire-and-forget: sends payload to n8n and returns immediately.
 * n8n calls back /api/webhook/n8n-callback when images are ready.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const N8N_GRAPHIC_WEBHOOK_URL = process.env.N8N_GRAPHIC_WEBHOOK_URL

export async function POST(request: NextRequest) {
  try {
    if (!N8N_GRAPHIC_WEBHOOK_URL) {
      console.error('[n8n API] N8N_GRAPHIC_WEBHOOK_URL not configured')
      return NextResponse.json({ success: false, error: 'Webhook not configured' }, { status: 500 })
    }

    // Auth check
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const payload = await request.json()

    // Validate required fields
    if (!payload.runId || !payload.newsId) {
      return NextResponse.json({ success: false, error: 'Missing runId or newsId' }, { status: 400 })
    }

    // Verify the user owns this run
    const { data: run } = await supabase
      .from('runs')
      .select('id')
      .eq('id', payload.runId)
      .eq('publisher_id', user.id)
      .single()

    if (!run) {
      return NextResponse.json({ success: false, error: 'Run not found' }, { status: 404 })
    }

    console.log('[n8n API] Triggering graphic generation for run:', payload.runId, 'newsId:', payload.newsId)

    // Build the callback URL from the request origin
    const origin = request.headers.get('origin') || request.headers.get('referer')?.replace(/\/[^/]*$/, '') || ''
    const callbackUrl = `${origin}/api/webhook/n8n-callback`
    const callbackSecret = process.env.N8N_CALLBACK_SECRET || ''

    // Fire-and-forget: send to n8n without waiting for response body
    try {
      fetch(N8N_GRAPHIC_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          callbackUrl,
          callbackSecret,
        }),
      }).catch((err) => {
        console.error('[n8n API] Background fetch error (non-blocking):', err instanceof Error ? err.message : err)
      })
    } catch (fetchError) {
      const message = `n8n webhook unreachable: ${fetchError instanceof Error ? fetchError.message : 'Unknown error'}`
      console.error('[n8n API]', message)
      return NextResponse.json(
        { success: false, error: message },
        { status: 502 }
      )
    }

    console.log('[n8n API] Webhook triggered (fire-and-forget), callbackUrl:', callbackUrl)
    return NextResponse.json({
      success: true,
      message: 'Image generation triggered'
    })
  } catch (error) {
    console.error('[n8n API] Error:', error)
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    )
  }
}
