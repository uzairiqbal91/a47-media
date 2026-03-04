import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { validateExternalURL, checkSocialMediaBlocklist } from '@/lib/rag/extractors'
import { ExtractionError } from '@/lib/rag/errors'

const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10 MB — safe for serverless memory limits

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
      const lowerName = fileName.toLowerCase()
      const fileType = lowerName.endsWith('.pdf') ? 'pdf'
        : lowerName.endsWith('.docx') ? 'docx'
        : lowerName.endsWith('.pptx') ? 'pptx'
        : (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg') || lowerName.endsWith('.png') || lowerName.endsWith('.webp')) ? 'image'
        : null

      if (!fileType) {
        return NextResponse.json(
          { error: 'Unsupported file type. Accepted: PDF, DOCX, PPTX, JPG, PNG, WEBP.' },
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

      // Validate URL is external (not internal/private) and not a blocked platform
      try {
        validateExternalURL(url)
        if (file_type === 'url') {
          checkSocialMediaBlocklist(url)
        }
        // For YouTube file_type, validate it's actually a YouTube URL
        if (file_type === 'youtube') {
          const hostname = new URL(url).hostname.toLowerCase()
          if (!hostname.includes('youtube.com') && !hostname.includes('youtu.be')) {
            return NextResponse.json(
              { error: 'Please provide a valid YouTube URL.' },
              { status: 400 }
            )
          }
        }
      } catch (err) {
        if (err instanceof ExtractionError) {
          return NextResponse.json({ error: err.userMessage }, { status: 400 })
        }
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
