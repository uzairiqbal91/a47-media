/**
 * ENG-2397 — one Story video automation run.
 *
 * Character-driven story videos for any brand: uses that brand's saved photos as visual references,
 * its saved voice when present, the automation instruction as a series theme, invents a fresh
 * episode each run (variety), and never scrapes a product page or runs the product-ad planner.
 *
 * After the video starts and is filed under the brand, the same Instagram post-caption path as
 * ad/Reel automations runs (`saveAutomationPostCaption` → `creator_video_social_drafts`), so a
 * finished story shows in `list_ready_posts` / `post_it` / Autopilot like any other brand video.
 *
 * Charges through `startVideo` with confirmedUsageCents (same price-first pattern as ads).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AdHookVoice } from '@/lib/ads/ad-hook-writer'
import {
  automationCaptionPlan,
  saveAutomationPostCaption,
  type AutomationCaptionJob,
  type AutomationCaptionOutcome,
} from '@/lib/ads/automation-post-caption'
import { briefFromInstruction } from '@/lib/ads/brief-from-instruction'
import { fileAdUnderBrand } from '@/lib/ads/brand-ad-card'
import { AD_DURATION_DEFAULT } from '@/lib/ads/ad-templates'
import { countActiveVideos, maxConcurrentVideos } from '@/lib/ai/video-active-cap'
import {
  adBrandLockedMessage,
  AD_BRAND_REFUSED_MESSAGE,
  AD_BRAND_UNREAD_MESSAGE,
  AD_OUT_OF_USAGE_MESSAGE,
  AD_PRICE_CHANGED_MESSAGE,
  AD_NO_PAYER_MESSAGE,
  AD_UNPRICED_MESSAGE,
  adVideoSlotWaitingMessage,
  noteAdRun,
  pauseAdAutomation,
  type AdRunResult,
} from '@/lib/automation/run-ad'
import {
  formatRecentConceptsNote,
  loadRecentRunConcepts,
  type RecentRunConcept,
} from '@/lib/automation/variety'
import type { StoryAutomationFields } from '@/lib/automation/output-type'
import { chooseAdBrandWorkspace, type AdBrandWorkspace } from '@/lib/mcp/ad-brand-workspace'
import { loadAdVoiceLook, type AdVoiceLook } from '@/lib/mcp/make-ad'
import { saveProductReference } from '@/lib/mcp/product-reference'
import { startVideo } from '@/lib/mcp/start-media'
import { readWorkspaceReferenceImages } from '@/lib/mcp/workspace-reference-images'
import {
  chargeWorkspaceUsage,
  type WorkspaceBilling,
} from '@/lib/usage/workspace-billing'

export const STORY_NO_INSTRUCTION_MESSAGE =
  'This story video did not run. It has no series theme instruction, so nothing was started.'

export const STORY_NO_BRAND_PHOTOS_MESSAGE =
  'This story video did not run. The brand has no usable photos for the characters to appear on screen. Add brand photos first. Nothing was charged.'

export const STORY_START_FAILED_MESSAGE =
  'This story video did not run. The video could not be started. Nothing was posted.'

const MAX_STORY_REFERENCES = 4
const PROMPT_MAX = 1800

/** Default caption rules when the instruction asks for none — story, not a product ad. */
export const STORY_DEFAULT_CAPTION_RULES = [
  'Write a short Instagram caption for this character story video in the brand\'s voice.',
  'Describe the episode mood or what the viewer just watched; invite a soft share or save only when the instruction asks.',
  'Never a shop, buy, order, add-to-cart, product pitch, price, discount, or "Shop now" style call to action.',
  'Never brackets or placeholders (no [Name], no blank fills).',
  'No hashtags unless the brand voice or instruction gives them.',
].join(' ')

function runKey(automationId: string, claimedAt: string): string {
  const stamp = claimedAt.replace(/[^A-Za-z0-9_.:-]/g, '')
  return `story-auto.${automationId}.${stamp}`.slice(0, 180)
}

