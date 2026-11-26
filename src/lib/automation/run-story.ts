/**
 * ENG-2397 — one Story video automation run.
 *
 * Character-driven story videos (Tiny Crew World style): uses the brand's saved photos as visual
 * references, follows the automation instruction as a series theme, invents a fresh episode each
 * run (variety), and never scrapes a product page or runs the product-ad planner.
 *
 * Charges through `startVideo` with confirmedUsageCents (same price-first pattern as ads).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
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

function runKey(automationId: string, claimedAt: string): string {
  const stamp = claimedAt.replace(/[^A-Za-z0-9_.:-]/g, '')
  return `story-auto.${automationId}.${stamp}`.slice(0, 180)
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
  setting?: string | null
  shots?: readonly string[] | null
  avoid?: readonly string[] | null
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
  if (input.person?.trim()) parts.push(`Who is on screen: ${input.person.trim()}.`)
  if (input.setting?.trim()) parts.push(`Setting: ${input.setting.trim()}.`)
  if (input.shots?.length) {
    parts.push(`Story beats in order: ${input.shots.map((shot, i) => `${i + 1}. ${shot}`).join(' ')}`)
  } else {
    parts.push('Tell a complete mini-story with a clear beginning, middle, and end in this short video.')
  }
  if (input.avoid?.length) parts.push(`Never show or say: ${input.avoid.join('; ')}.`)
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
): Promise<{ ok: true; ids: string[] } | { ok: false; message: string }> {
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
  for (const photo of usable.slice(0, MAX_STORY_REFERENCES)) {
    const saved = await saveImage(publisherId, photo.previewUrl!)
    if (saved.ok) ids.push(saved.id)
  }
  if (ids.length === 0) return { ok: false, message: STORY_NO_BRAND_PHOTOS_MESSAGE }
  return { ok: true, ids }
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

  const instructionRead = await (deps.readInstruction ?? briefFromInstruction)(instruction, {
    mode: 'reel',
    workspaceId: input.workspaceId,
  }).catch(() => ({ ok: false as const, reason: 'threw' }))
  const fromInstruction = instructionRead.ok ? instructionRead.brief : {}

  const prompt = buildStoryPrompt({
    instruction,
    brandName: brand.name,
    person: fromInstruction.person,
    setting: fromInstruction.setting,
    shots: fromInstruction.shots,
    avoid: fromInstruction.avoid,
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

  try {
    await (deps.file ?? fileAdUnderBrand)(service, {
      publisherId: input.publisherId,
      generationId,
      workspaceId: input.workspaceId,
      title: prompt.slice(0, 80),
    })
  } catch (error) {
    console.error('[automation] story video was not filed', generationId, error instanceof Error ? error.message : 'unknown')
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
  await noteAdRun(service, input.automationId, null, input.claimedAt)

  const name = input.name.trim() || 'Automation'
  await bell(service, {
    automationId: input.automationId,
    ownerUserId: input.ownerUserId,
    failed: false,
    title: 'Story video started',
    message: `"${name}" started a story video. It is in the library. Nothing was posted.`,
  })
  return { ok: true, generationId }
}
