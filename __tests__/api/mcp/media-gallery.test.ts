/**
 * @vitest-environment node
 */
import { createServer } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { POST } from '@/app/api/mcp/route'
import { __resetRateLimitForTests } from '@/lib/api/rate-limit'
import { LINK_NONE, LINK_NOT_FOUND, formatReadyFilesText } from '@/lib/mcp/b2c-media-links'
import {
  GALLERY_BAD_CURSOR,
  GALLERY_RATE_LIMITED,
  GALLERY_REFUSED,
  CHAT_PHOTO_URI,
  MEDIA_GALLERY_URI,
  MEDIA_ITEM_URI,
  STATUS_RATE_LIMITED,
} from '@/lib/mcp/gallery/constants'
import { fitGalleryResult, loadGalleryPage, type GallerySuccess } from '@/lib/mcp/gallery/page'
import { CHAT_PHOTO_HTML } from '@/lib/mcp/gallery/upload-html'
import { MEDIA_ITEM_HTML } from '@/lib/mcp/gallery/item-view-html'
import { MEDIA_GALLERY_HTML } from '@/lib/mcp/gallery/view-html'
import { isAllowedMediaPreviewHost, mediaPreviewResourceOrigins } from '@/lib/mcp/preview-fetch'
import { createServiceClient } from '@/lib/supabase/server'
import { PUBLISHER_ID, WORKSPACE_ID, makeChain, type Resolved } from '../v1/test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

const RAW_KEY = 'gallery-key-gallery-key-gallery'
const IMAGE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const IMAGE_2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const VIDEO_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const VOICE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const FOREIGN_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const IMAGE_URL = 'https://proj.supabase.co/storage/v1/object/sign/ai-images/one.png?token=t'
const POSTER_URL = 'https://proj.supabase.co/storage/v1/object/sign/ai-images/poster.png?token=t'
const VIDEO_URL = 'https://proj.supabase.co/storage/v1/object/sign/ai-videos/clip.mp4?token=t'
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

const LEGACY_TOOLS = [
  'get_generation_link',
  'get_sound_scene_link',
  'get_video_job_link',
  'list_library_links',
  'start_image',
  'start_sound_scene',
  'start_speech',
  'start_video',
]

function signedStorage(createSignedUrls = vi.fn(async (paths: string[]) => ({
  data: paths.map((path) => ({
    path,
    signedUrl: `https://proj.supabase.co/storage/v1/object/sign/ai-voice/${path}?token=t`,
    error: null,
  })),
  error: null,
}))) {
  return {
    createSignedUrls,
    storage: {
      from: vi.fn(() => ({ createSignedUrls })),
    },
  }
}

function installClient(
  tables: Record<string, ReturnType<typeof makeChain>>,
  options?: {
    createSignedUrls?: ReturnType<typeof vi.fn>
    rpc?: (name: string) => Promise<{ data: unknown; error: unknown }>
    auth?: { admin: { getUserById: (id: string) => Promise<unknown> } }
  },
) {
  const signed = signedStorage(options?.createSignedUrls as ReturnType<typeof vi.fn> | undefined)
  const rpc = vi.fn(async (name: string) => {
    if (options?.rpc) return options.rpc(name)
    return { data: null, error: null }
  })
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: (name: string) => {
      const chain = tables[name]
      if (!chain) throw new Error(`unexpected table ${name}`)
      return chain
    },
    rpc,
    storage: signed.storage,
    ...(options?.auth ? { auth: options.auth } : {}),
  }) as never)
  return { createSignedUrls: signed.createSignedUrls }
}

function keyRow() {
  return makeChain({
    data: {
      publisher_id: PUBLISHER_ID,
      scopes: ['media:read'],
      revoked_at: null,
    },
    error: null,
  })
}

function imageRow(id: string, createdAt: string, url: string | null = IMAGE_URL) {
  return {
    id,
    publisher_id: PUBLISHER_ID,
    prompt: 'A bright skyline',
    created_at: createdAt,
    status: 'completed',
    image_url: url,
    storage_path: null,
    model: 'gpt-image-2',
    source: null,
    deleted_at: null,
  }
}

function libraryTables(images: unknown[] = [imageRow(IMAGE_ID, '2026-08-02T00:00:00Z')]) {
  return {
    api_keys: keyRow(),
    ai_image_generations: makeChain({ data: images, error: null } as Resolved),
    ai_video_generations: makeChain({ data: [], error: null }),
    ai_voice_generations: makeChain({ data: [], error: null }),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  __resetRateLimitForTests()
  process.env.STUDIO_SIGNED_PLAYBACK = '0'
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.STUDIO_SIGNED_PLAYBACK
})

