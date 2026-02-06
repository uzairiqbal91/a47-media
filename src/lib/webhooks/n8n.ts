/**
 * n8n Webhook Integration for Image Automation
 * Triggers server-side API to call n8n workflow and generate images
 */

import { GraphicStructure } from '@/types/database'

export interface GraphicWebhookPayload {
  runId: string
  newsId: string
  newsTitle: string
  formatSpecName: string
  storyboard: GraphicStructure
  narrativeStrategy: string[]
  triggeredAt: string
  lensVersion?: {
    id: string
    versionNumber: number
    jsonPayload: any
    lensName: string
  }
}

export interface WebhookImageResult {
  success: boolean
  images: string[] // Array of blob URLs
  error?: string
}

/**
 * Triggers the n8n webhook via server-side API route
 * This bypasses CORS and handles ZIP extraction on the server
 * Returns array of blob URLs for the extracted images
 */
export async function triggerGraphicGenerationWebhook(
  payload: GraphicWebhookPayload
): Promise<WebhookImageResult> {
  console.log('[n8n Webhook] Triggering graphic generation for run:', payload.runId)

  try {
    // Call our server-side API route (bypasses CORS)
    const response = await fetch('/api/webhook/n8n-images', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      console.error('[n8n Webhook] API failed:', response.status, errorData)
      return {
        success: false,
        images: [],
        error: errorData.error || `API failed: ${response.status}`
      }
    }

    const result = await response.json()

    if (!result.success) {
      return {
        success: false,
        images: [],
        error: result.error || 'No images returned'
      }
    }

    // Handle direct URLs from n8n (preferred - simpler and faster)
    if (result.imageUrls && Array.isArray(result.imageUrls)) {
      console.log('[n8n Webhook] Received', result.imageUrls.length, 'image URLs directly')
      return {
        success: true,
        images: result.imageUrls // URLs can be used directly in <img> tags
      }
    }

    // Fallback: Convert base64 images to blob URLs for display
    if (result.images && Array.isArray(result.images)) {
      const imageUrls: string[] = []
      for (const img of result.images) {
        const byteCharacters = atob(img.base64)
        const byteNumbers = new Array(byteCharacters.length)
        for (let i = 0; i < byteCharacters.length; i++) {
          byteNumbers[i] = byteCharacters.charCodeAt(i)
        }
        const byteArray = new Uint8Array(byteNumbers)
        const blob = new Blob([byteArray], { type: img.mimeType })
        const blobUrl = URL.createObjectURL(blob)
        imageUrls.push(blobUrl)
        console.log('[n8n Webhook] Created blob URL for:', img.filename)
      }

      console.log('[n8n Webhook] Successfully processed', imageUrls.length, 'images for run:', payload.runId)
      return {
        success: true,
        images: imageUrls
      }
    }

    return {
      success: false,
      images: [],
      error: 'No images in response'
    }
  } catch (error) {
    console.error('[n8n Webhook] Error:', error)
    return {
      success: false,
      images: [],
      error: error instanceof Error ? error.message : 'Unknown error'
    }
  }
}
