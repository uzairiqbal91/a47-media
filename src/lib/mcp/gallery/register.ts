import type { AuthInfo, McpServer } from '@modelcontextprotocol/server'
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import { headers } from 'next/headers'
import { z } from 'zod'
import {
  generationResultMeta,
  LINK_NOT_FOUND,
  LINK_SERVER_ERROR,
  MCP_REPLY_GUIDE,
  MediaLinkUnavailable,
  type GenerationViewItem,
} from '@/lib/mcp/b2c-media-links'
import {
  GALLERY_BAD_CURSOR,
  GALLERY_RATE_LIMITED,
  GALLERY_REFUSED,
  MEDIA_GALLERY_URI,
  MEDIA_ITEM_URI,
  STATUS_RATE_LIMITED,
} from '@/lib/mcp/gallery/constants'
import { loadGenerationViewItem } from '@/lib/mcp/gallery/item'
import { galleryCallAllowed, statusCallAllowed } from '@/lib/mcp/gallery/limits'
import {
  galleryToolResult,
  loadGalleryPage,
  refreshGalleryUrls,
  type GalleryFailure,
  type GallerySuccess,
} from '@/lib/mcp/gallery/page'
import { MEDIA_ITEM_HTML } from '@/lib/mcp/gallery/item-view-html'
import { mediaPreviewResourceOrigins } from '@/lib/mcp/preview-fetch'
import { MEDIA_GALLERY_HTML } from '@/lib/mcp/gallery/view-html'
import { createServiceClient } from '@/lib/supabase/server'

const mediaTypeSchema = z.enum(['image', 'video', 'voice'])

const galleryInput = z.object({
  type: mediaTypeSchema.optional(),
  limit: z.number().int().min(1).max(12).optional(),
  cursor: z.string().min(1).max(4096).optional(),
})

const galleryOutput = z.object({
  items: z.array(z.object({
    id: z.string(),
    type: mediaTypeSchema,
    title: z.string(),
    status: z.string(),
    createdAt: z.string(),
  })),
  nextCursor: z.string().nullable(),
})

const refreshInput = z.object({
  items: z.array(z.object({
    id: z.uuid(),
    type: mediaTypeSchema,
  })).min(1).max(12),
})

const statusInput = z.object({
  id: z.uuid(),
  type: mediaTypeSchema,
})

function galleryUi() {
  return {
    csp: {
      connectDomains: [] as string[],
      resourceDomains: mediaPreviewResourceOrigins(),
    },
    prefersBorder: true,
  }
}

/**
 * Client capabilities from `initialize` live on that request's server only.
 * mcp-handler is stateless, so a later `tools/list` cannot see them.
 * The gallery is always registered, and every result still includes text.
 */
const SHOW_DESCRIPTION = [
  "Show this person's library as a gallery of images, video, and voice.",
  'Filter name is type (image, video, or voice), the same name as list_library_links. Limit is 1 to 12. The library list uses that type filter and returns up to 10. Optional cursor for the next page. Free.',
  'claude.ai, Claude Desktop, ChatGPT, and Cursor render the gallery in the chat.',
  'Codex and Claude Code have no gallery. Read structuredContent for ids, titles, and status, then call get_generation_link for one file.',
  MCP_REPLY_GUIDE,
].join(' ')

type ToolCtx = {
  http?: {
    authInfo?: AuthInfo
    req?: Request
  }
}