async function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(new Request('http://127.0.0.1:3000/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${RAW_KEY}`,
      host: '127.0.0.1:3000',
      ...headers,
    },
    body: JSON.stringify(body),
  }))
}

function rpc(method: string, params: unknown, id = 1) {
  return { jsonrpc: '2.0', id, method, params }
}

async function payload(res: Response) {
  const raw = await res.text()
  const dataLines = raw
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .filter((line) => line && line !== '[DONE]')
  const jsonLine = dataLines.at(-1) ?? raw
  return JSON.parse(jsonLine) as {
    result?: {
      content?: { type?: string; text?: string }[]
      isError?: boolean
      structuredContent?: { items?: Record<string, unknown>[]; nextCursor?: string | null }
      _meta?: {
        ui?: { resourceUri?: string; visibility?: string[]; csp?: { resourceDomains?: string[]; connectDomains?: string[] }; prefersBorder?: boolean }
        'a47/media'?: { items?: Record<string, unknown>[] }
        'a47/item'?: { id?: string; type?: string; status?: string; src?: string; poster?: string }
      }
      tools?: Record<string, unknown>[]
      resources?: Record<string, unknown>[]
      contents?: Record<string, unknown>[]
      protocolVersion?: string
      serverInfo?: { name?: string }
    }
    error?: { message?: string }
  }
}

function toolCall(name: string, args: Record<string, unknown>) {
  return rpc('tools/call', { name, arguments: args })
}

describe('gallery view and CSP', () => {
  it('bundles one HTML file with no outside scripts', () => {
    expect(MEDIA_GALLERY_HTML.length).toBeLessThan(1_000_000)
    expect(MEDIA_GALLERY_HTML).not.toMatch(/<script[^>]+src=/)
    expect(MEDIA_GALLERY_HTML).toContain('gallery_page')
    expect(MEDIA_GALLERY_HTML).toContain('gallery_refresh_urls')
    expect(MEDIA_GALLERY_HTML).not.toContain('a47_live_')
    expect(MEDIA_GALLERY_HTML).not.toContain('SUPABASE_SERVICE')
    expect(MEDIA_GALLERY_HTML).not.toContain('service_role')
  })

  it('bundles the single-item view with no outside scripts', () => {
    expect(MEDIA_ITEM_HTML.length).toBeLessThan(1_000_000)
    expect(MEDIA_ITEM_HTML).not.toMatch(/<script[^>]+src=/)
    expect(MEDIA_ITEM_HTML).toContain('generation_status')
    expect(MEDIA_ITEM_HTML).toContain('Processing')
    expect(MEDIA_ITEM_HTML).toContain('File link expired')
    expect(MEDIA_ITEM_HTML).toContain('Cancel')
    expect(MEDIA_ITEM_HTML).toContain('This is taking too long. Cancel it?')
    expect(CHAT_PHOTO_HTML).toContain('Cancel')
    expect(CHAT_PHOTO_HTML).toContain('This is taking too long. Cancel it?')
    expect(MEDIA_ITEM_HTML).not.toContain('a47_live_')
    expect(MEDIA_ITEM_HTML).not.toContain('SUPABASE_SERVICE')
    expect(MEDIA_ITEM_HTML).not.toContain('service_role')
  })

  it('declares only Supabase and TOS resource origins', () => {
    const origins = mediaPreviewResourceOrigins()
    expect(origins).toContain('https://*.supabase.co')
    expect(origins).toContain('https://*.supabase.in')
    expect(origins.some((origin) => origin.includes('bytepluses.com'))).toBe(true)
    expect(origins.join(' ')).not.toContain('example.com')
    for (const origin of origins) {
      expect(origin.startsWith('http://') || origin.startsWith('https://')).toBe(true)
      const host = new URL(origin.replace('*.', 'files.')).hostname
      expect(isAllowedMediaPreviewHost(host)).toBe(true)
    }
  })
})

