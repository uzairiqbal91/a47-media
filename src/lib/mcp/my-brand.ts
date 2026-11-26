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
import { BRAND_NEEDED, BRAND_NEEDED_TEXT, personalBrandRetired } from '@/lib/workspace/brand-launch'
import { listOwnBrands, ownBrandLine, truncatedBrandsLine } from '@/lib/workspace/own-brands'
import { findPersonalWorkspaceId } from '@/lib/workspace/provision-personal-workspace'
import { readStaffActor } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'
import { MAX_GUIDELINES_LENGTH, type BrandColors } from '@/types/brand-kit'
import { hasEditValue, runWorkspaceBrand, type WorkspaceBrandDeps } from '@/lib/mcp/workspace-brand'
import { MAX_FILED_VIDEOS } from '@/lib/mcp/brand-videos'
import { MAX_FILED_IMAGES } from '@/lib/mcp/brand-images'
import { checkGuestPersonalWorkspace, checkGuestPictureLink, GUEST_PICTURE_LINK_REFUSAL } from '@/lib/workspace/guest-own-account'

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/
const COLOR_KEYS = ['primary', 'secondary', 'accent', 'background', 'text'] as const satisfies readonly (keyof BrandColors)[]

export const myBrandInputSchema = z.object({
  /** ENG-2131: one brand workspace to read, or to change its colours, fonts and logo. */
  workspaceId: z.uuid().optional(),
  /** ENG-2131: with workspaceId, also return the brand's whole approved voice guide. */
  includeVoiceGuide: z.boolean().optional(),
  colors: z.object({
    primary: z.string().trim().optional(),
    secondary: z.string().trim().optional(),
    accent: z.string().trim().optional(),
    background: z.string().trim().optional(),
    text: z.string().trim().optional(),
  }).optional(),
  /** ENG-2131: font family names from A47's font list. Only with workspaceId. */
  fonts: z.object({
    heading: z.string().trim().max(100).optional(),
    body: z.string().trim().max(100).optional(),
    /** ENG-2147: the accent font (labels and small emphasis). */
    accent: z.string().trim().max(100).optional(),
  }).optional(),
  logoUrl: z.string().trim().max(2000).optional(),
  /** ENG-2173: add one brand photo, from exactly one of these. Only with workspaceId. */
  addReferenceImage: z.object({
    url: z.string().trim().max(2000).optional(),
    referenceChoice: z.number().int().min(1).max(100).optional(),
    photoToken: z.string().trim().max(4000).optional(),
  }).optional(),
  /** ENG-2411: switch one brand photo off or back on, by its assetId from a read. Only with workspaceId, on its own call. */
  switchBrandPhoto: z.object({
    assetId: z.uuid(),
    usable: z.boolean(),
  }).optional(),
  /** ENG-2187: the narrator ("house", a stock slug, or a cloned voice id). Only with workspaceId. */
  narrator: z.string().trim().max(200).optional(),
  /** ENG-2187: the reel look ("house", a ready-made look id, or a saved look id). Only with workspaceId. */
  reelLook: z.string().trim().max(200).optional(),
  /** ENG-2177: a carousel style set's id (or its name). Only with workspaceId. */
  carouselStyle: z.string().trim().max(200).optional(),
  /** ENG-2227: the brand's ad music line, or "none" to clear it. Only with workspaceId. */
  adMusic: z.string().trim().max(300).optional(),
  /** ENG-2149: with workspaceId, also return the rules' whole text. */
  includeRules: z.boolean().optional(),
  /** ENG-2149: the rulesVersion from a read; marks those rules checked. Only with workspaceId. */
  checkRules: z.number().int().min(1).optional(),
  /** ENG-2149: agree the brand's writing limits, changing only the numbers given. Only with workspaceId. */
  writingLimits: z.object({
    agree: z.literal(true),
    /** The limitsBasis from the read, so only the limits shown are agreed. */
    limitsBasis: z.string().trim().min(1).max(64),
    maxSentenceWords: z.number().int().optional(),
    maxParagraphSentences: z.number().int().optional(),
    maxParagraphWords: z.number().int().optional(),
    forbidBodyQuestions: z.boolean().optional(),
    forbidBodyExclamations: z.boolean().optional(),
    openingSummaryEnabled: z.boolean().optional(),
    openingSummaryBulletCount: z.number().int().optional(),
    openingSummaryMaxWordsPerBullet: z.number().int().optional(),
    researchPosture: z.enum(['evergreen', 'current_news']).optional(),
    articleMinWords: z.number().int().nullable().optional(),
    articleMaxWords: z.number().int().nullable().optional(),
  }).optional(),
  /** ENG-2136: ids of videos in this person's own library to move into the brand. Only with workspaceId. */
  fileVideos: z.array(z.uuid()).min(1).max(MAX_FILED_VIDEOS).optional(),
  /** ENG-2202: ids of pictures in this person's own library to move into the brand. Only with workspaceId. */
  fileImages: z.array(z.uuid()).min(1).max(MAX_FILED_IMAGES).optional(),
  voice: z.string().max(MAX_GUIDELINES_LENGTH).optional(),
})

