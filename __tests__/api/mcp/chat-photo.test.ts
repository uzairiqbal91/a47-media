/**
 * @vitest-environment node
 */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from '@/app/api/mcp/chat-photo/route'
import { POST as mcpPost } from '@/app/api/mcp/route'
import { SEEDREAM_MODEL } from '@/lib/ai/ai-image-models'
import {
  CHAT_PHOTO_MAX_BYTES,
  CHAT_PHOTO_RATE_MAX,
  CHAT_PHOTO_SOURCE,
  CHAT_PHOTO_TTL_MS,
  PHOTO_ALREADY_SAVED,
  PHOTO_EXPIRED_ERROR,
  PHOTO_PIXELS_ERROR,
  PHOTO_RATE_ERROR,
  PHOTO_SIZE_ERROR,
  PHOTO_TYPE_ERROR,
  PHOTO_WAITING,
  __resetChatPhotoLimitsForTests,
  acceptChatPhotoBytes,
  chatPhotoForRequest,
  finishChatPhotoUpload,
  mintChatPhotoToken,
  prepareChatPhotoUpload,
  readLinkToken,
  readRequestToken,
  readUploadToken,
  saveChatPhotoFromHost,
  type ChatPhotoStore,
} from '@/lib/mcp/chat-photo'
import { CANNOT_SPEND } from '@/lib/mcp/start-media'
import { createServiceClient } from '@/lib/supabase/server'
import { EXTERNAL_REVIEW_ONLY_MESSAGE } from '@/lib/workspace/mc-capability-gates'
import { makeChain, PUBLISHER_ID } from '../v1/test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

const SECRET = 'test-secret-value-0123456789'
const OTHER_PUBLISHER = '44444444-4444-4444-8444-444444444444'

function png(size = 32): Uint8Array {
  const bytes = new Uint8Array(size)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  return bytes
}

function jpeg(size = 32): Uint8Array {
  const bytes = new Uint8Array(size)
  bytes.set([0xff, 0xd8, 0xff], 0)
  return bytes
}

function memoryStore(): ChatPhotoStore & { rows: { id: string; publisherId: string; storagePath: string }[]; objects: Map<string, Uint8Array> } {
  const objects = new Map<string, Uint8Array>()
  const rows: { id: string; publisherId: string; storagePath: string }[] = []
  return {
    objects,
    rows,
    async signedUploadUrl(path) {
      return `https://proj.supabase.co/storage/v1/object/upload/sign/${path}?token=signed`
    },
    async readObject(path) {
      return objects.get(path) ?? null
    },
    async writeObject(path, bytes) {
      objects.set(path, bytes)
      return true
    },
    async removeObject(path) {
      objects.delete(path)
    },
    async saveLibraryRow(row) {
      if (rows.some((item) => item.id === row.id)) return 'exists'
      rows.push(row)
      return 'ok'
    },
    async findOwned(publisherId, id) {
      return rows.some((item) => item.publisherId === publisherId && item.id === id)
    },
    async savedPath(publisherId, id) {
      return rows.find((item) => item.publisherId === publisherId && item.id === id)?.storagePath ?? null
    },
    async objectSize(path) {
      return objects.get(path)?.byteLength ?? null
    },
  }
}

beforeEach(() => {
  __resetChatPhotoLimitsForTests()
  vi.clearAllMocks()
})

afterEach(() => {
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
})

