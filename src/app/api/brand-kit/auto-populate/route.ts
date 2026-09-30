import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'
import { resolvePersonalBrandKit, getOrCreatePersonalBrandKitId } from '@/lib/brand/personal-brand-kit'
import type { BrandColors } from '@/types/brand-kit'
import { DEFAULT_BRAND_COLORS } from '@/types/brand-kit'
import { extractDocumentSignals } from '@/lib/brand/parseDocumentAnalysis'
import { extractFontsFromText } from '@/lib/brand/known-fonts'

export const maxDuration = 30

interface ExtractedBrandData {
  colors: BrandColors
  guidelines: string
  logoUrl: string | null
  fonts: string[]
  layoutStyle: string
  hasData: boolean
}

/**
 * POST /api/brand-kit/auto-populate
 * Extracts brand data from RAG knowledge + brand_documents analysis and
 * returns suggested colors, guidelines, and logo URL. Optionally saves
 * directly to brand_kits if `save=true` in body.
 */
export async function POST(req: Request) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    {
      const capabilityDenial = await forbidIfLimited(await createServiceClient(), user.id)
      if (capabilityDenial) return capabilityDenial
    }

    const body = await req.json().catch(() => ({}))
    const shouldSave = body.save === true

    const { data: docs } = await supabase
      .from('brand_documents')
      .select('file_name, file_type, metadata')
      .eq('user_id', user.id)
      .eq('status', 'completed')
      .order('created_at', { ascending: false })
      .limit(20)

    // Brand RAG is gone — its retrieval pooled a publisher's documents across every client
    // they worked on. `brand_documents` (the uploads themselves, and their extracted
    // signals) survives and is what this route now reads.

    const extractedColors: string[] = []
    const guidelineParts: string[] = []

    if (docs) {
      for (const doc of docs) {
        const signals = extractDocumentSignals(doc.metadata)
        for (const c of signals.colors) {
          if (!extractedColors.includes(c)) extractedColors.push(c)
        }
        guidelineParts.push(...signals.guidelineParts)
      }
    }

    const guidelineText = guidelineParts.join(' ')
    const hexMatches = guidelineText.match(/#[0-9A-Fa-f]{6}\b/g)
    if (hexMatches) {
      for (const hex of hexMatches) {
        if (!extractedColors.includes(hex)) extractedColors.push(hex)
      }
    }

    const extractedFonts = guidelineText ? extractFontsFromText(guidelineText) : []

    // #344 — workspace-first (personal workspace) with a legacy publisher-kit fallback.
    const service = await createServiceClient()
    const { kit: existingKit } = await resolvePersonalBrandKit(service, user.id, 'avatar_url')

    const logoUrl: string | null = (existingKit?.avatar_url as string) || null

    const hasData = extractedColors.length > 0 || guidelineParts.length > 0 || extractedFonts.length > 0

    if (!hasData) {
      return NextResponse.json({
        hasData: false,
        message: 'No brand knowledge found. Upload brand documents, social media posts, or website URLs to get started.',
      })
    }

    const colors: BrandColors = { ...DEFAULT_BRAND_COLORS }
    if (extractedColors.length >= 1) colors.primary = extractedColors[0]
    if (extractedColors.length >= 2) colors.secondary = extractedColors[1]
    if (extractedColors.length >= 3) colors.accent = extractedColors[2]
    if (extractedColors.length >= 4) colors.background = extractedColors[3]
    if (extractedColors.length >= 5) colors.text = extractedColors[4]

    // Dedupe guideline parts by leading 50 chars
    const seen = new Set<string>()
    const uniqueParts = guidelineParts.filter(p => {
      const key = p.slice(0, 50).toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    if (extractedFonts.length > 0) {
      uniqueParts.unshift(`Fonts: ${extractedFonts.join(', ')}`)
    }
    // Prefer sentence boundary for readability; fall back to word boundary if the
    // nearest sentence break is too aggressive (i.e. would discard >40% of content).
    const MAX_GUIDELINES_CHARS = 5000
    const MIN_KEEP_ON_SENTENCE_BREAK = Math.round(MAX_GUIDELINES_CHARS * 0.6)
    let guidelines = uniqueParts.join('\n\n')
    if (guidelines.length > MAX_GUIDELINES_CHARS) {
      const truncated = guidelines.slice(0, MAX_GUIDELINES_CHARS)
      const lastSentenceEnd = Math.max(
        truncated.lastIndexOf('. '),
        truncated.lastIndexOf('.\n'),
        truncated.lastIndexOf('.)'),
      )
      guidelines = lastSentenceEnd >= MIN_KEEP_ON_SENTENCE_BREAK
        ? truncated.slice(0, lastSentenceEnd + 1)
        : truncated.replace(/\s+\S*$/, '')
    }

    let layoutStyle = 'modern and clean'
    const fullText = guidelineText.toLowerCase()
    if (fullText.includes('minimalist')) layoutStyle = 'minimalist'
    else if (fullText.includes('bold') || fullText.includes('vibrant')) layoutStyle = 'bold and vibrant'
    else if (fullText.includes('elegant') || fullText.includes('luxury')) layoutStyle = 'elegant and sophisticated'
    else if (fullText.includes('playful') || fullText.includes('fun')) layoutStyle = 'playful and friendly'

    const result: ExtractedBrandData = {
      colors,
      guidelines,
      logoUrl,
      fonts: extractedFonts.slice(0, 6),
      layoutStyle,
      hasData: true,
    }

    if (shouldSave) {
      // Workspace-first write target, creating a workspace kit if the user has none.
      const target = await getOrCreatePersonalBrandKitId(service, user.id)
      if (target.ok) {
        const updateData: Record<string, unknown> = {
          colors: result.colors,
          updated_at: new Date().toISOString(),
        }
        if (result.guidelines) updateData.guidelines = result.guidelines
        await service.from('brand_kits').update(updateData).eq('id', target.brandKitId)
      }
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error('[auto-populate] Error:', error)
    const message = error instanceof Error ? error.message : 'Failed to extract brand data'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
