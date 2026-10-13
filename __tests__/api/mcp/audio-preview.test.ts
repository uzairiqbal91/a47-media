/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import {
  fetchOwnedAudioPreview,
  MCP_AUDIO_PREVIEW_MAX_BYTES,
  MCP_AUDIO_PREVIEW_TOO_LARGE,
} from '@/lib/mcp/audio-preview'
import { encodedPreviewLength } from '@/lib/mcp/preview-fetch'

const OWNED = 'https://proj.supabase.co/owned/voice.mp3'

function tinyMp3(): Buffer {
  return Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00])
}

describe('fetchOwnedAudioPreview', () => {
  it('returns a base64 audio block for an owned ready clip', async () => {
    const bytes = tinyMp3()
    const fetchImpl = vi.fn(async () => new Response(bytes, {
      status: 200,
      headers: { 'content-type': 'audio/mpeg' },
    }))
    await expect(fetchOwnedAudioPreview(OWNED, { fetchImpl })).resolves.toEqual({
      audio: {
        data: bytes.toString('base64'),
        mimeType: 'audio/mpeg',
      },
    })
    expect(fetchImpl).toHaveBeenCalledWith(OWNED, expect.objectContaining({ redirect: 'manual' }))
  })

  it('normalizes audio/mp3 to audio/mpeg', async () => {
    const bytes = tinyMp3()
    const fetchImpl = vi.fn(async () => new Response(bytes, {
      status: 200,
      headers: { 'content-type': 'audio/mp3' },
    }))
    const result = await fetchOwnedAudioPreview(OWNED, { fetchImpl })
    expect(result.audio?.mimeType).toBe('audio/mpeg')
  })

  it('does not fetch a host outside Supabase and TOS', async () => {
    const fetchImpl = vi.fn(async () => new Response(tinyMp3(), {
      status: 200,
      headers: { 'content-type': 'audio/mpeg' },
    }))
    await expect(fetchOwnedAudioPreview('https://cdn.example/voice.mp3', { fetchImpl })).resolves.toEqual({
      audio: null,
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('does not follow a redirect off the storage allowlist', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      if (String(input) === OWNED) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example/secret.mp3' },
        })
      }
      return new Response(tinyMp3(), { status: 200, headers: { 'content-type': 'audio/mpeg' } })
    })
    await expect(fetchOwnedAudioPreview(OWNED, { fetchImpl })).resolves.toEqual({ audio: null })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('stops a stream that has no content-length once the byte cap is hit', async () => {
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 32
        if (pulled > 4_000) {
          controller.error(new Error('read past the cap'))
          return
        }
        controller.enqueue(new Uint8Array(32))
      },
    })
    const fetchImpl = vi.fn(async () => new Response(stream, {
      status: 200,
      headers: { 'content-type': 'audio/mpeg' },
    }))
    await expect(fetchOwnedAudioPreview(OWNED, { fetchImpl, maxBytes: 80 })).resolves.toEqual({
      audio: null,
      note: MCP_AUDIO_PREVIEW_TOO_LARGE,
    })
    expect(pulled).toBeLessThan(400)
  })

  it('falls back to link-only when content-length is over the budget', async () => {
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array([0xff, 0xfb]), {
      status: 200,
      headers: {
        'content-type': 'audio/mpeg',
        'content-length': String(MCP_AUDIO_PREVIEW_MAX_BYTES + 1),
      },
    }))
    await expect(fetchOwnedAudioPreview(OWNED, { fetchImpl })).resolves.toEqual({
      audio: null,
      note: MCP_AUDIO_PREVIEW_TOO_LARGE,
    })
  })

  it('does not return a block whose base64 is over the budget', async () => {
    const bytes = tinyMp3()
    const maxBytes = bytes.byteLength
    expect(encodedPreviewLength(bytes.byteLength)).toBeGreaterThan(maxBytes)
    const fetchImpl = vi.fn(async () => new Response(bytes, {
      status: 200,
      headers: { 'content-type': 'audio/mpeg' },
    }))
    await expect(fetchOwnedAudioPreview(OWNED, { fetchImpl, maxBytes })).resolves.toEqual({
      audio: null,
      note: MCP_AUDIO_PREVIEW_TOO_LARGE,
    })
  })

  it('returns null without a note when fetch fails', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network')
    })
    await expect(fetchOwnedAudioPreview(OWNED, { fetchImpl })).resolves.toEqual({
      audio: null,
    })
  })
})
