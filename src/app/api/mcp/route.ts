import type { AuthInfo } from '@modelcontextprotocol/server'
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server'
import { createMcpHandler, withMcpAuth } from 'mcp-handler'
import { headers } from 'next/headers'
import { z } from 'zod'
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
  startImage,
  startSoundScene,
  startVideo,
} from '@/lib/mcp/start-media'
import { mcpOpenAiFileSchema } from '@/lib/mcp/chat-photo-file'
import { CHAT_PHOTO_GUIDE, registerChatPhoto } from '@/lib/mcp/chat-photo-tools'
import { mcpImageReferencesSchema } from '@/lib/mcp/image-references'
import { listVoices, speechStartSchema, startSpeech } from '@/lib/mcp/speech'
import { registerMediaGallery } from '@/lib/mcp/gallery/register'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import {
  MCP_IMAGE_PRICE_LINE,
  MCP_SOUND_PRICE_LINE,
  MCP_SOUND_SECONDS,
  MCP_VIDEO,
  MCP_VIDEO_PRICE_LINE,
} from '@/lib/mcp/public-tools'
import { mcpVideoStartSchema } from '@/lib/mcp/video-catalog'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const mediaTypeSchema = z.enum(['image', 'video', 'voice'])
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

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      'list_library_links',
      {
        title: 'List library links',
        description: `List this person's newest image, video, and voice files. Filter name is type (image, video, or voice). Limit is 1 to 10. The gallery uses the same type filter and shows up to 12. Items without a file are skipped. ${MCP_REPLY_GUIDE}`,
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
        description: `Return one image, video, or voice file for this account. ${ITEM_VIEW_LINE} ${MCP_REPLY_GUIDE}`,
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
        description: `Return one video job file for this account. ${ITEM_VIEW_LINE} ${MCP_REPLY_GUIDE}`,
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
        description: `${MCP_IMAGE_PRICE_LINE}. A prompt alone makes the usual image. Optional references are library image ids, never a URL. ${CHAT_PHOTO_GUIDE} Offer 2 or 3 choices only when the ask is ambiguous or a named option costs notably more. The call waits until the file is ready. Pass the same idempotencyKey on retry. ${ITEM_VIEW_LINE} ${IMAGE_REPLY_GUIDE}`,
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
        }),
        annotations: { readOnlyHint: false },
        _meta: FILE_ITEM_UI,
      },
      async ({ prompt, model, shape, quality, count, references, photo, photoToken, referenceChoice, idempotencyKey }, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
        if (await externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        return readMedia(startImage(actor.publisherId, { prompt, model, shape, quality, count, references, photo, photoToken, referenceChoice, idempotencyKey }), ctx)
      },
    )

    server.registerTool(
      'list_video_models',
      {
        title: 'List video models',
        description: `Lists the video models, durations, shapes, and reference roles. Free. Skip this for a plain video request. ${MCP_REPLY_GUIDE}`,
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
        description: `A prompt alone is Kling 3.0, ${MCP_VIDEO.seconds}s, 720p, 16:9, silent. ${MCP_VIDEO_PRICE_LINE}. Do not offer a menu. Offer 2 or 3 priced choices only when the ask is ambiguous or a named option costs notably more. Any other option needs confirmedUsageCents from estimate_video_cost. References are library ids. A dropped photo is photoToken from save_chat_photo, never another library image. ${CHAT_PHOTO_GUIDE} The card shows progress and then the video. Do not poll. Do not show an id. Do not say the file is missing. ${ITEM_VIEW_LINE}`,
        inputSchema: mcpVideoStartSchema,
        annotations: { readOnlyHint: false },
        _meta: FILE_ITEM_UI,
      },
      async (input, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
        if (await externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        return readMedia(startVideo(actor.publisherId, input), ctx)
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
        if (await externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        return readMedia(startSpeech(actor.publisherId, input), ctx)
      },
    )

    registerAppTool(
      server,
      'start_sound_scene',
      {
        title: 'Start a sound scene',
        description: `${MCP_SOUND_PRICE_LINE}. Starts a ${MCP_SOUND_SECONDS}-second sound scene for this account. The file is not ready in this reply. Poll get_sound_scene_link with the id. ${ITEM_VIEW_LINE} ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({ prompt: z.string().trim().min(1).max(3000) }),
        annotations: { readOnlyHint: false },
        _meta: ITEM_UI,
      },
      async ({ prompt }, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return serverError()
        if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
        if (await externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        return readMedia(startSoundScene(actor.publisherId, prompt), ctx)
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
  },
  {
    serverInfo: { name: 'a47', version: '0.1.0' },
  },
)

/** Review-only Mission Control users must not spend through a personal media key (ENG-925). */
async function externalSpendRefused(publisherId: string): Promise<boolean> {
  const denial = await forbidExternalUser(publisherId)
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

function textResult(text: string) {
  return { content: [{ type: 'text' as const, text }] }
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

async function mcpRoute(req: Request): Promise<Response> {
  const stepUp = await spendScopeStepUp(req)
  if (stepUp) return stepUp
  return advertiseConnectorScopes(await authHandler(req))
}

export { mcpRoute as GET, mcpRoute as POST }
