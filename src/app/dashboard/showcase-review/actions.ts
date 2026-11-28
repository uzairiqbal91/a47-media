'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { reviewShowcasePost } from '@/lib/dashboard/showcase-intake-store'
import { canOpenShowcaseReview } from '@/lib/dashboard/showcase-reviewers'
import { calculateShowcaseCreditCost, showcaseCanvasPictures, showcaseReferenceUrls, showcaseRerunPlan, showcaseVideoPrompt, publishedShowcaseReference, type ShowcaseDraft } from '@/lib/dashboard/showcase-intake'
import { buildShowcaseCanvasGraph } from '@/lib/dashboard/showcase-canvas'
import { parseGraphStateInput } from '@/lib/power-studio/graph-state'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { ACCESS_CHECK_UNAVAILABLE_MESSAGE, isOwnAccountGuest } from '@/lib/workspace/guest-own-account'
import { repairSupabaseObjectUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import { missingUseCaseColumn, parseShowcaseUseCase } from '@/lib/dashboard/showcase-use-cases'
import { parseShowcaseIncomingPath, SHOWCASE_UPLOAD_BUCKET, SHOWCASE_UPLOAD_MAX_BYTES } from '@/lib/dashboard/showcase-upload'
import { revalidateShowcaseHome } from '@/lib/dashboard/showcase-card-cache'

const MAX_PROJECTS_PER_USER = parseInt(process.env.MAX_POWER_STUDIO_PROJECTS ?? '50', 10) || 50

async function showcaseActor(): Promise<{ id: string; email: string | undefined; isStaff: boolean } | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: isStaff } = await supabase.rpc('is_staff', { uid: user.id })
  return { id: user.id, email: user.email ?? undefined, isStaff: isStaff === true }
}

async function reviewerId(): Promise<string> {
  const actor = await showcaseActor()
  if (!actor) throw new Error('Sign in required')
  if (!canOpenShowcaseReview(actor)) throw new Error('Showcase review only')
  return actor.id
}

/**
 * ENG-1792: an expected refusal is returned, not thrown. A production build replaces a thrown
 * server-action message with a generic one, so staff would never see why.
 */
export type ShowcaseActionResult = { ok: true } | { ok: false; error: string }

export async function decideShowcasePost(formData: FormData): Promise<ShowcaseActionResult> {
  const actorId = await reviewerId()
  const id = formData.get('id')
  const decision = formData.get('decision')
  const title = formData.get('title')
  const prompt = formData.get('prompt')
  if (
    typeof id !== 'string' ||
    (decision !== 'approve' && decision !== 'approve-final' && decision !== 'rejected' && decision !== 'publish' && decision !== 'retry-final')
  ) {
    throw new Error('Invalid review')
  }
  if (decision === 'publish') {
    const { publishHeldShowcasePost } = await import('@/lib/dashboard/showcase-manual-promote')
    await publishHeldShowcasePost(id, actorId, typeof title === 'string' ? title : undefined)
  } else if (decision === 'retry-final') {
    const service = await createServiceClient()
    const { data: current } = await service.from('showcase_intake').select('settings').eq('id', id).maybeSingle()
    const settings = current?.settings ? { ...(current.settings as ShowcaseDraft['settings']) } : null
    const hold = settings?.submitUnknown
    if (hold) {
      // ENG-1780: this path used to delete the hold and resend on the same charge, with no wait
      // and no match on the hold. That drops the worker's lookup and can pay the vendor twice.
      const { heldSubmitWaitMinutes, showcaseHoldVendor } = await import('@/lib/dashboard/showcase-recreation')
      const waitMinutes = heldSubmitWaitMinutes(hold)
      const vendor = showcaseHoldVendor(hold)
      if (waitMinutes > 0) {
        return { ok: false, error: `Still checking whether ${vendor} made this video. Try again in ${waitMinutes} min.` }
      }
      return { ok: false, error: `This post is still held. Use Run Again, or refund it if ${vendor} made nothing.` }
    }
    await service
      .from('showcase_intake')
      .update({
        status: 'finalizing',
        ...(settings ? { settings } : {}),
        byteplus_task_id: null,
        final_video_url: null,
        generation_error: null,
        generation_claimed_at: null,
        ...(typeof title === 'string' && title.trim() ? { title: title.trim() } : {}),
        ...(typeof prompt === 'string' && prompt.trim() ? { prompt: prompt.trim() } : {}),
      })
      .eq('id', id)
    try {
      const { advanceShowcaseRecreations } = await import('@/lib/dashboard/showcase-recreation')
      await advanceShowcaseRecreations(service)
    } catch (err) {
      console.error('[showcase-review] immediate recreation step failed', err)
    }
  } else {
    if (typeof prompt === 'string' && prompt.trim()) {
      const service = await createServiceClient()
      await service.from('showcase_intake').update({ prompt: prompt.trim() }).eq('id', id)
    }
    await reviewShowcasePost(id, decision, actorId, typeof title === 'string' ? title : undefined)
    if (decision === 'approve-final') {
      try {
        const { advanceShowcaseRecreations } = await import('@/lib/dashboard/showcase-recreation')
        const service = await createServiceClient()
        await advanceShowcaseRecreations(service)
      } catch (err) {
        console.error('[showcase-review] immediate recreation step failed', err)
      }
    }
  }
  revalidatePath('/dashboard/showcase-review')
  revalidatePath('/dashboard/showcase-review/approved')
  revalidateShowcaseHome()
  revalidatePath('/showcase') // ENG-1783: a47media.com/showcase shows approved Suite videos only
  return { ok: true }
}

