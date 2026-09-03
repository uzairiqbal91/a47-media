/**
 * ENG-481 PR 2 — one brand voice, read the same way by every narrated output.
 *
 * Before this there were two settings on two disjoint paths: a DashScope clone that only audio
 * pieces heard, and an ElevenLabs stock voice that only video heard. Neither path consulted the
 * other, so a client could be read by two different voices with nothing explaining it. These are
 * the first tests any of that resolution has had.
 */
import { describe, it, expect, vi } from 'vitest'

import { resolveWorkspaceBrandVoice } from '@/lib/brand/brand-identity'

type Row = Record<string, unknown>

/** A workspace → kit → (clone | video_voices) chain, with each hop independently controllable. */
function makeClient(seed: {
  brandKitId?: string | null
  kit?: Row | null
  clone?: Row | null
  stockVoice?: Row | null
  studioVoice?: Row | null
  throwOn?: string
}) {
  const reads: string[] = []
  const client = {
    reads,
    from(table: string) {
      reads.push(table)
      if (seed.throwOn === table) throw new Error(`injected failure reading ${table}`)
      const q: Record<string, unknown> = {}
      q.select = () => q
      q.eq = () => q
      q.maybeSingle = async () => {
        if (table === 'client_workspaces') {
          return { data: seed.brandKitId === undefined ? { brand_kit_id: 'kit-1' } : { brand_kit_id: seed.brandKitId }, error: null }
        }
        if (table === 'brand_kits') return { data: seed.kit ?? null, error: null }
        if (table === 'cloned_voices') return { data: seed.clone ?? null, error: null }
        if (table === 'video_voices') return { data: seed.stockVoice ?? null, error: null }
        if (table === 'voice_samples') return { data: seed.studioVoice ?? null, error: null }
        return { data: null, error: null }
      }
      return q
    },
  }
  return client as never
}

const READY_CLONE = {
  dashscope_voice_id: 'ds-voice-1',
  dashscope_model: 'qwen3-tts-vc-2026-01-22',
  provider_adapter: 'qwen_tts_legacy',
  status: 'ready',
}

describe('a cloned brand voice', () => {
  it('is served to every output, not just audio', async () => {
    const voice = await resolveWorkspaceBrandVoice(
      'ws-1',
      makeClient({ kit: { cloned_voice_id: 'clone-1', video_config: {} }, clone: READY_CLONE }),
    )
    expect(voice).toMatchObject({ type: 'clone', dashscopeVoiceId: 'ds-voice-1' })
  })

  it('falls through to the stock voice while the clone is still being built', async () => {
    // `resolveClonedVoiceConfig` only returns a READY row. A half-built clone is not a voice, and
    // failing the piece over it would be worse than reading it in the voice they also chose.
    const voice = await resolveWorkspaceBrandVoice(
      'ws-1',
      makeClient({
        kit: { cloned_voice_id: 'clone-1', video_config: { voiceSlug: 'liam' } },
        clone: null,
        stockVoice: { elevenlabs_voice_id: 'el-liam' },
      }),
    )
    expect(voice).toEqual({ type: 'elevenlabs', voiceId: 'el-liam' })
  })
})

describe('a stock brand voice', () => {
  it('is served to AUDIO too — the half that could never name one before', async () => {
    const voice = await resolveWorkspaceBrandVoice(
      'ws-1',
      makeClient({
        kit: { cloned_voice_id: null, video_config: { voiceSlug: 'liam' } },
        stockVoice: { elevenlabs_voice_id: 'el-liam' },
      }),
    )
    expect(voice).toEqual({ type: 'elevenlabs', voiceId: 'el-liam' })
  })

  it('is null when the configured slug names no ACTIVE voice', async () => {
    const voice = await resolveWorkspaceBrandVoice(
      'ws-1',
      makeClient({ kit: { cloned_voice_id: null, video_config: { voiceSlug: 'retired' } }, stockVoice: null }),
    )
    expect(voice).toBeNull()
  })
})

describe('null means "no brand voice chosen", never "be silent"', () => {
  it('is null when the workspace has no brand kit', async () => {
    expect(await resolveWorkspaceBrandVoice('ws-1', makeClient({ brandKitId: null }))).toBeNull()
  })

  it('is null when neither setting is set — the state every live workspace is in today', async () => {
    const voice = await resolveWorkspaceBrandVoice(
      'ws-1',
      makeClient({ kit: { cloned_voice_id: null, video_config: {} } }),
    )
    expect(voice).toBeNull()
  })

  it('is null on a read failure rather than throwing into the piece', async () => {
    expect(await resolveWorkspaceBrandVoice('ws-1', makeClient({ throwOn: 'brand_kits' }))).toBeNull()
  })
})