/** Brand photo titles that look like real character/asset names (not the generic default). */
export function characterNamesFromPhotoTitles(titles: readonly string[]): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  for (const raw of titles) {
    const title = raw.replace(/\s+/g, ' ').trim()
    if (!title || /^Brand photo\b/i.test(title)) continue
    const key = title.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    names.push(title)
  }
  return names
}

/** Caption plan for a story run: same helper as ads/reels, with story-safe default rules. */
export function storyCaptionPlan(input: {
  instruction: string
  asked?: { rules: string; ending?: string } | null
  send?: string | null
  voice?: AdHookVoice | null
}): ReturnType<typeof automationCaptionPlan> {
  const plan = automationCaptionPlan({
    instruction: input.instruction,
    asked: input.asked,
    send: input.send,
    voice: input.voice,
  })
  if (input.asked?.rules.trim()) return plan
  return {
    ...plan,
    caption: {
      rules: STORY_DEFAULT_CAPTION_RULES,
      ...(plan.caption.ending ? { ending: plan.caption.ending } : {}),
    },
  }
}

async function bell(
  client: SupabaseClient,
  input: {
    automationId: string
    ownerUserId: string
    failed: boolean
    title: string
    message: string
  },
): Promise<void> {
  const { error } = await client.from('notifications').insert({
    publisher_id: input.ownerUserId,
    type: input.failed ? 'automation_failed' : 'automation_complete',
    title: input.title,
    message: input.message,
    related_automation_id: input.automationId,
  })
  if (error) console.error('[automation] story bell was not written', input.automationId, error.message)
}

/** Build the Seedance prompt: characters act out a fresh episode from the series theme. */
export function buildStoryPrompt(input: {
  instruction: string
  brandName?: string | null
  person?: string | null
  /** Named characters from brand photo titles or the instruction — never hardcoded. */
  characters?: readonly string[] | null
  setting?: string | null
  shots?: readonly string[] | null
  avoid?: readonly string[] | null
  voice?: AdHookVoice | null
  recentConcepts?: readonly RecentRunConcept[]
}): string {
  const theme = input.instruction.replace(/\s+/g, ' ').trim()
  const parts: string[] = [
    'Vertical 9:16 character story video for social.',
    'The brand\'s characters must act out a short story episode on screen — movement, reactions, and clear beats — not stand still posing.',
    'No product pitch, no UGC talking head, no shop offer, no end-card buy line.',
  ]
  if (input.brandName?.trim()) parts.push(`Brand / series: ${input.brandName.trim()}.`)
  parts.push(`Series theme: ${theme}`)
  parts.push('Invent one fresh episode concept for this run that fits the theme.')
  if (input.person?.trim()) {
    parts.push(`Who is on screen: ${input.person.trim()}.`)
  } else if (input.characters?.length) {
    parts.push(`Characters from the brand's saved photos: ${input.characters.join(', ')}.`)
  }
  if (input.setting?.trim()) parts.push(`Setting: ${input.setting.trim()}.`)
  if (input.shots?.length) {
    parts.push(`Story beats in order: ${input.shots.map((shot, i) => `${i + 1}. ${shot}`).join(' ')}`)
  } else {
    parts.push('Tell a complete mini-story with a clear beginning, middle, and end in this short video.')
  }
  const voice = input.voice
  if (voice?.sound?.trim()) parts.push(`Brand voice / tone: ${voice.sound.replace(/\s+/g, ' ').trim().slice(0, 280)}.`)
  if (voice?.audience?.trim()) parts.push(`Who it is for: ${voice.audience.replace(/\s+/g, ' ').trim().slice(0, 200)}.`)
  const never = [
    ...(input.avoid ?? []),
    ...(voice?.avoid ? [voice.avoid] : []),
  ].map((item) => item.replace(/\s+/g, ' ').trim()).filter(Boolean)
  if (never.length) parts.push(`Never show or say: ${[...new Set(never)].join('; ')}.`)
  if (input.recentConcepts?.length) {
    parts.push(formatRecentConceptsNote(input.recentConcepts))
  } else {
    parts.push('Generate a fresh idea; do not repeat prior episodes.')
  }
  parts.push('Match the look of the attached brand reference photos for the characters and world.')
  return parts.join(' ').slice(0, PROMPT_MAX)
}

