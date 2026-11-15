import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'
import {
  colorsOf,
  httpLogoUrl,
  loadPersonalBrand,
  type PersonalBrand,
} from '@/lib/brand/load-personal-brand'
import { resolvePersonalBrandKit, savePersonalBrandFields } from '@/lib/brand/personal-brand-kit'
import { BRAND_NEEDED, BRAND_NEEDED_TEXT } from '@/lib/workspace/brand-launch'
import { setupPersonalBrandFromStore } from '@/lib/brand/setup-brand-from-store'
import {
  assertToolAllowed,
  mcpToolRoleRefusal,
  McpToolAccessError,
  type McpToolActor,
} from '@/lib/mcp/tool-access'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'
import { MAX_GUIDELINES_LENGTH, type BrandColors } from '@/types/brand-kit'

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/
const COLOR_KEYS = ['primary', 'secondary', 'accent', 'background', 'text'] as const satisfies readonly (keyof BrandColors)[]

export const myBrandInputSchema = z.object({
  colors: z.object({
    primary: z.string().trim().optional(),
    secondary: z.string().trim().optional(),
    accent: z.string().trim().optional(),
    background: z.string().trim().optional(),
    text: z.string().trim().optional(),
  }).optional(),
  logoUrl: z.string().trim().max(2000).optional(),
  voice: z.string().max(MAX_GUIDELINES_LENGTH).optional(),
})

export const setupBrandFromStoreInputSchema = z.object({
  storeUrl: z.string().trim().url().max(2000),
})

export type MyBrandInput = z.infer<typeof myBrandInputSchema>

export type MyBrandOutcome =
  | { ok: true; text: string }
  | { ok: false; text: string }

export function personalBrandText(brand: PersonalBrand): string {
  return JSON.stringify({
    saved: brand.saved,
    colors: brand.colors,
    logoUrl: brand.logoUrl,
    fonts: brand.fonts,
    voice: brand.voice,
    chosenStyle: brand.chosenStyleId || brand.chosenStyle
      ? { id: brand.chosenStyleId, name: brand.chosenStyle }
      : null,
  })
}

/** Read with no fields. Pass colors, logoUrl, or voice to change only those. */
export async function runMyBrand(
  service: SupabaseClient,
  userId: string,
  input: MyBrandInput,
): Promise<MyBrandOutcome> {
  const colors = suppliedColors(input.colors)
  const editing = colors !== null || input.logoUrl !== undefined || input.voice !== undefined
  if (!editing) {
    return { ok: true, text: personalBrandText(await loadPersonalBrand(service, userId)) }
  }

  const denied = await brandChangeDenied(service, userId)
  if (denied) return denied

  if (input.voice !== undefined && input.voice.length > MAX_GUIDELINES_LENGTH) {
    return { ok: false, text: `Voice must be under ${MAX_GUIDELINES_LENGTH} characters.` }
  }

  const current = await resolvePersonalBrandKit(
    service,
    userId,
    'colors, avatar_url, guidelines, visual_identity',
  )
  const patch: {
    colors?: BrandColors
    avatar_url?: string
    guidelines?: string
  } = {}

  if (colors) {
    for (const key of COLOR_KEYS) {
      const value = colors[key]
      if (value !== undefined && !HEX_COLOR.test(value)) {
        return { ok: false, text: `${key} needs a six-digit hex colour.` }
      }
    }
    patch.colors = { ...colorsOf(current.kit?.colors), ...colors }
  }

  if (input.logoUrl !== undefined) {
    const logoUrl = httpLogoUrl(durableDisplayLinks(input.logoUrl))
    if (!logoUrl) return { ok: false, text: 'Logo must be an http or https link.' }
    patch.avatar_url = logoUrl
  }

  if (input.voice !== undefined) patch.guidelines = input.voice.trim()

  const saved = await savePersonalBrandFields(service, userId, patch)
  if (!saved.ok) {
    if (saved.reason === BRAND_NEEDED) return { ok: false, text: BRAND_NEEDED_TEXT }
    console.error('[my_brand] save failed', saved.reason)
    return { ok: false, text: 'The brand could not be saved.' }
  }
  return { ok: true, text: personalBrandText(await loadPersonalBrand(service, userId)) }
}

/**
 * Store setup stays on the access-map name `setup_brand_from_store`.
 * B2C is refused here, before the page is fetched.
 */
export async function setupBrandFromStoreForActor(
  actor: McpToolActor,
  service: SupabaseClient,
  userId: string,
  storeUrl: string,
): Promise<MyBrandOutcome> {
  try {
    assertToolAllowed('setup_brand_from_store', actor)
  } catch (error) {
    if (error instanceof McpToolAccessError) return { ok: false, text: mcpToolRoleRefusal('setup_brand_from_store') }
    throw error
  }

  const denied = await brandChangeDenied(service, userId)
  if (denied) return denied

  const setup = await setupPersonalBrandFromStore(service, userId, storeUrl)
  if (!setup.ok) return { ok: false, text: setup.error }
  return { ok: true, text: personalBrandText(setup.brand) }
}

async function brandChangeDenied(
  service: SupabaseClient,
  userId: string,
): Promise<MyBrandOutcome | null> {
  const denial = await forbidIfLimited(service, userId)
  if (!denial) return null
  return { ok: false, text: 'This account cannot change its brand.' }
}

function suppliedColors(colors: MyBrandInput['colors']): Partial<BrandColors> | null {
  if (!colors) return null
  const next: Partial<BrandColors> = {}
  for (const key of COLOR_KEYS) {
    const value = colors[key]
    if (value !== undefined) next[key] = value
  }
  return Object.keys(next).length > 0 ? next : null
}
