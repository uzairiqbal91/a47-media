import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolvePersonalBrandKit } from '@/lib/brand/personal-brand-kit'

export interface BrandSuggestion {
  label: string
  prompt: string
}

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Fetch brand data in parallel. #344: the brand kit resolves workspace-first (the user's personal
    // workspace) with a legacy publisher-kit fallback — via a service client + owner-arm authorization.
    const service = await createServiceClient()
    const [brandKitResolved, publisherResult] = await Promise.all([
      resolvePersonalBrandKit(service, user.id, 'colors, guidelines'),
      supabase
        .from('publishers')
        .select('brand_synthesis')
        .eq('id', user.id)
        .single(),
    ])
    const visualContext: string = '' /* Brand RAG torn down — its index pooled a publisher's documents across every client. The Editorial Guideline refills this seam, per client. */

    const suggestions: BrandSuggestion[] = []
    const synthesis = publisherResult.data?.brand_synthesis as Record<string, unknown> | null
    const colors = brandKitResolved.kit?.colors as Record<string, string> | null
    const guidelines = brandKitResolved.kit?.guidelines as string | null

    // ── Extract suggestions from brand synthesis ──
    if (synthesis) {
      const identity = synthesis.brand_identity as Record<string, unknown> | undefined
      const voice = synthesis.voice_and_tone as Record<string, unknown> | undefined
      const audience = synthesis.target_audience as Record<string, unknown> | undefined
      const contentGuidelines = synthesis.content_guidelines as Record<string, unknown> | undefined

      // Industry-based suggestion
      if (identity?.industry) {
        suggestions.push({
          label: `${identity.industry} setting`,
          prompt: `Professional ${identity.industry} environment, authentic workplace setting, natural lighting`,
        })
      }

      // Positioning-based suggestion
      if (identity?.positioning) {
        const pos = String(identity.positioning)
        suggestions.push({
          label: 'Brand positioning',
          prompt: `Visual that communicates: ${pos.slice(0, 150)}`,
        })
      }

      // Voice characteristics
      if (voice && Array.isArray(voice.characteristics) && voice.characteristics.length > 0) {
        const chars = voice.characteristics.slice(0, 3).join(', ')
        suggestions.push({
          label: `${voice.characteristics[0]} tone`,
          prompt: `Mood: ${chars}. Visual should feel ${chars.toLowerCase()}`,
        })
      }

      // Audience-based suggestion
      if (audience?.description) {
        suggestions.push({
          label: 'Target audience',
          prompt: `Appeal to: ${String(audience.description).slice(0, 150)}. Relatable, aspirational imagery`,
        })
      }

      // Key themes
      const themes = synthesis.key_themes
      if (Array.isArray(themes) && themes.length > 0) {
        suggestions.push({
          label: themes[0] as string,
          prompt: `Theme: ${themes.slice(0, 3).join(', ')}. Visually represent these concepts`,
        })
      }

      // Style notes
      if (contentGuidelines && Array.isArray(contentGuidelines.style_notes) && contentGuidelines.style_notes.length > 0) {
        suggestions.push({
          label: 'Brand style',
          prompt: contentGuidelines.style_notes.slice(0, 2).join('. '),
        })
      }
    }

    // ── Color-based suggestion ──
    if (colors && Object.keys(colors).length > 0) {
      const colorNames = Object.keys(colors).slice(0, 4)
      const colorValues = colorNames.map(k => `${k}: ${colors[k]}`).join(', ')
      suggestions.push({
        label: 'Brand colors',
        prompt: `Use brand color palette: ${colorValues}. Incorporate these colors in styling, background, or props`,
      })
    }

    // ── Guidelines-based suggestion ──
    if (guidelines) {
      const short = guidelines.slice(0, 200)
      suggestions.push({
        label: 'Brand guidelines',
        prompt: short,
      })
    }

    // ── Visual context from RAG (brand documents) ──
    if (visualContext && visualContext.length > 50) {
      // Extract key visual phrases from the RAG context
      const visualLines = visualContext
        .replace(/<[^>]+>/g, '') // strip XML tags
        .split('\n')
        .filter(l => l.trim().length > 10)
        .slice(0, 3)
        .map(l => l.trim())

      if (visualLines.length > 0) {
        suggestions.push({
          label: 'Visual style (docs)',
          prompt: visualLines.join('. ').slice(0, 300),
        })
      }
    }

    // ── Generic useful suggestions ──
    suggestions.push(
      {
        label: 'Outdoor / natural',
        prompt: 'Outdoor natural environment, golden hour lighting, warm tones, lifestyle photography feel',
      },
      {
        label: 'Studio / minimal',
        prompt: 'Clean studio setting, minimal background, soft professional lighting, product-focused',
      },
      {
        label: 'Urban / modern',
        prompt: 'Urban cityscape or modern interior, contemporary styling, dynamic composition',
      },
    )

    return NextResponse.json({ suggestions })
  } catch (error) {
    console.error('Brand suggestions failed:', error)
    return NextResponse.json({ suggestions: [] })
  }
}