describe('gallery page data', () => {
  it('returns an empty library as text with no URLs in structured content', async () => {
    installClient(libraryTables([]))
    const page = await loadGalleryPage(PUBLISHER_ID, {}, new Headers({ host: 'localhost:3000' }))
    expect(page.kind).toBe('ok')
    if (page.kind !== 'ok') return
    expect(page.text).toBe(LINK_NONE)
    expect(page.structuredContent).toEqual({ items: [], nextCursor: null })
    expect(page.media.items).toEqual([])
    expect(JSON.stringify(page.structuredContent)).not.toContain('http')
  })

  it('counts processing rows instead of saying there are no ready files', async () => {
    installClient(libraryTables([{
      ...imageRow(IMAGE_ID, '2026-08-02T00:00:00Z', null),
      status: 'processing',
    }]))
    const page = await loadGalleryPage(PUBLISHER_ID, {}, new Headers({ host: 'localhost:3000' }))
    expect(page.kind).toBe('ok')
    if (page.kind !== 'ok') return
    expect(page.text).toBe('1 file is still processing.')
    expect(page.structuredContent.items).toHaveLength(1)
  })

  it('pages ready files and keeps the list_library_links text', async () => {
    installClient(libraryTables([
      imageRow(IMAGE_ID, '2026-08-02T00:00:00Z'),
      imageRow(IMAGE_2, '2026-08-01T00:00:00Z'),
    ]))
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    })))
    const first = await loadGalleryPage(
      PUBLISHER_ID,
      { type: 'image', limit: 1 },
      new Headers({ host: 'localhost:3000', 'x-forwarded-proto': 'http' }),
    )
    expect(first.kind).toBe('ok')
    if (first.kind !== 'ok') return
    expect(first.text).toBe(formatReadyFilesText([{ type: 'image', id: IMAGE_ID, url: IMAGE_URL }]))
    expect(first.structuredContent.items).toEqual([
      expect.objectContaining({ id: IMAGE_ID, type: 'image', title: 'A bright skyline', status: 'completed' }),
    ])
    expect(first.structuredContent.nextCursor).toEqual(expect.any(String))
    expect(JSON.stringify(first.structuredContent)).not.toContain('http')
    const media = first.media.items[0]
    expect(media?.src).toBe(IMAGE_URL)
    expect(media?.thumbnail?.mimeType).toBe('image/webp')
    expect(media?.thumbnail?.data.length).toBeGreaterThan(10)
    expect(media?.openUrl).toBe(`http://localhost:3000/dashboard/library?item=${IMAGE_ID}`)
    expect(media?.expiresAt).toEqual(expect.any(String))

    const second = await loadGalleryPage(
      PUBLISHER_ID,
      { type: 'image', limit: 1, cursor: first.structuredContent.nextCursor ?? undefined },
      null,
    )
    expect(second.kind).toBe('ok')
  })

  it('makes a square thumbnail for an image larger than the old 2 MB cap', async () => {
    installClient(libraryTables())
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG, {
      status: 200,
      headers: { 'content-type': 'image/png', 'content-length': '3000000' },
    })))
    const page = await loadGalleryPage(PUBLISHER_ID, { type: 'image', limit: 1 }, null)
    expect(page.kind).toBe('ok')
    if (page.kind !== 'ok') return
    const data = page.media.items[0]?.thumbnail?.data
    expect(data).toEqual(expect.any(String))
    const meta = await sharp(Buffer.from(data ?? '', 'base64')).metadata()
    expect(meta.width).toBe(384)
    expect(meta.height).toBe(384)
  })

  it('shows processing and failed items without a player source', async () => {
    const processing = { ...imageRow(IMAGE_ID, '2026-08-03T00:00:00Z'), status: 'processing' }
    const failed = { ...imageRow(IMAGE_2, '2026-08-02T00:00:00Z'), status: 'failed', image_url: null }
    installClient(libraryTables([processing, failed]))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const page = await loadGalleryPage(PUBLISHER_ID, { type: 'image' }, null)
    expect(page.kind).toBe('ok')
    if (page.kind !== 'ok') return
    expect(page.structuredContent.items.map((item) => item.status)).toEqual(['processing', 'failed'])
    expect(page.media.items.every((item) => item.src === undefined && item.thumbnail === undefined)).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('drops an oversize thumbnail and still returns the file', async () => {
    installClient(libraryTables())
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    })))
    const page = await loadGalleryPage(PUBLISHER_ID, { type: 'image', limit: 1 }, null, { thumbnailBudget: 1 })
    expect(page.kind).toBe('ok')
    if (page.kind !== 'ok') return
    expect(page.media.items[0]?.thumbnail).toBeUndefined()
    expect(page.media.items[0]?.src).toBe(IMAGE_URL)
    expect(page.text).toContain(IMAGE_ID)
  })

  it('rejects a bad cursor before reading the library', async () => {
    const images = makeChain({ data: [imageRow(IMAGE_ID, '2026-08-02T00:00:00Z')], error: null } as Resolved)
    installClient({ ...libraryTables(), ai_image_generations: images })
    const page = await loadGalleryPage(PUBLISHER_ID, { cursor: 'not-a-cursor' }, null)
    expect(page).toEqual({ kind: 'bad_cursor' })
    expect(images.limit).not.toHaveBeenCalled()
  })

  it('fits the tool result under 1 MB by dropping thumbnails', () => {
    const huge = 'a'.repeat(1_100_000)
    const page: GallerySuccess = {
      kind: 'ok',
      text: 'Ready files: 1',
      structuredContent: {
        items: [{ id: IMAGE_ID, type: 'image', title: 'Skyline', status: 'completed', createdAt: '2026-08-02T00:00:00Z' }],
        nextCursor: null,
      },
      media: { items: [{ id: IMAGE_ID, type: 'image', thumbnail: { mimeType: 'image/webp', data: huge }, src: IMAGE_URL }] },
    }
    const fitted = fitGalleryResult(page)
    expect(JSON.stringify(fitted).length).toBeLessThan(1_000_000)
    expect(fitted.media.items[0]?.thumbnail).toBeUndefined()
    expect(fitted.media.items[0]?.src).toBe(IMAGE_URL)
  })
})

