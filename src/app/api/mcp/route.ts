import type { AuthInfo } from '@modelcontextprotocol/server'
import { createMcpHandler, withMcpAuth } from 'mcp-handler'
import { z } from 'zod'
import { authenticatePersonalApiKey, MEDIA_READ_SCOPE, MEDIA_WRITE_SCOPE } from '@/lib/api/v1/api-key-auth'
import { advertiseConnectorScopes, jwtLooksLike } from '@/lib/mcp/oauth/scopes'
import { MCP_OAUTH_PROTECTED_RESOURCE_PATH } from '@/lib/mcp/oauth/constants'
import { verifyMcpOAuthAccessToken } from '@/lib/mcp/oauth/verify'
import { requestOrigin } from '@/lib/net/request-origin'
import {
  getGenerationLink,
  getVideoJobLink,
  LINK_NOT_FOUND,
  listLibraryLinks,
  MCP_REPLY_GUIDE,
  MediaLinkUnavailable,
  type MediaLinkResult,
} from '@/lib/mcp/b2c-media-links'
import {
  CANNOT_SPEND,
  getSoundSceneLink,
  startImage,
  startSoundScene,
  startVideo,
} from '@/lib/mcp/start-media'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { MCP_IMAGE_PRICE_LINE, MCP_SOUND_PRICE_LINE, MCP_SOUND_SECONDS, MCP_VIDEO, MCP_VIDEO_PRICE_LINE } from '@/lib/mcp/public-tools'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const mediaTypeSchema = z.enum(['image', 'video', 'voice'])

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      'list_library_links',
      {
        title: 'List library links',
        description: `List this person's newest image, video, and voice files. Items without a file are skipped. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({
          type: mediaTypeSchema.optional(),
          limit: z.number().int().min(1).max(10).optional(),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ type, limit }, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return textResult(LINK_NOT_FOUND)
        return readMedia(listLibraryLinks(publisherId, { type, limit }))
      },
    )

    server.registerTool(
      'get_generation_link',
      {
        title: 'Get generation link',
        description: `Return one image, video, or voice file for this account. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({
          kind: mediaTypeSchema,
          id: z.uuid(),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ kind, id }, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return textResult(LINK_NOT_FOUND)
        return readMedia(getGenerationLink(publisherId, { kind, id }))
      },
    )

    server.registerTool(
      'get_video_job_link',
      {
        title: 'Get video job link',
        description: `Return one video job file for this account. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({
          id: z.uuid(),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ id }, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return textResult(LINK_NOT_FOUND)
        return readMedia(getVideoJobLink(publisherId, id))
      },
    )

    server.registerTool(
      'start_image',
      {
        title: 'Start an image',
        description: `${MCP_IMAGE_PRICE_LINE}. Makes one image for this account. Ask first, unless they already answered or said to just make it. Questions: what it shows; shape Square, Portrait, Landscape, or Auto; model Auto or a listed model; quality Low, Medium, High, or Auto; how many from 1 to 4. Pass auto when they choose Auto. The call waits until the file is ready. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({
          prompt: z.string().trim().min(1).max(4000),
          model: z.string().trim().min(1).max(40).optional(),
          shape: z.string().trim().min(1).max(20).optional(),
          quality: z.string().trim().min(1).max(20).optional(),
          count: z.number().int().min(1).max(4).optional(),
        }),
        annotations: { readOnlyHint: false },
      },
      async ({ prompt, model, shape, quality, count }, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return textResult(LINK_NOT_FOUND)
        if (!actor.canSpend || await externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        return readMedia(startImage(actor.publisherId, { prompt, model, shape, quality, count }))
      },
    )

    server.registerTool(
      'start_video',
      {
        title: 'Start a video',
        description: `${MCP_VIDEO_PRICE_LINE}. Starts a ${MCP_VIDEO.seconds}-second video for this account. The file is not ready in this reply. Poll get_video_job_link with the id. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({ prompt: z.string().trim().min(1).max(2500) }),
        annotations: { readOnlyHint: false },
      },
      async ({ prompt }, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return textResult(LINK_NOT_FOUND)
        if (!actor.canSpend || await externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        return readText(startVideo(actor.publisherId, prompt))
      },
    )

    server.registerTool(
      'start_sound_scene',
      {
        title: 'Start a sound scene',
        description: `${MCP_SOUND_PRICE_LINE}. Starts a ${MCP_SOUND_SECONDS}-second sound scene for this account. The file is not ready in this reply. Poll get_sound_scene_link with the id. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({ prompt: z.string().trim().min(1).max(3000) }),
        annotations: { readOnlyHint: false },
      },
      async ({ prompt }, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return textResult(LINK_NOT_FOUND)
        if (!actor.canSpend || await externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
        return readText(startSoundScene(actor.publisherId, prompt))
      },
    )

    server.registerTool(
      'get_sound_scene_link',
      {
        title: 'Get sound scene link',
        description: `Return one sound scene file for this account. ${MCP_REPLY_GUIDE}`,
        inputSchema: z.object({ id: z.uuid() }),
        annotations: { readOnlyHint: true },
      },
      async ({ id }, ctx) => {
        const actor = actorFromAuth(ctx.http?.authInfo)
        if (!actor) return textResult(LINK_NOT_FOUND)
        return readText(getSoundSceneLink(actor.publisherId, id))
      },
    )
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

/** Text + optional MCP image block. Never set structuredContent (Claude Code drops/dumps content). */
function mediaResult(result: MediaLinkResult) {
  if (!result.image) return textResult(result.text)
  return {
    content: [
      { type: 'text' as const, text: result.text },
      { type: 'image' as const, data: result.image.data, mimeType: result.image.mimeType },
    ],
  }
}

async function readText(read: Promise<string>) {
  try {
    return textResult(await read)
  } catch (error) {
    if (!(error instanceof MediaLinkUnavailable)) console.error('[api/mcp] media link read failed')
    return { isError: true as const, content: [{ type: 'text' as const, text: LINK_NOT_FOUND }] }
  }
}

async function readMedia(read: Promise<MediaLinkResult>) {
  try {
    return mediaResult(await read)
  } catch (error) {
    if (!(error instanceof MediaLinkUnavailable)) console.error('[api/mcp] media link read failed')
    return { isError: true as const, content: [{ type: 'text' as const, text: LINK_NOT_FOUND }] }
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

async function mcpRoute(req: Request): Promise<Response> {
  return advertiseConnectorScopes(await authHandler(req))
}

export { mcpRoute as GET, mcpRoute as POST }