type BrandPhotoList = Awaited<ReturnType<typeof readWorkspaceReferenceImages>>

async function copyBrandPhotosAsReferences(
  publisherId: string,
  workspaceId: string,
  client: SupabaseClient,
  saveImage: typeof saveProductReference,
  listPhotos: typeof readWorkspaceReferenceImages = readWorkspaceReferenceImages,
): Promise<{ ok: true; ids: string[]; titles: string[] } | { ok: false; message: string }> {
  let listed: BrandPhotoList
  try {
    listed = await listPhotos(client, workspaceId)
  } catch (error) {
    console.error('[automation] story brand photos unread', error instanceof Error ? error.message : 'unknown')
    return { ok: false, message: STORY_NO_BRAND_PHOTOS_MESSAGE }
  }
  const usable = listed.brandPhotos.filter((photo) => photo.usable && photo.previewUrl)
  if (usable.length === 0) return { ok: false, message: STORY_NO_BRAND_PHOTOS_MESSAGE }

  const ids: string[] = []
  const titles: string[] = []
  for (const photo of usable.slice(0, MAX_STORY_REFERENCES)) {
    const saved = await saveImage(publisherId, photo.previewUrl!)
    if (saved.ok) {
      ids.push(saved.id)
      titles.push(photo.title)
    }
  }
  if (ids.length === 0) return { ok: false, message: STORY_NO_BRAND_PHOTOS_MESSAGE }
  return { ok: true, ids, titles }
}