export async function unpublishToQueueAction(formData: FormData) {
  await reviewerId()
  const id = formData.get('id')
  if (typeof id !== 'string' || !id) {
    throw new Error('Invalid showcase post')
  }

  const service = await createServiceClient()
  const { error } = await service
    .from('showcase_intake')
    .update({
      status: 'preview',
      byteplus_task_id: null,
      final_video_url: null,
      owned_video_url: null,
      generation_error: null,
      generation_claimed_at: null,
    })
    .eq('id', id)
    .eq('status', 'published')

  if (error) {
    throw new Error(`Failed to unpublish to queue: ${error.message}`)
  }

  revalidateShowcaseHome()
  revalidatePath('/dashboard/showcase-review')
  revalidatePath('/dashboard/showcase-review/approved')
  revalidatePath('/showcase') // ENG-1783: a47media.com/showcase shows approved Suite videos only
}

export async function takeDownShowcasePost(formData: FormData) {
  await reviewerId()
  const id = formData.get('id')
  if (typeof id !== 'string' || !id) {
    throw new Error('Invalid showcase post')
  }

  const service = await createServiceClient()
  const { error } = await service
    .from('showcase_intake')
    .update({ status: 'rejected' })
    .eq('id', id)
    .eq('status', 'published')

  if (error) {
    throw new Error(`Failed to take down showcase post: ${error.message}`)
  }

  revalidateShowcaseHome()
  revalidatePath('/dashboard/showcase-review')
  revalidatePath('/dashboard/showcase-review/approved')
  revalidatePath('/showcase') // ENG-1783: a47media.com/showcase shows approved Suite videos only
}

