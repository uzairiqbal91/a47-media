import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { createClient } from '@/lib/supabase/server'
import { A47_INTERNAL_TEMPLATES } from '@/components/video-templates/a47-internal-templates'

export const dynamic = 'force-dynamic'

// Security model: this endpoint gates knowledge of a PUBLIC-bucket URL behind
// (1) an authenticated Supabase session and (2) a shared operator password.
// Neither is a strong confidentiality boundary — anyone with the returned URL
// can redistribute it. The gates exist to keep the link out of casual hands,
// not to protect a secret. If these ZIPs ever need real confidentiality, move
// them to a private bucket and issue short-TTL signed URLs here instead.

function safeCompare(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }
    const { templateId, password } = body as { templateId?: unknown; password?: unknown }

    if (typeof templateId !== 'string' || typeof password !== 'string') {
      return NextResponse.json({ error: 'templateId and password are required' }, { status: 400 })
    }

    const expectedPassword = process.env.INTERNAL_TEMPLATE_PASSWORD
    if (!expectedPassword || !safeCompare(password, expectedPassword)) {
      return NextResponse.json({ error: 'Incorrect password' }, { status: 401 })
    }

    const template = A47_INTERNAL_TEMPLATES.find(t => t.id === templateId)
    if (!template) {
      return NextResponse.json({ error: 'Template not found' }, { status: 404 })
    }

    // Skill-based templates have no asset bundle — fetch-manifest emits
    // downloadUrl: '' for these. Guard so the client doesn't get an empty
    // string that would navigate the browser to the current page.
    if (!template.downloadUrl) {
      return NextResponse.json({ error: 'No downloadable assets for this template' }, { status: 404 })
    }

    // downloadUrl is now populated from manifest storagePath → full public URL
    return NextResponse.json({ downloadUrl: template.downloadUrl })
  } catch (err) {
    console.error('[internal-templates/download] Error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
