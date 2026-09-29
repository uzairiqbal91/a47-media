import type { AuthInfo } from '@modelcontextprotocol/server'
import { createMcpHandler, withMcpAuth } from 'mcp-handler'
import { z } from 'zod'
import { authenticatePersonalApiKey, MEDIA_READ_SCOPE } from '@/lib/api/v1/api-key-auth'
import {
  getGenerationLink,
  getVideoJobLink,
  LINK_NOT_FOUND,
  listLibraryLinks,
  MediaLinkUnavailable,
} from '@/lib/mcp/b2c-media-links'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const mediaTypeSchema = z.enum(['image', 'video', 'voice'])

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      'list_library_links',
      {
        title: 'List library links',
        description:
          'List this person\'s newest image, video, and voice links. One line per item: id, type, and link. Items without a link are skipped.',
        inputSchema: z.object({
          type: mediaTypeSchema.optional(),
          limit: z.number().int().min(1).max(10).optional(),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ type, limit }, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return textResult(LINK_NOT_FOUND)
        return readText(listLibraryLinks(publisherId, { type, limit }))
      },
    )

    server.registerTool(
      'get_generation_link',
      {
        title: 'Get generation link',
        description: 'Return one image, video, or voice generation link. The words "not ready" mean it has no link yet. The words "not found" mean this person has no such generation.',
        inputSchema: z.object({
          kind: mediaTypeSchema,
          id: z.uuid(),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ kind, id }, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return textResult(LINK_NOT_FOUND)
        return readText(getGenerationLink(publisherId, { kind, id }))
      },
    )

    server.registerTool(
      'get_video_job_link',
      {
        title: 'Get video job link',
        description: 'Return one video job link. The words "not ready" mean it has no link yet. The words "not found" mean this person has no such job.',
        inputSchema: z.object({
          id: z.uuid(),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ id }, ctx) => {
        const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
        if (!publisherId) return textResult(LINK_NOT_FOUND)
        return readText(getVideoJobLink(publisherId, id))
      },
    )
  },
  {
    serverInfo: { name: 'a47', version: '0.1.0' },
  },
)

function publisherIdFromAuth(authInfo: AuthInfo | undefined): string | null {
  if (!authInfo) return null
  const publisherId = authInfo.extra?.publisherId
  if (typeof publisherId !== 'string') return null
  if (!z.uuid().safeParse(publisherId).success) return null
  if (authInfo.clientId !== publisherId) return null
  return publisherId
}

function textResult(text: string) {
  return { content: [{ type: 'text' as const, text }] }
}

async function readText(read: Promise<string>) {
  try {
    return textResult(await read)
  } catch (error) {
    if (!(error instanceof MediaLinkUnavailable)) console.error('[api/mcp] media link read failed')
    return { isError: true as const, content: [{ type: 'text' as const, text: LINK_NOT_FOUND }] }
  }
}

async function verifyToken(_req: Request, bearerToken?: string): Promise<AuthInfo | undefined> {
  const key = await authenticatePersonalApiKey(bearerToken)
  if (!key) return undefined
  return {
    token: bearerToken ?? '',
    scopes: key.scopes,
    clientId: key.publisherId,
    extra: { publisherId: key.publisherId },
  }
}

const authHandler = withMcpAuth(handler, verifyToken, {
  required: true,
  requiredScopes: [MEDIA_READ_SCOPE],
})

export { authHandler as GET, authHandler as POST }