export async function retryShowcaseGenerationAction(formData: FormData): Promise<ShowcaseActionResult> {
  const actorId = await reviewerId()
  const id = formData.get('id')
  const title = formData.get('title')
  const prompt = formData.get('prompt')
  const resolution = formData.get('resolution')

  if (typeof id !== 'string' || !id) {
    throw new Error('Invalid showcase post')
  }

  const service = await createServiceClient()
  const { data: row, error: rowError } = await service
    .from('showcase_intake')
    .select('id, settings, model_key, reviewed_by, draft_task_id')
    .eq('id', id)
    .single()

  if (rowError || !row) throw new Error('Showcase post not found')

  const currentSettings = ((row.settings || {}) as ShowcaseDraft['settings'])
  // ENG-1780: for its first minutes BytePlus may still list the task, and the worker then adopts
  // or refunds it on its own. A resend now could pay twice for one video.
  const hold = currentSettings.submitUnknown
  const { heldSubmitWaitMinutes, showcaseHoldVendor } = await import('@/lib/dashboard/showcase-recreation')
  const waitMinutes = heldSubmitWaitMinutes(hold)
  if (waitMinutes > 0) {
    return { ok: false, error: `Still checking whether ${showcaseHoldVendor(hold)} made this video. Try again in ${waitMinutes} min.` }
  }
  const plan = showcaseRerunPlan({
    modelKey: row.model_key,
    settings: currentSettings,
    draftTaskId: row.draft_task_id,
    requestedResolution: typeof resolution === 'string' ? resolution : null,
  })
  const cost = calculateShowcaseCreditCost(row.model_key, plan.duration, plan.resolution)
  const chargeId = crypto.randomUUID()
  const usageChargeRef = `dd:${chargeId}`

  if (cost > 0) {
    const { error: deductErr } = await service.rpc('deduct_credits', {
      p_publisher_id: actorId,
      p_amount: cost,
      p_description: `Showcase rerun — ${row.model_key || 'video'} ${plan.resolution} ${plan.duration}s (${cost} credits)`,
      p_dedupe_id: chargeId,
    })
    if (deductErr) {
      if (deductErr.message?.includes('Insufficient credits')) {
        return { ok: false, error: `Insufficient credits. You need ${cost} credits to re-run this generation.` }
      }
      throw new Error(`Credit deduction failed: ${deductErr.message}`)
    }
  }

  const settings: ShowcaseDraft['settings'] & { creditCost?: number; usageChargeRef?: string } = {
    ...currentSettings,
    resolution: plan.resolution,
    creditCost: cost,
    ...(cost > 0 ? { usageChargeRef } : {}),
    rerunFinal: plan.restartDraft,
  }
  if (plan.restartDraft) delete settings.draftAccount
  // ENG-1385: a staff Run Again is the deliberate resend of a submit BytePlus never answered.
  // Its charge stays: BytePlus may have made it. "BytePlus made nothing" refunds it instead.
  delete settings.submitUnknown

  let reset = service
    .from('showcase_intake')
    .update({
      status: plan.restartDraft ? 'generating' : 'finalizing',
      byteplus_task_id: null,
      final_video_url: null,
      generation_error: null,
      generation_claimed_at: null,
      settings,
      reviewed_by: actorId,
      ...(plan.restartDraft ? { draft_task_id: null, preview_video_url: null } : {}),
      ...(typeof title === 'string' && title.trim() ? { title: title.trim() } : {}),
      ...(typeof prompt === 'string' && prompt.trim() ? { prompt: prompt.trim(), owned_prompt: prompt.trim() } : {}),
    })
    .eq('id', id)
  // ENG-1780: replace only the hold that was read. The worker may have just adopted or refunded it.
  if (hold) reset = reset.is('byteplus_task_id', null).eq('settings->submitUnknown->>at', hold.at)
  const { data: resetRows, error: updateError } = await reset.select('id')
  const holdMoved = !updateError && Boolean(hold) && (resetRows ?? []).length === 0

  if (updateError || holdMoved) {
    if (cost > 0) {
      const { error: refundError } = await service.rpc('refund_credits', {
        p_publisher_id: actorId,
        p_amount: cost,
        p_description: `Showcase rerun refund — ${id} (${cost} credits)`,
        p_usage_ref: usageChargeRef,
      })
      if (refundError) console.error('[showcase-review] rerun refund failed', refundError.message)
    }
    if (holdMoved) return { ok: false, error: 'This post changed while you were re-running it. Refresh and try again.' }
    throw new Error(`Failed to reset showcase post: ${updateError?.message}`)
  }

  try {
    const { advanceShowcaseRecreations } = await import('@/lib/dashboard/showcase-recreation')
    await advanceShowcaseRecreations(service)
  } catch (err) {
    console.error('[showcase-review] immediate recreation retry failed', err)
  }

  revalidateShowcaseHome()
  revalidatePath('/dashboard/showcase-review')
  revalidatePath('/dashboard/showcase-review/approved')
  // ENG-1783: Run Again on an approved post takes it out of `published`, so it leaves /showcase.
  revalidatePath('/showcase')
  return { ok: true }
}

export async function tickShowcaseQueueAction(): Promise<{ ok: boolean; active: boolean; error?: string }> {
  const actor = await showcaseActor()
  if (!actor || !canOpenShowcaseReview(actor)) {
    return { ok: false, active: false, error: 'Unauthorized' }
  }

  const { advanceShowcaseRecreations, hasShowcaseRecreationWork } = await import('@/lib/dashboard/showcase-recreation')
  const service = await createServiceClient()

  const hasWork = await hasShowcaseRecreationWork(service)
  if (!hasWork) {
    return { ok: true, active: false }
  }

  await advanceShowcaseRecreations(service)
  revalidatePath('/dashboard/showcase-review')
  return { ok: true, active: true }
}

