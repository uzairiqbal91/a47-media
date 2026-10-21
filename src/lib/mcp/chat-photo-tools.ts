import type { AuthInfo, McpServer } from '@modelcontextprotocol/server'
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import { headers } from 'next/headers'
import { z } from 'zod'
import { LINK_SERVER_ERROR, MCP_REPLY_GUIDE } from '@/lib/mcp/b2c-media-links'
import {
  fallbackLinkForPublisher,
  finishChatPhotoUpload,
  latestChatPhoto,
  prepareChatPhotoUpload,
  chatPhotoConnectOrigins,
} from '@/lib/mcp/chat-photo'
import { CHAT_PHOTO_URI } from '@/lib/mcp/gallery/constants'
import { CHAT_PHOTO_HTML } from '@/lib/mcp/gallery/upload-html'
import { originFromHeaderList } from '@/lib/net/request-origin'
import { RECONNECT_FOR_WRITE } from '@/lib/mcp/start-media'
import { MEDIA_WRITE_SCOPE } from '@/lib/api/v1/api-key-auth'

const CHAT_PHOTO_GUIDE = 'When the person attached a photo, ChatGPT passes it as photo. On any other host, call save_chat_photo, then latest_chat_photo, and continue. Do not ask for an id. Do not show the photo id.'

export { CHAT_PHOTO_GUIDE }

const prepareInput = z.object({
  contentType: z.string().trim().min(1).max(100),
  fileSize: z.number().finite(),
})

const finishInput = z.object({
  token: z.string().min(20).max(4000),
})

type ToolCtx = {
  http?: {
    authInfo?: AuthInfo
    req?: Request
  }
}

function publisherFrom(authInfo: AuthInfo | undefined): { publisherId: string; canSpend: boolean } | null {
  if (!authInfo) return null
  const publisherId = authInfo.extra?.publisherId
  if (typeof publisherId !== 'string' || !z.uuid().safeParse(publisherId).success) return null
  return { publisherId, canSpend: authInfo.scopes.includes(MEDIA_WRITE_SCOPE) }
}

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

function errorText(text: string) {
  return { isError: true as const, content: [{ type: 'text' as const, text }] }
}

function chatPhotoUi() {
  return {
    csp: {
      connectDomains: chatPhotoConnectOrigins(),
      resourceDomains: [] as string[],
    },
    prefersBorder: true,
  }
}

export function registerChatPhoto(server: Pick<McpServer, 'registerTool' | 'registerResource'>): void {
  registerAppTool(
    server,
    'save_chat_photo',
    {
      title: 'Save chat photo',
      description: `Open this when the person attached a photo and the host did not pass a file. The card saves it. Then call latest_chat_photo and continue the original request. Do not ask for an id. Do not show the photo id. If the card is visible, do not also paste the link. Hosts that cannot draw the card use the link in the reply. Free until a generation starts. ${MCP_REPLY_GUIDE}`,
      inputSchema: z.object({}),
      annotations: { readOnlyHint: false },
      _meta: { ui: { resourceUri: CHAT_PHOTO_URI, visibility: ['model', 'app'] } },
    },
    async (_input, ctx) => {
      const actor = publisherFrom(ctx.http?.authInfo)
      if (!actor) return errorText(LINK_SERVER_ERROR)
      if (!actor.canSpend) return errorText(RECONNECT_FOR_WRITE)
      const origin = originFromHeaderList(await headerStore(ctx) ?? new Headers())
      const link = await fallbackLinkForPublisher(actor.publisherId, origin)
      if (!('url' in link)) return errorText(link.message)
      return {
        content: [{
          type: 'text' as const,
          text: `Drop the photo in the card. If the card is not there, open this link and drop it once: ${link.url} Then continue the original request. Do not ask for an id. Do not show the photo id.`,
        }],
        structuredContent: { fallbackUrl: link.url },
      }
    },
  )

  registerAppTool(
    server,
    'latest_chat_photo',
    {
      title: 'Latest chat photo',
      description: `The photo just saved from this chat. Use its id as a start_video first frame or a start_image reference, then continue. Do not show the id. Do not ask the person to paste it. Free. ${MCP_REPLY_GUIDE}`,
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: CHAT_PHOTO_URI, visibility: ['model', 'app'] } },
    },
    async (_input, ctx) => {
      const actor = publisherFrom(ctx.http?.authInfo)
      if (!actor) return errorText(LINK_SERVER_ERROR)
      const photo = await latestChatPhoto(actor.publisherId)
      if (!photo) return errorText('No photo is waiting. Call save_chat_photo.')
      return {
        content: [{ type: 'text' as const, text: 'A photo is ready. Continue the original request. Do not show the id.' }],
        structuredContent: { id: photo.id },
      }
    },
  )

  registerAppTool(
    server,
    'prepare_chat_photo_upload',
    {
      title: 'Prepare chat photo upload',
      description: 'Signed upload for the chat photo card. Only the card calls this.',
      inputSchema: prepareInput,
      annotations: { readOnlyHint: false },
      _meta: { ui: { resourceUri: CHAT_PHOTO_URI, visibility: ['app'] } },
    },
    async ({ contentType, fileSize }, ctx) => {
      const actor = publisherFrom(ctx.http?.authInfo)
      if (!actor) return errorText(LINK_SERVER_ERROR)
      if (!actor.canSpend) return errorText(RECONNECT_FOR_WRITE)
      const ready = await prepareChatPhotoUpload(actor.publisherId, { contentType, fileSize })
      if (!ready.ok) return errorText(ready.message)
      return {
        content: [{ type: 'text' as const, text: 'Upload ready.' }],
        structuredContent: { signedUrl: ready.signedUrl, token: ready.token, contentType: ready.contentType },
      }
    },
  )

  registerAppTool(
    server,
    'finish_chat_photo_upload',
    {
      title: 'Finish chat photo upload',
      description: 'Saves the chat photo after the card uploads it. Only the card calls this.',
      inputSchema: finishInput,
      annotations: { readOnlyHint: false },
      _meta: { ui: { resourceUri: CHAT_PHOTO_URI, visibility: ['app'] } },
    },
    async ({ token }, ctx) => {
      const actor = publisherFrom(ctx.http?.authInfo)
      if (!actor) return errorText(LINK_SERVER_ERROR)
      if (!actor.canSpend) return errorText(RECONNECT_FOR_WRITE)
      const saved = await finishChatPhotoUpload(actor.publisherId, token)
      if (!saved.ok) return errorText(saved.message)
      return {
        content: [{ type: 'text' as const, text: 'Saved.' }],
        structuredContent: { id: saved.id },
      }
    },
  )

  registerAppResource(
    server,
    'A47 chat photo',
    CHAT_PHOTO_URI,
    { description: 'Drop one chat photo into this library.', _meta: { ui: chatPhotoUi() } },
    async () => ({
      contents: [{
        uri: CHAT_PHOTO_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: CHAT_PHOTO_HTML,
        _meta: { ui: chatPhotoUi() },
      }],
    }),
  )
}