describe('chat photo bytes and tokens', () => {
  it('accepts jpeg, png, and webp, and rejects other bytes', () => {
    const jpegBytes = acceptChatPhotoBytes(jpeg())
    const pngBytes = acceptChatPhotoBytes(png())
    const webp = new Uint8Array(16)
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 0)
    const webpBytes = acceptChatPhotoBytes(webp)
    expect('contentType' in jpegBytes && jpegBytes.contentType).toBe('image/jpeg')
    expect('ext' in pngBytes && pngBytes.ext).toBe('png')
    expect('ext' in webpBytes && webpBytes.ext).toBe('webp')
    expect(acceptChatPhotoBytes(new Uint8Array(16))).toEqual({ error: PHOTO_TYPE_ERROR })
    expect(acceptChatPhotoBytes(jpeg(12), 11)).toEqual({ error: 'Use a smaller photo.' })
    expect(acceptChatPhotoBytes(jpeg(CHAT_PHOTO_MAX_BYTES + 1))).toEqual({ error: PHOTO_SIZE_ERROR })
  })

  it('expires a token and refuses a different publisher or kind', () => {
    const token = mintChatPhotoToken({ kind: 'link', publisherId: PUBLISHER_ID }, SECRET, 1_000)
    expect(readLinkToken(token, SECRET, 1_000 + CHAT_PHOTO_TTL_MS)).toEqual({ publisherId: PUBLISHER_ID })
    expect(readLinkToken(token, SECRET, 1_000 + CHAT_PHOTO_TTL_MS + 1)).toBeNull()
    expect(readLinkToken(token, 'another-secret-value-0123456789', 1_000)).toBeNull()
    expect(readUploadToken(token, SECRET, 1_000)).toBeNull()
    const flipped = `${token.slice(0, -1)}${token.endsWith('a') ? 'b' : 'a'}`
    expect(readLinkToken(flipped, SECRET, 1_000)).toBeNull()
  })
})