export async function queueForShowcaseReviewAction(formData: FormData) {
  const actor = await showcaseActor()
  if (!actor || !canOpenShowcaseReview(actor)) {
    throw new Error('Showcase reviewer authorization required')
  }

  const generationId = formData.get('generationId')
  const title = formData.get('title')
  const useCase = parseShowcaseUseCase(formData.get('useCase'))
  if (typeof generationId !== 'string' || !generationId) {
    throw new Error('Invalid generation')
  }

  const { queueGenerationForShowcaseReview } = await import('@/lib/dashboard/showcase-manual-promote')
  const result = await queueGenerationForShowcaseReview({
    actorId: actor.id,
    actorEmail: actor.email ?? '',
    actorIsStaff: actor.isStaff,
    generationId,
    title: typeof title === 'string' ? title : undefined,
    useCase,
  })

  revalidatePath('/dashboard/showcase-review')
  return result
}

/** ENG-1316: set or clear a post's use-case label. It decides the post's Home section. */
export async function saveShowcaseUseCase(formData: FormData): Promise<ShowcaseActionResult> {
  await reviewerId()
  const id = formData.get('id')
  if (typeof id !== 'string' || !id) return { ok: false, error: 'Invalid showcase post' }
  const useCase = parseShowcaseUseCase(formData.get('useCase'))
  const service = await createServiceClient()
  const { error } = await service.from('showcase_intake').update({ use_case: useCase }).eq('id', id)
  if (missingUseCaseColumn(error)) {
    return { ok: false, error: 'Labels need the ENG-1316 database update first.' }
  }
  if (error) return { ok: false, error: 'Could not save the label. Try again.' }
  revalidatePath('/dashboard/showcase-review')
  revalidatePath('/dashboard/showcase-review/approved')
  revalidateShowcaseHome()
  return { ok: true }
}

export async function saveShowcaseTitle(formData: FormData) {
  await reviewerId()
  const id = formData.get('id')
  const title = formData.get('title')
  if (typeof id !== 'string' || typeof title !== 'string' || !title.trim()) {
    throw new Error('Invalid title')
  }
  const { updateShowcaseTitle } = await import('@/lib/dashboard/showcase-intake-store')
  await updateShowcaseTitle(id, title.trim())
  revalidatePath('/dashboard/showcase-review')
  revalidatePath('/dashboard/showcase-review/approved')
  revalidateShowcaseHome()
}

export type PromoteToShowcaseResult =
  | { ok: true; id: string; title: string }
  | { ok: false; error: string }

/**
 * Returns the failure instead of throwing it. Next hides a thrown server action message in
 * production behind "An error occurred in the Server Components render", so the button could
 * not say what went wrong (ENG-1350).
 */
export async function promoteToShowcaseAction(formData: FormData): Promise<PromoteToShowcaseResult> {
  const actor = await showcaseActor()
  if (!actor || !canOpenShowcaseReview(actor)) {
    return { ok: false, error: 'Only showcase reviewers can put videos into the showcase.' }
  }
  try {
    return await promoteToShowcase(actor, formData)
  } catch (error) {
    console.error('[showcase] Put into Showcase failed', error)
    const reason = error instanceof Error && error.message ? error.message : 'Unknown error'
    return { ok: false, error: `Could not put this video into the showcase: ${reason}` }
  }
}