/** The my_brand tool description (the MCP route adds the reply guide). Kept here so a test pins it. */
export const MY_BRAND_DESCRIPTION = "Reads this account's brand: colours, logo, fonts, written voice, and chosen style. Pass colors (primary, secondary, accent, background, text as hex), logoUrl, or voice to change only those. Leave a field out to keep it. Where this account has brands (made with add_brand or in Mission Control), it lists them with their workspaceIds instead. Pass workspaceId to read one brand: its approved voice summary and version, any newer voice draft waiting with its summary, colours, fonts, logo and chosen style (add includeVoiceGuide for the whole voice guide, and the waiting draft's). It also lists its brand photos (each with an assetId and a title, and a preview link that lasts an hour: show it, never save it), how many pictures came from its website or social pages, and its style sets. With workspaceId, pass colors, fonts (heading, body and accent font names; a font A47 does not have is not saved, the rest of the call still is, and the reply names the closest one it has, to offer the person) or logoUrl (a direct link to the logo picture) to change only those, or addReferenceImage with exactly one of url, referenceChoice or photoToken (from save_chat_photo) to add one brand photo (PNG, JPEG, WebP or GIF, up to 10 MB; a photo with lots of text is saved but switched off). A brand made in chat shows the product in its brand photos on its carousel slides that show its product, so save a clear photo of the real product. To switch one brand photo off (image making stops using it, it stays saved) or back on, pass switchBrandPhoto with its assetId and usable: false or true, with workspaceId, on its own call. referenceChoice is ONLY a number from the pick_reference list of this person's library, never a brand photo from this tool. A brand read also shows its narrator (who reads narrated pieces) and its reel look (the style new reels are made in), each with its choices: pass narrator (a stock slug, a cloned voice id, or \"house\") or reelLook (an id from its choices, or \"house\") with workspaceId to change them. Its owner or staff can change these, a review-only account cannot. carouselStyle (an id from referenceImages.styleSets, which marks the chosen one) chooses which style set the brand's carousels use. adMusic (with workspaceId) saves the background music its ads use, in a few words: only the instruments, the feel and a rough tempo. Never name an artist, a band, a song or a well-known track, not even as \"in the style of\" (up to 200 characters); \"none\" clears it, and its ads then pick music that fits its brand voice, or the style's own. A brand read shows adMusic. A brand read shows colors (what designs paint with) and savedColors (the five roles as saved); there is no slot for a sixth colour. A brand read also shows its rules (status, rulesVersion, and their text with includeRules) and its writing limits (agreed values, or suggested ones). Until the rules are checked and the limits agreed, Brand Setup shows Rules as needing a check. After the person has seen them and said yes, pass checkRules with that rulesVersion to mark the rules checked (for a product brand this also confirms the claims and offers they list), and writingLimits with agree: true, the read's limitsBasis, and only the numbers they changed to agree the limits. Its owner or staff can do this, a review-only account cannot. To move videos already in this person's own library into a brand (so they show on its Ads page and can be posted), pass fileVideos with their ids (up to 10) and workspaceId, on its own call; only the person who made a video can move it. A moved video also waits in staff's list_ready_posts, with its on-screen lines as the caption, or none, until post_it is given one. To move pictures already in their library into a brand (so they show on its Ads page and can be posted), pass fileImages with their ids (up to 10) and workspaceId, on its own call; only the person who made a picture can move it. A brand's voice is changed with set_up_brand_voice, never here."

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