describe('chat photo save', () => {
  it('fetches only the host url and stores a library image', async () => {
    const store = memoryStore()
    const fetchBytes = vi.fn(async () => png())
    const saved = await saveChatPhotoFromHost(PUBLISHER_ID, {
      download_url: 'https://cdn.example/a.png',
      file_id: 'file_1',
      mime_type: 'image/png',
      file_name: 'https://evil.example/secret.png',
    }, { store, secret: SECRET, fetchBytes })
    expect(saved.ok).toBe(true)
    expect(fetchBytes).toHaveBeenCalledTimes(1)
    expect(fetchBytes.mock.calls[0]?.[0]).toBe('https://cdn.example/a.png')
    expect(store.rows).toHaveLength(1)
    expect(store.rows[0]?.publisherId).toBe(PUBLISHER_ID)
    expect(store.rows[0]?.storagePath).toMatch(/\/chat-photos\/.+\.png$/)
    if (!saved.ok) return
    const token = mintChatPhotoToken({ kind: 'request', publisherId: PUBLISHER_ID, photoId: saved.id }, SECRET)
    expect(await chatPhotoForRequest(PUBLISHER_ID, token, { store, secret: SECRET })).toEqual({ ok: true, id: saved.id })
    const waiting = mintChatPhotoToken({ kind: 'request', publisherId: PUBLISHER_ID, photoId: randomUUID() }, SECRET)
    expect(await chatPhotoForRequest(PUBLISHER_ID, waiting, { store, secret: SECRET })).toEqual({ ok: false, message: PHOTO_WAITING })
  })

  it('rejects a non-image, an http url, and an oversized file before writing', async () => {
    const store = memoryStore()
    const fetchBytes = vi.fn(async () => new Uint8Array(32))
    const text = await saveChatPhotoFromHost(PUBLISHER_ID, {
      download_url: 'https://cdn.example/notes.txt',
      file_id: 'file_text',
      mime_type: 'text/plain',
    }, { store, secret: SECRET, fetchBytes })
    expect(text).toEqual({ ok: false, message: PHOTO_TYPE_ERROR })
    expect(fetchBytes).not.toHaveBeenCalled()

    const http = await saveChatPhotoFromHost(PUBLISHER_ID, {
      download_url: 'http://cdn.example/a.png',
      file_id: 'file_http',
      mime_type: 'image/png',
    }, { store, secret: SECRET, fetchBytes })
    expect(http.ok).toBe(false)
    expect(fetchBytes).not.toHaveBeenCalled()

    fetchBytes.mockResolvedValue(png(64))
    const oversized = await saveChatPhotoFromHost(PUBLISHER_ID, {
      download_url: 'https://cdn.example/big.png',
      file_id: 'file_big',
      mime_type: 'image/png',
    }, { store, secret: SECRET, fetchBytes, maxBytes: 32 })
    expect(oversized).toEqual({ ok: false, message: 'Use a smaller photo.' })
    expect(store.rows).toHaveLength(0)
    expect(store.objects.size).toBe(0)
  })

  it('inserts a completed library row and does not charge', async () => {
    const insert = vi.fn(async () => ({ error: null }))
    const rpc = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue({
      from: () => ({ insert }),
      rpc,
      storage: { from: () => ({ upload: async () => ({ error: null }) }) },
    } as never)
    const saved = await saveChatPhotoFromHost(PUBLISHER_ID, {
      download_url: 'https://cdn.example/a.png',
      file_id: 'file_1',
      mime_type: 'image/png',
    }, { secret: SECRET, fetchBytes: async () => png() })
    expect(saved.ok).toBe(true)
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      publisher_id: PUBLISHER_ID,
      model: SEEDREAM_MODEL,
      source: CHAT_PHOTO_SOURCE,
      status: 'completed',
      prompt: 'Chat photo',
    }))
    expect(rpc).not.toHaveBeenCalled()
  })

  it('prepares a signed upload and finishes only matching image bytes', async () => {
    const store = memoryStore()
    const photoId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const prepared = await prepareChatPhotoUpload(PUBLISHER_ID, {
      contentType: 'image/png',
      fileSize: 32,
      photoId,
    }, { store, secret: SECRET, now: 5_000 })
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return
    expect(prepared.signedUrl).toContain('proj.supabase.co')
    const upload = readUploadToken(prepared.token, SECRET, 5_000)
    expect(upload?.publisherId).toBe(PUBLISHER_ID)
    if (!upload) return
    store.objects.set(upload.path, png())
    const finished = await finishChatPhotoUpload(PUBLISHER_ID, prepared.token, { store, secret: SECRET, now: 5_000 })
    expect(finished.ok).toBe(true)
    if (!finished.ok) return
    expect(finished.id).toBe(photoId)
    expect(store.rows[0]?.id).toBe(photoId)
    const again = await finishChatPhotoUpload(PUBLISHER_ID, prepared.token, { store, secret: SECRET, now: 5_000 })
    expect(again).toEqual(finished)
    expect(store.rows).toHaveLength(1)

    store.objects.set(upload.path, jpeg())
    const mismatch = await finishChatPhotoUpload(PUBLISHER_ID, prepared.token, { store, secret: SECRET, now: 5_000 })
    expect(mismatch).toEqual({ ok: false, message: PHOTO_TYPE_ERROR })
    expect(store.objects.has(upload.path)).toBe(false)

    const other = await finishChatPhotoUpload(OTHER_PUBLISHER, prepared.token, { store, secret: SECRET, now: 5_000 })
    expect(other.ok).toBe(false)
    const expired = await finishChatPhotoUpload(PUBLISHER_ID, prepared.token, {
      store,
      secret: SECRET,
      now: 5_000 + CHAT_PHOTO_TTL_MS + 1,
    })
    expect(expired).toEqual({ ok: false, message: PHOTO_EXPIRED_ERROR })
  })

  it('stops after the hourly upload cap', async () => {
    const store = memoryStore()
    for (let index = 0; index < CHAT_PHOTO_RATE_MAX; index += 1) {
      const ready = await prepareChatPhotoUpload(PUBLISHER_ID, {
        contentType: 'image/png',
        fileSize: 32,
        photoId: randomUUID(),
      }, { store, secret: SECRET })
      expect(ready.ok).toBe(true)
    }
    const blocked = await prepareChatPhotoUpload(PUBLISHER_ID, {
      contentType: 'image/png',
      fileSize: 32,
      photoId: randomUUID(),
    }, { store, secret: SECRET })
    expect(blocked).toEqual({ ok: false, message: PHOTO_RATE_ERROR })
  })
})