async function promoteToShowcase(
  actor: { id: string; email: string | undefined; isStaff: boolean },
  formData: FormData,
): Promise<PromoteToShowcaseResult> {
  const generationId = formData.get('generationId')
  const modelKey = formData.get('modelKey')
  const title = formData.get('title')
  const prompt = formData.get('prompt')
  const pastedVideoUrl = formData.get('videoUrl')
  const uploadedVideoPath = formData.get('uploadedVideoPath')
  const referenceImageUrl = formData.get('referenceImageUrl')
  const referenceImageFile = formData.get('referenceImageFile')
  const aspectRatio = formData.get('aspectRatio')
  const duration = formData.get('duration')
  const generateAudio = formData.get('generateAudio')
  const useCase = parseShowcaseUseCase(formData.get('useCase'))

  // ENG-1316: an uploaded file is already in storage. The browser sent it there, not through this action.
  let videoUrl = typeof pastedVideoUrl === 'string' && pastedVideoUrl ? pastedVideoUrl : undefined
  if (uploadedVideoPath !== null) {
    const uploaded = await uploadedShowcaseVideo(actor.id, uploadedVideoPath)
    if (!uploaded.ok) return uploaded
    videoUrl = uploaded.url
  }

  let refImageBuffer: Buffer | undefined
  if (referenceImageFile instanceof File && referenceImageFile.size > 0) {
    refImageBuffer = Buffer.from(await referenceImageFile.arrayBuffer())
  }

  const { promoteToPublishedShowcase } = await import('@/lib/dashboard/showcase-manual-promote')
  const published = await promoteToPublishedShowcase({
    actorId: actor.id,
    actorEmail: actor.email ?? '',
    actorIsStaff: actor.isStaff,
    generationId: typeof generationId === 'string' && generationId ? generationId : null,
    videoUrl,
    modelKey: typeof modelKey === 'string' && modelKey ? modelKey : undefined,
    title: typeof title === 'string' && title.trim() ? title.trim() : undefined,
    prompt: typeof prompt === 'string' && prompt.trim() ? prompt.trim() : undefined,
    durationSec: typeof duration === 'string' && duration ? Number(duration) : null,
    aspectRatio: typeof aspectRatio === 'string' && aspectRatio ? aspectRatio : null,
    generateAudio: generateAudio === 'false' ? false : true,
    referenceImageUrl: typeof referenceImageUrl === 'string' && referenceImageUrl ? referenceImageUrl : null,
    referenceImageBuffer: refImageBuffer,
    useCase,
  })

  revalidatePath('/dashboard/showcase-review')
  revalidatePath('/dashboard/showcase-review/approved')
  revalidateShowcaseHome()
  return { ok: true, id: published.id, title: published.title }
}

/**
 * ENG-1316: the upload this reviewer was given a slot for, checked again here: it has to exist,
 * be a video and be no bigger than 50 MB. Returns the URL the publish step downloads it from.
 */
async function uploadedShowcaseVideo(
  actorId: string,
  rawPath: FormDataEntryValue,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const incoming = parseShowcaseIncomingPath(rawPath, actorId)
  if (!incoming) return { ok: false, error: 'That upload could not be matched to you. Add the file again.' }
  const service = await createServiceClient()
  const bucket = service.storage.from(SHOWCASE_UPLOAD_BUCKET)
  const { data, error } = await bucket.list(incoming.folder, { search: incoming.name, limit: 10 })
  if (error) return { ok: false, error: 'Could not check the upload just now. Try again.' }
  const file = (data ?? []).find((item) => item.name === incoming.name)
  if (!file) return { ok: false, error: 'The upload didn’t finish. Add the file again.' }
  const size = Number(file.metadata?.size)
  const mimetype = typeof file.metadata?.mimetype === 'string' ? file.metadata.mimetype : ''
  if (!Number.isFinite(size) || size > SHOWCASE_UPLOAD_MAX_BYTES || (mimetype && !mimetype.startsWith('video/'))) {
    await bucket.remove([incoming.path])
    return {
      ok: false,
      error: Number.isFinite(size) && size > SHOWCASE_UPLOAD_MAX_BYTES
        ? `That video is ${Math.ceil(size / 1048576)} MB. Videos can be up to 50 MB.`
        : 'Add an MP4 or MOV video.',
    }
  }
  return { ok: true, url: `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${SHOWCASE_UPLOAD_BUCKET}/${incoming.path}` }
}

/** The card's reference picture, spelled as `showcaseCanvasPictures` spells it. */
function showcaseCardReference(row: CanvasRow): string | null {
  const reference = publishedShowcaseReference(row)
  return reference ? repairSupabaseObjectUrl(reference) : null
}

type CanvasRow = {
  id: string
  status: string
  title: string
  prompt: string
  settings: ShowcaseDraft['settings']
  reference_image_url: string | null
  owned_poster_path: string
  owned_prompt: string | null
  owned_video_url: string | null
  runnable: boolean | null
}

