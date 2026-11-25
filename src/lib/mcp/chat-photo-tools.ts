import { randomUUID } from 'node:crypto'
import { textToolResult } from '@/lib/mcp/tool-result'
import type { AuthInfo, McpServer } from '@modelcontextprotocol/server'
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import { headers } from 'next/headers'
import { z } from 'zod'
import { LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { formatUsageDollars } from '@/lib/usage/prices'
import { MCP_IMAGE_TYPICAL_CENTS } from '@/lib/mcp/public-tools'
import {
  PHOTO_EXPIRED_ERROR,
  chatPhotoConnectOrigins,
  chatPhotoForRequest,
  fallbackLinkForToken,
  finishChatPhotoUpload,
  mintChatPhotoToken,
  prepareChatPhotoUpload,
  readRequestToken,
} from '@/lib/mcp/chat-photo'
import { mediaPreviewResourceOrigins } from '@/lib/mcp/preview-fetch'
import { CHAT_PHOTO_URI } from '@/lib/mcp/gallery/constants'
import { referenceCallAllowed } from '@/lib/mcp/gallery/limits'
import { CHAT_PHOTO_HTML } from '@/lib/mcp/gallery/upload-html'
import { originFromHeaderList } from '@/lib/net/request-origin'
import { CANNOT_SPEND, RECONNECT_FOR_WRITE } from '@/lib/mcp/start-media'
import {
  REFERENCE_RATE,
  listReferenceImages,
  referenceCardPage,
  referenceCardResult,
  referenceListText,
} from '@/lib/mcp/reference-images'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { MEDIA_READ_SCOPE, MEDIA_WRITE_SCOPE } from '@/lib/api/v1/api-key-auth'
import { chooseVideoBrand, videoBrandFields, type VideoBrandChoice } from '@/lib/mcp/brand-videos'
import { createServiceClient } from '@/lib/supabase/server'

const CHAT_PHOTO_GUIDE = 'When the person attached a photo, including the first message of a new chat, call save_chat_photo on that same turn before you answer. ChatGPT passes the file as photo instead. Pass kind video to animate, or kind image for a new picture, and pass their words as prompt. The card saves that drop and continues. When they want a picture already in this library, or you need a reference and no photo is attached, call pick_reference on that same turn. The card lets them tap one or drop a new photo, then Generate. If the card is not visible, the reply is a numbered list. Pass that number as referenceChoice. Do not search by id. Do not show an id. Do not ask the person to type a follow-up.'

export { CHAT_PHOTO_GUIDE }

const prepareInput = z.object({
  requestToken: z.string().min(20).max(4000),
  contentType: z.string().trim().min(1).max(100),
  fileSize: z.number().finite(),
})

const saveInput = z.object({
  prompt: z.string().trim().min(1).max(2000),
  kind: z.enum(['video', 'image']),
  ...videoBrandFields,
})

/** ENG-2136: kind save only keeps the photo in the library: nothing is generated or charged. */
const dropInput = z.object({
  prompt: z.string().trim().max(2000).optional(),
  kind: z.enum(['video', 'image', 'save']),
  ...videoBrandFields,
})

const SAVE_ONLY_TEXT = 'Drop the photo in the card. It is saved in this library and nothing is generated or charged. Do not ask the person to type. Do not show an id. Without the card, once they have used the link the photo is saved: do not call latest_chat_photo or start anything.'

/** ENG-2136: a host without the card starts the video (ENG-2202: or picture) itself, so the reply repeats the brand chosen here. */
function brandLine(fields: { workspaceId: string } | { library: true } | Record<string, never>, kind: string): string {
  const tool = kind === 'image' ? 'start_image' : 'start_video'
  if ('workspaceId' in fields) return ` Without the card, pass workspaceId ${fields.workspaceId} to ${tool} with the photoToken.`
  if ('library' in fields) return ` Without the card, pass library: true to ${tool} with the photoToken.`
  return ''
}

const tokenInput = z.object({
  token: z.string().min(20).max(4000),
})

const finishInput = z.object({
  token: z.string().min(20).max(4000),
})

const pageInput = z.object({
  cursor: z.string().min(1).max(4096).optional(),
})

type ToolCtx = {
  http?: {
    authInfo?: AuthInfo
    req?: Request
  }
}

function publisherFrom(authInfo: AuthInfo | undefined): { publisherId: string; canSpend: boolean; canRead: boolean } | null {
  if (!authInfo) return null
  const publisherId = authInfo.extra?.publisherId
  if (typeof publisherId !== 'string' || !z.uuid().safeParse(publisherId).success) return null
  return {
    publisherId,
    canSpend: authInfo.scopes.includes(MEDIA_WRITE_SCOPE),
    canRead: authInfo.scopes.includes(MEDIA_READ_SCOPE) || authInfo.scopes.includes(MEDIA_WRITE_SCOPE),
  }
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

async function externalSpendRefused(publisherId: string): Promise<boolean> {
  const denial = await forbidExternalUser(publisherId, 'own_account')
  return denial !== null
}

const textResult = (text: string) => textToolResult(text)

type BrandOpening = { ok: true; fields: { workspaceId: string } | { library: true } | Record<string, never> } | { ok: false; result: ReturnType<typeof errorText> | ReturnType<typeof textResult> }

/**
 * ENG-2136: a video's brand is chosen before the card opens, so the card's start files it under that
 * brand (or keeps it in the library) without asking again. ENG-2202: a picture's too, by the same rules.
 * A save only keeps the photo in the library and needs no brand.
 */
async function brandForCard(publisherId: string, kind: string, choice: VideoBrandChoice): Promise<BrandOpening> {
  if (kind !== 'video' && kind !== 'image') return { ok: true, fields: {} }
  const brand = await chooseVideoBrand(await createServiceClient(), publisherId, { workspaceId: choice.workspaceId, library: choice.library, media: kind })
  if (!brand.ok) return { ok: false, result: brand.isError ? errorText(brand.text) : textResult(brand.text) }
  return { ok: true, fields: brand.workspaceId ? { workspaceId: brand.workspaceId } : { library: true } }
}

function chatPhotoUi() {
  return {
    csp: {
      connectDomains: chatPhotoConnectOrigins(),
      resourceDomains: mediaPreviewResourceOrigins(),
    },
    prefersBorder: true,
  }
}

function requestSecret(): string | null {
  const value = process.env.SUPABASE_SERVICE_ROLE_KEY
  return value && value.length >= 16 ? value : null
}

export function registerChatPhoto(server: Pick<McpServer, 'registerTool' | 'registerResource'>): void {
  registerAppTool(
    server,
    'save_chat_photo',
    {
      title: 'Save chat photo',
      description: 'Open this on the same turn a photo is attached and the host did not pass a file. That includes a new chat whose first message is the photo. Pass kind video to animate, or kind image for a new picture, and pass their words as prompt. Pass kind save when they only want the photo kept in this library: nothing is generated or charged. For a video or picture for a brand, pass its workspaceId (or library: true for their own library); with several brands and neither, the reply asks which brand first. The card uploads that drop and starts it. Do not answer first. Do not search the library. For a picture already in the library, call pick_reference instead. Do not ask for an id. Do not show an id or a token. Do not ask the person to type a follow-up. If the card is visible, do not also paste the link. Hosts that cannot draw the card use the link in the reply, then latest_chat_photo with the same token. Free until a generation starts.',
      inputSchema: dropInput,
      annotations: { readOnlyHint: false },
      _meta: { ui: { resourceUri: CHAT_PHOTO_URI, visibility: ['model', 'app'] } },
    },
    async ({ prompt: given, kind, workspaceId, library }, ctx) => {
      const actor = publisherFrom(ctx.http?.authInfo)
      if (!actor) return errorText(LINK_SERVER_ERROR)
      if (!actor.canSpend) return errorText(RECONNECT_FOR_WRITE)
      if (await externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
      const prompt = given?.trim() ?? ''
      if (kind !== 'save' && !prompt) return errorText('Pass the person\'s words as prompt.')
      const brand = await brandForCard(actor.publisherId, kind, { workspaceId, library })
      if (!brand.ok) return brand.result
      const secret = requestSecret()
      if (!secret) return errorText(LINK_SERVER_ERROR)
      const photoId = randomUUID()
      const token = mintChatPhotoToken({ kind: 'request', publisherId: actor.publisherId, photoId }, secret)
      const origin = originFromHeaderList(await headerStore(ctx) ?? new Headers())
      const fallbackUrl = fallbackLinkForToken(token, origin)
      const lead = kind === 'save' ? SAVE_ONLY_TEXT : 'Drop the photo in the card. It continues on its own. Do not ask the person to type. Do not show an id.'
      return textToolResult(
        `${lead} If the card is not there, they can use this link once: ${fallbackUrl}${brandLine(brand.fields, kind)}`,
        { token, prompt, kind, fallbackUrl, ...brand.fields },
      )
    },
  )

  server.registerTool(
    'latest_chat_photo',
    {
      title: 'Latest chat photo',
      description: 'The photo saved for the token from save_chat_photo. Pass that same token. It never picks another library image. If the card already started the video or image, do not call this. If you do continue, pass the token as photoToken. Do not show the token or an id. Free.',
      inputSchema: tokenInput,
      annotations: { readOnlyHint: true },
    },
    async ({ token }, ctx) => {
      const actor = publisherFrom(ctx.http?.authInfo)
      if (!actor) return errorText(LINK_SERVER_ERROR)
      const photo = await chatPhotoForRequest(actor.publisherId, token)
      if (!photo.ok) return errorText(photo.message)
      return textToolResult('This drop is saved. Pass the same token as photoToken. Do not use another picture. Do not show an id.', { photoToken: token })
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
    async ({ requestToken, contentType, fileSize }, ctx) => {
      const actor = publisherFrom(ctx.http?.authInfo)
      if (!actor) return errorText(LINK_SERVER_ERROR)
      if (!actor.canSpend) return errorText(RECONNECT_FOR_WRITE)
      if (await externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
      const secret = requestSecret()
      const request = secret ? readRequestToken(requestToken, secret) : null
      if (!request || request.publisherId !== actor.publisherId) return errorText(PHOTO_EXPIRED_ERROR)
      const ready = await prepareChatPhotoUpload(actor.publisherId, {
        contentType,
        fileSize,
        photoId: request.photoId,
      })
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
      if (await externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
      const saved = await finishChatPhotoUpload(actor.publisherId, token)
      if (!saved.ok) return errorText(saved.message)
      return {
        content: [{ type: 'text' as const, text: 'Saved.' }],
        structuredContent: { id: saved.id },
      }
    },
  )

  registerAppTool(
    server,
    'pick_reference',
    {
      title: 'Pick a reference',
      description: 'When the person wants a video or image from a picture already in this library, or you need a reference and no photo is attached, call this on that turn. Pass their words as prompt and kind video or image. For a video or picture for a brand, pass its workspaceId (or library: true), as for start_video and start_image. The card shows recent pictures. They tap one or drop a new photo, then press Generate. Do not list ids. Do not start the generation yourself if the card is open. Hosts that cannot draw the card get a numbered list. Pass that number as referenceChoice. Do not show an id or a token. Free until Generate.',
      inputSchema: saveInput,
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: CHAT_PHOTO_URI, visibility: ['model', 'app'] } },
    },
    async ({ prompt, kind, workspaceId, library }, ctx) => {
      const actor = publisherFrom(ctx.http?.authInfo)
      if (!actor) return errorText(LINK_SERVER_ERROR)
      if (!actor.canRead) return errorText('This key cannot read the library.')
      if (await externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
      if (!referenceCallAllowed(actor.publisherId)) return errorText(REFERENCE_RATE)
      const brand = await brandForCard(actor.publisherId, kind, { workspaceId, library })
      if (!brand.ok) return brand.result
      const page = await listReferenceImages(actor.publisherId)
      if (!page.ok) return errorText(page.message)
      const secret = requestSecret()
      const token = secret
        ? mintChatPhotoToken({ kind: 'request', publisherId: actor.publisherId, photoId: randomUUID() }, secret)
        : undefined
      // ENG-2196: the numbered list is the only way a host without the card can pick, so it rides in reply too.
      return textToolResult(referenceListText(page.rows.map((row) => row.title), kind, page.nextCursor != null), {
        prompt,
        kind,
        mode: 'pick',
        imageCost: `About ${formatUsageDollars(MCP_IMAGE_TYPICAL_CENTS)} of usage.`,
        ...(token ? { token } : {}),
        ...brand.fields,
      })
    },
  )

  registerAppTool(
    server,
    'reference_image_page',
    {
      title: 'Reference image page',
      description: 'Recent pictures for the reference card. Only the card calls this.',
      inputSchema: pageInput,
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: CHAT_PHOTO_URI, visibility: ['app'] } },
    },
    async ({ cursor }, ctx) => {
      const actor = publisherFrom(ctx.http?.authInfo)
      if (!actor) return errorText(LINK_SERVER_ERROR)
      if (!actor.canRead) return errorText('This key cannot read the library.')
      if (await externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
      if (!referenceCallAllowed(actor.publisherId)) return errorText(REFERENCE_RATE)
      const page = await referenceCardPage(actor.publisherId, cursor)
      if (!page.ok) return errorText(page.message)
      return referenceCardResult(page)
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
