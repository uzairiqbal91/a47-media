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
 * Charges through `startVideo` with confirmedUsageCents (same price-first pattern as ads). On an A47-paid
 * workspace nothing is charged to anyone: A47's cost is recorded on `workspace_usage_events` (ENG-2470).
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
import { countActiveVideos, maxConcurrentVideos } from '@/lib/ai/video-active-cap'
import {
  adBrandLockedMessage,
  AD_BRAND_REFUSED_MESSAGE,
  AD_BRAND_UNREAD_MESSAGE,
  AD_OUT_OF_USAGE_MESSAGE,
  AD_NO_PAYER_MESSAGE,
  AD_UNPRICED_MESSAGE,
  adVideoSlotWaitingMessage,
  noteAdRun,
  pauseAdAutomation,
  type AdRunResult,
} from '@/lib/automation/run-ad'
import {
  loadRecentRunConcepts,
  type RecentRunConcept,
} from '@/lib/automation/variety'
import {
  clipAtBoundary,
  inventStoryEpisode,
  type StoryEpisode,
} from '@/lib/automation/story-episode'
import {
  storyVideoStartOptions,
  type StoryAutomationFields,
} from '@/lib/automation/output-type'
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

/**
 * Build the Seedance prompt from a concrete episode (ENG-2423).
 * Packs must-keep lines first (episode, characters, never-say), then optional context.
 * Every long field is clipped at a sentence/word boundary — never mid-word.
 */
export function buildStoryPrompt(input: {
  instruction: string
  episode: StoryEpisode
  brandName?: string | null
  person?: string | null
  /** Named characters from brand photo titles or the instruction — never hardcoded. */
  characters?: readonly string[] | null
  setting?: string | null
  avoid?: readonly string[] | null
  voice?: AdHookVoice | null
}): string {
  const episode = input.episode
  const theme = clipAtBoundary(input.instruction.replace(/\s+/g, ' ').trim(), 220)
  const who = episode.characters.length
    ? episode.characters.join(', ')
    : (input.person?.trim()
      || (input.characters?.length ? input.characters.join(', ') : '')
      || '')
  const never = [
    ...(input.avoid ?? []),
    ...(input.voice?.avoid ? [input.voice.avoid] : []),
  ].map((item) => item.replace(/\s+/g, ' ').trim()).filter(Boolean)

  const must: string[] = [
    'Vertical 9:16 character story video for social.',
    'Act out this exact episode on screen — movement, reactions, and clear beats — not stand still posing.',
    'No product pitch, no UGC talking head, no shop offer, no end-card buy line.',
    `Episode title: ${clipAtBoundary(episode.title, 80)}.`,
    `Episode: ${clipAtBoundary(episode.summary, 220)}`,
    `Beats in order: ${episode.beats.map((beat, i) => `${i + 1}. ${clipAtBoundary(beat, 120)}`).join(' ')}`,
  ]
  if (who) must.push(`Characters on screen: ${clipAtBoundary(who, 160)}.`)
  if (episode.lines.length) {
    must.push(`Spoken or on-screen lines: ${episode.lines.map((line) => clipAtBoundary(line, 100)).join(' / ')}.`)
  }
  if (never.length) must.push(`Never show or say: ${clipAtBoundary([...new Set(never)].join('; '), 360)}.`)

  const optional: string[] = []
  if (input.brandName?.trim()) optional.push(`Brand / series: ${clipAtBoundary(input.brandName.trim(), 80)}.`)
  if (theme) optional.push(`Series theme: ${theme}.`)
  if (input.setting?.trim()) optional.push(`Setting: ${clipAtBoundary(input.setting.trim(), 120)}.`)
  const voice = input.voice
  if (voice?.sound?.trim()) optional.push(`Brand voice / tone: ${clipAtBoundary(voice.sound, 200)}.`)
  if (voice?.audience?.trim()) optional.push(`Who it is for: ${clipAtBoundary(voice.audience, 160)}.`)
  optional.push('Match the look of the attached brand reference photos for the characters and world.')

  let prompt = must.join(' ')
  for (const part of optional) {
    const next = `${prompt} ${part}`
    if (next.length > PROMPT_MAX) break
    prompt = next
  }
  return clipAtBoundary(prompt, PROMPT_MAX)
}

/** Key on `ai_video_generations.options` for the concrete episode this run invented (ENG-2423). */
export const STORY_EPISODE_OPTIONS_KEY = 'storyEpisode'

/**
 * Persist the episode on the generation options for variety + gallery title. Best effort.
 * The queue and the vendor webhook also write `options` (face swaps, release state), so the
 * merge is a compare-and-set on `updated_at` (kept by a trigger): a write that lost the race
 * reads the row again instead of putting back options another writer just changed.
 */
