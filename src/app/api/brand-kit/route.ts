import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import type { BrandKit, BrandKitUpdateRequest, BrandColors, BrandKitTemplate } from '@/types/brand-kit'
import { DEFAULT_BRAND_COLORS, MAX_TEMPLATES, MAX_GUIDELINES_LENGTH } from '@/types/brand-kit'

// GET - Fetch user's brand kit
export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: brandKit, error } = await supabase
      .from('brand_kits')
      .select('*')
      .eq('publisher_id', user.id)
      .single()

    if (error && error.code !== 'PGRST116') {
      // PGRST116 = no rows found, which is fine for new users
      console.error('Error fetching brand kit:', error)
      return NextResponse.json({ error: 'Failed to fetch brand kit' }, { status: 500 })
    }

    // Return existing brand kit or default values
    if (brandKit) {
      return NextResponse.json({
        success: true,
        brandKit: {
          ...brandKit,
          colors: brandKit.colors || DEFAULT_BRAND_COLORS,
          templates: brandKit.templates || [],
        },
      })
    }

    // No brand kit exists yet - return null (will be created on first save)
    return NextResponse.json({
      success: true,
      brandKit: null,
    })
  } catch (error) {
    console.error('Error in GET /api/brand-kit:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// POST - Create or update user's brand kit
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body: BrandKitUpdateRequest = await request.json()

    // Validate colors if provided
    if (body.colors) {
      const hexRegex = /^#[0-9A-Fa-f]{6}$/
      const colorKeys: (keyof BrandColors)[] = ['primary', 'secondary', 'accent', 'background', 'text']
      for (const key of colorKeys) {
        if (body.colors[key] && !hexRegex.test(body.colors[key])) {
          return NextResponse.json({ error: `Invalid hex color for ${key}` }, { status: 400 })
        }
      }
    }

    // Validate templates if provided
    if (body.templates) {
      if (body.templates.length > MAX_TEMPLATES) {
        return NextResponse.json({ error: `Maximum ${MAX_TEMPLATES} templates allowed` }, { status: 400 })
      }

      for (const template of body.templates) {
        if (!template.name || template.name.length > 100) {
          return NextResponse.json({ error: 'Template name must be 1-100 characters' }, { status: 400 })
        }
        if (!template.figma_url || !template.figma_url.includes('figma.com')) {
          return NextResponse.json({ error: 'Template must have a valid Figma URL' }, { status: 400 })
        }
      }
    }

    // Validate guidelines if provided
    if (body.guidelines && body.guidelines.length > MAX_GUIDELINES_LENGTH) {
      return NextResponse.json({ error: `Guidelines must be under ${MAX_GUIDELINES_LENGTH} characters` }, { status: 400 })
    }

    // Check if brand kit already exists
    const { data: existing } = await supabase
      .from('brand_kits')
      .select('id')
      .eq('publisher_id', user.id)
      .single()

    let result
    if (existing) {
      // Update existing
      const { data, error } = await supabase
        .from('brand_kits')
        .update({
          ...(body.colors && { colors: body.colors }),
          ...(body.templates !== undefined && { templates: body.templates }),
          ...(body.guidelines !== undefined && { guidelines: body.guidelines }),
          ...(body.avatar_url !== undefined && { avatar_url: body.avatar_url }),
          updated_at: new Date().toISOString(),
        })
        .eq('publisher_id', user.id)
        .select()
        .single()

      if (error) {
        console.error('Error updating brand kit:', error)
        return NextResponse.json({ error: 'Failed to update brand kit' }, { status: 500 })
      }
      result = data
    } else {
      // Create new
      const { data, error } = await supabase
        .from('brand_kits')
        .insert({
          publisher_id: user.id,
          colors: body.colors || DEFAULT_BRAND_COLORS,
          templates: body.templates || [],
          guidelines: body.guidelines || null,
          avatar_url: body.avatar_url || null,
        })
        .select()
        .single()

      if (error) {
        console.error('Error creating brand kit:', error)
        return NextResponse.json({ error: 'Failed to create brand kit' }, { status: 500 })
      }
      result = data
    }

    return NextResponse.json({
      success: true,
      brandKit: {
        ...result,
        colors: result.colors || DEFAULT_BRAND_COLORS,
        templates: result.templates || [],
      },
    })
  } catch (error) {
    console.error('Error in POST /api/brand-kit:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
