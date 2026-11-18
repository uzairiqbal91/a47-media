import { existsSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const { downloadBoundedVideo } = vi.hoisted(() => ({ downloadBoundedVideo: vi.fn() }))

vi.mock('@/lib/net/download-bounded-video', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/net/download-bounded-video')>()
  return { ...actual, downloadBoundedVideo: (...args: unknown[]) => downloadBoundedVideo(...args) }
})

import { defaultPrepare, type OwnedClip } from '@/lib/mcp/check-ad'

const MB = 1024 * 1024
const USER = '11111111-1111-4111-8111-111111111111'

function clip(overrides: Partial<OwnedClip> = {}): OwnedClip {
  return {
    source: 'media',
    id: 'v1',
    workspaceId: null,
    publisherId: USER,
    storagePath: `${USER}/v1.mp4`,
    videoUrl: null,
    providerVideoUrl: null,
    trustedExternalUrl: null,
    status: 'completed',
    ...overrides,
  }
}

function streamOf(totalBytes: number, chunkBytes = MB): ReadableStream<Uint8Array> {
  let sent = 0
  return new ReadableStream({
    pull(controller) {
      if (sent >= totalBytes) {
        controller.close()
        return
      }
      const size = Math.min(chunkBytes, totalBytes - sent)
      sent += size
      controller.enqueue(new Uint8Array(size).fill(7))
    },
  })
}

function storage(opts: { listed?: number | null; infoError?: boolean; body?: () => ReadableStream<Uint8Array> }) {
  const download = vi.fn(() => ({
    asStream: async () => ({ data: opts.body ? opts.body() : streamOf(1024), error: null }),
  }))
  const info = vi.fn(async () => opts.infoError
    ? { data: null, error: new Error('no info') }
    : { data: { size: opts.listed ?? undefined }, error: null })
  const client = { storage: { from: () => ({ info, download }) } } as unknown as SupabaseClient
  return { client, info, download }
}

describe('check_ad defaultPrepare (ENG-2124)', () => {
  beforeEach(() => { downloadBoundedVideo.mockReset() })

  it('refuses a stored clip over 80 MB from its listed size, before any download', async () => {
    const { client, download } = storage({ listed: 81 * MB })
    await expect(defaultPrepare(client, clip())).rejects.toThrow('unread')
    expect(download).not.toHaveBeenCalled()
  })

  it('streams a stored clip to a file and cleans it up', async () => {
    const { client } = storage({ listed: 2 * MB, body: () => streamOf(2 * MB) })
    const prepared = await defaultPrepare(client, clip())
    expect(readFileSync(prepared.path).byteLength).toBe(2 * MB)
    await prepared.cleanup()
    expect(existsSync(dirname(prepared.path))).toBe(false)
  })

  it('stops a stream that runs past 80 MB even when the listed size was missing', async () => {
    const { client } = storage({ infoError: true, body: () => streamOf(90 * MB, 4 * MB) })
    await expect(defaultPrepare(client, clip())).rejects.toThrow('unread')
  })

  it('downloads a trusted provider clip through the bounded downloader with the 80 MB cap', async () => {
    downloadBoundedVideo.mockResolvedValue({ ok: true, path: '', bytes: 10, contentType: 'video/mp4' })
    const url = 'https://ark-content-generation-ap-southeast-1.tos-ap-southeast-1.volces.com/v1.mp4'
    const { client } = storage({})
    const prepared = await defaultPrepare(client, clip({ storagePath: null, videoUrl: url, trustedExternalUrl: url }))
    expect(downloadBoundedVideo).toHaveBeenCalledWith(url, expect.objectContaining({
      maxBytes: 80 * MB,
      allowHostSuffixes: [new URL(url).hostname],
      acceptTypes: [''],
    }))
    await prepared.cleanup()
  })

  it('never fetches an external clip that is not on the provider allowlist', async () => {
    const url = 'https://evil.example/v1.mp4'
    const { client } = storage({})
    await expect(defaultPrepare(client, clip({ storagePath: null, videoUrl: url, trustedExternalUrl: url }))).rejects.toThrow('unread')
    expect(downloadBoundedVideo).not.toHaveBeenCalled()
  })
})
