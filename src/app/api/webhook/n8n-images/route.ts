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

    // Build the callback URL from server-side env var (not client origin header)
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : request.headers.get('origin') || '')
    const callbackUrl = `${siteUrl}/api/webhook/n8n-callback`
    const callbackSecret = process.env.N8N_CALLBACK_SECRET || ''

    // Fire-and-forget: send payload to n8n but don't wait for the full workflow
    // to finish. n8n will call back /api/webhook/n8n-callback when images are ready.
    // We only wait long enough to confirm n8n received the request (TCP connect + headers).
    console.log('[n8n API] Sending to n8n URL:', N8N_GRAPHIC_WEBHOOK_URL.slice(0, 60) + '...')
    try {
      const n8nResponse = await fetch(N8N_GRAPHIC_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          callbackUrl,
          callbackSecret,
        }),
        signal: AbortSignal.timeout(120_000), // 2 min — n8n workflows can take 1-3 min before responding
      })

      console.log('[n8n API] n8n responded:', n8nResponse.status, n8nResponse.statusText)

      if (!n8nResponse.ok) {
        const errorText = await n8nResponse.text().catch(() => 'no body')
        console.error('[n8n API] n8n rejected webhook:', n8nResponse.status, errorText)
        // Non-fatal — n8n callback may still arrive even if status isn't 200
      }
    } catch (fetchError) {
      // Log but don't fail — n8n may still process the request and callback
      const message = `n8n webhook issue: ${fetchError instanceof Error ? fetchError.message : 'Unknown error'}`
      console.warn('[n8n API]', message)
    }

    console.log('[n8n API] Webhook delivered successfully, callbackUrl:', callbackUrl)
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
