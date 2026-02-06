/**
 * Server-side API route for n8n image generation webhook
 * Bypasses CORS and handles ZIP extraction on the server
 */

import { NextRequest, NextResponse } from 'next/server'
import JSZip from 'jszip'

const N8N_GRAPHIC_WEBHOOK_URL = 'https://n8n.srv1078519.hstgr.cloud/webhook/e88c07f6-e6f0-49b1-a975-7045cd901d4a'

export async function POST(request: NextRequest) {
  try {
    const payload = await request.json()
    console.log('[n8n API] Triggering graphic generation for run:', payload.runId, 'newsId:', payload.newsId)

    // Call n8n webhook from server (no CORS issues)
    const response = await fetch(N8N_GRAPHIC_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })

    if (!response.ok) {
      console.error('[n8n API] Webhook failed:', response.status, response.statusText)
      return NextResponse.json(
        { success: false, error: `Webhook failed: ${response.status}` },
        { status: 500 }
      )
    }

    // Get the response data
    const buffer = await response.arrayBuffer()
    const contentType = response.headers.get('content-type') || ''
    const uint8 = new Uint8Array(buffer)

    console.log('[n8n API] Received response, size:', buffer.byteLength, 'Content-Type:', contentType)
    console.log('[n8n API] First 20 bytes:', Array.from(uint8.slice(0, 20)).map(b => b.toString(16).padStart(2, '0')).join(' '))

    const images: { filename: string; base64: string; mimeType: string }[] = []

    // Check what format n8n returned
    // ZIP files start with PK (0x50 0x4B)
    const isZip = uint8[0] === 0x50 && uint8[1] === 0x4B
    // PNG files start with 0x89 PNG
    const isPng = uint8[0] === 0x89 && uint8[1] === 0x50 && uint8[2] === 0x4E && uint8[3] === 0x47
    // JPEG files start with 0xFF 0xD8 0xFF
    const isJpeg = uint8[0] === 0xFF && uint8[1] === 0xD8 && uint8[2] === 0xFF

    if (isZip) {
      console.log('[n8n API] Detected ZIP format, extracting...')
      const zip = await JSZip.loadAsync(buffer)
      const imageFiles = Object.keys(zip.files)
        .filter(name => /\.(png|jpg|jpeg|gif|webp)$/i.test(name))
        .sort()

      for (const fileName of imageFiles) {
        const file = zip.files[fileName]
        if (!file.dir) {
          const base64 = await file.async('base64')
          const ext = fileName.split('.').pop()?.toLowerCase() || 'png'
          const mimeType = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`
          images.push({ filename: fileName, base64, mimeType })
          console.log('[n8n API] Extracted image:', fileName)
        }
      }
    } else if (isPng || isJpeg) {
      // n8n returned a single image directly
      console.log('[n8n API] Detected single image format:', isPng ? 'PNG' : 'JPEG')
      const base64 = Buffer.from(buffer).toString('base64')
      images.push({
        filename: `image-1.${isPng ? 'png' : 'jpg'}`,
        base64,
        mimeType: isPng ? 'image/png' : 'image/jpeg'
      })
    } else if (contentType.includes('application/json')) {
      // n8n returned JSON - try to parse it
      console.log('[n8n API] Detected JSON format, parsing...')
      const text = new TextDecoder().decode(buffer)
      const json = JSON.parse(text)
      console.log('[n8n API] JSON response:', JSON.stringify(json).substring(0, 500))

      // Handle n8n array format with URLs (from Supabase storage)
      // Return URLs directly - no need to fetch and convert to base64
      if (Array.isArray(json)) {
        console.log('[n8n API] Detected array format with', json.length, 'items')
        const imageUrls: string[] = []

        for (let i = 0; i < json.length; i++) {
          const item = json[i]

          // Handle plain string URL
          if (typeof item === 'string') {
            console.log('[n8n API] Found image URL:', item)
            imageUrls.push(item)
            continue
          }

          const data = item.data || item
          const urlField = data.URL || data.url

          // Handle URL as array: [{ "URL": ["url1", "url2", ...] }]
          if (Array.isArray(urlField)) {
            console.log('[n8n API] Found URL array with', urlField.length, 'items')
            for (const url of urlField) {
              if (typeof url === 'string') {
                console.log('[n8n API] Found image URL:', url)
                imageUrls.push(url)
              }
            }
          }
          // Handle URL as string: { "URL": "..." }
          else if (typeof urlField === 'string') {
            console.log('[n8n API] Found image URL:', urlField)
            imageUrls.push(urlField)
          }
        }

        // Return URLs directly instead of base64
        if (imageUrls.length > 0) {
          console.log('[n8n API] Returning', imageUrls.length, 'image URLs directly')
          return NextResponse.json({
            success: true,
            imageUrls // Return URLs directly
          })
        }
      }
      // Handle { images: [...] } format
      else if (json.images && Array.isArray(json.images)) {
        for (let i = 0; i < json.images.length; i++) {
          const img = json.images[i]
          if (typeof img === 'string') {
            // Could be base64 or URL
            if (img.startsWith('data:image')) {
              const match = img.match(/^data:image\/(.*?);base64,(.*)$/)
              if (match) {
                images.push({
                  filename: `image-${i + 1}.${match[1]}`,
                  base64: match[2],
                  mimeType: `image/${match[1]}`
                })
              }
            } else if (img.startsWith('http')) {
              // URL - fetch the image
              try {
                const imgResponse = await fetch(img)
                if (imgResponse.ok) {
                  const imgBuffer = await imgResponse.arrayBuffer()
                  const base64 = Buffer.from(imgBuffer).toString('base64')
                  images.push({ filename: `image-${i + 1}.png`, base64, mimeType: 'image/png' })
                }
              } catch (fetchError) {
                console.error('[n8n API] Error fetching image URL:', img, fetchError)
              }
            } else {
              images.push({
                filename: `image-${i + 1}.png`,
                base64: img,
                mimeType: 'image/png'
              })
            }
          } else if (img.base64) {
            images.push({
              filename: img.filename || `image-${i + 1}.png`,
              base64: img.base64,
              mimeType: img.mimeType || 'image/png'
            })
          } else if (img.url || img.URL) {
            // Object with URL
            const url = img.url || img.URL
            try {
              const imgResponse = await fetch(url)
              if (imgResponse.ok) {
                const imgBuffer = await imgResponse.arrayBuffer()
                const base64 = Buffer.from(imgBuffer).toString('base64')
                images.push({
                  filename: img.filename || `image-${i + 1}.png`,
                  base64,
                  mimeType: img.mimeType || 'image/png'
                })
              }
            } catch (fetchError) {
              console.error('[n8n API] Error fetching image URL:', url, fetchError)
            }
          }
        }
      }
    } else {
      // Unknown format - log first part for debugging
      const preview = new TextDecoder().decode(uint8.slice(0, 500))
      console.log('[n8n API] Unknown format. Preview:', preview.substring(0, 200))
      return NextResponse.json(
        { success: false, error: `Unknown response format: ${contentType}` },
        { status: 500 }
      )
    }

    console.log('[n8n API] Successfully processed', images.length, 'images')

    return NextResponse.json({
      success: true,
      images
    })
  } catch (error) {
    console.error('[n8n API] Error:', error)
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}