describe('both set at once — a state the screen cannot produce', () => {
  it('serves the clone, because it is the client’s own voice', async () => {
    const voice = await resolveWorkspaceBrandVoice(
      'ws-1',
      makeClient({
        kit: { cloned_voice_id: 'clone-1', video_config: { voiceSlug: 'liam' } },
        clone: READY_CLONE,
        stockVoice: { elevenlabs_voice_id: 'el-liam' },
      }),
    )
    expect(voice).toMatchObject({ type: 'clone' })
  })
})

describe('one read of the kit, not two', () => {
  it('reads the clone and the slug from the SAME row', async () => {
    // Two reads are two moments: a clone from one and a slug from another could serve a voice the
    // operator never had set at the same time.
    const client = makeClient({ kit: { cloned_voice_id: null, video_config: { voiceSlug: 'liam' } }, stockVoice: { elevenlabs_voice_id: 'el-liam' } })
    await resolveWorkspaceBrandVoice('ws-1', client)
    expect((client as unknown as { reads: string[] }).reads.filter((t) => t === 'brand_kits')).toHaveLength(1)
  })
})


/**
 * The picker offers `voice_samples` (53 previewable voices) rather than the four-row
 * `video_voices` list, so the resolver has to serve both catalogues — and read the RIGHT one,
 * because the two are maintained separately and their slugs are independent.
 */
describe('a stock brand voice, by catalogue', () => {
  const kitWith = (video_config: Row) => ({ cloned_voice_id: null, video_config })

  it('reads the studio catalogue when that is where the voice came from', async () => {
    const client = makeClient({
      kit: kitWith({ voiceSlug: 'cherry', voiceSource: 'voice_samples' }),
      studioVoice: { voice_id: 'Cherry', provider: 'dashscope' },
    })
    expect(await resolveWorkspaceBrandVoice('ws-1', client)).toEqual({ type: 'stock', voiceId: 'Cherry' })
    expect((client as unknown as { reads: string[] }).reads).toContain('voice_samples')
    expect((client as unknown as { reads: string[] }).reads).not.toContain('video_voices')
  })

  it('serves an ElevenLabs row from the studio catalogue as an ElevenLabs voice', async () => {
    const client = makeClient({
      kit: kitWith({ voiceSlug: 'elevenlabs-liam', voiceSource: 'voice_samples' }),
      studioVoice: { voice_id: 'el-voice-1', provider: 'elevenlabs' },
    })
    expect(await resolveWorkspaceBrandVoice('ws-1', client)).toEqual({ type: 'elevenlabs', voiceId: 'el-voice-1' })
  })

  it('still resolves a voice stored before the catalogue was recorded', async () => {
    // The back-compatibility guarantee. No workspace had one at ship time, but a row written the
    // hour before deploy must not lose its voice.
    const client = makeClient({
      kit: kitWith({ voiceSlug: 'liam' }),
      stockVoice: { elevenlabs_voice_id: 'el-liam' },
    })
    expect(await resolveWorkspaceBrandVoice('ws-1', client)).toEqual({ type: 'elevenlabs', voiceId: 'el-liam' })
    expect((client as unknown as { reads: string[] }).reads).toContain('video_voices')
    expect((client as unknown as { reads: string[] }).reads).not.toContain('voice_samples')
  })

  it('refuses an ILMU voice instead of handing back one that cannot be synthesised', async () => {
    // getProvider and getProviderName both THROW for ilmu, on purpose, so returning one here would
    // turn a voice choice into a failed generation rather than a fallback.
    const client = makeClient({
      kit: kitWith({ voiceSlug: 'ilmu-female-1', voiceSource: 'voice_samples' }),
      studioVoice: { voice_id: 'voice_1', provider: 'ilmu' },
    })
    expect(await resolveWorkspaceBrandVoice('ws-1', client)).toBeNull()
  })

  it('returns null for a slug the named catalogue does not have', async () => {
    const client = makeClient({
      kit: kitWith({ voiceSlug: 'deleted-voice', voiceSource: 'voice_samples' }),
      studioVoice: null,
    })
    expect(await resolveWorkspaceBrandVoice('ws-1', client)).toBeNull()
  })

  it('prefers a ready clone over a stock voice, without reading either catalogue', async () => {
    const client = makeClient({
      kit: { cloned_voice_id: 'clone-1', video_config: { voiceSlug: 'cherry', voiceSource: 'voice_samples' } },
      clone: READY_CLONE,
    })
    expect(await resolveWorkspaceBrandVoice('ws-1', client)).toMatchObject({ type: 'clone' })
    expect((client as unknown as { reads: string[] }).reads).not.toContain('voice_samples')
  })
})