/** True when this staff account has no brand and no personal workspace. A failed read is false, so the brand list's retry still shows. */
async function staffHasNoBrand(service: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const list = await listOwnBrands(service, userId)
    return list.total === 0 && !(await findPersonalWorkspaceId(service, userId))
  } catch {
    return false
  }
}

/**
 * ENG-2119 — `my_brand` once the person's own brand is retired: their brands, and where each one's look
 * and voice are set. A staff read with no brand and no personal workspace still returns the own brand
 * (ENG-2180). Edits do not.
 */
async function brandsOverview(service: SupabaseClient, userId: string, editing: boolean): Promise<MyBrandOutcome> {
  const unchanged = editing ? ' Nothing was changed.' : ''
  let list: Awaited<ReturnType<typeof listOwnBrands>>
  try {
    list = await listOwnBrands(service, userId)
  } catch (error) {
    console.error('[my_brand] brand list failed', error instanceof Error ? error.message : 'unknown')
    return { ok: false, text: `Your brands could not be read just now. Try again.${unchanged}` }
  }
  if (list.total === 0) {
    const personal = await findPersonalWorkspaceId(service, userId)
    return {
      ok: !editing,
      text: personal
        ? `This account has no brand yet. Ask "Which brand is this for? What's its website?", then call add_brand with its name and website. Your saved colours, logo and voice move into that brand.${unchanged}`
        : `This account has no brand yet. Ask "Which brand is this for? What's its website?", then call add_brand with its name and website.${unchanged}`,
    }
  }
  return {
    ok: !editing,
    text: [
      'Each brand has its own look and voice. This account\'s brands:',
      ...list.brands.map(ownBrandLine),
      ...[truncatedBrandsLine(list)].filter((line): line is string => line !== null),
      `To read one brand's voice, colours, fonts and logo, call my_brand with its workspaceId; pass colors, fonts or logoUrl with it to change those. To set or change a brand's voice, call set_up_brand_voice with its workspaceId. To make an ad for it, pass its workspaceId to make_ad.${unchanged}`,
    ].join('\n'),
  }
}

/**
 * ENG-1987: a connection approved as view-only (no media:write) may read the brand but never change it.
 */
export const READ_ONLY_BRAND_EDIT =
  'This connection can read the brand but cannot change it. Reconnect and allow creating media, then try again. Nothing was changed.'

/** Whether a my_brand call changes anything (colours, fonts, logo or voice), as opposed to reading. */
export function myBrandEdits(input: {
  colors?: unknown
  fonts?: unknown
  logoUrl?: unknown
  addReferenceImage?: unknown
  switchBrandPhoto?: unknown
  narrator?: unknown
  reelLook?: unknown
  carouselStyle?: unknown
  adMusic?: unknown
  checkRules?: unknown
  writingLimits?: unknown
  fileVideos?: unknown
  fileImages?: unknown
  voice?: unknown
}): boolean {
  // An empty colours or fonts object, or blank values in one, change nothing (ENG-2131).
  const supplied = (value: unknown) => value && typeof value === 'object'
    ? Object.values(value as Record<string, unknown>).some(hasEditValue)
    : value !== undefined
  return supplied(input.colors) || supplied(input.fonts) || supplied(input.addReferenceImage)
    || input.logoUrl !== undefined || input.voice !== undefined
    || input.narrator !== undefined || input.reelLook !== undefined || input.carouselStyle !== undefined
    || input.adMusic !== undefined || input.checkRules !== undefined || input.writingLimits !== undefined || input.fileVideos !== undefined
    || input.fileImages !== undefined || input.switchBrandPhoto !== undefined
}

const PHOTOS_NEED_WORKSPACE =
  "Brand photos are added per brand, and switched off or on per brand. Call my_brand with the brand's workspaceId and addReferenceImage or switchBrandPhoto. Nothing was changed."
const SOUND_AND_REEL_NEED_WORKSPACE =
  "The narrator and the reel look are set per brand. Call my_brand with the brand's workspaceId and narrator or reelLook. Nothing was changed."
const STYLE_NEEDS_WORKSPACE =
  "A carousel style is chosen per brand. Call my_brand with the brand's workspaceId and carouselStyle. Nothing was changed."
const RULES_NEED_WORKSPACE =
  "Rules and writing limits are set per brand. Call my_brand with the brand's workspaceId to read them, then checkRules or writingLimits with it. Nothing was changed."