describe('chat photo fallback page', () => {
  it('renders the form for a live link and rejects an expired one', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = SECRET
    const token = mintChatPhotoToken({ kind: 'request', publisherId: PUBLISHER_ID, photoId: randomUUID() }, SECRET)
    expect(readRequestToken(token, SECRET)?.publisherId).toBe(PUBLISHER_ID)
    const live = await GET(new NextRequest(`http://localhost/api/mcp/chat-photo?token=${encodeURIComponent(token)}`))
    const html = await live.text()
    expect(live.status).toBe(200)
    expect(html).toContain('Add the photo')
    expect(html).toContain('Drop it once')
    expect(html).not.toContain(PUBLISHER_ID)
    const expired = await GET(new NextRequest('http://localhost/api/mcp/chat-photo?token=nope'))
    expect(expired.status).toBe(401)
    expect(await expired.text()).toContain('Link expired')
    const link = mintChatPhotoToken({ kind: 'link', publisherId: PUBLISHER_ID }, SECRET)
    const rejected = await GET(new NextRequest(`http://localhost/api/mcp/chat-photo?token=${encodeURIComponent(link)}`))
    expect(rejected.status).toBe(401)
  })

  it('finishes through the fallback without returning an id', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = SECRET
    const storePath = `${PUBLISHER_ID}/chat-photos/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png`
    const token = mintChatPhotoToken({ kind: 'upload', publisherId: PUBLISHER_ID, path: storePath }, SECRET)
    const download = vi.fn(async () => ({ data: new Blob([png()]), error: null }))
    const remove = vi.fn(async () => ({ error: null }))
    const insert = vi.fn(async () => ({ error: null }))
    vi.mocked(createServiceClient).mockResolvedValue({
      from: () => ({ insert }),
      storage: { from: () => ({ download, remove }) },
    } as never)
    const response = await POST(new NextRequest('http://localhost/api/mcp/chat-photo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'finish', token }),
    }))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body).toEqual({ saved: true })
    expect(JSON.stringify(body)).not.toContain('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ source: CHAT_PHOTO_SOURCE, status: 'completed' }))
  })
})

describe('one drop, one photo', () => {
  it('returns each drop and says so when that drop is not saved yet', async () => {
    const store = memoryStore()
    const firstId = randomUUID()
    const secondId = randomUUID()
    const decoyId = randomUUID()
    for (const id of [decoyId, firstId, secondId]) {
      store.rows.push({ id, publisherId: PUBLISHER_ID, storagePath: `${PUBLISHER_ID}/chat-photos/${id}.png` })
    }
    const first = mintChatPhotoToken({ kind: 'request', publisherId: PUBLISHER_ID, photoId: firstId }, SECRET)
    const second = mintChatPhotoToken({ kind: 'request', publisherId: PUBLISHER_ID, photoId: secondId }, SECRET)
    const missing = mintChatPhotoToken({ kind: 'request', publisherId: PUBLISHER_ID, photoId: randomUUID() }, SECRET)
    const deps = { store, secret: SECRET }
    expect(await chatPhotoForRequest(PUBLISHER_ID, first, deps)).toEqual({ ok: true, id: firstId })
    expect(await chatPhotoForRequest(PUBLISHER_ID, second, deps)).toEqual({ ok: true, id: secondId })
    expect(await chatPhotoForRequest(PUBLISHER_ID, missing, deps)).toEqual({ ok: false, message: PHOTO_WAITING })
    expect(await chatPhotoForRequest(OTHER_PUBLISHER, first, deps)).toEqual({ ok: false, message: PHOTO_EXPIRED_ERROR })
    expect(PHOTO_WAITING).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i)
  })
})

const WRITE_KEY = 'chat-photo-write-key-chat-photo-write'
const ALLOWLISTED_WORKSPACE = '11111111-1111-4111-8111-111111111111'

