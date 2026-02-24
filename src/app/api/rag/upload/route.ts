import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10 MB — safe for serverless memory limits

/** Block private/internal IPs to prevent SSRF */
function validateExternalURL(url: string): void {
  const parsed = new URL(url)

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only HTTP and HTTPS URLs are supported')
  }

  const hostname = parsed.hostname.toLowerCase()
  const blockedPatterns = [
    /^localhost$/,
    /^127\./,
    /^10\./,
    /^172\.(1[6-9]|2\d|3[01])\./,
    /^192\.168\./,
    /^169\.254\./,
    /^\[::1\]$/,
    /^0\./,
    /^metadata\.google\./,
  ]

  if (blockedPatterns.some(p => p.test(hostname))) {
    throw new Error('Internal or private URLs are not allowed')
  }
}

/**
 * Upload brand documents (PDF/DOCX via FormData, URL/YouTube via JSON)
 * POST /api/rag/upload
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const contentType = request.headers.get('content-type') || ''

    if (contentType.includes('multipart/form-data')) {
      // File upload (PDF/DOCX)
      const formData = await request.formData()
      const file = formData.get('file') as File | null

      if (!file) {
        return NextResponse.json({ error: 'No file provided' }, { status: 400 })
      }

      // Server-side file size enforcement
      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json(
          { error: `File too large. Maximum size is ${MAX_FILE_SIZE / (1024 * 1024)} MB.` },
          { status: 413 }
        )
      }

      const fileName = file.name
      const fileType = fileName.endsWith('.pdf') ? 'pdf' : fileName.endsWith('.docx') ? 'docx' : null

      if (!fileType) {
        return NextResponse.json(
          { error: 'Unsupported file type. Only PDF and DOCX are accepted.' },
          { status: 400 }
        )
      }

      // Sanitize filename for storage path
      const sanitizedName = fileName
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 100)
      const storagePath = `${user.id}/${Date.now()}-${sanitizedName}`
      const buffer = Buffer.from(await file.arrayBuffer())

      const { error: uploadError } = await supabase.storage
        .from('brand-documents')
        .upload(storagePath, buffer, {
          contentType: file.type,
          upsert: false,
        })

      if (uploadError) {
        console.error('Storage upload error:', uploadError)
        return NextResponse.json(
          { error: 'Failed to upload file to storage' },
          { status: 500 }
        )
      }

      // Create document record
      const { data: doc, error: dbError } = await supabase
        .from('brand_documents')
        .insert({
          user_id: user.id,
          file_name: fileName,
          file_type: fileType,
          file_size: file.size,
          storage_path: storagePath,
          status: 'pending',
        })
        .select()
        .single()

      if (dbError) {
        console.error('DB insert error:', dbError)
        return NextResponse.json(
          { error: 'Failed to create document record' },
          { status: 500 }
        )
      }

      return NextResponse.json({ success: true, document: doc })
    } else {
      // URL or YouTube (JSON body)
      const body = await request.json()
      const { url, file_type } = body

      if (!url || !file_type) {
        return NextResponse.json(
          { error: 'Missing url or file_type' },
          { status: 400 }
        )
      }

      if (!['url', 'youtube'].includes(file_type)) {
        return NextResponse.json(
          { error: 'file_type must be "url" or "youtube"' },
          { status: 400 }
        )
      }

      // Validate URL is external (not internal/private)
      try {
        validateExternalURL(url)
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : 'Invalid URL' },
          { status: 400 }
        )
      }

      // Derive a file name from the URL
      const fileName = file_type === 'youtube'
        ? `YouTube: ${url.slice(0, 60)}`
        : new URL(url).hostname + new URL(url).pathname.slice(0, 50)

      const { data: doc, error: dbError } = await supabase
        .from('brand_documents')
        .insert({
          user_id: user.id,
          file_name: fileName,
          file_type,
          source_url: url,
          status: 'pending',
        })
        .select()
        .single()

      if (dbError) {
        console.error('DB insert error:', dbError)
        return NextResponse.json(
          { error: 'Failed to create document record' },
          { status: 500 }
        )
      }

      return NextResponse.json({ success: true, document: doc })
    }
  } catch (error) {
    console.error('Upload error:', error)
    return NextResponse.json(
      { error: 'Upload failed' },
      { status: 500 }
    )
  }
}
