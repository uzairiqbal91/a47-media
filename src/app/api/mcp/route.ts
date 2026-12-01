import type { AuthInfo } from '@modelcontextprotocol/server'
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server'
import { createMcpHandler, withMcpAuth } from 'mcp-handler'
import { headers } from 'next/headers'
import { z } from 'zod'
import { formatUsageDollars } from '@/lib/usage/prices'
import { authenticatePersonalApiKey, MEDIA_READ_SCOPE, MEDIA_WRITE_SCOPE } from '@/lib/api/v1/api-key-auth'
import { cancelOwnedGeneration } from '@/lib/media/cancel-generation'
import { createServiceClient } from '@/lib/supabase/server'
import {
  advertiseConnectorScopes,
  insufficientScopeChallenge,
  jwtLooksLike,
  spendToolName,
} from '@/lib/mcp/oauth/scopes'
import { MCP_OAUTH_PROTECTED_RESOURCE_PATH } from '@/lib/mcp/oauth/constants'
import { verifyMcpOAuthAccessToken } from '@/lib/mcp/oauth/verify'
import { requestOrigin } from '@/lib/net/request-origin'
import {
  generationResultMeta,
  getGenerationLink,
  getVideoJobLink,
  LINK_SERVER_ERROR,
  listLibraryLinks,
  mcpMediaContent,
  MCP_REPLY_GUIDE,
  MediaLinkUnavailable,
  type MediaLinkResult,
} from '@/lib/mcp/b2c-media-links'
import { GALLERY_PAGE_MAX, MEDIA_ITEM_URI } from '@/lib/mcp/gallery/constants'
import {
  CANNOT_SPEND,
  estimateVideoCost,
  getSoundSceneLink,
  listVideoModels,
  RECONNECT_FOR_WRITE,
  startSoundScene,
} from '@/lib/mcp/start-media'
import { mcpOpenAiFileSchema } from '@/lib/mcp/chat-photo-file'
import { CHAT_PHOTO_GUIDE, registerChatPhoto } from '@/lib/mcp/chat-photo-tools'
import { mcpImageReferencesSchema } from '@/lib/mcp/image-references'
import { listVoices, speechStartSchema, startSpeech } from '@/lib/mcp/speech'
import { checkAd, checkAdInputSchema } from '@/lib/mcp/check-ad'
import { registerListWorkspaces } from '@/lib/mcp/account-workspaces'
import { registerAutomationTools } from '@/lib/mcp/automation-tools'
import { registerPostItTools } from '@/lib/mcp/post-it-register'
import { postItLocalStubAuth, postItLocalStubEnabled, postItLocalStubPublishCount } from '@/lib/mcp/post-it-local-stub'
import { registerDeskTools } from '@/lib/mcp/desk-tools'
import { resizeAd, resizeAdInputSchema } from '@/lib/mcp/resize-ad'
import { registerMediaGallery } from '@/lib/mcp/gallery/register'
import {
  myBrandInputSchema,
  runMyBrand,
  myBrandEdits,
  READ_ONLY_BRAND_EDIT,
  MY_BRAND_DESCRIPTION,
} from '@/lib/mcp/my-brand'
import { addBrand, BRAND_NAME_MAX } from '@/lib/mcp/add-brand'
import { REVISED_GUIDE_MAX, runBrandVoice, VOICE_ANSWER_MAX } from '@/lib/mcp/brand-voice'
import { textToolResult } from '@/lib/mcp/tool-result'
import { archiveBrand } from '@/lib/mcp/archive-brand'
import { automationLinkOrigin } from '@/lib/automation/output-type'
import { readUsageLeft } from '@/lib/mcp/usage-left'
import {
  assertToolAllowed,
  filterMcpToolsListBody,
  mcpRequestListsTools,
  mcpToolActorForPublisher,
  mcpToolCalls,
  mcpToolsListMessage,
  mcpToolRefusalResponse,
  mcpToolRequiresStaff,
  McpToolAccessError,
  toolsListBodyHasStaffTool,
  type McpToolActor,
} from '@/lib/mcp/tool-access'
import { reelModeRefusal } from '@/lib/mcp/reel-mode'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { checkGuestWorkspace, guestOwnAccountEnabled } from '@/lib/workspace/guest-own-account'
import { GUEST_WORKSPACE_RETRY, refusedGuestCall, toolCallsNamingAWorkspace } from '@/lib/mcp/guest-workspace-gate'
import {
  MCP_IMAGE_PRICE_LINE,
  MCP_SOUND_PRICE_LINE,
  MCP_SOUND_SECONDS,
  MCP_VIDEO,
  MCP_VIDEO_PRICE_LINE,
} from '@/lib/mcp/public-tools'
import { mcpVideoStartSchema } from '@/lib/mcp/video-catalog'
import { BRAND_VIDEO_LINE, mcpBrandVideoStartSchema } from '@/lib/mcp/brand-videos'
import { startVideoForBrand } from '@/lib/mcp/start-brand-video'
import { findBrandProductPhoto, planWithBrandProductPhoto } from '@/lib/mcp/brand-product-photo'
import { startImageForBrand } from '@/lib/mcp/start-brand-image'
import { BRAND_IMAGE_LINE, imageBrandFields } from '@/lib/mcp/brand-images'
import { enhancePlanForPublisher, PLAN_AD_ENHANCE_QUOTE_CENTS } from '@/lib/mcp/plan-ad-enhance'
import { planWithAdLessons, withNoteBeforeLessons } from '@/lib/mcp/plan-ad-lessons'
import { applyBrandToAdBrief, loadPersonalBrand } from '@/lib/brand/load-personal-brand'
import { brandsOpenToCustomers } from '@/lib/workspace/brand-launch'
import { pickBrandWhenNoneNamed } from '@/lib/mcp/pick-brand'
import { AD_SHOTS_MAX, cleanAdMusic, listAdLibrary, planAd, type AdBrief } from '@/lib/ads/plan-ad'
import { loadReelNoOnScreenText, withBrandReelRules } from '@/lib/ads/reel-brand-rules'
import {
  firstPlanForStillsQuote,
  newestStillsPlanForBrief,
  saveAdPlan,
  setPlanEnhancedPrompt,
} from '@/lib/ads/saved-ad-plan'
import {
  makePlanStills,
  planStillsConfirmed,
  planStillsMadeView,
  planStillsQuoteView,
  planStillsReplayView,
  preparePlanStills,
  REVIEW_STILL_ACTIONS,
  reviewStills,
  STILL_HOLD_CENTS,
  STILL_TYPICAL_CENTS,
  STILLS_PLANS_UNREAD,
  STILLS_REEL_ONLY,
  stillsQuoteFor,
} from '@/lib/mcp/plan-stills'
import { loadAdVoiceLook, makeAd } from '@/lib/mcp/make-ad'
import { loadPlanAdBrandMusic } from '@/lib/mcp/plan-ad-music'
import { searchAdLibrary, searchAdLibraryInputSchema } from '@/lib/mcp/search-ad-library'
import { AD_GOALS, AD_HOOK_PATTERN_IDS } from '@/lib/ads/ad-hooks'
import { AD_AUDIENCES, AD_CASTS, AD_CATEGORIES, AD_DURATION_MAX, AD_DURATION_MIN, AD_MODES, AD_PACKAGING, AD_PRODUCT_NEEDS } from '@/lib/ads/ad-templates'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const mediaTypeSchema = z.enum(['image', 'video', 'voice'])
const adBriefSchema = z.object({
  mode: z.enum(AD_MODES).optional(),
  template: z.string().trim().min(1).max(40),
  style: z.string().trim().min(1).max(40).optional(),
  product: z.string().trim().min(1).max(120),
  problem: z.string().trim().max(200).optional(),
  hook: z.string().trim().max(200).optional(),
  offer: z.string().trim().max(200).optional(),
  cta: z.string().trim().max(120).optional(),
  claim: z.string().trim().max(200).optional(),
  goal: z.enum(AD_GOALS),
  styleSetId: z.string().trim().uuid().optional(),
  person: z.string().trim().max(300).optional(),
  setting: z.string().trim().max(200).optional(),
  cast: z.enum(AD_CASTS).optional(),
  // A longer ask is accepted so plan_ad can clamp it and say so. The render never goes past AD_DURATION_MAX.
  durationSec: z.number().int().min(AD_DURATION_MIN).max(120).optional(),
  hookPattern: z.enum(AD_HOOK_PATTERN_IDS).optional(),
  personImage: z.boolean().optional(),
  productImage: z.boolean().optional(),
  packaging: z.enum(AD_PACKAGING).optional(),
  shots: z
    .array(
      z.object({
        startSec: z.number().min(0).max(120),
        endSec: z.number().min(0).max(120),
        action: z.string().trim().min(1).max(300),
        camera: z.string().trim().min(1).max(120),
        onScreen: z.string().trim().max(120).optional(),
        line: z.string().trim().max(200).optional(),
        image: z.enum(['person', 'product']).optional(),
      }),
    )
    .min(1)
    .max(AD_SHOTS_MAX)
    .optional(),
  sourceText: z.string().trim().max(4000).optional(),
  category: z.enum(AD_CATEGORIES).optional(),
  promise: z.string().trim().max(200).optional(),
  rehook: z.string().trim().max(200).optional(),
  send: z.string().trim().max(200).optional(),
  music: z.string().trim().max(300).optional(),
  keep: z.array(z.string().trim().max(400)).max(12).optional(),
  enhance: z.boolean().optional(),
  quoteId: z.string().uuid().optional(),
  confirmedUsageCents: z.number().int().min(0).max(1_000_000).optional(),
  workspaceId: z.string().trim().uuid().optional(),
  // ENG-2390: a Reel's stills first (staff only, as Reel mode is). The stills quote and its yes.
  stills: z.boolean().optional(),
  stillsQuoteRef: z.string().trim().regex(/^[0-9a-f]{16}$/).optional(),
  confirmedStillsCents: z.number().int().min(0).max(100_000).optional(),
})
const ITEM_UI = {
  ui: {
    resourceUri: MEDIA_ITEM_URI,
    visibility: ['model', 'app'] as Array<'model' | 'app'>,
  },
}
const FILE_ITEM_UI = {
  ...ITEM_UI,
  'openai/fileParams': ['photo'],
}
const ITEM_VIEW_LINE = 'App hosts show this file in the chat.'
/** start_image keeps the reply guide except the id line, which fights "Do not show an id". */
const IMAGE_REPLY_GUIDE = MCP_REPLY_GUIDE.replace('Put the id on the next line. ', '')

