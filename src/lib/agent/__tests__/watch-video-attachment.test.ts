/**
 * ENG-566 — `watch_video` on a video the operator ATTACHED, and `read_attachment` refusing one.
 *
 * The properties that matter here are all about the free zone BEFORE the charge: a path from
 * another workspace, a path to an image, and an attachment the cleanup cron already deleted must
 * each cost nothing to discover. After the charge it is the U1 shape — inline or shrink, refund on
 * any definite failure.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// ENG-1144 — charges go to the workspace's billing account, never the acting human.
vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const bytesMock = vi.fn()
vi.mock('@/lib/agent/watch-video', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/watch-video')>()
  return { ...actual, analyzeVideoBytes: (...a: unknown[]) => bytesMock(...a) }
})
const prepareMock = vi.fn()
const durationMock = vi.fn()
const HLG = { transfer: 'arib-std-b67', range: 'tv', primaries: 'bt2020', matrix: 'bt2020nc' }
const hdrMock = vi.fn((): typeof HLG | null => null)
const noAudioMock = vi.fn(() => false)
vi.mock('@/lib/agent/prepare-video', () => ({
  prepareVideoForAnalysis: (...a: unknown[]) => prepareMock(...a),
  probeForWatch: async (...a: unknown[]) => ({ durationSeconds: await durationMock(...a), hdr: hdrMock(), noAudioTrack: noAudioMock() }),
}))
const acquireMock = vi.fn()
vi.mock('@/lib/ingest/social-post-media', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/social-post-media')>()
  return { ...actual, acquireSocialVideo: (...a: unknown[]) => acquireMock(...a) }
})
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { SHRINK_ABOVE_BYTES } from '@/lib/agent/watch-video'
import { TRANSIENT_ATTACHMENT_BUCKET, TRANSIENT_VIDEO_BUCKET } from '@/lib/workspace/workspace-references'
import type { SupabaseClient } from '@supabase/supabase-js'

const WS = '11111111-1111-1111-1111-111111111111'
const SIBLING = '22222222-2222-2222-2222-222222222222'
const USER = 'user-1'
const OBJ = '9f3b2c1d-0000-4000-8000-abcdefabcdef'
const VIDEO_PATH = `${TRANSIENT_VIDEO_BUCKET}/${WS}/${OBJ}.mp4`
const IMAGE_PATH = `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/${OBJ}.png`
const ANALYSIS = {
  transcript: 'So this is the new studio.',
  breakdown: '## BREAKDOWN\n**Hook:** a hand-held walk-in.\n**Overall:** a tour.',
  onScreenText: '',
  raw: 'x',
  model: 'google/gemini-3.8-flash',
  partial: false,
  finishReason: 'stop',
  transcriptMode: 'verbatim' as const,
}

let callLog: string[]
let storageLog: string[]
let client: SupabaseClient

interface ClientOpts {
  /** null = the object is gone (cleanup cron), a number = its size in bytes. */
  size?: number | null
  listError?: boolean
  signNull?: boolean
  downloadBytes?: Buffer
}

function makeClient(opts: ClientOpts = {}) {
  const size = opts.size === undefined ? 2048 : opts.size
  return {
    storage: {
      from: (bucket: string) => ({
        list: async (folder: string, o: { search?: string }) => {
          storageLog.push(`list:${bucket}/${folder}?${o?.search ?? ''}`)
          if (opts.listError) return { data: null, error: { message: 'storage unavailable' } }
          if (size === null) return { data: [], error: null }
          return { data: [{ name: `${OBJ}.mp4`, metadata: { size } }], error: null }
        },
        createSignedUrl: async (path: string) => {
          storageLog.push(`sign:${bucket}/${path}`)
          if (opts.signNull) return { data: null, error: { message: 'not found' } }
          return { data: { signedUrl: `https://projectref.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=secret-token` }, error: null }
        },
        download: async (path: string) => {
          storageLog.push(`download:${bucket}/${path}`)
          const buf = opts.downloadBytes ?? Buffer.alloc(2048, 7)
          return { data: new Blob([new Uint8Array(buf)]), error: null }
        },
      }),
    },
    rpc: async (fn: string) => {
      callLog.push(`rpc:${fn}`)
      return { data: null, error: null }
    },
  } as unknown as SupabaseClient
}