export async function executeStoryAutomation(
  service: SupabaseClient,
  input: {
    automationId: string
    ownerUserId: string
    workspaceId: string
    name: string
    publisherId: string
    claimedAt: string
    fields: StoryAutomationFields & { confirmedRunCents: number; instruction?: string | null }
    billing?: WorkspaceBilling
    retrying?: boolean
  },
  deps: {
    startVideo?: typeof startVideo
    chooseBrand?: typeof chooseAdBrandWorkspace
    countActive?: typeof countActiveVideos
    saveImage?: typeof saveProductReference
    listPhotos?: typeof readWorkspaceReferenceImages
    loadConcepts?: typeof loadRecentRunConcepts
    readInstruction?: typeof briefFromInstruction
    file?: typeof fileAdUnderBrand
    chargeUsage?: typeof chargeWorkspaceUsage
    loadVoice?: (workspaceId: string | null) => Promise<AdVoiceLook | null>
    writePostCaption?: (job: AutomationCaptionJob) => Promise<AutomationCaptionOutcome>
  } = {},
): Promise<AdRunResult> {
  const key = runKey(input.automationId, input.claimedAt)
  const instruction = input.fields.instruction?.trim()
  if (!instruction) {
    await pauseAdAutomation(service, input.automationId)
    await noteAdRun(service, input.automationId, STORY_NO_INSTRUCTION_MESSAGE, input.claimedAt)
    await bell(service, {
      automationId: input.automationId,
      ownerUserId: input.ownerUserId,
      failed: true,
      title: 'Story automation did not run',
      message: `"${input.name.trim() || 'Automation'}" ${STORY_NO_INSTRUCTION_MESSAGE.charAt(0).toLowerCase()}${STORY_NO_INSTRUCTION_MESSAGE.slice(1)}`,
    })
    return { ok: false, message: STORY_NO_INSTRUCTION_MESSAGE }
  }

  let brand: AdBrandWorkspace
  try {
    brand = await (deps.chooseBrand ?? chooseAdBrandWorkspace)(service, input.ownerUserId, input.workspaceId)
  } catch (error) {
    console.error('[automation] story brand check failed', error instanceof Error ? error.message : 'unknown')
    brand = { ok: false, text: AD_BRAND_UNREAD_MESSAGE, isError: true, reason: 'unread' }
  }
  if (!brand.ok) {
    const message = brand.reason === 'locked'
      ? adBrandLockedMessage(brand.name)
      : brand.reason === 'refused' || brand.reason === 'ask'
        ? AD_BRAND_REFUSED_MESSAGE
        : AD_BRAND_UNREAD_MESSAGE
    if (brand.reason === 'unread' && input.retrying) return { ok: false, retryLater: true, message }
    if (brand.reason !== 'unread') await pauseAdAutomation(service, input.automationId)
    await noteAdRun(service, input.automationId, message, input.claimedAt)
    await bell(service, {
      automationId: input.automationId,
      ownerUserId: input.ownerUserId,
      failed: true,
      title: 'Story automation did not run',
      message: `"${input.name.trim() || 'Automation'}" ${message.charAt(0).toLowerCase()}${message.slice(1)}`,
    })
    return { ok: false, message }
  }

  const limit = maxConcurrentVideos()
  const active = await (deps.countActive ?? countActiveVideos)(service, input.publisherId).catch(() => null)
  if (active !== null && active >= limit) {
    return { ok: false, videoLimit: true, claimedAt: input.claimedAt, message: adVideoSlotWaitingMessage(limit) }
  }

  const photos = await copyBrandPhotosAsReferences(
    input.publisherId,
    input.workspaceId,
    service,
    deps.saveImage ?? saveProductReference,
    deps.listPhotos ?? readWorkspaceReferenceImages,
  )
  if (!photos.ok) {
    await pauseAdAutomation(service, input.automationId)
    await noteAdRun(service, input.automationId, photos.message, input.claimedAt)
    await bell(service, {
      automationId: input.automationId,
      ownerUserId: input.ownerUserId,
      failed: true,
      title: 'Story automation did not run',
      message: `"${input.name.trim() || 'Automation'}" ${photos.message.charAt(0).toLowerCase()}${photos.message.slice(1)}`,
    })
    return { ok: false, message: photos.message }
  }

  const recentConcepts = await (deps.loadConcepts ?? loadRecentRunConcepts)(service, {
    workspaceId: input.workspaceId,
    automationId: input.automationId,
  })

  const [instructionRead, voiceLook] = await Promise.all([
    (deps.readInstruction ?? briefFromInstruction)(instruction, {
      mode: 'reel',
      workspaceId: input.workspaceId,
    }).catch(() => ({ ok: false as const, reason: 'threw' })),
    (deps.loadVoice ?? loadAdVoiceLook)(input.workspaceId).catch(() => null),
  ])
  const fromInstruction = instructionRead.ok ? instructionRead.brief : {}
  const voice = voiceLook?.voice ?? null
  const characters = characterNamesFromPhotoTitles(photos.titles)

  const prompt = buildStoryPrompt({
    instruction,
    brandName: brand.name,
    person: fromInstruction.person,
    characters,
    setting: fromInstruction.setting,
    shots: fromInstruction.shots,
    avoid: fromInstruction.avoid,
    voice,
    recentConcepts,
  })

  const duration = input.fields.durationSec ?? AD_DURATION_DEFAULT
  let started: Awaited<ReturnType<typeof startVideo>>
  try {
    started = await (deps.startVideo ?? startVideo)(input.publisherId, {
      prompt,
      model: 'seedance-2-5',
      duration,
      ratio: '9:16',
      generateAudio: true,
      confirmedUsageCents: input.fields.confirmedRunCents,
      idempotencyKey: key,
      references: photos.ids.map((id) => ({ id, role: 'reference_image' as const })),
      negativePrompt: 'product packaging, shop link, buy now, talking-head UGC, static pose, frozen characters',
    })
  } catch (error) {
    console.error('[automation] story run failed', error instanceof Error ? error.message : 'unknown')
    await noteAdRun(service, input.automationId, STORY_START_FAILED_MESSAGE, input.claimedAt)
    await bell(service, {
      automationId: input.automationId,
      ownerUserId: input.ownerUserId,
      failed: true,
      title: 'Story automation did not run',
      message: `"${input.name}" ${STORY_START_FAILED_MESSAGE.charAt(0).toLowerCase()}${STORY_START_FAILED_MESSAGE.slice(1)}`,
    })
    return { ok: false, message: STORY_START_FAILED_MESSAGE }
  }

  const generationId = started.item?.id
  if (started.error && started.videoLimit) {
    return { ok: false, videoLimit: true, claimedAt: input.claimedAt, message: adVideoSlotWaitingMessage(limit) }
  }
  if (started.error || !generationId) {
    const text = started.text?.trim() || 'The story video did not start.'
    const priceChanged = text.includes('would use') && text.includes('confirmedUsageCents')
    const outOfUsage = /insufficient credits/i.test(text)
    const message = priceChanged
      ? AD_PRICE_CHANGED_MESSAGE.replace(/^This ad/, 'This story video')
      : outOfUsage
        ? AD_OUT_OF_USAGE_MESSAGE.replace(/^This ad/, 'This story video')
        : `This story video did not run. ${text}`
    if (priceChanged || outOfUsage) await pauseAdAutomation(service, input.automationId)
    await noteAdRun(service, input.automationId, message, input.claimedAt)
    await bell(service, {
      automationId: input.automationId,
      ownerUserId: input.ownerUserId,
      failed: true,
      title: 'Story automation did not run',
      message: `"${input.name}" ${message.charAt(0).toLowerCase()}${message.slice(1)}`,
    })
    return { ok: false, message }
  }

  let brandSaved = false
  try {
    await (deps.file ?? fileAdUnderBrand)(service, {
      publisherId: input.publisherId,
      generationId,
      workspaceId: input.workspaceId,
      title: prompt.slice(0, 80),
    })
    brandSaved = true
  } catch (error) {
    console.error('[automation] story video was not filed', generationId, error instanceof Error ? error.message : 'unknown')
  }

  // Same Instagram caption path as make_ad / Reel automations (ENG-2303 / ENG-2406). Best effort:
  // never blocks, fails, or changes the charge. A completed story then appears in list_ready_posts.
  let captionNote: string | undefined
  if (brandSaved) {
    const sendLine = fromInstruction.send?.trim() || undefined
    const captionEnding = fromInstruction.caption?.ending?.trim() || undefined
    const askedCaption = fromInstruction.caption
      ? { rules: fromInstruction.caption.rules, ...(captionEnding ? { ending: captionEnding } : {}) }
      : undefined
    const plan = storyCaptionPlan({ instruction, asked: askedCaption, send: sendLine, voice })
    const writeCaption = deps.writePostCaption
      ?? ((job: AutomationCaptionJob) => saveAutomationPostCaption(service, job))
    try {
      const outcome = await writeCaption({
        generationId,
        workspaceId: input.workspaceId,
        ...plan,
        product: brand.name?.trim() || 'story video',
        brandName: brand.name,
        promise: fromInstruction.promise ?? null,
        send: sendLine ?? null,
        voice,
        avoid: fromInstruction.avoid ?? [],
        instruction,
        pageText: null,
        labelText: null,
      })
      if (outcome.note) captionNote = outcome.note
    } catch (error) {
      console.error('[automation] story post caption was not written', {
        generationId,
        message: error instanceof Error ? error.message : 'unknown',
      })
    }
  }

  if (input.billing?.paidBy === 'a47') {
    const charge = deps.chargeUsage ?? chargeWorkspaceUsage
    await charge(service, {
      billing: { ...input.billing, chargeTo: null },
      kind: 'media',
      cents: input.fields.confirmedRunCents,
      dedupeKey: key,
      description: `Story automation: ${input.name.trim() || 'Automation'}`,
      relatedId: generationId,
    })
  }

  const { error } = await service
    .from('automations')
    .update({ last_result_id: generationId, updated_at: new Date().toISOString() })
    .eq('id', input.automationId)
  if (error) console.error('[automation] story result was not saved', input.automationId, error.message)
  await noteAdRun(service, input.automationId, captionNote ?? null, input.claimedAt)

  const name = input.name.trim() || 'Automation'
  await bell(service, {
    automationId: input.automationId,
    ownerUserId: input.ownerUserId,
    failed: false,
    title: 'Story video started',
    message: `"${name}" started a story video. It is in the library. Nothing was posted.${captionNote ? ` ${captionNote}` : ''}`,
  })
  return { ok: true, generationId }
}
