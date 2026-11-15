import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'
import { resolvePersonalBrandKit, getOrCreatePersonalBrandKitId } from '@/lib/brand/personal-brand-kit'
import { BRAND_NEEDED, BRAND_NEEDED_WEB_TEXT } from '@/lib/workspace/brand-launch'
import type { BrandKitUpdateRequest, BrandColors } from '@/types/brand-kit'
import { DEFAULT_BRAND_COLORS, MAX_TEMPLATES, MAX_GUIDELINES_LENGTH } from '@/types/brand-kit'

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // #344 — workspace-first (the user's personal workspace) with a legacy publisher-kit fallback.
    const service = await createServiceClient()
    const { kit: brandKit } = await resolvePersonalBrandKit(service, user.id)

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

export async function POST(request: NextRequest) {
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

    // ENG-588 — a signed picture link (avatar, template, guideline text) is saved as its stored pointer.
    const body: BrandKitUpdateRequest = durableDisplayLinks(await request.json())

    if (body.colors) {
      const hexRegex = /^#[0-9A-Fa-f]{6}$/
      const colorKeys: (keyof BrandColors)[] = ['primary', 'secondary', 'accent', 'background', 'text']
      for (const key of colorKeys) {
        if (body.colors[key] && !hexRegex.test(body.colors[key])) {
          return NextResponse.json({ error: `Invalid hex color for ${key}` }, { status: 400 })
        }
      }
    }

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

    if (body.guidelines && body.guidelines.length > MAX_GUIDELINES_LENGTH) {
      return NextResponse.json({ error: `Guidelines must be under ${MAX_GUIDELINES_LENGTH} characters` }, { status: 400 })
    }

    // #344 — resolve the write target: the user's existing kit (workspace-first, else legacy in
    // place), else a freshly-created WORKSPACE kit on their personal workspace (publisher_id NULL).
    // Then update it by id. This retires the per-user create path — new kits are workspace-scoped.
    const service = await createServiceClient()
    const target = await getOrCreatePersonalBrandKitId(service, user.id)
    if (!target.ok) {
      if (target.reason === BRAND_NEEDED) return NextResponse.json({ error: BRAND_NEEDED_WEB_TEXT, code: BRAND_NEEDED }, { status: 409 })
      console.error('Error preparing brand kit:', target.reason)
      return NextResponse.json({ error: 'Failed to prepare brand kit' }, { status: 500 })
    }

    const { data: result, error } = await service
      .from('brand_kits')
      .update({
        ...(body.colors && { colors: body.colors }),
        ...(body.templates !== undefined && { templates: body.templates }),
        ...(body.guidelines !== undefined && { guidelines: body.guidelines }),
        ...(body.avatar_url !== undefined && { avatar_url: body.avatar_url }),
        updated_at: new Date().toISOString(),
      })
      .eq('id', target.brandKitId)
      .select()
      .single()

    if (error || !result) {
      console.error('Error saving brand kit:', error)
      return NextResponse.json({ error: 'Failed to save brand kit' }, { status: 500 })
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
