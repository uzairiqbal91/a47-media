/**
 * Server-side API route for n8n image generation webhook.
 * Fire-and-forget: sends payload to n8n and returns immediately.
 * n8n calls back /api/webhook/n8n-callback when images are ready.
 */

import { NextRequest, NextResponse } from 'next/server'

const N8N_GRAPHIC_WEBHOOK_URL = 'https://n8n.srv1078519.hstgr.cloud/webhook/e88c07f6-e6f0-49b1-a975-7045cd901d4a'
const N8N_GRAPHIC_WEBHOOK_URL = process.env.N8N_GRAPHIC_WEBHOOK_URL || 'https://n8n.srv1078519.hstgr.cloud/webhook/deb5bb8a-66b8-4cf0-98f9-7e0527bf0d27'

export async function POST(request: NextRequest) {
  try {
    const payload = await request.json()
    console.log('[n8n API] Triggering graphic generation for run:', payload.runId, 'newsId:', payload.newsId)

    // Build the callback URL from the request origin
    const origin = request.headers.get('origin') || request.headers.get('referer')?.replace(/\/[^/]*$/, '') || ''
    const callbackUrl = `${origin}/api/webhook/n8n-callback`

    // Fire-and-forget: send to n8n without waiting for response body
    try {
      fetch(N8N_GRAPHIC_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          callbackUrl,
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
      { success: false, error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}