const VIDEOS_NEED_WORKSPACE =
  "Videos are moved into one brand at a time. Call my_brand with the brand's workspaceId and fileVideos. Nothing was changed."
const IMAGES_NEED_WORKSPACE =
  "Pictures are moved into one brand at a time. Call my_brand with the brand's workspaceId and fileImages. Nothing was changed."
const MUSIC_NEEDS_WORKSPACE =
  "Ad music is set per brand. Call my_brand with the brand's workspaceId and adMusic. Nothing was changed."
const STAFF_CHECK_FAILED = 'Your account could not be checked just now. Try again. Nothing was changed.'
const FONTS_NEED_WORKSPACE =
  "Fonts are set per brand. Call my_brand with the brand's workspaceId and fonts. Nothing was changed."

/** Read with no fields. Pass colors, logoUrl, or voice to change only those. With workspaceId, that brand. */
export async function runMyBrand(
  service: SupabaseClient,
  userId: string,
  input: MyBrandInput,
  deps: { workspaceBrand?: WorkspaceBrandDeps } = {},
): Promise<MyBrandOutcome> {
  // ENG-2131: one brand workspace, whoever made it (access is resolveWorkspaceActor's).
  if (input.workspaceId) {
    const { workspaceId, ...rest } = input
    return runWorkspaceBrand(service, userId, { workspaceId, ...rest }, deps.workspaceBrand)
  }
  if (myBrandEdits({ fonts: input.fonts })) return { ok: false, text: FONTS_NEED_WORKSPACE }
  if (input.narrator !== undefined || input.reelLook !== undefined) return { ok: false, text: SOUND_AND_REEL_NEED_WORKSPACE }
  if (input.carouselStyle !== undefined) return { ok: false, text: STYLE_NEEDS_WORKSPACE }
  if (input.adMusic !== undefined) return { ok: false, text: MUSIC_NEEDS_WORKSPACE }
  if (input.checkRules !== undefined || input.writingLimits !== undefined) {
    return { ok: false, text: RULES_NEED_WORKSPACE }
  }
  if (myBrandEdits({ addReferenceImage: input.addReferenceImage }) || input.switchBrandPhoto !== undefined) {
    return { ok: false, text: PHOTOS_NEED_WORKSPACE }
  }
  if (input.fileVideos !== undefined) return { ok: false, text: VIDEOS_NEED_WORKSPACE }
  if (input.fileImages !== undefined) return { ok: false, text: IMAGES_NEED_WORKSPACE }
  const colors = suppliedColors(input.colors)
  const editing = colors !== null || input.logoUrl !== undefined || input.voice !== undefined
  // ENG-2119: once this person's own brand is retired, each brand has its own look and voice.
  // ENG-2180: staff with no brand and no personal workspace still read their own brand. Edits stay on the brand list.
  // ENG-2145 review: an edit whose target depends on the staff check never runs on a check that
  // failed (it would have counted staff as a customer and written their retired own brand).
  const checked = await readStaffActor(service, userId)
  if (checked === null && editing) return { ok: false, text: STAFF_CHECK_FAILED }
  const staff = checked === true
  if (personalBrandRetired(staff)) {
    if (staff && !editing && await staffHasNoBrand(service, userId)) {
      return { ok: true, text: personalBrandText(await loadPersonalBrand(service, userId)) }
    }
    return brandsOverview(service, userId, editing)
  }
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
    const guest = await checkGuestPictureLink(service, userId, null, input.logoUrl)
    if (guest !== 'clear') return { ok: false, text: guest === 'unknown' ? STAFF_CHECK_FAILED : GUEST_PICTURE_LINK_REFUSAL }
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

async function brandChangeDenied(
  service: SupabaseClient,
  userId: string,
): Promise<MyBrandOutcome | null> {
  const denial = await forbidIfLimited(service, userId, 'own_account')
  if (denial) return { ok: false, text: 'This account cannot change its brand.' }
  // ENG-2365: a guest's own brand is their personal workspace, when they do not also review it.
  const guest = await checkGuestPersonalWorkspace(service, userId)
  if (guest === 'clear') return null
  return { ok: false, text: guest === 'unknown' ? STAFF_CHECK_FAILED : 'This account cannot change its brand.' }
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
