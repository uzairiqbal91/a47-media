/**
 * Server-side API route for n8n image generation webhook.
 * Awaits the fetch to n8n (with timeout) so Vercel doesn't kill the function
 * before n8n receives the payload. n8n calls back /api/webhook/n8n-callback
 * when images are ready.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

// Must match or exceed the AbortSignal timeout so Vercel keeps the function alive
export const maxDuration = 120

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

    // Await the fetch so Vercel doesn't kill the function before n8n receives the payload.
    // n8n workflows can take 1-3 min; the callback handles the result asynchronously.
    console.log('[n8n API] Sending to n8n URL:', N8N_GRAPHIC_WEBHOOK_URL.slice(0, 60) + '...')
    let delivered = false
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
      delivered = n8nResponse.ok

      if (!n8nResponse.ok) {
        const errorText = await n8nResponse.text().catch(() => 'no body')
        console.error('[n8n API] n8n rejected webhook:', n8nResponse.status, errorText)
        // Non-fatal — n8n callback may still arrive even if status isn't 200
      }
    } catch (fetchError) {
      // Fetch throw = n8n never received the request, no callback will arrive
      const message = `n8n webhook unreachable: ${fetchError instanceof Error ? fetchError.message : 'Unknown error'}`
      console.error('[n8n API]', message)
      return NextResponse.json(
        { success: false, error: 'Image generation service is unreachable' },
        { status: 502 }
      )
    }

    console.log(`[n8n API] Webhook ${delivered ? 'delivered successfully' : 'dispatch attempted (callback may still arrive)'}, callbackUrl:`, callbackUrl)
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