describe('POST /api/mcp gallery', () => {
  it('links generation tools to the item view and leaves the library list plain', async () => {
    installClient({ api_keys: keyRow() })
    const body = await payload(await post(rpc('tools/list', {})))
    const tools = body.result?.tools ?? []
    const legacy = LEGACY_TOOLS.map((name) => tools.find((tool) => tool.name === name))
    expect(legacy.every(Boolean)).toBe(true)
    const list = tools.find((tool) => tool.name === 'list_library_links')
    expect(list?._meta).toBeUndefined()
    for (const name of LEGACY_TOOLS) {
      if (name === 'list_library_links') continue
      const tool = tools.find((item) => item.name === name)
      const meta = tool?._meta as { ui?: { resourceUri?: string; visibility?: string[] }; 'ui/resourceUri'?: string } | undefined
      expect(meta?.ui?.resourceUri).toBe(MEDIA_ITEM_URI)
      expect(meta?.ui?.visibility).toEqual(['model', 'app'])
      expect(meta?.['ui/resourceUri']).toBe(MEDIA_ITEM_URI)
    }
    expect(legacy.map((tool) => ({
      name: tool?.name,
      title: tool?.title,
      description: tool?.description,
      annotations: tool?.annotations,
      inputSchema: tool?.inputSchema,
    }))).toMatchSnapshot()
  })

  it('lists the gallery tool and hides app-only tools from the model', async () => {
    installClient({ api_keys: keyRow() })
    const body = await payload(await post(rpc('tools/list', {})))
    const tools = body.result?.tools ?? []
    const show = tools.find((tool) => tool.name === 'show_media_gallery')
    const page = tools.find((tool) => tool.name === 'gallery_page')
    const refresh = tools.find((tool) => tool.name === 'gallery_refresh_urls')
    const showMeta = show?._meta as { ui?: { resourceUri?: string; visibility?: string[] } } | undefined
    expect(showMeta?.ui?.resourceUri).toBe(MEDIA_GALLERY_URI)
    expect(showMeta?.ui?.visibility).toEqual(['model', 'app'])
    expect((page?._meta as { ui?: { visibility?: string[] } }).ui?.visibility).toEqual(['app'])
    expect((refresh?._meta as { ui?: { visibility?: string[] } }).ui?.visibility).toEqual(['app'])
    const status = tools.find((tool) => tool.name === 'generation_status')
    const statusMeta = status?._meta as { ui?: { resourceUri?: string; visibility?: string[] } } | undefined
    expect(statusMeta?.ui?.resourceUri).toBe(MEDIA_ITEM_URI)
    expect(statusMeta?.ui?.visibility).toEqual(['app'])
  })

  it('serves the ui resource with the app mime type and CSP', async () => {
    installClient({ api_keys: keyRow() })
    const listed = await payload(await post(rpc('resources/list', {})))
    const resources = listed.result?.resources ?? []
    const resource = resources.find((item) => item.uri === MEDIA_GALLERY_URI)
    expect(resource?.mimeType).toBe('text/html;profile=mcp-app')
    const read = await payload(await post(rpc('resources/read', { uri: MEDIA_GALLERY_URI })))
    const content = read.result?.contents?.[0]
    expect(content?.mimeType).toBe('text/html;profile=mcp-app')
    expect(content?.text).toContain('gallery_page')
    expect(content?.text).toContain('availableDisplayModes')
    const ui = (content?._meta as {
      ui?: { csp?: { resourceDomains?: string[]; connectDomains?: string[] }; prefersBorder?: boolean }
    })?.ui
    const csp = ui?.csp
    expect(csp?.resourceDomains).toEqual(mediaPreviewResourceOrigins())
    expect(csp?.connectDomains).toEqual([])
    expect(ui?.prefersBorder).toBe(true)
    expect(JSON.stringify(csp)).not.toContain('example.com')

    const itemResource = resources.find((item) => item.uri === MEDIA_ITEM_URI)
    expect(itemResource?.mimeType).toBe('text/html;profile=mcp-app')
    const itemRead = await payload(await post(rpc('resources/read', { uri: MEDIA_ITEM_URI })))
    const itemContent = itemRead.result?.contents?.[0]
    expect(itemContent?.mimeType).toBe('text/html;profile=mcp-app')
    expect(itemContent?.text).toContain('generation_status')
    const itemUi = (itemContent?._meta as {
      ui?: { csp?: { resourceDomains?: string[]; connectDomains?: string[] }; prefersBorder?: boolean }
    })?.ui
    expect(itemUi?.csp?.resourceDomains).toEqual(mediaPreviewResourceOrigins())
    expect(itemUi?.csp?.connectDomains).toEqual([])
    expect(itemUi?.prefersBorder).toBe(true)
    expect(JSON.stringify(itemUi?.csp)).not.toContain('fal.media')
  })

  it('opens a chat photo card and passes ChatGPT file params on the start tools', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    installClient({ api_keys: keyRow() })
    const body = await payload(await post(rpc('tools/list', {})))
    const tools = body.result?.tools ?? []
    const startVideo = tools.find((tool) => tool.name === 'start_video')
    const startImage = tools.find((tool) => tool.name === 'start_image')
    const estimate = tools.find((tool) => tool.name === 'estimate_video_cost')
    const save = tools.find((tool) => tool.name === 'save_chat_photo')
    const prepare = tools.find((tool) => tool.name === 'prepare_chat_photo_upload')
    expect((startVideo?._meta as { 'openai/fileParams'?: string[] })['openai/fileParams']).toEqual(['photo'])
    expect((startImage?._meta as { 'openai/fileParams'?: string[] })['openai/fileParams']).toEqual(['photo'])
    expect((estimate?._meta as { 'openai/fileParams'?: string[] })['openai/fileParams']).toEqual(['photo'])
    expect((startVideo?._meta as { ui?: { resourceUri?: string } }).ui?.resourceUri).toBe(MEDIA_ITEM_URI)
    expect((save?._meta as { ui?: { resourceUri?: string; visibility?: string[] } }).ui?.resourceUri).toBe(CHAT_PHOTO_URI)
    expect((prepare?._meta as { ui?: { visibility?: string[] } }).ui?.visibility).toEqual(['app'])
    const read = await payload(await post(rpc('resources/read', { uri: CHAT_PHOTO_URI })))
    const content = read.result?.contents?.[0]
    expect(content?.mimeType).toBe('text/html;profile=mcp-app')
    expect(content?.text).toContain('prepare_chat_photo_upload')
    expect(content?.text).toContain('Drop the photo once')
    expect(content?.text).toContain('updateModelContext')
    expect(content?.text).toContain('sendMessage')
    expect(content?.text).toContain('start_video')
    expect(content?.text).toContain('reference_image_page')
    expect(content?.text).toContain('estimate_video_cost')
    expect(content?.text).toContain('Generate')
    const pick = tools.find((tool) => tool.name === 'pick_reference')
    const page = tools.find((tool) => tool.name === 'reference_image_page')
    expect((pick?._meta as { ui?: { resourceUri?: string; visibility?: string[] } }).ui?.resourceUri).toBe(CHAT_PHOTO_URI)
    expect((pick?._meta as { ui?: { visibility?: string[] } }).ui?.visibility).toEqual(['model', 'app'])
    expect((page?._meta as { ui?: { visibility?: string[] } }).ui?.visibility).toEqual(['app'])
    expect(pick?.description).toContain('referenceChoice')
    expect(pick?.description).not.toContain('Put the id on the next line')
    expect(save?.description).toContain('first message')
    expect(save?.description).not.toContain('Put the id on the next line')
    expect(startVideo?.description).toContain('Do not show an id')
    expect(startVideo?.description).not.toContain('Put the id on the next line')
    const ui = (content?._meta as { ui?: { csp?: { connectDomains?: string[]; resourceDomains?: string[] } } })?.ui
    expect(ui?.csp?.connectDomains).toEqual(['https://proj.supabase.co'])
    expect(ui?.csp?.resourceDomains).toEqual(mediaPreviewResourceOrigins())
  })

  it('lists library pictures by name and keeps ids off the model text', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-secret-value-0123456789'
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    const older = { ...imageRow(IMAGE_ID, '2026-08-01T00:00:00.000Z'), prompt: 'Older boat' }
    const newer = { ...imageRow(IMAGE_2, '2026-08-02T00:00:00.000Z'), prompt: 'Newer boat' }
    const processing = {
      ...imageRow(VIDEO_ID, '2026-08-03T00:00:00.000Z'),
      prompt: 'Still working',
      status: 'processing',
    }
    installClient({
      api_keys: keyRow(),
      ai_image_generations: makeChain({ data: [older, processing, newer], error: null } as Resolved),
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } })))
    const picked = await payload(await post(rpc('tools/call', {
      name: 'pick_reference',
      arguments: { prompt: 'make it move', kind: 'video' },
    })))
    const text = picked.result?.content?.[0]?.text ?? ''
    expect(text.indexOf('1. Newer boat')).toBeGreaterThanOrEqual(0)
    expect(text.indexOf('1. Newer boat')).toBeLessThan(text.indexOf('2. Older boat'))
    expect(text).not.toContain('Still working')
    expect(text).not.toContain(IMAGE_ID)
    expect(text).not.toContain(IMAGE_2)
    expect(text).toContain('referenceChoice')
    const structured = picked.result?.structuredContent as { mode?: string; prompt?: string } | undefined
    expect(structured?.mode).toBe('pick')
    expect(structured?.prompt).toBe('make it move')
    expect(JSON.stringify(structured)).not.toContain(IMAGE_ID)
    // ENG-2196: a host that shows only structuredContent still gets the numbered list to pick from.
    expect((structured as { reply?: string } | undefined)?.reply).toBe(text)
    const page = await payload(await post(rpc('tools/call', {
      name: 'reference_image_page',
      arguments: {},
    })))
    const titles = (page.result?.structuredContent as { titles?: string[] } | undefined)?.titles
    expect(titles).toEqual(['Newer boat', 'Older boat'])
    expect(JSON.stringify(page.result?.structuredContent)).not.toContain(IMAGE_ID)
    expect(page.result?.content?.[0]?.text).not.toContain(IMAGE_ID)
    // Card-only: no reply, so a page's restarting numbers can never be read as a referenceChoice.
    expect(page.result?.structuredContent).not.toHaveProperty('reply')
    expect(page.result?._meta?.['a47/media']?.items?.map((item) => item.id)).toEqual([IMAGE_2, IMAGE_ID])
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
  })

  it('returns image, video, and voice pages over the tool', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('.mp4')) throw new Error('video bytes must not be downloaded')
      return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } })
    })
    vi.stubGlobal('fetch', fetchMock)
    installClient({
      api_keys: keyRow(),
      ai_image_generations: makeChain({
        data: [imageRow(IMAGE_ID, '2026-08-03T00:00:00Z')],
        error: null,
      } as Resolved),
      ai_video_generations: makeChain({
        data: [{
          id: VIDEO_ID,
          publisher_id: PUBLISHER_ID,
          prompt: 'A short clip',
          created_at: '2026-08-02T00:00:00Z',
          status: 'completed',
          video_url: VIDEO_URL,
          options: { firstFrameUrl: POSTER_URL },
          storage_path: null,
          model: 'kling',
        }],
        error: null,
      } as Resolved),
      ai_voice_generations: makeChain({
        data: [{
          id: VOICE_ID,
          publisher_id: PUBLISHER_ID,
          input_text: 'Hello there',
          created_at: '2026-08-01T00:00:00Z',
          status: 'completed',
          storage_path: 'voices/hello.mp3',
          model: 'voice',
        }],
        error: null,
      } as Resolved),
    })

    const image = await payload(await post(toolCall('show_media_gallery', { type: 'image', limit: 1 })))
    expect(image.result?.isError).toBeUndefined()
    expect(image.result?.content?.[0]?.text).toContain(`id: ${IMAGE_ID}`)
    expect(image.result?.structuredContent?.items?.[0]).toMatchObject({ id: IMAGE_ID, type: 'image' })
    expect(JSON.stringify(image.result?.structuredContent)).not.toContain('http')
    expect(image.result?._meta?.['a47/media']?.items?.[0]?.thumbnail).toMatchObject({ mimeType: 'image/webp' })

    const video = await payload(await post(toolCall('show_media_gallery', { type: 'video', limit: 1 })))
    expect(video.result?.structuredContent?.items?.[0]).toMatchObject({ id: VIDEO_ID, type: 'video', title: 'A short clip' })
    expect(video.result?._meta?.['a47/media']?.items?.[0]?.src).toBe(VIDEO_URL)
    expect(video.result?._meta?.['a47/media']?.items?.[0]?.poster).toBe(POSTER_URL)
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('.mp4'))).toBe(false)

    const voice = await payload(await post(toolCall('show_media_gallery', { type: 'voice', limit: 1 })))
    expect(voice.result?.content?.[0]?.text).toContain('Voice')
    expect(voice.result?.content?.[0]?.text).toContain(VOICE_ID)
    expect(voice.result?.structuredContent?.items?.[0]).toMatchObject({ id: VOICE_ID, type: 'voice', title: 'Hello there' })
    const voiceMedia = voice.result?._meta?.['a47/media']?.items?.[0]
    expect(voiceMedia?.thumbnail).toBeUndefined()
    expect(String(voiceMedia?.src)).toContain('/object/sign/ai-voice/')
    expect(JSON.stringify(voice.result?.structuredContent)).not.toContain('http')
  })

  it('refuses a foreign id without signing or downloading', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const createSignedUrls = vi.fn()
    installClient({
      api_keys: keyRow(),
      ai_image_generations: makeChain({ data: [], error: null }),
    }, { createSignedUrls })
    const body = await payload(await post(toolCall('gallery_refresh_urls', {
      items: [{ id: FOREIGN_ID, type: 'image' }],
    })))
    expect(body.result?.isError).toBe(true)
    expect(body.result?.content?.[0]?.text).toBe(LINK_NOT_FOUND)
    expect(body.result?._meta).toBeUndefined()
    expect(createSignedUrls).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses an external user before reading the library', async () => {
    const images = makeChain({ data: [imageRow(IMAGE_ID, '2026-08-02T00:00:00Z')], error: null } as Resolved)
    installClient({
      api_keys: keyRow(),
      external_workspace_allowlist_block: makeChain({ data: null, error: null }),
      ai_image_generations: images,
    }, {
      rpc: async (name) => {
        if (name === 'is_staff') return { data: false, error: null }
        if (name === 'get_allowlisted_workspaces') return { data: [{ workspace_id: WORKSPACE_ID }], error: null }
        return { data: null, error: null }
      },
      auth: {
        admin: {
          getUserById: async () => ({
            data: { user: { id: PUBLISHER_ID, email: 'person@gmail.com', email_confirmed_at: '2026-01-01T00:00:00Z' } },
            error: null,
          }),
        },
      },
    })
    const body = await payload(await post(toolCall('show_media_gallery', { type: 'image' })))
    expect(body.result?.content?.[0]?.text).toBe(GALLERY_REFUSED)
    expect(body.result?._meta).toBeUndefined()
    expect(images.limit).not.toHaveBeenCalled()
  })

  it('returns owner status without an image block and omits a foreign row', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    installClient({
      api_keys: keyRow(),
      ai_image_generations: makeChain({
        data: {
          id: IMAGE_ID,
          publisher_id: PUBLISHER_ID,
          status: 'completed',
          prompt: 'A bright skyline',
          image_url: IMAGE_URL,
        },
        error: null,
      }),
    })
    const ready = await payload(await post(toolCall('generation_status', { id: IMAGE_ID, type: 'image' })))
    expect(ready.result?.isError).toBeUndefined()
    expect(ready.result?.structuredContent).toBeUndefined()
    expect(ready.result?.content).toEqual([{ type: 'text', text: 'Ready' }])
    expect(ready.result?._meta?.ui?.resourceUri).toBe(MEDIA_ITEM_URI)
    expect(ready.result?._meta?.['a47/item']).toMatchObject({
      id: IMAGE_ID,
      type: 'image',
      status: 'completed',
      src: IMAGE_URL,
    })
    expect(fetchMock).not.toHaveBeenCalled()

    installClient({
      api_keys: keyRow(),
      ai_image_generations: makeChain({
        data: {
          id: IMAGE_ID,
          publisher_id: PUBLISHER_ID,
          status: 'processing',
          prompt: 'A bright skyline',
          image_url: null,
        },
        error: null,
      }),
    })
    const running = await payload(await post(toolCall('generation_status', { id: IMAGE_ID, type: 'image' })))
    expect(running.result?.content).toEqual([{ type: 'text', text: 'Processing' }])
    expect(running.result?._meta?.['a47/item']?.status).toBe('processing')
    expect(running.result?._meta?.['a47/item']?.src).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()

    installClient({
      api_keys: keyRow(),
      ai_image_generations: makeChain({
        data: {
          id: FOREIGN_ID,
          publisher_id: '99999999-9999-4999-8999-999999999999',
          status: 'completed',
          prompt: 'Someone else',
          image_url: IMAGE_URL,
        },
        error: null,
      }),
    })
    const foreign = await payload(await post(toolCall('generation_status', { id: FOREIGN_ID, type: 'image' })))
    expect(foreign.result?.isError).toBe(true)
    expect(foreign.result?.content?.[0]?.text).toBe(LINK_NOT_FOUND)
    expect(foreign.result?._meta).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rate limits status polls', async () => {
    installClient({
      api_keys: keyRow(),
      ai_image_generations: makeChain({ data: null, error: null }),
    })
    let limited = false
    for (let i = 0; i < 31; i += 1) {
      const body = await payload(await post(toolCall('generation_status', { id: IMAGE_ID, type: 'image' })))
      if (body.result?.content?.[0]?.text === STATUS_RATE_LIMITED) {
        limited = true
        expect(i).toBe(30)
      }
    }
    expect(limited).toBe(true)
  })

  it('rate limits gallery paging', async () => {
    installClient(libraryTables([]))
    let limited = false
    for (let i = 0; i < 31; i += 1) {
      const body = await payload(await post(toolCall('gallery_page', { limit: 1 })))
      if (body.result?.content?.[0]?.text === GALLERY_RATE_LIMITED) {
        limited = true
        expect(i).toBe(30)
      }
    }
    expect(limited).toBe(true)
  })

  it('answers initialize, tools, resources, and calls over HTTP', async () => {
    installClient(libraryTables())
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost')) return realFetch(input, init)
      return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } })
    }))
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const headers = new Headers()
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers.set(key, value)
      }
      const request = new Request(`http://127.0.0.1${req.url}`, {
        method: req.method,
        headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
      })
      const response = await POST(request)
      res.statusCode = response.status
      response.headers.forEach((value, key) => {
        if (key === 'content-encoding') return
        res.setHeader(key, value)
      })
      res.end(Buffer.from(await response.arrayBuffer()))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    try {
      const send = async (body: unknown) => {
        const res = await fetch(`http://127.0.0.1:${port}/api/mcp`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            authorization: `Bearer ${RAW_KEY}`,
          },
          body: JSON.stringify(body),
        })
        return payload(res)
      }
      const init = await send(rpc('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'gallery-test', version: '0' },
      }))
      expect(init.result?.protocolVersion).toBeTruthy()
      expect(init.result?.serverInfo?.name).toBe('a47')
      const tools = await send(rpc('tools/list', {}))
      const show = (tools.result?.tools ?? []).find((tool) => tool.name === 'show_media_gallery')
      expect((show?._meta as { ui?: { resourceUri?: string } })?.ui?.resourceUri).toBe(MEDIA_GALLERY_URI)
      const read = await send(rpc('resources/read', { uri: MEDIA_GALLERY_URI }))
      expect(read.result?.contents?.[0]?.mimeType).toBe('text/html;profile=mcp-app')
      const call = await send(toolCall('show_media_gallery', { type: 'image', limit: 1 }))
      expect(call.result?.content?.[0]?.text).toContain(IMAGE_ID)
      expect(call.error).toBeUndefined()
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    }
  })

  it('reports a bad cursor and does not invent a link', async () => {
    installClient(libraryTables())
    const body = await payload(await post(toolCall('gallery_page', { cursor: '%%%' })))
    expect(body.result?.isError).toBe(true)
    expect(body.result?.content?.[0]?.text).toBe(GALLERY_BAD_CURSOR)
    expect(body.result?._meta).toBeUndefined()
  })
})