function publisherIdFromAuth(authInfo: AuthInfo | undefined): string | null {
  const publisherId = authInfo?.extra?.publisherId
  if (typeof publisherId !== 'string') return null
  if (!z.uuid().safeParse(publisherId).success) return null
  return publisherId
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

function itemStatusText(item: GenerationViewItem): string {
  switch (item.status) {
    case 'failed':
      return 'Failed'
    case 'cancelled':
      return 'Cancelled'
    case 'completed':
    case 'ready':
      return 'Ready'
    default:
      return 'Processing'
  }
}

function failureResult(failure: GalleryFailure) {
  switch (failure.kind) {
    case 'refused':
      return errorText(GALLERY_REFUSED)
    case 'bad_cursor':
      return errorText(GALLERY_BAD_CURSOR)
    case 'not_found':
      return errorText(LINK_NOT_FOUND)
    default: {
      const neverKind: never = failure.kind
      return neverKind
    }
  }
}

async function runPage(
  publisherId: string,
  input: { type?: 'image' | 'video' | 'voice'; limit?: number; cursor?: string },
  ctx: ToolCtx,
  bucket: 'page' | 'refresh',
): Promise<GallerySuccess | GalleryFailure | 'rate'> {
  if (!galleryCallAllowed(publisherId, bucket)) return 'rate'
  return loadGalleryPage(publisherId, input, await headerStore(ctx))
}

export function registerMediaGallery(server: Pick<McpServer, 'registerTool' | 'registerResource'>): void {
  registerAppTool(
    server,
    'show_media_gallery',
    {
      title: 'Show media gallery',
      description: SHOW_DESCRIPTION,
      inputSchema: galleryInput,
      outputSchema: galleryOutput,
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: MEDIA_GALLERY_URI, visibility: ['model', 'app'] } },
    },
    async (input, ctx) => {
      const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
      if (!publisherId) return errorText(LINK_SERVER_ERROR)
      try {
        const page = await runPage(publisherId, input, ctx, 'page')
        if (page === 'rate') return errorText(GALLERY_RATE_LIMITED)
        if (page.kind !== 'ok') return failureResult(page)
        return galleryToolResult(page)
      } catch (error) {
        if (!(error instanceof MediaLinkUnavailable)) console.error('[api/mcp] media gallery failed')
        return errorText(LINK_SERVER_ERROR)
      }
    },
  )

  registerAppTool(
    server,
    'gallery_page',
    {
      title: 'Gallery page',
      description: 'Load another page of the media gallery. Only the gallery view calls this.',
      inputSchema: galleryInput,
      outputSchema: galleryOutput,
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: MEDIA_GALLERY_URI, visibility: ['app'] } },
    },
    async (input, ctx) => {
      const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
      if (!publisherId) return errorText(LINK_SERVER_ERROR)
      try {
        const page = await runPage(publisherId, input, ctx, 'page')
        if (page === 'rate') return errorText(GALLERY_RATE_LIMITED)
        if (page.kind !== 'ok') return failureResult(page)
        return galleryToolResult(page)
      } catch (error) {
        if (!(error instanceof MediaLinkUnavailable)) console.error('[api/mcp] gallery page failed')
        return errorText(LINK_SERVER_ERROR)
      }
    },
  )

  registerAppTool(
    server,
    'gallery_refresh_urls',
    {
      title: 'Refresh gallery URLs',
      description: 'Refresh signed media URLs for items this account owns. Only the gallery view calls this.',
      inputSchema: refreshInput,
      outputSchema: galleryOutput,
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: MEDIA_GALLERY_URI, visibility: ['app'] } },
    },
    async ({ items }, ctx) => {
      const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
      if (!publisherId) return errorText(LINK_SERVER_ERROR)
      if (!galleryCallAllowed(publisherId, 'refresh')) return errorText(GALLERY_RATE_LIMITED)
      try {
        const page = await refreshGalleryUrls(publisherId, items, await headerStore(ctx))
        if (page.kind !== 'ok') return failureResult(page)
        return galleryToolResult(page)
      } catch (error) {
        if (!(error instanceof MediaLinkUnavailable)) console.error('[api/mcp] gallery refresh failed')
        return errorText(LINK_SERVER_ERROR)
      }
    },
  )

  registerAppTool(
    server,
    'generation_status',
    {
      title: 'Generation status',
      description: 'Status of one image, video, or sound scene this account owns. Only a card calls this.',
      inputSchema: statusInput,
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: MEDIA_ITEM_URI, visibility: ['app'] } },
    },
    async ({ id, type }, ctx) => {
      const publisherId = publisherIdFromAuth(ctx.http?.authInfo)
      if (!publisherId) return errorText(LINK_SERVER_ERROR)
      if (!statusCallAllowed(publisherId)) return errorText(STATUS_RATE_LIMITED)
      try {
        const supabase = await createServiceClient()
        const item = await loadGenerationViewItem(supabase, publisherId, { id, type })
        if (!item) return errorText(LINK_NOT_FOUND)
        return {
          content: [{ type: 'text' as const, text: itemStatusText(item) }],
          _meta: generationResultMeta(item, await headerStore(ctx)),
        }
      } catch (error) {
        if (!(error instanceof MediaLinkUnavailable)) console.error('[api/mcp] generation status failed')
        return errorText(LINK_SERVER_ERROR)
      }
    },
  )

  registerAppResource(
    server,
    'A47 media gallery',
    MEDIA_GALLERY_URI,
    { description: 'Library gallery for images, video, and voice.', _meta: { ui: galleryUi() } },
    async () => ({
      contents: [{
        uri: MEDIA_GALLERY_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: MEDIA_GALLERY_HTML,
        _meta: { ui: galleryUi() },
      }],
    }),
  )

  registerAppResource(
    server,
    'A47 media item',
    MEDIA_ITEM_URI,
    { description: 'One image, video, or sound scene while it runs and after it is ready.', _meta: { ui: galleryUi() } },
    async () => ({
      contents: [{
        uri: MEDIA_ITEM_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: MEDIA_ITEM_HTML,
        _meta: { ui: galleryUi() },
      }],
    }),
  )
}