/**
 * Build a client AND install it as the one the actor resolves to, in one step.
 *
 * The two must never disagree: the executor reads storage through the ACTOR's client, so a test
 * that swapped only one of them would exercise the default fixture and pass for the wrong reason.
 */
function useClient(opts: ClientOpts = {}): SupabaseClient {
  client = makeClient(opts)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, actorUserId: USER, workspaceId: WS, via: 'owner' } as never)
  return client
}

beforeEach(() => {
  vi.clearAllMocks()
  callLog = []
  storageLog = []
  bytesMock.mockResolvedValue(ANALYSIS)
  prepareMock.mockResolvedValue({ bytes: Buffer.alloc(512, 2), durationSeconds: 61 })
  durationMock.mockResolvedValue(42)
  useClient()
})

describe('watching an attached video', () => {
  it('reads it from storage, watches the bytes, and never echoes the signed token', async () => {
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.platform).toBe('upload')
    // R20 — the identity is the workspace path, never the signed URL.
    expect(data.source_url).toBe(VIDEO_PATH)
    expect(JSON.stringify(res.data)).not.toContain('secret-token')
    expect(JSON.stringify(res.data)).not.toMatch(/token=|\/object\/sign\//)
    expect(data.transcript).toContain('new studio')

    // Under the shrink threshold: downloaded whole, no transcode.
    expect(prepareMock).not.toHaveBeenCalled()
    // ENG-566 — but the LENGTH is still checked. An upload carries no duration, so without this a
    // small-but-long file skipped the 15-minute limit entirely.
    expect(durationMock).toHaveBeenCalledTimes(1)
    expect(String(durationMock.mock.calls[0][0])).toMatch(/\/object\/sign\//)
    const [input] = bytesMock.mock.calls[0] as [{ bytes: Buffer }]
    expect(input.bytes.length).toBe(2048)
    expect(storageLog.some((s) => s.startsWith(`download:${TRANSIENT_VIDEO_BUCKET}/`))).toBe(true)
    expect(callLog).toEqual(['rpc:deduct_credits'])
    // An upload is not a pasted URL, so nothing external is contacted.
    expect(acquireMock).not.toHaveBeenCalled()
  })

  it('refuses a SMALL but over-long upload, and refunds', async () => {
    // The bug this pins: an upload carries no duration, so `decideVideoTransport` could not refuse
    // `too_long`, and only the shrink path (over 40 MB) probed. An hour of low-bitrate screen
    // recording is well under that threshold and used to be sent to the vendor whole.
    const { WatchVideoError } = await import('@/lib/agent/watch-video')
    durationMock.mockRejectedValueOnce(new WatchVideoError('too_long', 'That video is 60 minutes long.'))
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(String(res.error)).toMatch(/60 minutes/)
    // Nothing was sent to the vendor, and the credits went back.
    expect(bytesMock).not.toHaveBeenCalled()
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
  })

  it('shrinks a SMALL iPhone HDR upload too, so its colours reach the model intact (ENG-839)', async () => {
    hdrMock.mockReturnValueOnce(HLG)
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(durationMock).toHaveBeenCalledTimes(1)
    expect(prepareMock).toHaveBeenCalledTimes(1)
    expect(String(prepareMock.mock.calls[0][0])).toMatch(/\/object\/sign\//)
    // The probe's answer travels with it: a second read cannot drop the tone map.
    expect(prepareMock.mock.calls[0][1]).toEqual({ hdr: HLG })
    const [input] = bytesMock.mock.calls[0] as [{ bytes: Buffer }]
    expect(input.bytes.length).toBe(512)
  })

  it('shrinks a large upload with ffmpeg, reading the SIGNED url rather than a second download', async () => {
    useClient({ size: SHRINK_ABOVE_BYTES + 1 })
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(prepareMock).toHaveBeenCalledTimes(1)
    expect(String(prepareMock.mock.calls[0][0])).toMatch(/\/object\/sign\//)
    const [input] = bytesMock.mock.calls[0] as [{ bytes: Buffer }]
    expect(input.bytes.length).toBe(512)
    // ffmpeg's probe supplies the duration an upload has no metadata for.
    expect((res.data as Record<string, unknown>).duration_seconds).toBe(61)
  })

  it('ENG-1926: a large upload of unreadable length, cut at 15 minutes, comes back partial naming the cut', async () => {
    useClient({ size: SHRINK_ABOVE_BYTES + 1 })
    prepareMock.mockResolvedValueOnce({ bytes: Buffer.alloc(512, 2), durationSeconds: null, cutAtLimit: true })
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.partial).toBe(true)
    expect(data.note).toMatch(/^INCOMPLETE: .*first 15 minutes/)
  })

  it('refuses an upload over the source cap after the charge, and refunds', async () => {
    useClient({ size: 300 * 1024 * 1024 })
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/200 MB/)
    expect(res.error).toMatch(/refunded/)
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
    expect(bytesMock).not.toHaveBeenCalled()
  })

  it('a vendor failure after the charge refunds', async () => {
    bytesMock.mockRejectedValueOnce(new Error('upstream 502'))
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
  })
})

describe('free refusals — an attachment problem never costs a credit', () => {
  it('an expired attachment (cleanup cron) says so, with no charge', async () => {
    useClient({ size: null })
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/no longer available|24 hours/)
    expect(callLog).toHaveLength(0)
    expect(bytesMock).not.toHaveBeenCalled()
  })

  it('a sibling workspace’s video is refused without echoing the path back', async () => {
    const res = await executeAgentTool('watch_video', { path: `${TRANSIENT_VIDEO_BUCKET}/${SIBLING}/${OBJ}.mp4` }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/different client/)
    expect(res.error).not.toContain(SIBLING)
    expect(callLog).toHaveLength(0)
    expect(storageLog).toHaveLength(0)
  })

  it('an IMAGE path names read_attachment instead of failing vaguely', async () => {
    const res = await executeAgentTool('watch_video', { path: IMAGE_PATH }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/read_attachment/)
    expect(callLog).toHaveLength(0)
  })

  it('neither url nor path is refused with an actionable sentence', async () => {
    const neither = await executeAgentTool('watch_video', {}, WS, USER, client)
    expect(neither.success).toBe(false)
    expect(neither.error).toMatch(/url .*or path|path.*attached/i)
    expect(callLog).toHaveLength(0)
  })

  it('ENG-1119 — url plus path uses the attached path (does not refuse both)', async () => {
    const both = await executeAgentTool(
      'watch_video',
      { url: 'https://invalid.example/video', path: VIDEO_PATH },
      WS, USER, client,
    )
    expect(both.success).toBe(true)
    expect((both.data as Record<string, unknown>).source_url).toBe(VIDEO_PATH)
    expect(acquireMock).not.toHaveBeenCalled()
    expect(callLog).toEqual(['rpc:deduct_credits'])
  })

  it('a pasted TikTok url plus a dummy path watches the url, not the dummy path', async () => {
    const tiktok = 'https://www.tiktok.com/@nasa/video/7568478511104396557'
    acquireMock.mockResolvedValueOnce({ ok: false, code: 'unavailable', reason: 'lookup failed' })
    const res = await executeAgentTool(
      'watch_video',
      { url: tiktok, path: 'not-an-attachment' },
      WS, USER, client,
    )
    expect(res.error).not.toMatch(/attached in this chat/)
    expect(acquireMock).toHaveBeenCalled()
    expect(callLog[0]).toBe('rpc:deduct_credits')
  })

  it('a storage outage is a clean error, not a charge', async () => {
    useClient({ listError: true })
    const res = await executeAgentTool('watch_video', { path: VIDEO_PATH }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(callLog).toHaveLength(0)
  })
})

describe('read_attachment sends a video to the right tool', () => {
  it('refuses a video path for free, naming watch_video and `path`', async () => {
    const res = await executeAgentTool('read_attachment', { path: VIDEO_PATH }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/watch_video/)
    expect(res.error).toMatch(/video, not an image/)
    expect(callLog).toHaveLength(0)
    expect(storageLog).toHaveLength(0)
  })
})
