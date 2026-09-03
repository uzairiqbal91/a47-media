import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import type { BrandKitUpdateRequest, BrandColors } from '@/types/brand-kit'
import { DEFAULT_BRAND_COLORS, MAX_TEMPLATES, MAX_GUIDELINES_LENGTH } from '@/types/brand-kit'
import { resolveVideoConfig, serializeVideoConfig } from '@/lib/brand/video-config'
import { RESOLVABLE_VOICE_PROVIDERS } from '@/lib/brand/brand-identity'
import { serializeWatermarkSettings } from '@/lib/brand/watermark-settings'
import { parseBrandColorOverrides } from '@/lib/brand/brand-color-overrides'

export const maxDuration = 30

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  try {
    const { workspaceId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const actor = await resolveWorkspaceActor(workspaceId, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    const { client } = actor

    const { data: workspace } = await client
      .from('client_workspaces')
      .select('brand_kit_id')
      .eq('id', workspaceId)
      .single()

    if (!workspace?.brand_kit_id) {
      return NextResponse.json({ success: true, brandKit: null })
    }

    const { data: brandKit, error } = await client
      .from('brand_kits')
      .select('*')
      .eq('id', workspace.brand_kit_id)
      .single()

    if (error) {
      console.error('Error fetching workspace brand kit:', error)
      return NextResponse.json({ error: 'Failed to fetch brand kit' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      brandKit: {
        ...brandKit,
        colors: brandKit.colors || DEFAULT_BRAND_COLORS,
        templates: brandKit.templates || [],
      },
    })
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes('Not workspace owner')) {
      return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
    }
    console.error('Error in GET /api/w/[workspaceId]/brand-kit:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  try {
    const { workspaceId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const actor = await resolveWorkspaceActor(workspaceId, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    const { client } = actor
    const body: BrandKitUpdateRequest = await request.json()

    // The kit this workspace actually writes to, resolved ONCE and reused. The voice logic below
    // has to READ the stored kit, and reading it by a different key than the UPDATE uses (which is
    // `brand_kits.id = client_workspaces.brand_kit_id`) can select a different row — or none.
    const { data: workspace } = await client
      .from('client_workspaces')
      .select('brand_kit_id')
      .eq('id', workspaceId)
      .single()
    const brandKitId = (workspace as { brand_kit_id?: string | null } | null)?.brand_kit_id ?? null
    const colorOverridesProvided = Object.prototype.hasOwnProperty.call(body, 'color_overrides')
    let colorOverridesStored: ReturnType<typeof parseBrandColorOverrides> | undefined
    if (colorOverridesProvided) {
      try {
        colorOverridesStored = parseBrandColorOverrides(body.color_overrides)
      } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 400 })
      }
    }

    // Video config (agent-native video defaults). Canonicalize through resolve→serialize so a
    // malformed field is dropped to its native default rather than persisted (and no raw voice id
    // is ever stored — the picker sends a slug). `undefined` body means "leave unchanged".
    let videoConfigProvided = body.video_config !== undefined
    const resolvedVideoConfig = videoConfigProvided ? resolveVideoConfig(body.video_config) : undefined
    let videoConfigStored = resolvedVideoConfig ? serializeVideoConfig(resolvedVideoConfig) : undefined

    // Source-image watermark ("Show watermark on source images"). Canonicalized so malformed
    // hex/opacity fields drop to their defaults rather than being persisted. `undefined` = unchanged.
    const watermarkProvided = (body as { watermark?: unknown }).watermark !== undefined
    const watermarkStored = watermarkProvided
      ? serializeWatermarkSettings((body as { watermark?: unknown }).watermark)
      : undefined

    // #343 (KTD3 — config-time ownership for the narration slug). The read paths that consume this
    // slug — `resolveNarrationVoiceId` (agent video), `avatar-submit`, and the agent's voice menu —
    // dropped their read-time `created_by` ownership arm on the explicit premise that ownership is
    // enforced HERE, when the operator WRITES `voiceSlug` into the config. `resolveVideoConfig` only
    // checks the slug is a non-empty string, so without this gate a workspace operator (staff or
    // creator) could configure another user's PRIVATE `video_voices` slug and have client narration/
    // avatars rendered in that victim's voice. Admit ONLY a system voice (`created_by IS NULL`) or one
    // the actor owns — mirroring the sibling `cloned_voice_id` check and the read-path filter
    // (`status = 'active'`). The slug goes through the parameterized `.eq`, never the raw `.or()`.
    //
    // ENG-481 PR 2 round 2 — the gate now covers TWO catalogues, and checks the one the choice
    // NAMES rather than searching both. `voice_samples` is the studio catalogue the Brand Setup
    // picker offers; it has no per-user rows, so its whole contents are system voices and the
    // ownership arm has nothing to add. `video_voices` keeps the arm exactly as it was, because
    // that is the list that can hold a private registration.
    if (resolvedVideoConfig?.voiceSlug) {
      const admitted =
        resolvedVideoConfig.voiceSource === 'voice_samples'
          ? await client
              .from('voice_samples')
              .select('slug')
              .eq('slug', resolvedVideoConfig.voiceSlug)
              // A CLOSED set, matching exactly what `resolveStudioCatalogueVoice` can turn into a
              // VoiceConfig. Excluding only ILMU would admit any provider added later: the slug
              // would store, the screen would show it in use, and every piece would silently fall
              // back to the house narrator because the resolver returns null for it.
              .in('provider', RESOLVABLE_VOICE_PROVIDERS)
              .maybeSingle()
          : await client
              .from('video_voices')
              .select('slug')
              .eq('slug', resolvedVideoConfig.voiceSlug)
              .eq('status', 'active')
              .or(`created_by.is.null,created_by.eq.${user.id}`)
              .maybeSingle()
      if (admitted.error) {
        // A database failure is not "that voice is unavailable" — saying so would send the
        // operator hunting for a voice problem that does not exist.
        console.error('[brand-kit] narration voice lookup failed:', admitted.error)
        return NextResponse.json({ error: 'Could not check that narration voice' }, { status: 500 })
      }
      if (!admitted.data) {
        return NextResponse.json(
          { error: 'That narration voice is not available — you can only configure a system voice or one you own.' },
          { status: 400 },
        )
      }
    }

    // #343 — link/clear the workspace's cloned (DashScope) TTS voice for automation audio. Validated
    // per KTD3 (config-time ownership): an operator may link ONLY a voice they own
    // (`cloned_voices.publisher_id = actor`); `null` clears it; an absent field leaves it unchanged.
    // The raw dashscope id is never stored here — only the `cloned_voices` FK.
    let clonedVoiceIdProvided = 'cloned_voice_id' in (body as Record<string, unknown>)
    let clonedVoiceIdStored: string | null | undefined = undefined
    if (clonedVoiceIdProvided) {
      const raw = (body as { cloned_voice_id?: unknown }).cloned_voice_id
      if (raw === null) {
        clonedVoiceIdStored = null
      } else if (typeof raw === 'string' && raw.trim()) {
        // cloned_voices has no authenticated table grants. Use a service read,
        // fenced explicitly to the actor and selectable (ready) lifecycle state.
        const cloneService = await createServiceClient()
        const { data: candidate } = await cloneService
          .from('cloned_voices')
          .select('id, publisher_id, client_workspace_id')
          .eq('id', raw.trim())
          .eq('status', 'ready')
          .maybeSingle()
        // ENG-481 PR 2 — a clone is linkable when the actor made it OR when it belongs to THIS
        // client. The second arm is what lets a voice recorded during onboarding by one staff
        // member be managed by another, and survive that person leaving.
        //
        // Checked in TypeScript rather than folded into a PostgREST `.or()`: that would put the
        // workspace id from the URL into a filter STRING, and the two `.eq()` calls above are the
        // parameterised shape this file uses everywhere else.
        const clone = candidate as { id: string; publisher_id: string | null; client_workspace_id: string | null } | null
        const linkable =
          clone !== null &&
          (clone.publisher_id === user.id || clone.client_workspace_id === workspaceId)
        if (!linkable) {
          return NextResponse.json(
            { error: 'That voice is not available to link — you can only link a cloned voice you own or one that belongs to this client.' },
            { status: 400 },
          )
        }
        clonedVoiceIdStored = raw.trim()
      } else {
        return NextResponse.json({ error: 'cloned_voice_id must be a voice id string or null' }, { status: 400 })
      }
    }

    // ─── ENG-481 PR 2: ONE brand voice ───
    //
    // The two columns are storage for two provider shapes, not two settings. Andre's decision was
    // a single brand voice with no precedence rule: choosing a stock voice REPLACES a linked clone
    // and choosing a clone replaces the stock voice, so the operator never has to reason about
    // which of two live settings a piece will use. Enforced here, at the write, because a screen
    // rule that the API does not hold is a rule that a second screen can break.
    //
    // The resolver still has a defensive tiebreak for a row carrying both — a hand-edited kit —
    // but this is what keeps that state unreachable through the product.
    const linkingClone = clonedVoiceIdStored != null
    const choosingStockVoice = Boolean(resolvedVideoConfig?.voiceSlug)
    if (linkingClone && choosingStockVoice) {
      return NextResponse.json(
        { error: 'Choose one brand voice: a cloned voice or a stock voice, not both in one save.' },
        { status: 400 },
      )
    }
    if (linkingClone && !videoConfigProvided) {
      // Clear the stock voice that the clone replaces, carrying every other video default across.
      const { data: currentKit } = brandKitId
        ? await client.from('brand_kits').select('video_config').eq('id', brandKitId).maybeSingle()
        : { data: null }
      const current = resolveVideoConfig((currentKit as { video_config?: unknown } | null)?.video_config)
      if (current.voiceSlug) {
        videoConfigProvided = true
        videoConfigStored = serializeVideoConfig({ ...current, voiceSlug: null })
      }
    }
    if (choosingStockVoice && !clonedVoiceIdProvided) {
      // Unlink the clone the stock voice replaces.
      clonedVoiceIdProvided = true
      clonedVoiceIdStored = null
    }

    /**
     * A `video_config` write that names no voice LEAVES THE VOICE ALONE.
     *
     * `video_config` is written wholesale, and it is written by two different controls: the brand
     * voice picker, and the video-settings panel (aspect ratio, visual style, model). Both sit on
     * the same screen, each holding its own copy loaded when it mounted. So the panel's copy goes
     * stale the moment someone picks a voice, and saving an aspect ratio would re-post that stale
     * copy — reinstating a replaced stock voice and, through the rule directly above, unlinking
     * the clone that replaced it. The client's voice would silently revert, with the operator
     * having touched nothing but the aspect ratio.
     *
     * Absence therefore means "unchanged", never "clear it". The only thing that clears the stock
     * voice is linking a clone, which is handled above and excluded here; the only thing that sets
     * one is a request that actually carries a slug.
     */
    if (videoConfigProvided && !choosingStockVoice && !linkingClone) {
      const { data: storedKit } = brandKitId
        ? await client.from('brand_kits').select('video_config').eq('id', brandKitId).maybeSingle()
        : { data: null }
      const stored = resolveVideoConfig((storedKit as { video_config?: unknown } | null)?.video_config)
      if (stored.voiceSlug) {
        videoConfigStored = serializeVideoConfig({
          ...resolveVideoConfig(videoConfigStored),
          voiceSlug: stored.voiceSlug,
          voiceSource: stored.voiceSource,
        })
      }
    }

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

    let result
    if (brandKitId) {
      const { data, error } = await client
        .from('brand_kits')
        .update({
          ...(body.colors && { colors: body.colors }),
          ...(colorOverridesProvided && { color_overrides: colorOverridesStored ?? {} }),
          ...(body.templates !== undefined && { templates: body.templates }),
          ...(body.guidelines !== undefined && { guidelines: body.guidelines }),
          ...(body.avatar_url !== undefined && { avatar_url: body.avatar_url }),
          ...(videoConfigProvided && { video_config: videoConfigStored }),
          ...(watermarkProvided && { watermark: watermarkStored }),
          ...(clonedVoiceIdProvided && { cloned_voice_id: clonedVoiceIdStored }),
          updated_at: new Date().toISOString(),
        })
        .eq('id', brandKitId)
        .select()
        .single()

      if (error) {
        console.error('Error updating workspace brand kit:', error)
        return NextResponse.json({ error: 'Failed to update brand kit' }, { status: 500 })
      }
      result = data
    } else {
      // Create new brand kit and link to workspace.
      //
      // A client brand kit is workspace-scoped, NOT publisher-scoped: it intentionally omits
      // `publisher_id`. `brand_kits` still carries the legacy `UNIQUE(publisher_id)` from when a
      // kit was one-per-user, and 15+ routes (social posting, carousels, figma) still read the
      // legacy kit via `.eq('publisher_id', user.id).single()`. Stamping the operator's id here
      // both collided with their personal kit (the 500 this fixes) and would make those `.single()`
      // reads return two rows. Leaving it NULL keeps the client kit invisible to the legacy path;
      // the workspace owns it (`client_workspace_id`), enforced one-per-client by a partial unique.
      const { data, error } = await client
        .from('brand_kits')
        .insert({
          client_workspace_id: workspaceId,
          colors: body.colors || DEFAULT_BRAND_COLORS,
          ...(colorOverridesProvided && { color_overrides: colorOverridesStored ?? {} }),
          templates: body.templates || [],
          guidelines: body.guidelines || null,
          avatar_url: body.avatar_url || null,
          ...(videoConfigProvided && { video_config: videoConfigStored }),
          ...(watermarkProvided && { watermark: watermarkStored }),
          ...(clonedVoiceIdProvided && { cloned_voice_id: clonedVoiceIdStored }),
        })
        .select()
        .single()

      if (error) {
        console.error('Error creating workspace brand kit:', error)
        return NextResponse.json({ error: 'Failed to create brand kit' }, { status: 500 })
      }

      await client
        .from('client_workspaces')
        .update({ brand_kit_id: data.id })
        .eq('id', workspaceId)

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
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes('Not workspace owner')) {
      return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
    }
    console.error('Error in POST /api/w/[workspaceId]/brand-kit:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