function installAccess(external: { current: boolean }) {
  const signed = vi.fn(async () => ({
    data: { signedUrl: 'https://proj.supabase.co/storage/v1/object/upload/sign/photo?token=signed' },
    error: null,
  }))
  const download = vi.fn(async () => {
    const bytes = png()
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    return { data: new Blob([copy]), error: null }
  })
  const insert = vi.fn(async () => ({ error: null }))
  const rpc = vi.fn(async (fn: string) => {
    if (fn === 'is_staff') return { data: false, error: null }
    if (fn === 'get_allowlisted_workspaces') {
      return { data: external.current ? [ALLOWLISTED_WORKSPACE] : [], error: null }
    }
    return { data: null, error: null }
  })
  const apiKeys = makeChain({
    data: {
      publisher_id: PUBLISHER_ID,
      scopes: ['media:read', 'media:write'],
      revoked_at: null,
    },
    error: null,
  })
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    rpc,
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: {
            user: {
              id,
              email: 'reviewer@gmail.com',
              email_confirmed_at: '2026-01-01T00:00:00.000Z',
            },
          },
          error: null,
        }),
      },
    },
    from: (table: string) => {
      if (table === 'external_workspace_allowlist_block') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }
      }
      if (table === 'ai_image_generations') {
        // ENG-1987: prepare looks up whether this drop already saved a photo (none here).
        const chain: Record<string, unknown> = { insert }
        chain.select = () => chain
        chain.eq = () => chain
        chain.maybeSingle = async () => ({ data: null, error: null })
        return chain
      }
      if (table === 'api_keys') return apiKeys
      throw new Error(`unexpected table ${table}`)
    },
    storage: {
      from: () => ({
        createSignedUploadUrl: signed,
        download,
        remove: async () => ({ error: null }),
        upload: async () => ({ error: null }),
      }),
    },
  }) as never)
  return { signed, download, insert }
}

function chatPhotoRequest(body: unknown) {
  return new NextRequest('http://localhost/api/mcp/chat-photo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function callChatPhotoTool(name: string, args: Record<string, unknown>) {
  const res = await mcpPost(new Request('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${WRITE_KEY}`,
      host: 'localhost:3000',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  }))
  const raw = await res.text()
  const dataLines = raw
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .filter((line) => line && line !== '[DONE]')
  const jsonLine = dataLines.at(-1) ?? raw
  return JSON.parse(jsonLine) as {
    result?: {
      content?: { text?: string }[]
      structuredContent?: { token?: string; signedUrl?: string; id?: string }
    }
    error?: { message?: string }
  }
}