/** ENG-2119: the brand tools say "Staff only for now." until the launch switch opens them to customers. */
function brandToolsNote(): string {
  return brandsOpenToCustomers() ? '' : 'Staff only for now. '
}

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      'list_library_links',
      {
        title: 'List library links',
        description: `List this person's newest image, video, and voice files. Filter name is type (image, video, or voice). Limit is 1 to 10. The gallery uses the same type filter and shows up to 12. Items without a file are skipped. A video still on the provider host is left out. The reply says it is still copying, that the source link expired, or that it could not be saved. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({
          type: mediaTypeSchema.optional(),
          limit: z.number().int().min(1).max(10).optional(),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ type, limit }, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return serverError()
        return readMedia(listLibraryLinks(publisherId, { type, limit }), ctx)
      },
    )

    registerAppTool(
      server,
      'get_generation_link',
      {
        title: 'Get generation link',
        description: `Return one image, video, or voice file for this account. A copied video returns the stored file. A finished video that is not stored yet is copied first. If that copy is still running or does not finish, the reply says to retry in a moment and includes no provider link. A dead source link says the link expired and includes no provider link. A copy that already failed, or that is still unfinished after 12 hours, says the video could not be saved and is not downloaded again. If the stored file cannot be opened, the reply says to try again in a moment. A stored video file link expires in 7 days. The Check link is the lasting link. A captioned ad returns that stored file. If captions are still being added, or could not be added, the reply says so and includes the stored file, or says to retry when that file is not stored yet. An ad from make_ad also shows its automatic ad check (pass or fail, with fixes), or that the check is still to come; a resize_ad copy shows the original ad's result. ${ITEM_VIEW_LINE} ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({
          kind: mediaTypeSchema,
          id: z.uuid(),
        }),
        annotations: { readOnlyHint: true },
        _meta: ITEM_UI,
      },
      async ({ kind, id }, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return serverError()
        return readMedia(getGenerationLink(publisherId, { kind, id }), ctx)
      },
    )

    registerAppTool(
      server,
      'get_video_job_link',
      {
        title: 'Get video job link',
        description: `Return one video job file for this account. A copied video returns the stored file. A finished video that is not stored yet is copied first. If that copy is still running or does not finish, the reply says to retry in a moment and includes no provider link. A dead source link says the link expired and includes no provider link. A copy that already failed, or that is still unfinished after 12 hours, says the video could not be saved and is not downloaded again. If the stored file cannot be opened, the reply says to try again in a moment. A stored video file link expires in 7 days. The Check link is the lasting link. A captioned ad returns that stored file. If captions are still being added, or could not be added, the reply says so and includes the stored file, or says to retry when that file is not stored yet. ${ITEM_VIEW_LINE} ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({
          id: z.uuid(),
        }),
        annotations: { readOnlyHint: true },
        _meta: ITEM_UI,
      },
      async ({ id }, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return serverError()
        return readMedia(getVideoJobLink(publisherId, id), ctx)
      },
    )

    registerAppTool(
      server,
      'start_image',
      {
        title: 'Start an image',
        description: `${MCP_IMAGE_PRICE_LINE}. A prompt alone makes the usual image. Optional references are library image ids, never a URL. ${CHAT_PHOTO_GUIDE} ${BRAND_IMAGE_LINE} Offer 2 or 3 choices only when the ask is ambiguous or a named option costs notably more. The call waits until the file is ready. Pass the same idempotencyKey on retry. ${ITEM_VIEW_LINE} ${IMAGE_REPLY_GUIDE}`,
        inputSchema: z.object({
          prompt: z.string().trim().min(1).max(4000),
          model: z.string().trim().min(1).max(40).optional(),
          shape: z.string().trim().min(1).max(20).optional(),
          quality: z.string().trim().min(1).max(20).optional(),
          count: z.number().int().min(1).max(4).optional(),
          references: mcpImageReferencesSchema.optional(),
          photo: mcpOpenAiFileSchema.optional(),
          photoToken: z.string().trim().min(20).max(4000).optional(),
          referenceChoice: z.number().int().min(1).max(GALLERY_PAGE_MAX).optional(),
          idempotencyKey: z.string().trim().min(8).max(200).regex(/^[A-Za-z0-9_.:-]+$/).optional(),
          ...imageBrandFields,
        }),
        annotations: { readOnlyHint: false },
        _meta: FILE_ITEM_UI,
      },
      async ({ prompt, model, shape, quality, count, references, photo, photoToken, referenceChoice, idempotencyKey, workspaceId, library }, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
        if (await guestSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        // ENG-2202: the brand is chosen before any charge, and the picture saved under it.
        return readMedia(startImageForBrand(await createServiceClient(), actor.publisherId, { prompt, model, shape, quality, count, references, photo, photoToken, referenceChoice, idempotencyKey, workspaceId, library }), ctx)
      },
    )

    server.registerTool(
      'list_video_models',
      {
        title: 'List video models',
        description: `Lists the video models, durations, shapes, and reference roles. A model with no shapes takes its first frame's shape. Free. Skip this for a plain video request. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true },
      },
      async (_args, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return serverError()
        return readMedia(listVideoModels(), ctx)
      },
    )

    server.registerTool(
      'list_ad_templates',
      {
        title: 'List ad templates',
        description: `Lists the nine hook patterns (H1–H9, the kinds of opening), the ad templates (one per format: talking head, unboxing, reaction, before and after, presenter, motion, versus, problem, reveal, POV, texture, storytime, routine, tutorial, slideshow, image) and the styles they run in, with the real ad each is modelled on and tags for category, audience and what the product needs. Filter by goal (awareness, sales, leads), category, audience, needs or cast (none, hands only, one person): none and hands only are the templates an account that shows no faces can use as they are. Styles are the footage look. Captions take the brand's reel style set. Every ad is 9:16, 15 seconds by default, 6 to 20; talking head, presenter, storytime and routine go to 30 (maxSec on each template). Storytime tells a wordless story about one character: describe the character in person (a person, an animal or a pair of hands). The image template is one still through start_image. The detector label ugc-creator is talking head in phone UGC. Free. Call plan_ad next. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({
          goal: z.enum(AD_GOALS).optional(),
          category: z.enum(AD_CATEGORIES).optional(),
          audience: z.enum(AD_AUDIENCES).optional(),
          needs: z.enum(AD_PRODUCT_NEEDS).optional(),
          cast: z.enum(AD_CASTS).optional(),
        }),
        annotations: { readOnlyHint: true },
      },
      async (args, ctx) => {
        if (!publisherIdFromAuth(ctx.http?.authInfo)) return serverError()
        return textResult(JSON.stringify(listAdLibrary(args)))
      },
    )

    server.registerTool(
      'plan_ad',
      {
        title: 'Plan an ad',
        description: `Staff only: mode reel plans an organic Reel, an unpaid post meant to be watched and shared, 15 to 20 seconds, on the template's look: hook by 2 seconds, a promise, a change every 2 to 3 seconds, a rehook, the best moment late, a send line and a last frame that loops back to the first; promise, rehook and send are its lines (left out, each template has its own), and offer and cta are not used. shots in a Reel are its beats, one beat per shot in order, fitted to the time before the loop; the shot rules below still apply, and a list that breaks one is refused. Each shot keeps its own onScreen text (said, or its line, when someone speaks); the hook opens the first shot, a promise the brief gives follows it, the rehook goes mid-Reel and the send line closes the last shot (left out, they are neutral lines, not the template's own), and the loop still returns to the opening framing. stills: true (a Reel only, off unless asked) makes one 9:16 still per shot from the brand's product photo before any video, so the person sees the Reel before paying for it: the first call quotes the stills in stills (about ${formatUsageDollars(STILL_TYPICAL_CENTS)} each, a hold of up to ${formatUsageDollars(STILL_HOLD_CENTS)} each, the unused part returned, a failed still refunded) and gives no planId; ask, then call plan_ad again with the same arguments, that stillsQuoteRef and confirmedStillsCents. The stills are then made, saved in the library and on the plan as waiting, and the plan's planId comes back: show each still with get_generation_link, then call review_stills to approve, redo or stop. Until then the reply has no startVideo: never start a video for it without the planId. start_video refuses that planId until the stills are approved, and then opens and ends on still 1. After review_stills stop, the same arguments start over with new stills. A plan for a brand with no product photo is refused with no charge. Without shots, a Reel captions most of its length: a problem from the brief shows after the promise, and a beat with no caption of its own keeps the one before on screen. With workspaceId, a Reel's prompt also lists that brand's never-say answer, and when the brand's Reels show no on-screen text the plan has no captions and notes says so; spoken lines stay. In a Reel, person also takes "No speech", "Hands only" or "No people at all": they narrow the template's cast (never widen it), nobody speaks, and every shot that would show a face, or with no people a hand, is swapped for a product-only shot, or for a shot of the animal when the brief names one as the character (for example "No people at all. A kitten is the only character."); notes says so. setting (Reel or ad) is where it happens, in a few words, for example a golden-hour campsite; it replaces the style's own setting in the prompt. cast (none, hands only, one person, two people; Reel or ad) says who may be on screen: it narrows the template's cast and never widens it, so pov or versus with hands only shows only hands, with none only the product, nobody speaks, the shots that would show a face (or, with none, a person or hand) are swapped, and a line with no caption of its own is shown on screen; notes says so, and a hook pattern that needs a face is refused. category (skincare-beauty, food-drink, fashion-footwear) words the texture template and the H6 opening for the product: food and drink are poured, cut or pulled apart, never a drop on skin. packaging none is for a product sold with no pack (a loaf, a plant, a cut flower): the product photo line then asks for its exact shape, surface and colour, with no label, packaging text or front-of-pack shot; left out, the product is treated as packed. With no mode it plans an ad, for clicks and sales. Turns one ad template, one style and a short brief into a Seedance 2.5 prompt, the exact start_video arguments, the beats and the captions to burn in after. Under 10 seconds it makes a cut-down with the hook, the product and the offer with the call to action. Over 20 seconds, talking head and presenter use their 30 second beat list; other templates stop at 20, and a longer ask is clamped with a note. A length over 30 seconds is planned at 30 seconds. Nothing is stitched on. notes also says when the hook pattern or style does not suit the template. The image template returns startImage (shape Portrait, quality High) and three captions instead of startVideo and beats, and it is not enhanced: pass prompt and startImage to start_image. The captions are not added to the image: tell the person to add them in Canva or another editor. goal (awareness, sales or leads) sets the default call to action and the suggested hook patterns. hookPattern (H1–H9) swaps the template's opening; H2 puts the offer over the hook. A slideshow keeps its still photographs, so a hook pattern changes the caption only. A claim from the brief is the hook caption for every hook pattern, and hook is then left out of missing. A problem the brief does not give is left off the captions and the prompt. music is the background music in a few words: describe only the instruments, the feel and a rough tempo (for example warm fingerpicked acoustic guitar, soft brushed drum). Never name an artist, a band, a song or a well-known track, not even as "in the style of" or "like": a named song or artist can get the video refused for copyright. Left out, the brand's own music is used (its saved music, or one that suits its brand voice), and without a brand the style's own; plan.music names the line and where it came from. Every music line ends with an original-composition, no-singing sentence. keep (short lines) is what a remake of a competitor ad must keep, as the Ad library's kept recipe brief gives it (its format, pacing, mood): up to 5 go into the prompt as a direction, as many as fit its limit. Timings are taken out (the plan sets its own); a line with any other number or a claim word, one about on-screen text (captions are added after), one asking for a single unbroken shot, one about the sound (the brand's music settings decide that), or one that puts a person in a plan with no people or only hands is left out, and notes say why. styleSetId names the brand's reel style set for the captions; without it, this account's chosen reel style is used when they have saved one. Every claim, number, price, review line and comparison must come from the client's brief or product page, word for word, or be left out: never write one from your own knowledge. startVideo.negativePrompt is our shared list of AI mistakes the video must avoid (warped hands, a pack that melts or changes shape, gibberish text and the like); a soft product (a balm, jelly, cream, or any skincare brief) is told to spread on contact; pass it as is, and start_video adds it anyway when it gets the planId. Pass prompt and startVideo to estimate_video_cost, then to start_video with confirmedUsageCents and the plan's planId, so its captions and end card are burned in after the video is saved; without planId the video has no captions. If the person or product is a library image, set personImage or productImage and pass those ids as reference_image in that order. With workspaceId and neither set, the brand's product photo (from its last make_ad ad) is planned as @Image 1 and start_video with the planId sends it when no image is attached; notes says so, or says the ad has no product photo (it is then drawn from the words alone). missing lists brief fields that got a stand-in. planCheck (video ads and Reels, not image or slideshow) is a free check of the plan against what check_ad looks for: each issue names the check_ad check, where it happens and a fix, and is also in notes; a spoken beat with no caption is already given its spoken line as the caption. In an ad, 2 or more beats with no caption warn, and a captions fix names the brief fields (a hook line, a problem, a claim, an offer, a call to action) that would caption them: ask the person for those before you quote the video. shots (a competitor ad's measured shots: startSec, endSec, action, camera, onScreen, line, image) replace the template's timing, fitted to durationSec; on a talking template each shot says its onScreen text, or its line when given, so the speech matches the captions; in an ad the first shot needs on-screen text (in a Reel the hook is its caption); the product or result shows by 3 s, and the last shot shows the product. Step numbers in shot text ("1.", "Step 2", "1/4") are fine; any other number must appear in the brief or in sourceText (the brief's or product page's own words, pasted as given, such as the brand's steps). If the shots break a rule, plan_ad returns an error naming the shot and the word or rule, and nothing is planned or quoted: fix the shots and call it again. Enhance is on unless enhance: false. Without confirmedUsageCents, enhanced.usage quotes it (it holds up to ${formatUsageDollars(PLAN_AD_ENHANCE_QUOTE_CENTS)} and keeps only what the rewrite costs) and nothing is charged; ask once, then call plan_ad again with the same arguments, that quoteId, and that confirmedUsageCents. The same quoteId again returns the first result and does not charge again. Always pass workspaceId when you plan for a client brand: it is a brand workspace you own or, for staff, any. With it, a video plan reads that brand's lessons from its ad reviews: hook, caption, copy and format lessons are listed in notes (apply them when you pick the hook pattern, hook line and claim), banned emoji, hashtags or exclamation marks are removed from the captions, and lessonIds lists the lessons used. After the lessons, notes list the brand's good examples (ads a reviewer kept and would stop scrolling for, last 30 days) as what worked, and exampleIds lists them. Lessons for every brand's ads (universal lessons our team approved) come first in notes, under their own heading, and universalLessonIds lists them; the brand's own lesson wins when they disagree. Without a brand, only their emoji, hashtag and exclamation-mark bans apply to the captions. Image and slideshow plans read no lessons or examples. Enhance also uses that brand's look, the universal and brand ad lessons and its good examples, and enhanced.lessonIds, enhanced.universalLessonIds and enhanced.exampleIds list them; Without workspaceId, the plan uses this account's only brand and names it in notes, or asks which brand when they have several or none; where brands are not open to this account yet, Enhance uses your own brand and no lessons. A workspace you cannot use is refused before any quote or charge. Then enhanced.prompt is the prompt reworded by our Seedance enhancer with the brand's colours, setting and tone, keeping every time, @Image reference and rule; if anything was lost, enhanced.prompt is the plan's prompt, enhanced.lost says why and the usage is returned. Show both prompts and let the person choose. The plan itself is free and starts nothing. ${MCP_REPLY_GUIDE}`,        inputSchema: adBriefSchema,
        annotations: { readOnlyHint: false },
      },
      async ({ enhance = true, confirmedUsageCents, quoteId, workspaceId: namedWorkspaceId, stills: wantStills = false, stillsQuoteRef, confirmedStillsCents, ...input }, ctx) => {
        const began = Date.now()
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        const { publisherId } = actor
        const reelRefused = await reelModeRefusal(publisherId, input.mode)
        if (reelRefused) return { isError: true as const, content: [{ type: 'text' as const, text: reelRefused }] }
        if (wantStills && input.mode !== 'reel') return { isError: true as const, content: [{ type: 'text' as const, text: STILLS_REEL_ONLY }] }
        // The yes to Enhance or to the stills charges; the plan and the quotes are free.
        if ((enhance && confirmedUsageCents !== undefined) || (wantStills && confirmedStillsCents !== undefined)) {
          if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
          if (await guestSpendRefused(publisherId)) return textResult(CANNOT_SPEND)
        }
        // ENG-2119: no brand named. Their only brand (named in notes), or a question before anything is quoted.
        let workspaceId = namedWorkspaceId
        let pickedBrand: string | null = null
        if (!workspaceId) {
          const pick = await pickBrandWhenNoneNamed(await createServiceClient(), publisherId)
          if (pick.kind === 'ask') return textResult(pick.text)
          if (pick.kind === 'unread') return { isError: true as const, content: [{ type: 'text' as const, text: pick.text }] }
          if (pick.kind === 'brand') {
            // ENG-2365: a guest's only brand may be one they now only review, or do not pay for. The plan is then for their own account.
            const guest = await checkGuestWorkspace(await createServiceClient(), publisherId, pick.workspaceId)
            if (guest === 'unknown') return { isError: true as const, content: [{ type: 'text' as const, text: GUEST_WORKSPACE_RETRY }] }
            if (guest === 'clear') {
              workspaceId = pick.workspaceId
              pickedBrand = pick.name
            }
          }
        }
        let brief: AdBrief = input
        if (!input.styleSetId) {
          try {
            const brand = await loadPersonalBrand(await createServiceClient(), publisherId)
            brief = applyBrandToAdBrief(input, brand)
          } catch (error) {
            console.error(
              '[api/mcp] brand lookup for plan_ad failed',
              error instanceof Error ? error.message : 'unknown',
            )
          }
        }
        // ENG-2227: the brand's own music (saved, or from its brand voice) when the brief names none.
        // A brief music with nothing left once cleaned ("@@", quotes only) names none either.
        if (!cleanAdMusic(input.music) && workspaceId) {
          const brandMusic = await loadPlanAdBrandMusic(await createServiceClient(), publisherId, workspaceId)
          if (brandMusic) brief = { ...brief, brandMusic }
        }
        // ENG-2259: the brand's product photo goes in as @Image 1 when the brief names no image.
        const photo = await planWithBrandProductPhoto({
          brief,
          result: planAd(brief),
          workspaceId,
          plan: planAd,
          find: async (ws) => findBrandProductPhoto(await createServiceClient(), publisherId, ws),
        })
        brief = photo.brief
        const result = photo.result
        if (!result.ok) return { isError: true as const, content: [{ type: 'text' as const, text: result.error }] }
        // ENG-2006 — the brand's ad lessons (video plans only). A failed read plans without them.
        // ENG-2100 — universal ad lessons too; without a brand, only their caption bans.
        // Caption bans re-plan the ad, so the plan check (ENG-2015 part 4) reads the cleaned captions.
        const lessoned = await planWithAdLessons(await createServiceClient(), publisherId, result.plan, workspaceId, {
          replan: (cleanCaption) => {
            const again = planAd(brief, { cleanCaption })
            return again.ok && again.plan.medium === 'video' ? again.plan : null
          },
        })
        // ENG-2099: the photo note goes before the lessons and good examples, so it never reads as one of them.
        const noted = photo.note ? withNoteBeforeLessons(lessoned, photo.note) : lessoned
        const plan = pickedBrand ? { ...noted, notes: [`For ${pickedBrand}.`, ...noted.notes] } : noted
        if (plan.medium === 'image') {
          if (wantStills) return { isError: true as const, content: [{ type: 'text' as const, text: STILLS_REEL_ONLY }] }
          return textResult(JSON.stringify(plan))
        }
        // ENG-2364: a brand's Reel keeps to its never-say list in the footage, and shows no on-screen text
        // when the brand's "Reels: no on-screen text" setting is on. A failed read plans without them.
        const video = plan.mode === 'reel' && workspaceId
          ? withBrandReelRules(plan, {
            avoid: (await loadAdVoiceLook(workspaceId))?.voice?.avoid,
            noOnScreenText: await loadReelNoOnScreenText(await createServiceClient(), workspaceId).catch(() => false),
          })
          : plan
        // ENG-2390: stills first. Refused before any quote when the plan has no product photo or readable shots.
        const stillsPlan = wantStills
          ? preparePlanStills(publisherId, video, brief, workspaceId, { personImage: input.personImage, productImage: input.productImage })
          : null
        if (stillsPlan && !stillsPlan.ok) return { isError: true as const, content: [{ type: 'text' as const, text: stillsPlan.text }] }
        const stillsAsk = { stillsQuoteRef, confirmedStillsCents }
        // The newest plan already kept for this brief's stills: a yes returns it, and a stop means starting over.
        const newest = stillsPlan?.ok
          ? await newestStillsPlanForBrief(await createServiceClient(), publisherId, stillsPlan.prepared.baseRef).catch(() => 'error' as const)
          : null
        if (newest === 'error') return { isError: true as const, content: [{ type: 'text' as const, text: STILLS_PLANS_UNREAD }] }
        const prepared = stillsPlan?.ok ? stillsQuoteFor(stillsPlan.prepared, newest) : null
        // ENG-2007 part 2: a video plan is kept, and start_video takes its planId for the captions.
        // ENG-2390: a stills plan is kept only once its stills are made, waiting for approval.
        const keep = async (enhancedPrompt: string | null): Promise<Record<string, unknown>> => {
          if (prepared && !planStillsConfirmed(prepared, stillsAsk)) return { stills: planStillsQuoteView(prepared, stillsAsk) }
          // A yes already kept returns that plan as it stands; nothing is made or kept again.
          if (prepared && newest && newest.stills.status !== 'stopped' && newest.stills.quoteRef === prepared.quote.ref) {
            if (enhancedPrompt && !newest.enhanced) await setPlanEnhancedPrompt(await createServiceClient(), publisherId, newest.id, enhancedPrompt).catch(() => undefined)
            return { planId: newest.id, stills: planStillsReplayView(newest.stills) }
          }
          const made = prepared ? await makePlanStills(publisherId, prepared, { startedAt: began }) : null
          // Stills still being made by an earlier call under the same keys: no plan yet, so a retry keeps one.
          if (made?.busy) return { stills: planStillsMadeView(made, false) }
          const savedId = await saveAdPlan(await createServiceClient(), {
            publisherId,
            workspaceId: workspaceId ?? null,
            brief,
            plan: video,
            enhancedPrompt,
            ...(made ? { stills: made.stills } : {}),
          }).catch(() => null)
          if (!made) return savedId ? { planId: savedId } : {}
          // Two yeses that raced each kept a plan: the first one kept for this quote is the one both return.
          const first = savedId ? await firstPlanForStillsQuote(await createServiceClient(), publisherId, prepared!.quote.ref).catch(() => null) : null
          if (first && first !== 'error' && first.id !== savedId) return { planId: first.id, stills: planStillsReplayView(first.stills) }
          return { ...(savedId ? { planId: savedId } : {}), stills: planStillsMadeView(made, savedId !== null) }
        }
        // A stills plan with no planId yet shows no startVideo, so nothing can be started before the stills are approved.
        const shown = (extra: Record<string, unknown>) => {
          const { startVideo: _startVideo, ...withoutStart } = video
          return JSON.stringify({ ...(prepared && !extra.planId ? withoutStart : video), ...extra })
        }
        if (!enhance) return textResult(shown(await keep(null)))
        const outcome = await enhancePlanForPublisher(publisherId, video, input.product, confirmedUsageCents, { quoteId, workspaceId })
        if (!outcome.ok) return { isError: true as const, content: [{ type: 'text' as const, text: outcome.message }] }
        return textResult(shown({ enhanced: outcome.enhanced, ...(await keep(outcome.enhanced.source === 'plan' ? null : outcome.enhanced.prompt)) }))
      },
    )

    server.registerTool(
      'review_stills',
      {
        title: 'Review a Reel\'s stills',
        description: `Staff only (ENG-2390): the stills step of a Reel planned with plan_ad stills: true. Pass the plan's planId and an action. show lists the stills (shot, time, status, id) for free. approve checks still 1 (the video's first and last frame) is made and exactly 9:16 and that no still is still being made; a missing or failed later still is named in the reply (tell the person: that shot follows its words alone). Then start_video may render the plan: it returns the references start_video uses (still 1 as the first and the last frame, so the Reel loops); pass them, the plan's prompt and startVideo to estimate_video_cost, then to start_video with the planId and confirmedUsageCents. redo makes some or all stills again: shots lists the shot numbers (left out, every still) and note says what to change, in a few words (it goes on each redone still and steers the video). A redo is quoted first and nothing is charged until the same call comes back with its stillsQuoteRef and confirmedUsageCents; each still is ${formatUsageDollars(STILL_TYPICAL_CENTS)} or so, holds up to ${formatUsageDollars(STILL_HOLD_CENTS)} and gives back what it did not use, and a still that fails is refunded. stop ends the plan: no video is ever made from it and only the stills were charged. Approved and stopped are final; run plan_ad again to start over. Never start the video before the person approves. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({
          planId: z.string().trim().uuid(),
          action: z.enum(REVIEW_STILL_ACTIONS),
          shots: z.array(z.number().int().min(1).max(AD_SHOTS_MAX)).min(1).max(AD_SHOTS_MAX).optional(),
          note: z.string().trim().min(1).max(300).optional(),
          stillsQuoteRef: z.string().trim().regex(/^[0-9a-f]{16}$/).optional(),
          confirmedUsageCents: z.number().int().min(0).max(100_000).optional(),
        }),
        annotations: { readOnlyHint: false },
      },
      async (input, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (input.action === 'redo' && input.confirmedUsageCents !== undefined) {
          if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
          if (await guestSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        }
        const result = await reviewStills(await createServiceClient(), actor.publisherId, input)
        return result.error ? { isError: true as const, content: [{ type: 'text' as const, text: result.text }] } : textResult(result.text)
      },
    )

    registerAppTool(
      server,
      'make_ad',
      {
        title: 'Make an ad',
        description: `Makes one Seedance 2.5 ad from a product link, or three when they ask. Staff only: mode reel makes an unpaid post meant to be watched and shared instead: 15 to 20 seconds (15 unless they name a length), the second-by-second Reel timing, no offer or shop line, ending on a send line; the quote shows its real total first. With no mode it makes an ad for clicks and sales. Optional template and style use the same names as plan_ad, such as reveal and bold-motion. When you leave them out, footwear and apparel use reveal, and skincare and beauty use talking head. 9:16, 15 seconds unless they name a length from 6 to 30. Ask only if they were unclear about one ad or three. The page's own product image is required. If none was read, nothing is quoted. The first call quotes the whole set, names the product, the image, the template, each ad's opening line (written in the brand's voice) and its on-screen lines (taken from the product page), and returns confirmedUsageCents, quoteRef, hooks and benefits. Show the opening and on-screen lines with the price. Pass that same number, that quoteRef and those same hooks and benefits to start; a yes without the quoteRef gets a fresh quote and no charge. To change a line, pass the line they want in hooks instead: one short line per ad, no numbers or claims that are not on the product page. The ads save to this account's library. On-screen captions from the plan are burned in after the file is saved. When the automatic ad check is on, each ad (not a Reel) is then checked like check_ad, at no charge, and the reply says so; get_generation_link shows the result with one fix for each miss. Nothing is posted. Pass the same idempotencyKey on retry. Pass offer only when the person gave one, word for word: the quote shows it and returns it as offer, it goes on the ad's offer line and its end card with the product and the brand's logo (not on a Reel), and the yes passes that same offer back; a yes with a different offer, or without it, gets a fresh quote and no charge. Pass workspaceId when the ad is for a brand workspace (from list_workspaces): one this person owns, or for staff any. The video, its captions and its check then use that brand, the quote starts with the brand's name, and a workspace they cannot use, or a brand whose voice is not set up yet, is refused before any quote or charge. Without workspaceId, it uses this account's only brand and names it in the quote, or asks which brand when they have several or none (nothing is quoted then); where brands are not open to this account yet, it uses this account's own brand. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({
          productUrl: z.string().trim().min(1).max(2000),
          count: z.number().int().min(1).max(3).optional(),
          durationSec: z.number().int().min(AD_DURATION_MIN).max(AD_DURATION_MAX).optional(),
          mode: z.enum(AD_MODES).optional(),
          template: z.string().trim().min(1).max(40).optional(),
          style: z.string().trim().min(1).max(40).optional(),
          confirmedUsageCents: z.number().int().min(0).max(1_000_000).optional(),
          idempotencyKey: z.string().trim().min(8).max(180).regex(/^[A-Za-z0-9_.:-]+$/).optional(),
          workspaceId: z.uuid().optional(),
          hooks: z.array(z.string().trim().min(1).max(200)).min(1).max(3).optional(),
          quoteRef: z.string().trim().regex(/^[0-9a-f]{16}(?:[0-9a-f]{8})?$/).optional(),
          benefits: z.array(z.array(z.string().trim().min(1).max(200)).max(2)).min(1).max(3).optional(),
          offer: z.string().trim().min(1).max(90).optional()
            .describe('The offer, word for word as the person gave it (for example "20% off this week"). It goes on the ad and its end card. Never make one up; leave it out when they gave none.'),
        }),
        annotations: { readOnlyHint: false },
        _meta: ITEM_UI,
      },
      async (input, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (input.confirmedUsageCents !== undefined) {
          if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
          if (await guestSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        }
        return readMedia(makeAd(actor.publisherId, { ...input, fromChat: true }), ctx)
      },
    )

    server.registerTool(
      'estimate_video_cost',
      {
        title: 'Estimate video cost',
        description: `Quotes one video in one line and returns confirmedUsageCents. Same arguments as start_video. If photo or photoToken is set, quote it as the first frame. photoToken is the drop from save_chat_photo. referenceChoice is a number from pick_reference. This does not download a file and does not charge. A bad combination returns an error. Free. ${MCP_REPLY_GUIDE}`,
        inputSchema: mcpVideoStartSchema,
        annotations: { readOnlyHint: true },
        _meta: { 'openai/fileParams': ['photo'] },
      },
      async (input, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return serverError()
        return readMedia(estimateVideoCost(publisherId, input), ctx)
      },
    )

    registerAppTool(
      server,
      'start_video',
      {
        title: 'Start a video',
        description: `A prompt alone is Kling 3.0, ${MCP_VIDEO.seconds}s, 720p, 16:9, silent. ${MCP_VIDEO_PRICE_LINE}. Do not offer a menu. Offer 2 or 3 priced choices only when the ask is ambiguous or a named option costs notably more. Any other option needs confirmedUsageCents from estimate_video_cost. References are library ids. A dropped photo is photoToken from save_chat_photo, never another library image. ${CHAT_PHOTO_GUIDE} ${BRAND_VIDEO_LINE} The card shows progress and then the video. The tool text includes the generation id and a Check link. Do not poll. Do not show an id when the card is visible. Do not say the file is missing. ${ITEM_VIEW_LINE}`,
        inputSchema: mcpBrandVideoStartSchema,
        annotations: { readOnlyHint: false },
        _meta: FILE_ITEM_UI,
      },
      async (input, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
        if (await guestSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        return readMedia(startVideoForBrand(await createServiceClient(), actor.publisherId, input), ctx)
      },
    )

    server.registerTool(
      'list_voices',
      {
        title: 'List voices',
        description: `Lists stock voices for a reading. Free. A plain request uses Maia and does not need this list. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true },
      },
      async (_args, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return serverError()
        return readMedia(listVoices(), ctx)
      },
    )

    registerAppTool(
      server,
      'start_speech',
      {
        title: 'Start a voice reading',
        description: `Reads text in a stock voice. A plain request uses Maia. One yes: pass confirmedUsageCents. Pass the same idempotencyKey on retry. A long script returns an id. Poll get_generation_link. ${ITEM_VIEW_LINE} ${MCP_REPLY_GUIDE}`,
        inputSchema: speechStartSchema,
        annotations: { readOnlyHint: false },
        _meta: ITEM_UI,
      },
      async (input, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
        if (await guestSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        return readMedia(startSpeech(actor.publisherId, input), ctx)
      },
    )

    registerAppTool(
      server,
      'start_sound_scene',
      {
        title: 'Start a sound scene',
        description: `${MCP_SOUND_PRICE_LINE}. Starts a ${MCP_SOUND_SECONDS}-second sound scene for this account. The file is not ready in this reply. Poll get_sound_scene_link with the id. Pass the same idempotencyKey on retry. ${ITEM_VIEW_LINE} ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({
          prompt: z.string().trim().min(1).max(3000),
          idempotencyKey: z.string().trim().min(8).max(200).regex(/^[A-Za-z0-9_.:-]+$/).optional(),
        }),
        annotations: { readOnlyHint: false },
        _meta: ITEM_UI,
      },
      async ({ prompt, idempotencyKey }, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
        if (await guestSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        return readMedia(startSoundScene(actor.publisherId, prompt, idempotencyKey), ctx)
      },
    )

    registerAppTool(
      server,
      'get_sound_scene_link',
      {
        title: 'Get sound scene link',
        description: `Return one sound scene file for this account. ${ITEM_VIEW_LINE} ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({ id: z.uuid() }),
        annotations: { readOnlyHint: true },
        _meta: ITEM_UI,
      },
      async ({ id }, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        return readMedia(getSoundSceneLink(actor.publisherId, id), ctx)
      },
    )

    server.registerTool(
      'cancel_generation',
      {
        title: 'Cancel a generation',
        description: `Cancels one image, video, reading, or sound scene that is not finished. Pass the job id when you have it. With no id, cancels the only unfinished job. If more than one is unfinished, names them and cancels none. A job that never started returns the usage. A job that already started is left to finish. A job that has gone on too long can be stopped, and the usage stays. Do not show an id. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({
          id: z.uuid().optional(),
        }),
        annotations: { readOnlyHint: false },
      },
      async ({ id }, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
        try {
          const supabase = await createServiceClient()
          const result = await cancelOwnedGeneration(supabase, actor.publisherId, { id })
          return textResult(result.text)
        } catch (error) {
          if (!(error instanceof MediaLinkUnavailable)) console.error('[api/mcp] cancel failed')
          return serverError()
        }
      },
    )

    registerMediaGallery(server)
    registerChatPhoto(server)
    server.registerTool(
      'my_brand',
      {
        title: 'My brand',
        description: `${MY_BRAND_DESCRIPTION} ${MCP_REPLY_GUIDE}`,
        inputSchema: myBrandInputSchema,
        annotations: { readOnlyHint: false },
      },
      async (input, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        const publisherId = actor.publisherId
        // ENG-1987: a view-only connection may read the brand, never change it.
        if (myBrandEdits(input) && !actor.canSpend) return textResult(READ_ONLY_BRAND_EDIT)
        try {
          const outcome = await runMyBrand(await createServiceClient(), publisherId, input)
          if (!outcome.ok) return { isError: true as const, content: [{ type: 'text' as const, text: outcome.text }] }
          return textResult(outcome.text)
        } catch (error) {
          console.error('[api/mcp] my_brand failed', error instanceof Error ? error.message : 'unknown')
          return serverError()
        }
      },
    )
    server.registerTool(
      'add_brand',
      {
        title: 'Add a brand',
        description: brandToolsNote() + 'Creates a brand workspace for this account. Before the first ad for a brand that is not on list_workspaces, ask "Which brand is this for? What\'s its website?", then pass name and website (leave website out if they have none). Staff pass kind: client for an A47 client, or test for a test brand; without kind it asks and creates nothing. A customer can have up to 5 brands. When it says a brand of that name exists, my_brand lists it with its workspaceId (brands made in Mission Control too). The new brand is locked until its voice is set up and approved, so it cannot make anything yet. Free. It does not publish.',
        inputSchema: z.object({
          name: z.string().min(1).max(BRAND_NAME_MAX),
          website: z.string().max(2000).optional(),
          kind: z.enum(['client', 'test']).optional(),
        }),
        annotations: { readOnlyHint: false },
      },
      async (input, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
        try {
          const outcome = await addBrand(await createServiceClient(), actor.publisherId, input, automationLinkOrigin())
          if (!outcome.ok) {
            return outcome.isError
              ? { isError: true as const, content: [{ type: 'text' as const, text: outcome.text }] }
              : textResult(outcome.text)
          }
          return textResult(outcome.text, { workspaceId: outcome.workspaceId })
        } catch (error) {
          console.error('[api/mcp] add_brand failed', error instanceof Error ? error.message : 'unknown')
          return serverError()
        }
      },
    )
    server.registerTool(
      'archive_brand',
      {
        title: 'Archive a brand',
        description: brandToolsNote() + 'Archives a brand made with add_brand, for example when they say "remove Kettle & Co". Pass workspaceId. The first call says what archiving does and asks: tell them, and only if they say yes call again with confirm: true. Archiving removes the brand from their brands and frees one of their brand slots; its ads, posts and voice are kept and its automations stop. Nothing is deleted. Brands made in Mission Control are archived there, not here. Free. It does not publish.',
        inputSchema: z.object({
          workspaceId: z.uuid(),
          confirm: z.boolean().optional(),
        }),
        annotations: { readOnlyHint: false, destructiveHint: true },
      },
      async (input, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
        try {
          const outcome = await archiveBrand(await createServiceClient(), actor.publisherId, input)
          if (outcome.isError) return { isError: true as const, content: [{ type: 'text' as const, text: outcome.text }] }
          return textResult(outcome.text)
        } catch (error) {
          console.error('[api/mcp] archive_brand failed', error instanceof Error ? error.message : 'unknown')
          return serverError()
        }
      },
    )
    server.registerTool(
      'set_up_brand_voice',
      {
        title: 'Set up a brand voice',
        description: brandToolsNote() + 'Sets up the voice of a brand made with add_brand, which stays locked until its voice is approved. Pass workspaceId. With no answers it returns three short questions, and, when add_brand did not save a website, one more: Which page should the Reels use? A product page is best. A website is fine if there is no product page. Ask them, then call again with answers (audience, sound, avoid). Pass the page they name as link. If they have no page, leave link out and the voice still finishes. A website saved with add_brand is used when link is left out. link is saved as the brand\'s website and the page\'s colours and logo are copied onto a new brand. A brand book or style guide page goes in brandBook instead, never in link: its text is read for the voice (only this brand\'s chapter when the page covers several brands; a link ending in #section reads that section), and it never changes the website or look. It drafts the voice and returns it with a versionId: show the draft and ask if it sounds right. Only when they say yes, call again with approveVersionId; that makes it the brand voice and unlocks the brand so make_ad can use it. Called again with only workspaceId while a draft is waiting, it shows that draft again with its versionId, so it can always be read before it is approved. New answers make a new draft. To change the voice of a live brand made with add_brand, call it with only workspaceId: it returns the answers behind the current voice; ask what to change, then call again with all three answers. Approving that draft replaces the voice (the old one is kept); until then ads keep the current voice. A live brand made in Mission Control (staff only) has a full voice guide instead of three answers: call it with only workspaceId to get the guide and its version number; edit it as they ask, keeping its headings and summary; call again with the whole guide as revisedGuide and baseVersionNumber. That saves a draft (the approved voice stays in use) and returns it with a versionId: show it, and only when they say yes call again with approveVersionId, which applies it at once without a review. Free. It does not publish.',
        inputSchema: z.object({
          workspaceId: z.uuid(),
          link: z.string().max(2000).optional(),
          brandBook: z.string().trim().max(2000).optional(),
          answers: z.object({
            audience: z.string().max(VOICE_ANSWER_MAX).optional(),
            sound: z.string().max(VOICE_ANSWER_MAX).optional(),
            avoid: z.string().max(VOICE_ANSWER_MAX).optional(),
          }).optional(),
          approveVersionId: z.uuid().optional(),
          revisedGuide: z.string().max(REVISED_GUIDE_MAX).optional(),
          baseVersionNumber: z.number().int().positive().optional(),
        }),
        annotations: { readOnlyHint: false },
      },
      async (input, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
        try {
          const outcome = await runBrandVoice(await createServiceClient(), actor.publisherId, input)
          if (outcome.isError) return { isError: true as const, content: [{ type: 'text' as const, text: outcome.text }] }
          return textResult(outcome.text, outcome.versionId ? { versionId: outcome.versionId } : undefined)
        } catch (error) {
          console.error('[api/mcp] set_up_brand_voice failed', error instanceof Error ? error.message : 'unknown')
          return serverError()
        }
      },
    )
    server.registerTool(
      'check_ad',
      {
        title: 'Check an ad',
        description: `Is this ad good before you post it? Pass mediaId: the id that make_ad, start_video, get_generation_link or list_library_links gave you. Use adId only for a draft post from list_ready_posts (its post_id). If you pass the wrong one, the other is tried too. Only this account's own ads can be checked. It checks brand, hook, offer, call to action, length, captions, payoff (does the rest of the video deliver what the hook promised), audio quality and visual quality (AI-video mistakes such as hands that pass through things, objects that change or vanish, extra fingers, garbled text in the picture, a step shown before the step it needs such as a cake eaten before it is baked) and caption accuracy (the captions say the spoken words, while they are said) and product match (the product's label, logo, shape and colour match its product photo, the reference image the video was made from) and on plan (a video made with plan_ad and start_video follows its plan: the hook line is said in the first 3 seconds, the shots come on time, and the brand's lessons and bans are kept) and feels native (whether it looks like something a real person filmed, or like every other AI ad: plastic skin, a glossy stock look) and claims agree (the prices, discounts, numbers and promises the ad states, on screen or spoken, do not contradict each other, such as 50% off on screen but the full price said), and gives one short fix for each miss, with the second or shot it happens at when known. The result leads with one sentence, pass or fail, then those fixes, then any warnings. A warning (status "warn", pass true, text in "warning") never fails the ad: mention it, but do not call the ad failed. Payoff, audio quality, visual quality and caption accuracy only warn, unless a voice cannot be understood. Caption accuracy is skipped when nobody speaks. A product that differs from its photo fails the ad; with no product photo, product match is skipped and the reply says so. On plan fails when the hook line is not said (or shown, when nobody speaks) or a brand ban is broken, and only warns on late or missing shots and lessons; a video with no saved plan skips it and the reply says so. Feels native only ever warns. When claims disagree, the ad fails: fix the price or promise in the brief or plan; it is never remade automatically, and an automatically checked ad is held from posting. Staff only: mode reel checks an unpaid Reel meant to be watched and shared instead of an ad: no offer or call to action; any visual worth looking at counts as the hook; captions fail only when the creator speaks and their words are not on screen (a song, trending sound or film clip used as the sound does not count); it adds promise by 5 seconds, a change every 3 to 5 seconds, a send line and a last frame that loops to the first, and expects 15 to 20 seconds. Those four and length only warn for now, and so does a "comment KEYWORD" ask. With no mode it checks an ad. A quote is for one mode. A brand with no saved rules is skipped and does not fail the ad. platform is tiktok, reels, shorts or meta_feed. With no platform it uses tiktok. An ad shorter than its platform's range passes length from 6 seconds, the meta_feed range. The first call returns a quoteId. Pass that quoteId to run the check. The same quoteId again returns the first result. What the check did not use comes back. ${MCP_REPLY_GUIDE}`,
        inputSchema: checkAdInputSchema,
        annotations: { readOnlyHint: false },
      },
      async (input, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        try {
          const toolActor = await mcpToolActorForPublisher(actor.publisherId)
          assertToolAllowed('check_ad', toolActor)
          if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
          if (await guestSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
          const result = await checkAd(actor.publisherId, input, { actor: toolActor })
          if (result.error) return { isError: true as const, content: [{ type: 'text' as const, text: result.text }] }
          return textResult(result.text, result.structured)
        } catch (error) {
          if (error instanceof McpToolAccessError) {
            return { isError: true as const, content: [{ type: 'text' as const, text: error.message }] }
          }
          console.error('[api/mcp] check_ad failed')
          return serverError()
        }
      },
    )
    server.registerTool(
      'usage_left',
      {
        title: 'Usage left',
        description: `How much usage this account has left this week, and how much it has used. Free. It reads this account only. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true },
      },
      async (_input, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return serverError()
        try {
          const actor = await mcpToolActorForPublisher(publisherId)
          const outcome = await readUsageLeft(publisherId, actor)
          if (!outcome.ok) {
            return { isError: true as const, content: [{ type: 'text' as const, text: outcome.text }] }
          }
          return textResult(outcome.text)
        } catch (error) {
          if (error instanceof McpToolAccessError) {
            return { isError: true as const, content: [{ type: 'text' as const, text: error.message }] }
          }
          console.error('[api/mcp] usage_left failed', error instanceof Error ? error.message : 'unknown')
          return serverError()
        }
      },
    )
    server.registerTool(
      'resize_ad',
      {
        title: 'Resize an ad',
        description: `Reframes or sharpens an ad already in this library. Pass mediaId, the id from make_ad. aspectRatio is 9:16, 1:1, 16:9 or 4:5. An explicit shape reframes a clip of up to 10 seconds. Leave the shape out and a clip of 10 seconds or less that is not already 1:1 becomes 1:1. A longer clip is sharpened to 1080p (up to 60.5 seconds). The length is measured on the server. 720p reframe is 27 cents a started second, with no tax. upscale true sharpens to 1080p. The first call returns a quote. Pass that quoteId and confirmedUsageCents to start. One yes is enough. The new file saves to this library when it is ready. Nothing is posted. ${MCP_REPLY_GUIDE}`,
        inputSchema: resizeAdInputSchema,
        annotations: { readOnlyHint: false },
      },
      async (input, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        try {
          const toolActor = await mcpToolActorForPublisher(actor.publisherId)
          assertToolAllowed('resize_ad', toolActor)
          if (input.quoteId !== undefined || input.confirmedUsageCents !== undefined) {
            if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
            if (await guestSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
          }
          const result = await resizeAd(actor.publisherId, input, { actor: toolActor })
          if (result.error) return { isError: true as const, content: [{ type: 'text' as const, text: result.text }] }
          return textResult(result.text)
        } catch (error) {
          if (error instanceof McpToolAccessError) {
            return { isError: true as const, content: [{ type: 'text' as const, text: error.message }] }
          }
          console.error('[api/mcp] resize_ad failed')
          return serverError()
        }
      },
    )
    server.registerTool(
      'search_ad_library',
      {
        title: 'Search the competitor ad library',
        description:
          'Staff only. Search the competitor ad library (other brands\' ads). Filter by category, source, media, advertiser, type (paid_ad, brand_post, trend_post), format, hook, offer, trend, sound (trending, licensed, original, voiceover), or free-text q. Sort by type, score, plays, engagement, days, versions, or newest. Returns advertiser, text, CTA, labels, signals, the TikTok sound (song, artist, how many videos use it, trending), the ad type, why it works and what to keep in a remake (from the deep breakdown), the original link, and a short-lived signed file link. Never save competitor text into any brand Knowledge or own-copy grounding.',
        inputSchema: searchAdLibraryInputSchema,
        annotations: { readOnlyHint: true },
      },
      async (input, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return serverError()
        try {
          const actor = await mcpToolActorForPublisher(publisherId)
          const outcome = await searchAdLibrary(actor, input)
          if (!outcome.ok) {
            return { isError: true as const, content: [{ type: 'text' as const, text: outcome.text }] }
          }
          return textResult(outcome.text, {
            total: outcome.total,
            page: outcome.page,
            pageCount: outcome.pageCount,
            hits: outcome.hits,
          })
        } catch (error) {
          if (error instanceof McpToolAccessError) {
            return { isError: true as const, content: [{ type: 'text' as const, text: error.message }] }
          }
          console.error('[api/mcp] search_ad_library failed', error instanceof Error ? error.message : 'unknown')
          return serverError()
        }
      },
    )
    registerListWorkspaces(server, { publisherIdFromAuth })
    registerDeskTools(server, { actorFromAuth, externalSpendRefused })
    registerAutomationTools(server, { actorFromAuth, externalSpendRefused })
    registerPostItTools(server, { actorFromAuth })
  },
  {
    serverInfo: { name: 'a47', version: '0.1.0' },
  },
)

/** Review-only Mission Control users must not spend through a personal media key (ENG-925). Staff tools. */
async function externalSpendRefused(publisherId: string): Promise<boolean> {
  const denial = await forbidExternalUser(publisherId)
  return denial !== null
}

/** The customer tools, which make things on the key's own account: a guest may, with the ENG-2365 switch on. */
async function guestSpendRefused(publisherId: string): Promise<boolean> {
  const denial = await forbidExternalUser(publisherId, 'own_account')
  return denial !== null
}

function publisherIdFromAuth(authInfo: AuthInfo | undefined): string | null {
  return actorFromAuth(authInfo)?.publisherId ?? null
}

function actorFromAuth(authInfo: AuthInfo | undefined): { publisherId: string; canSpend: boolean } | null {
  if (!authInfo) return null
  const publisherId = authInfo.extra?.publisherId
  if (typeof publisherId !== 'string') return null
  if (!z.uuid().safeParse(publisherId).success) return null
  return {
    publisherId,
    canSpend: authInfo.scopes.includes(MEDIA_WRITE_SCOPE),
  }
}

function textResult(text: string, structuredContent?: Record<string, unknown>) {
  return textToolResult(text, structuredContent)
}

function serverError() {
  return { isError: true as const, content: [{ type: 'text' as const, text: LINK_SERVER_ERROR }] }
}

type ToolCtx = { http?: { req?: Request } }

async function headerStore(ctx: ToolCtx): Promise<Headers | null> {
  const reqHeaders = ctx.http?.req?.headers
  if (reqHeaders?.get('host') || reqHeaders?.get('x-forwarded-host')) return reqHeaders
  try {
    const incoming = await headers()
    if (incoming.get('host') || incoming.get('x-forwarded-host')) return new Headers(incoming)
  } catch {
    return reqHeaders ?? null
  }
  return reqHeaders ?? null
}

/**
 * Text plus optional image and audio blocks.
 * The single-item view pointer lives only in `_meta`.
 * Never set structuredContent (Claude Code drops or dumps content).
 */
async function mediaResult(result: MediaLinkResult, ctx: ToolCtx) {
  const content = mcpMediaContent(result)
  const failure = result.error ? { isError: true as const } : {}
  if (!result.item) return { content, ...failure }
  return { content, ...failure, _meta: generationResultMeta(result.item, await headerStore(ctx)) }
}

async function readMedia(read: Promise<MediaLinkResult>, ctx: ToolCtx) {
  try {
    return mediaResult(await read, ctx)
  } catch (error) {
    if (!(error instanceof MediaLinkUnavailable)) console.error('[api/mcp] media link read failed')
    return serverError()
  }
}

async function verifyToken(req: Request, bearerToken?: string): Promise<AuthInfo | undefined> {
  const local = await postItLocalStubAuth(req, bearerToken)
  if (local) return local
  if (!bearerToken) return undefined
  if (jwtLooksLike(bearerToken)) {
    const oauth = await verifyMcpOAuthAccessToken(bearerToken, requestOrigin(req))
    if (oauth) return oauth
  }
  const key = await authenticatePersonalApiKey(bearerToken)
  if (!key) return undefined
  return {
    token: bearerToken,
    scopes: key.scopes,
    clientId: key.publisherId,
    extra: { publisherId: key.publisherId, authMethod: 'api_key' },
  }
}

const authHandler = withMcpAuth(handler, verifyToken, {
  required: true,
  requiredScopes: [MEDIA_READ_SCOPE],
  resourceMetadataPath: `${MCP_OAUTH_PROTECTED_RESOURCE_PATH}/api/mcp`,
})

function bearerToken(req: Request): string | undefined {
  const header = req.headers.get('authorization')
  if (!header) return undefined
  const [type, token] = header.split(' ')
  if (type?.toLowerCase() !== 'bearer' || !token) return undefined
  return token
}

function resourceMetadataUrl(origin: string): string {
  return `${origin}${MCP_OAUTH_PROTECTED_RESOURCE_PATH}/api/mcp`
}

/**
 * A spend tool without media:write is an HTTP 403 step-up, not a tool error.
 * mcp-handler only checks scopes before it knows which tool was called.
 */
async function spendScopeStepUp(req: Request): Promise<Response | null> {
  if (req.method !== 'POST') return null
  let body: unknown
  try {
    body = await req.clone().json()
  } catch {
    return null
  }
  if (!spendToolName(body)) return null
  const auth = await verifyToken(req, bearerToken(req))
  if (!auth || auth.scopes.includes(MEDIA_WRITE_SCOPE)) return null
  const metadata = resourceMetadataUrl(requestOrigin(req))
  return new Response(JSON.stringify({
    error: 'insufficient_scope',
    error_description: 'Creating media needs media:write',
  }), {
    status: 403,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'www-authenticate': insufficientScopeChallenge(metadata),
    },
  })
}

/**
 * Every tools/call is checked here, before the tool handler runs.
 * The list filter is not enough.
 */
async function refuseDisallowedToolCall(req: Request): Promise<Response | null> {
  if (req.method !== 'POST') return null
  let body: unknown
  try {
    body = await req.clone().json()
  } catch {
    return null
  }
  const calls = mcpToolCalls(body)
  if (calls.length === 0) return null
  let actor: McpToolActor | null = null
  let authResolved = false
  let publisherId: string | null = null
  for (const call of calls) {
    if (!mcpToolRequiresStaff(call.name)) {
      assertToolAllowed(call.name, { role: 'b2c' })
      continue
    }
    if (!authResolved) {
      authResolved = true
      const token = bearerToken(req)
      if (!token) return null
      const auth = await verifyToken(req, token)
      if (!auth) return null
      publisherId = publisherIdFromAuth(auth)
      if (publisherId && await postItLocalStubAuth(req, token)) actor = { role: 'staff' }
      else if (publisherId) actor = await mcpToolActorForPublisher(publisherId)
    }
    if (!publisherId || !actor) {
      return mcpToolRefusalResponse(call.id, call.name, req.headers.get('accept'))
    }
    try {
      assertToolAllowed(call.name, actor)
    } catch (error) {
      if (error instanceof McpToolAccessError) {
        return mcpToolRefusalResponse(call.id, call.name, req.headers.get('accept'))
      }
      throw error
    }
  }
  return null
}

/** ENG-2365: a guest's call that names a workspace which is not their own account is refused before the tool runs. */
async function refuseGuestWorkspaceCall(req: Request): Promise<Response | null> {
  if (!guestOwnAccountEnabled() || req.method !== 'POST') return null
  let body: unknown
  try {
    body = await req.clone().json()
  } catch {
    return null
  }
  const calls = toolCallsNamingAWorkspace(body)
  if (calls.length === 0) return null
  // No valid token: the handler answers that with its 401.
  const publisherId = publisherIdFromAuth(await verifyToken(req, bearerToken(req)))
  if (!publisherId) return null
  const refused = await refusedGuestCall(await createServiceClient(), publisherId, calls)
  return refused
    ? mcpToolRefusalResponse(refused.call.id, refused.call.name, req.headers.get('accept'), refused.text)
    : null
}

async function filterListedTools(req: Request, response: Response): Promise<Response> {
  if (req.method !== 'POST' || !response.ok) return response
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('text/event-stream') && !contentType.includes('json')) return response
  let body: unknown
  try {
    body = await req.clone().json()
  } catch {
    return response
  }
  if (!mcpRequestListsTools(body)) return response
  const raw = await response.text()
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  headers.delete('transfer-encoding')
  let actor: McpToolActor = { role: 'b2c' }
  if (toolsListBodyHasStaffTool(raw)) {
    const publisherId = publisherIdFromAuth(await verifyToken(req, bearerToken(req)))
    if (publisherId) actor = await mcpToolActorForPublisher(publisherId)
  }
  const next = filterMcpToolsListBody(raw, actor, mcpToolsListMessage(body))
  return new Response(next, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

async function mcpRoute(req: Request): Promise<Response> {
  const stepUp = await spendScopeStepUp(req)
  if (stepUp) return stepUp
  const refused = await refuseDisallowedToolCall(req)
  if (refused) return refused
  const guestRefused = await refuseGuestWorkspaceCall(req)
  if (guestRefused) return guestRefused
  const response = advertiseConnectorScopes(await filterListedTools(req, await authHandler(req)))
  if (!postItLocalStubEnabled()) return response
  const headers = new Headers(response.headers)
  headers.set('x-post-it-stub-publishes', String(postItLocalStubPublishCount()))
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export { mcpRoute as GET, mcpRoute as POST }