export async function openShowcaseCanvas(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Sign in required')
  const denial = await forbidExternalUser(user.id, 'own_account')
  if (denial) throw new Error('Power Studio is not available for this account')
  const id = formData.get('id')
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('Invalid showcase post')
  }

  const service = await createServiceClient()
  const { data, error } = await service
    .from('showcase_intake')
    .select('id, status, title, prompt, settings, reference_image_url, owned_poster_path, owned_prompt, owned_video_url, runnable')
    .eq('id', id)
    .maybeSingle()
  if (error || !data) throw new Error('Showcase post not found')
  const row = data as CanvasRow
  // ENG-1247: a post with no reference image opens with an empty image slot instead of waiting for a sheet.
  const sheetReady = row.owned_poster_path.startsWith('https://')
  const noReference = showcaseReferenceUrls(row.reference_image_url, row.settings ?? {}).length === 0
  if (!sheetReady && !noReference) throw new Error('Cover poster is not ready')
  if (row.status === 'rejected') throw new Error('This showcase post was rejected')
  const actor = await showcaseActor()
  const reviewer = actor ? canOpenShowcaseReview(actor) : false
  if (!reviewer && (row.status !== 'published' || !row.owned_video_url?.startsWith('https://'))) {
    throw new Error('This showcase video is not on Home yet')
  }

  // ENG-2365: a guest gets what the published card shows and nothing more: its poster, its one reference picture
  // and its prompt. The maker's other reference files and the rewritten prompt are not on the card.
  const guest = reviewer ? false : await isOwnAccountGuest(service, user.id)
  if (guest === 'unknown') throw new Error(ACCESS_CHECK_UNAVAILABLE_MESSAGE)
  if (guest && row.runnable !== true) throw new Error('This showcase video is not on Home yet')

  const pictures = sheetReady ? showcaseCanvasPictures(row) : { sheetUrl: null, extraUrls: [] }
  const sheetUrl = pictures.sheetUrl
  const cardReference = guest ? showcaseCardReference(row) : null
  const extraUrls = guest ? pictures.extraUrls.filter((url) => url === cardReference) : pictures.extraUrls

  const formPrompt = formData.get('prompt')
  const promptToUse = typeof formPrompt === 'string' && formPrompt.trim()
    ? formPrompt.trim()
    : (row.prompt?.trim() || (guest ? '' : row.owned_prompt?.trim()) || showcaseVideoPrompt(row.prompt))

  const graph = buildShowcaseCanvasGraph({
    prompt: promptToUse,
    sheetUrl,
    extraUrls,
    ratio: row.settings?.aspectRatio ?? null,
    duration: row.settings?.duration ?? row.settings?.prefillDuration ?? null,
    generateAudio: row.settings?.generateAudio !== false,
  })
  const parsed = parseGraphStateInput(graph)
  if (!parsed.ok) throw new Error('Unable to open Power Studio')

  const { count } = await supabase
    .from('power_studio_projects')
    .select('id', { count: 'exact', head: true })
    .eq('publisher_id', user.id)
  if ((count ?? 0) >= MAX_PROJECTS_PER_USER) {
    throw new Error(`Project limit reached (${MAX_PROJECTS_PER_USER}). Delete an old project first.`)
  }

  const { data: project, error: insertError } = await supabase
    .from('power_studio_projects')
    .insert({
      publisher_id: user.id,
      name: `Showcase ${row.title}`.slice(0, 100),
      template_id: null,
      graph_state: parsed.state,
    })
    .select('id')
    .single()
  if (insertError || !project) throw new Error('Unable to open Power Studio')
  revalidatePath('/dashboard/power-studio')
  redirect(`/dashboard/power-studio/${project.id}`)
}

/** ENG-1780: staff checked BytePlus and it never made this held video. Refunds its charge once. */
export async function refundHeldShowcaseAction(formData: FormData): Promise<ShowcaseActionResult> {
  await reviewerId()
  const id = formData.get('id')
  const heldAt = formData.get('heldAt')
  if (typeof id !== 'string' || !id || typeof heldAt !== 'string' || !heldAt) {
    throw new Error('Invalid showcase post')
  }
  const service = await createServiceClient()
  const { refundHeldShowcaseSubmit } = await import('@/lib/dashboard/showcase-recreation')
  const outcome = await refundHeldShowcaseSubmit(service, id, heldAt)
  if (outcome === 'too-early') return { ok: false, error: 'Still checking whether BytePlus made this video. Try again in a few minutes.' }
  if (outcome === 'not-held') return { ok: false, error: 'This post is no longer waiting on BytePlus. Refresh to see what happened.' }
  revalidatePath('/dashboard/showcase-review')
  return { ok: true }
}