describe('chat photo review-only gate', () => {
  it('refuses a review-only user on the route and still prepares and finishes for a normal user', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = SECRET
    const external = { current: true }
    const access = installAccess(external)
    const photoId = randomUUID()
    const requestToken = mintChatPhotoToken(
      { kind: 'request', publisherId: PUBLISHER_ID, photoId },
      SECRET,
    )
    const uploadToken = mintChatPhotoToken({
      kind: 'upload',
      publisherId: PUBLISHER_ID,
      path: `${PUBLISHER_ID}/chat-photos/${photoId}.png`,
    }, SECRET)

    const refusedPrepare = await POST(chatPhotoRequest({
      action: 'prepare',
      token: requestToken,
      contentType: 'image/png',
      fileSize: 32,
    }))
    expect(refusedPrepare.status).toBe(403)
    await expect(refusedPrepare.json()).resolves.toMatchObject({ message: EXTERNAL_REVIEW_ONLY_MESSAGE })
    expect(access.signed).not.toHaveBeenCalled()

    const refusedFinish = await POST(chatPhotoRequest({ action: 'finish', token: uploadToken }))
    expect(refusedFinish.status).toBe(403)
    await expect(refusedFinish.json()).resolves.toMatchObject({ message: EXTERNAL_REVIEW_ONLY_MESSAGE })
    expect(access.download).not.toHaveBeenCalled()
    expect(access.insert).not.toHaveBeenCalled()

    external.current = false
    const prepared = await POST(chatPhotoRequest({
      action: 'prepare',
      token: requestToken,
      contentType: 'image/png',
      fileSize: 32,
    }))
    expect(prepared.status).toBe(200)
    const ready = await prepared.json() as { signedUrl: string; token: string }
    expect(ready.signedUrl).toContain('proj.supabase.co')
    expect(ready.token.length).toBeGreaterThan(20)

    const finished = await POST(chatPhotoRequest({ action: 'finish', token: ready.token }))
    expect(finished.status).toBe(200)
    await expect(finished.json()).resolves.toEqual({ saved: true })
    expect(access.insert).toHaveBeenCalled()
  })

  it('refuses a review-only user on the chat photo tools and still works for a normal user', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = SECRET
    const external = { current: true }
    const access = installAccess(external)
    const photoId = randomUUID()
    const requestToken = mintChatPhotoToken(
      { kind: 'request', publisherId: PUBLISHER_ID, photoId },
      SECRET,
    )
    const uploadToken = mintChatPhotoToken({
      kind: 'upload',
      publisherId: PUBLISHER_ID,
      path: `${PUBLISHER_ID}/chat-photos/${photoId}.png`,
    }, SECRET)

    const refusedSave = await callChatPhotoTool('save_chat_photo', { prompt: 'animate this', kind: 'image' })
    expect(refusedSave.result?.content?.[0]?.text).toBe(CANNOT_SPEND)
    expect(refusedSave.result?.structuredContent?.token).toBeUndefined()

    const refusedPrepare = await callChatPhotoTool('prepare_chat_photo_upload', {
      requestToken,
      contentType: 'image/png',
      fileSize: 32,
    })
    expect(refusedPrepare.result?.content?.[0]?.text).toBe(CANNOT_SPEND)
    expect(access.signed).not.toHaveBeenCalled()

    const refusedFinish = await callChatPhotoTool('finish_chat_photo_upload', { token: uploadToken })
    expect(refusedFinish.result?.content?.[0]?.text).toBe(CANNOT_SPEND)
    expect(access.download).not.toHaveBeenCalled()
    expect(access.insert).not.toHaveBeenCalled()

    external.current = false
    const saved = await callChatPhotoTool('save_chat_photo', { prompt: 'animate this', kind: 'image' })
    expect(saved.result?.structuredContent?.token).toEqual(expect.any(String))
    expect(saved.result?.content?.[0]?.text).not.toBe(CANNOT_SPEND)
    // ENG-2196: the card instructions ride in structuredContent too.
    expect((saved.result?.structuredContent as { reply?: string } | undefined)?.reply).toBe(saved.result?.content?.[0]?.text)

    const prepared = await callChatPhotoTool('prepare_chat_photo_upload', {
      requestToken,
      contentType: 'image/png',
      fileSize: 32,
    })
    expect(prepared.result?.structuredContent?.signedUrl).toContain('proj.supabase.co')
    const preparedToken = prepared.result?.structuredContent?.token
    expect(preparedToken).toEqual(expect.any(String))

    const finished = await callChatPhotoTool('finish_chat_photo_upload', { token: preparedToken })
    expect(finished.result?.structuredContent?.id).toBe(photoId)
    expect(access.insert).toHaveBeenCalled()
  })
})

