/**
 * n8n Webhook Integration for Image Automation
 * Triggers server-side API to call n8n workflow (fire-and-forget).
 * n8n calls back /api/webhook/n8n-callback when images are ready.
 */

import { GraphicStructure } from '@/types/database'

export interface GraphicWebhookPayload {
  runId: string
  newsId: string
  newsTitle: string
  formatSpecName: string
  storyboard?: GraphicStructure
  narrativeStrategy: string[]
  triggeredAt: string
  lensVersion?: {
    id: string
    versionNumber: number
    jsonPayload: any
    lensName: string
  }
}

export interface WebhookResult {
  success: boolean
  error?: string
}

/**
 * Triggers the n8n webhook via server-side API route (fire-and-forget).
 * Images will be delivered asynchronously via the n8n callback endpoint.
 */
export async function triggerGraphicGenerationWebhook(
  payload: GraphicWebhookPayload
): Promise<WebhookResult> {
  console.log('[n8n Webhook] Triggering graphic generation for run:', payload.runId)

  try {
    const response = await fetch('/api/webhook/n8n-images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      console.error('[n8n Webhook] API failed:', response.status, errorData)
      return {
        success: false,
        error: errorData.error || `API failed: ${response.status}`
      }
    }

    console.log('[n8n Webhook] Webhook triggered successfully for run:', payload.runId)
    return { success: true }
  } catch (error) {
    console.error('[n8n Webhook] Error:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error'
    }
  }
}