export async function stampStoryEpisode(
  client: SupabaseClient,
  input: { generationId: string; publisherId: string; episode: StoryEpisode },
): Promise<void> {
  const episode = {
    title: input.episode.title,
    summary: input.episode.summary,
    beats: input.episode.beats,
    characters: input.episode.characters,
    lines: input.episode.lines,
  }
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { data, error } = await client
        .from('ai_video_generations')
        .select('options, updated_at')
        .eq('id', input.generationId)
        .eq('publisher_id', input.publisherId)
        .maybeSingle()
      if (error || !data) {
        console.error('[automation] story episode was not stamped', input.generationId, error?.message ?? 'missing')
        return
      }
      const row = data as { options?: unknown; updated_at?: string | null }
      const prior = row.options && typeof row.options === 'object' && !Array.isArray(row.options)
        ? row.options as Record<string, unknown>
        : {}
      let write = client
        .from('ai_video_generations')
        .update({ options: { ...prior, [STORY_EPISODE_OPTIONS_KEY]: episode } })
        .eq('id', input.generationId)
        .eq('publisher_id', input.publisherId)
      if (row.updated_at) write = write.eq('updated_at', row.updated_at)
      const { data: written, error: updateError } = await write.select('id').maybeSingle()
      if (updateError) {
        console.error('[automation] story episode was not stamped', input.generationId, updateError.message)
        return
      }
      if (written) return
    }
    console.error('[automation] story episode was not stamped', input.generationId, 'row kept changing')
  } catch (error) {
    console.error('[automation] story episode was not stamped', input.generationId, error instanceof Error ? error.message : 'unknown')
  }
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
    // ENG-2426: stableKey = brand_kit asset id so retries reuse the same library row; resolve
    // copies to uploads/brand-ref-{id} so BytePlus source_path stays stable across Run now.
    const saved = await saveImage(publisherId, photo.previewUrl!, { stableKey: photo.assetId })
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
    inventEpisode?: typeof inventStoryEpisode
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

  // ENG-2423: invent a concrete episode with the text LLM before Seedance — never ask the video
  // model to invent one. Recent concepts + never-say are checked in the writer.
  const invent = deps.inventEpisode ?? inventStoryEpisode
  const episode = await invent({
    instruction,
    brandName: brand.name,
    characters,
    person: fromInstruction.person,
    setting: fromInstruction.setting,
    shots: fromInstruction.shots,
    avoid: fromInstruction.avoid,
    voice,
    recentConcepts,
    workspaceId: input.workspaceId,
  })

  const prompt = buildStoryPrompt({
    instruction,
    episode,
    brandName: brand.name,
    person: fromInstruction.person,
    characters,
    setting: fromInstruction.setting,
    avoid: fromInstruction.avoid,
    voice,
  })

  const videoOptions = storyVideoStartOptions(input.fields.durationSec)
  // ENG-2470 (Andre, 28 Nov): on an A47-paid workspace A47 only pays. The start takes nothing from the
  // owner's usage (`a47Pays`: the route re-reads who pays for the workspace, keeps the claim and stores
  // credit_cost 0, so no refund or settle gives anything back); A47's cost is the record written below.
  const a47Pays = input.billing?.paidBy === 'a47'
  let started: Awaited<ReturnType<typeof startVideo>>
  try {
    started = await (deps.startVideo ?? startVideo)(input.publisherId, {
      prompt,
      ...videoOptions,
      confirmedUsageCents: input.fields.confirmedRunCents,
      idempotencyKey: key,
      references: photos.ids.map((id) => ({ id, role: 'reference_image' as const })),
    }, ...(a47Pays ? [{ a47Pays: true, a47PaysWorkspaceId: input.workspaceId }] as const : [] as const))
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
      // ENG-2420: include startVideo's real "would use" / confirmedUsageCents so the user sees the new price.
      ? `This story video did not run. The price changed, so the automation is paused. ${text} Nothing was charged.`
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

  // Store the episode on the generation so next runs avoid repeats (variety) and the gallery can
  // show the episode title instead of a truncated prompt.
  await stampStoryEpisode(service, {
    generationId,
    publisherId: input.publisherId,
    episode,
  })

  let brandSaved = false
  try {
    await (deps.file ?? fileAdUnderBrand)(service, {
      publisherId: input.publisherId,
      generationId,
      workspaceId: input.workspaceId,
      title: episode.title,
      // The clip's real length (15 s when none is saved), so the card says "30-second video".
      durationSec: videoOptions.duration,
    })
    brandSaved = true
  } catch (error) {
    console.error('[automation] story video was not filed', generationId, error instanceof Error ? error.message : 'unknown')
  }

  // Same Instagram caption path as make_ad / Reel automations (ENG-2303 / ENG-2406). Best effort:
  // never blocks, fails, or changes the charge. A completed story then appears in list_ready_posts.
  // Episode title/summary seed the caption so the post matches the card name.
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
        product: episode.title || brand.name?.trim() || 'story video',
        brandName: brand.name,
        promise: episode.summary || fromInstruction.promise || null,
        send: sendLine ?? null,
        voice,
        avoid: fromInstruction.avoid ?? [],
        instruction,
        pageText: null,
        labelText: episode.title,
      })
      if (outcome.note) captionNote = outcome.note
    } catch (error) {
      console.error('[automation] story post caption was not written', {
        generationId,
        message: error instanceof Error ? error.message : 'unknown',
      })
    }
  }

  if (a47Pays && input.billing) {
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
    // ENG-2475: saving the result is not an edit. `updated_at` marks a schedule change, and a later one makes the
    // scheduler treat this run as belonging to the old schedule, so a Run now before the slot did not take it.
    .update({ last_result_id: generationId })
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