describe('ENG-1987: one drop, one photo, within limits', () => {
  const photoId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const opts = (store: ReturnType<typeof memoryStore>) => ({ store, secret: SECRET, now: 5_000 })

  async function prepare(store: ReturnType<typeof memoryStore>, contentType = 'image/png') {
    const prepared = await prepareChatPhotoUpload(PUBLISHER_ID, { contentType, fileSize: 32, photoId }, opts(store))
    if (!prepared.ok) throw new Error(prepared.message)
    const upload = readUploadToken(prepared.token, SECRET, 5_000)
    if (!upload) throw new Error('no upload token')
    return { token: prepared.token, path: upload.path }
  }

  it('a re-drop after a failed finish gets its own file, so it is never blocked and nothing is deleted', async () => {
    const store = memoryStore()
    const first = await prepare(store)
    store.objects.set(first.path, png())
    // The finish never ran (say the network dropped). A re-drop uploads to a new file.
    const again = await prepare(store)
    expect(again.path).not.toBe(first.path)
    expect(again.path).toMatch(new RegExp(`/chat-photos/${photoId}-[0-9a-f]{12}\\.png$`))
    expect(store.objects.has(first.path)).toBe(true)
    store.objects.set(again.path, png())
    expect(await finishChatPhotoUpload(PUBLISHER_ID, again.token, opts(store))).toEqual({ ok: true, id: photoId })
    expect(store.rows[0]?.storagePath).toBe(again.path)
  })

  it('when two attempts both finish, the first one wins and the second is refused and removed', async () => {
    const store = memoryStore()
    const a = await prepare(store)
    const b = await prepare(store)
    store.objects.set(a.path, png())
    store.objects.set(b.path, png())
    expect((await finishChatPhotoUpload(PUBLISHER_ID, a.token, opts(store))).ok).toBe(true)
    expect(await finishChatPhotoUpload(PUBLISHER_ID, b.token, opts(store))).toEqual({ ok: false, message: PHOTO_ALREADY_SAVED })
    expect(store.objects.has(a.path)).toBe(true)
    expect(store.objects.has(b.path)).toBe(false)
    expect(store.rows).toEqual([{ id: photoId, publisherId: PUBLISHER_ID, storagePath: a.path }])
  })

  it('once a photo is saved, a second drop is refused', async () => {
    const store = memoryStore()
    const first = await prepare(store)
    store.objects.set(first.path, png())
    expect((await finishChatPhotoUpload(PUBLISHER_ID, first.token, opts(store))).ok).toBe(true)
    const second = await prepareChatPhotoUpload(PUBLISHER_ID, { contentType: 'image/jpeg', fileSize: 32, photoId }, opts(store))
    expect(second).toEqual({ ok: false, message: PHOTO_ALREADY_SAVED })
  })

  it('a second file of another type finishing after the first is refused and removed, not orphaned', async () => {
    const store = memoryStore()
    const pngDrop = await prepare(store)
    const jpgDrop = await prepare(store, 'image/jpeg')
    store.objects.set(pngDrop.path, png())
    store.objects.set(jpgDrop.path, jpeg())
    expect((await finishChatPhotoUpload(PUBLISHER_ID, pngDrop.token, opts(store))).ok).toBe(true)
    expect(await finishChatPhotoUpload(PUBLISHER_ID, jpgDrop.token, opts(store))).toEqual({ ok: false, message: PHOTO_ALREADY_SAVED })
    expect(store.objects.has(jpgDrop.path)).toBe(false)
    expect(store.rows).toEqual([{ id: photoId, publisherId: PUBLISHER_ID, storagePath: pngDrop.path }])
  })

  it('an oversized upload is refused from its stored size, without downloading it', async () => {
    const store = memoryStore()
    const drop = await prepare(store)
    store.objects.set(drop.path, png(CHAT_PHOTO_MAX_BYTES + 1))
    const readObject = vi.spyOn(store, 'readObject')
    expect(await finishChatPhotoUpload(PUBLISHER_ID, drop.token, opts(store))).toEqual({ ok: false, message: PHOTO_SIZE_ERROR })
    expect(readObject).not.toHaveBeenCalled()
    expect(store.objects.has(drop.path)).toBe(false)
  })

  it('a photo over 40 megapixels is refused and removed', async () => {
    const store = { ...memoryStore(), pixelCount: async () => 40_000_001 }
    const drop = await prepare(store as ReturnType<typeof memoryStore>)
    store.objects.set(drop.path, png())
    expect(await finishChatPhotoUpload(PUBLISHER_ID, drop.token, opts(store as ReturnType<typeof memoryStore>))).toEqual({ ok: false, message: PHOTO_PIXELS_ERROR })
    expect(store.objects.has(drop.path)).toBe(false)
    expect(store.rows).toHaveLength(0)
    const host = await saveChatPhotoFromHost(PUBLISHER_ID, { download_url: 'https://cdn.example/big.png', file_id: 'f', mime_type: 'image/png' }, {
      ...opts(store as ReturnType<typeof memoryStore>),
      fetchBytes: async () => png(),
    })
    expect(host).toEqual({ ok: false, message: PHOTO_PIXELS_ERROR })
  })
})
