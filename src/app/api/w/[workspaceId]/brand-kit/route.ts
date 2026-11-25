import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { isStaffActor, resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { isReelTemplateId } from '@/lib/clip-reel/brand-reel-layout'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'
import type { BrandKitUpdateRequest, BrandColors } from '@/types/brand-kit'
import { DEFAULT_BRAND_COLORS, MAX_TEMPLATES, MAX_GUIDELINES_LENGTH } from '@/types/brand-kit'
import {
  resolveVideoConfig,
  serializeVideoConfig,
  LEGACY_VOICE_SOURCE,
  VOICE_SOURCES,
  type VideoConfig,
  type VoiceSource,
} from '@/lib/brand/video-config'
import { cloneLinkable, stockNarratorAdmitted } from '@/lib/brand/workspace-narrator'
import { serializeWatermarkSettings } from '@/lib/brand/watermark-settings'
import { parseBrandColorOverrides } from '@/lib/brand/brand-color-overrides'
import { parseLogoPlacement } from '@/lib/brand/logo-placement'
import { parseBrandKitClaims } from '@/lib/brand/brand-kit-claims'
import { parseEndCardHandle } from '@/lib/brand/end-card-setting'
import { carouselEndingOf, isCarouselEnding, parseCarouselEndingLine, type CarouselEnding } from '@/lib/brand/carousel-ending-setting'
import { isProductBrandOrigin, readIsProductBrand } from '@/lib/clients/product-brand-rules'
import { closingLineAllowed } from '@/lib/content/carousel-ending'
import { parseAdMusic } from '@/lib/ads/ad-music'

export const maxDuration = 30

/** ENG-2330 — how this product brand's carousels end, as the Brand Setup control shows it. */
function carouselEndingView(kit: { always_end_card?: unknown; video_config?: unknown } | null): { ending: CarouselEnding; line: string | null } {
  const { carouselEnding, carouselEndingLine } = resolveVideoConfig(kit?.video_config)
  return { ending: carouselEndingOf({ always: kit?.always_end_card === true, chosen: carouselEnding }), line: carouselEndingLine }
}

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
      .select('brand_kit_id, origin')
      .eq('id', workspaceId)
      .single()
    // ENG-2330 — a product brand only; null for every other brand, whose screen shows no such choice.
    const productBrand = isProductBrandOrigin((workspace as { origin?: unknown } | null)?.origin)

    if (!workspace?.brand_kit_id) {
      return NextResponse.json({ success: true, brandKit: null, carouselEnding: productBrand ? carouselEndingView(null) : null })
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
      carouselEnding: productBrand ? carouselEndingView(brandKit) : null,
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
    {
      const capabilityDenial = await forbidIfExternal(actor.client, user.id)
      if (capabilityDenial) return capabilityDenial
    }
    const { client } = actor
    // ENG-588 — a signed picture link (avatar, template, guideline text) is saved as its stored pointer.
    const body: BrandKitUpdateRequest = durableDisplayLinks(await request.json())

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

    // ENG-1036 — the reel style. `null` clears it (template 1); an unknown id is refused, never coerced.
    const reelTemplateProvided = Object.prototype.hasOwnProperty.call(body, 'reel_template')
    const reelTemplateStored = reelTemplateProvided ? (body as { reel_template?: unknown }).reel_template ?? null : null
    if (reelTemplateProvided && reelTemplateStored !== null && !isReelTemplateId(reelTemplateStored)) {
      return NextResponse.json({ error: 'That reel style is not one of the three.' }, { status: 400 })
    }

    // ENG-803 — the logo's position and size. `null` clears it (back to following the reference);
    // an absent field leaves it unchanged; a malformed value is refused, never coerced.
    const logoPlacementProvided = Object.prototype.hasOwnProperty.call(body, 'logo_placement')
    let logoPlacementStored: ReturnType<typeof parseLogoPlacement> = null
    if (logoPlacementProvided) {
      try {
        logoPlacementStored = parseLogoPlacement(body.logo_placement)
      } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 400 })
      }
    }

    // ENG-980 PR 3 — "What we can say about ourselves": the brand's approved claims. A malformed list is
    // refused, never coerced; an absent field leaves it unchanged.
    const brandClaimsProvided = Object.prototype.hasOwnProperty.call(body, 'brand_claims')
    let brandClaimsStored: string[] = []
    if (brandClaimsProvided) {
      try {
        brandClaimsStored = parseBrandKitClaims((body as { brand_claims?: unknown }).brand_claims)
      } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 400 })
      }
    }

    // ENG-980 — "Always check brand claims (regulated client)": every claim about the brand stays checked
    // (Andre's decision 2: Aurum, Daman). Staff only — the client must not be able to switch its own
    // checking off. A non-boolean is refused, never coerced; an absent field leaves it unchanged.
    const alwaysCheckedProvided = Object.prototype.hasOwnProperty.call(body, 'brand_claims_always_checked')
    const alwaysCheckedStored = (body as { brand_claims_always_checked?: unknown }).brand_claims_always_checked
    if (alwaysCheckedProvided) {
      if (typeof alwaysCheckedStored !== 'boolean') {
        return NextResponse.json({ error: 'brand_claims_always_checked must be true or false' }, { status: 400 })
      }
      if (!(await isStaffActor(client, user.id))) {
        return NextResponse.json({ error: 'Only A47 staff can change whether brand claims are always checked' }, { status: 403 })
      }
    }

    // ENG-997 — "End every carousel with a follow slide" and the handle it names. A non-boolean switch
    // or a value that is not a handle is refused, never coerced; an absent field leaves it unchanged.
    const alwaysEndCardProvided = Object.prototype.hasOwnProperty.call(body, 'always_end_card')
    const alwaysEndCardStored = (body as { always_end_card?: unknown }).always_end_card
    if (alwaysEndCardProvided && typeof alwaysEndCardStored !== 'boolean') {
      return NextResponse.json({ error: 'always_end_card must be true or false' }, { status: 400 })
    }
    const endCardHandleProvided = Object.prototype.hasOwnProperty.call(body, 'end_card_handle')
    let endCardHandleStored: string | null = null
    if (endCardHandleProvided) {
      try {
        endCardHandleStored = parseEndCardHandle((body as { end_card_handle?: unknown }).end_card_handle)
      } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 400 })
      }
    }

    // ENG-2330 — how a product brand's carousels end. Same permission as the follow switch above. The follow card IS
    // that switch, so the two are never sent together; a value that is not one of the three is refused, never coerced.
    const endingProvided = Object.prototype.hasOwnProperty.call(body, 'carousel_ending')
    const endingLineProvided = Object.prototype.hasOwnProperty.call(body, 'carousel_ending_line')
    const ending = endingProvided ? (body as { carousel_ending?: unknown }).carousel_ending ?? null : null
    let endingLine: string | null = null
    if (endingProvided && alwaysEndCardProvided) {
      return NextResponse.json({ error: 'Send carousel_ending or always_end_card, not both' }, { status: 400 })
    }
    if (endingProvided && ending !== null && !isCarouselEnding(ending)) {
      return NextResponse.json({ error: 'carousel_ending must be "product", "last_point", "follow" or null' }, { status: 400 })
    }
    if (endingLineProvided) {
      try {
        endingLine = parseCarouselEndingLine((body as { carousel_ending_line?: unknown }).carousel_ending_line)
        if (endingLine && !closingLineAllowed(endingLine)) throw new Error('The line for the last slide must be in English and make no claim (a figure, a comparison, a "best", or a health, safety, money or legal word).')
      } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 400 })
      }
    }
    if (endingProvided || endingLineProvided) {
      const productBrand = await readIsProductBrand(client, workspaceId)
      if (productBrand === null) return NextResponse.json({ error: 'Could not read this brand. Try again.' }, { status: 500 })
      if (!productBrand) return NextResponse.json({ error: 'Only a product brand chooses how its carousels end' }, { status: 400 })
    }
    const followSwitchProvided = alwaysEndCardProvided || endingProvided
    const followSwitchStored = endingProvided ? ending === 'follow' : alwaysEndCardStored

    // ENG-2227 — the brand's ad music line. Text or null; an absent field leaves it unchanged.
    const adMusicProvided = Object.prototype.hasOwnProperty.call(body, 'ad_music')
    let adMusicStored: string | null = null
    if (adMusicProvided) {
      try {
        adMusicStored = parseAdMusic((body as { ad_music?: unknown }).ad_music)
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

    /**
     * ─── The narration voice is NOT part of `video_config`'s writable surface ───
     *
     * It is STORED there (`voiceSlug`/`voiceSource`), but it is CHANGED only through this
     * dedicated field. The two are deliberately different things.
     *
     * `video_config` is written wholesale by two controls on one screen — the voice picker and the
     * video-settings panel — each holding a copy fetched when it mounted. A panel whose copy went
     * stale re-posts the voice it cached, and from the payload alone that is INDISTINGUISHABLE
     * from the picker deliberately choosing that voice: same field, same value, same shape. No
     * amount of comparing against stored state separates them, because the stale value is exactly
     * the one that used to be stored.
     *
     * So the ambiguity is removed rather than adjudicated. A `video_config` write never carries
     * voice intent — whatever slug it contains is discarded and the stored voice is spliced back —
     * and `narration_voice` is the only way to move it: `{slug, source}` to set one, `null` to clear.
     * A stale copy can then fail to update the voice, which is harmless, but never revert it.
     */
    const narrationVoiceProvided = Object.prototype.hasOwnProperty.call(body, 'narration_voice')
    let narrationVoice: { slug: string; source: VoiceSource } | null = null
    if (narrationVoiceProvided) {
      const raw = (body as { narration_voice?: unknown }).narration_voice
      if (raw !== null) {
        const candidate = raw as { slug?: unknown; source?: unknown }
        const slug = typeof candidate?.slug === 'string' ? candidate.slug.trim() : ''
        if (!slug) {
          return NextResponse.json(
            { error: 'narration_voice must be { slug, source } or null' },
            { status: 400 },
          )
        }
        // An unknown catalogue is refused rather than coerced. Defaulting it would send the
        // ownership gate to the wrong list and answer "that voice is not available" for a voice
        // that exists — and on the day the two catalogues share a slug, would store the wrong one.
        // `LEGACY_VOICE_SOURCE` means "written before the catalogue was recorded"; it is not a
        // fallback for a bad value on a fresh write.
        if (candidate?.source !== undefined && !VOICE_SOURCES.includes(candidate.source as VoiceSource)) {
          return NextResponse.json(
            { error: `narration_voice.source must be one of: ${VOICE_SOURCES.join(', ')}` },
            { status: 400 },
          )
        }
        const source = (candidate?.source as VoiceSource | undefined) ?? LEGACY_VOICE_SOURCE
        narrationVoice = { slug, source }
      }
    }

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
    if (narrationVoice) {
      // ENG-2187: the stock-voice gate is shared with `my_brand` (`workspace-narrator.ts`).
      const admitted =
        narrationVoice.source === 'voice_samples'
          ? await stockNarratorAdmitted(client, narrationVoice.slug)
          : await client
              .from('video_voices')
              .select('slug')
              .eq('slug', narrationVoice.slug)
              .eq('status', 'active')
              .or(`created_by.is.null,created_by.eq.${user.id}`)
              .maybeSingle()
              .then(({ data, error }) => {
                if (error) console.error('[brand-kit] narration voice lookup failed:', error)
                return error ? 'error' : data ? 'ok' : 'unavailable'
              })
      if (admitted === 'error') {
        // A database failure is not "that voice is unavailable" — saying so would send the
        // operator hunting for a voice problem that does not exist (the cause is logged where read).
        return NextResponse.json({ error: 'Could not check that narration voice' }, { status: 500 })
      }
      if (admitted === 'unavailable') {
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
        // cloned_voices has no authenticated table grants: a service read, fenced to a READY clone.
        // ENG-481 PR 2 — linkable when the actor made it OR it belongs to THIS client, so a voice
        // recorded during onboarding by one staff member can be managed by another. ENG-2187: the
        // check is shared with `my_brand` (`workspace-narrator.ts`).
        const linkable = await cloneLinkable(await createServiceClient(), {
          cloneId: raw.trim(),
          actorUserId: user.id,
          workspaceId,
        })
        if (linkable === 'error') {
          return NextResponse.json({ error: 'Could not check that voice' }, { status: 500 })
        }
        if (linkable === 'unavailable') {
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
    const choosingStockVoice = narrationVoice !== null
    if (linkingClone && choosingStockVoice) {
      return NextResponse.json(
        { error: 'Choose one brand voice: a cloned voice or a stock voice, not both in one save.' },
        { status: 400 },
      )
    }
    if (narrationVoiceProvided && !clonedVoiceIdProvided) {
      // Unlink the clone, whether a stock voice REPLACES it or the caller is clearing the voice
      // outright. Keying this on "a stock voice was named" would let `narration_voice: null`
      // report success while the clone stayed the effective voice — a documented clear that
      // silently does nothing. Reachable only from an explicit `narration_voice`, so a stale
      // panel echo still cannot trip it.
      clonedVoiceIdProvided = true
      clonedVoiceIdStored = null
    }

    /**
     * ─── The voice on the row is decided HERE, for every write, from intent only ───
     *
     * Three inputs, in order: linking a clone clears the stock voice it replaces; an explicit
     * `narration_voice` sets or clears it; anything else leaves it exactly as stored. The incoming
     * `video_config.voiceSlug` is never consulted — see the note where `narration_voice` is parsed.
     *
     * This runs even when the request carried no `video_config`, because linking a clone or
     * clearing the voice has to be persisted somewhere, and that somewhere is this column.
     */
    const needsVoiceWrite = videoConfigProvided || linkingClone || narrationVoiceProvided || endingProvided || endingLineProvided
    if (needsVoiceWrite) {
      const storedRead = brandKitId
        ? await client.from('brand_kits').select('video_config').eq('id', brandKitId).maybeSingle()
        : { data: null, error: null }
      if (storedRead.error) {
        // This read IS the preservation rule. Swallowing its error would make a transient failure
        // read as "no stored voice", and the write below would then erase the very field this
        // whole branch exists to protect — the exact data loss, arriving through the fix for it.
        console.error('[brand-kit] stored video_config read failed:', storedRead.error)
        return NextResponse.json({ error: 'Could not read the current brand settings' }, { status: 500 })
      }
      const stored = resolveVideoConfig((storedRead.data as { video_config?: unknown } | null)?.video_config)

      // The non-voice fields come from the request when it sent them, otherwise from storage —
      // this write must not reset an aspect ratio it was never asked about.
      const base = resolvedVideoConfig ?? stored

      // A caller that sent a voice inside `video_config` gets it discarded. Say so: every other
      // dropped field in this column logs (`resolveVideoConfig` warns on a malformed one), and an
      // integration following the pre-ENG-481 contract would otherwise debug a silent no-op.
      if (resolvedVideoConfig?.voiceSlug && resolvedVideoConfig.voiceSlug !== stored.voiceSlug) {
        console.warn(
          `[brand-kit] ignoring video_config.voiceSlug="${resolvedVideoConfig.voiceSlug}" — the voice `
          + 'moves only through `narration_voice`; the stored voice is preserved.',
        )
      }

      const voice: Pick<VideoConfig, 'voiceSlug' | 'voiceSource'> =
        linkingClone ? { voiceSlug: null, voiceSource: LEGACY_VOICE_SOURCE }
        : narrationVoiceProvided
          ? narrationVoice
            ? { voiceSlug: narrationVoice.slug, voiceSource: narrationVoice.source }
            : { voiceSlug: null, voiceSource: LEGACY_VOICE_SOURCE }
          : { voiceSlug: stored.voiceSlug, voiceSource: stored.voiceSource }

      // ENG-2330 — like the voice, the carousel ending moves only through its own fields; a stale echo never moves it.
      const carousel: Pick<VideoConfig, 'carouselEnding' | 'carouselEndingLine'> = {
        carouselEnding: endingProvided ? (ending === 'product' || ending === 'last_point' ? ending : null) : stored.carouselEnding,
        carouselEndingLine: endingLineProvided ? endingLine : stored.carouselEndingLine,
      }

      const next = serializeVideoConfig({ ...base, ...voice, ...carousel })
      // Include the column only when the request sent one or the value actually differs. This does
      // not save an `updated_at` write — that is set on every UPDATE regardless — it just avoids
      // rewriting a column with a byte-identical value.
      if (videoConfigProvided || JSON.stringify(next) !== JSON.stringify(serializeVideoConfig(stored))) {
        videoConfigProvided = true
        videoConfigStored = next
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
          ...(logoPlacementProvided && { logo_placement: logoPlacementStored }),
          ...(reelTemplateProvided && { reel_template: reelTemplateStored }),
          ...(body.templates !== undefined && { templates: body.templates }),
          ...(body.guidelines !== undefined && { guidelines: body.guidelines }),
          ...(body.avatar_url !== undefined && { avatar_url: body.avatar_url }),
          ...(videoConfigProvided && { video_config: videoConfigStored }),
          ...(watermarkProvided && { watermark: watermarkStored }),
          ...(clonedVoiceIdProvided && { cloned_voice_id: clonedVoiceIdStored }),
          ...(brandClaimsProvided && { brand_claims: brandClaimsStored }),
          ...(alwaysCheckedProvided && { brand_claims_always_checked: alwaysCheckedStored }),
          ...(followSwitchProvided && { always_end_card: followSwitchStored }),
          ...(endCardHandleProvided && { end_card_handle: endCardHandleStored }),
          ...(adMusicProvided && { ad_music: adMusicStored }),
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
          ...(logoPlacementProvided && { logo_placement: logoPlacementStored }),
          ...(reelTemplateProvided && { reel_template: reelTemplateStored }),
          templates: body.templates || [],
          guidelines: body.guidelines || null,
          avatar_url: body.avatar_url || null,
          ...(videoConfigProvided && { video_config: videoConfigStored }),
          ...(watermarkProvided && { watermark: watermarkStored }),
          ...(clonedVoiceIdProvided && { cloned_voice_id: clonedVoiceIdStored }),
          ...(brandClaimsProvided && { brand_claims: brandClaimsStored }),
          ...(alwaysCheckedProvided && { brand_claims_always_checked: alwaysCheckedStored }),
          ...(followSwitchProvided && { always_end_card: followSwitchStored }),
          ...(endCardHandleProvided && { end_card_handle: endCardHandleStored }),
          ...(adMusicProvided && { ad_music: adMusicStored }),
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
      ...(endingProvided || endingLineProvided ? { carouselEnding: carouselEndingView(result) } : {}),
    })
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes('Not workspace owner')) {
      return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
    }
    console.error('Error in POST /api/w/[workspaceId]/brand-kit:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
