/**
 * ENG-404 U6 — the chat prompt reports which versioned inputs it assembled from (R9, R10; KTD5).
 *
 * The property that matters: the manifest names the lens version the prompt ACTUALLY assembled
 * from, taken from the same resolution that produced the markdown. A manifest built by a second
 * lookup could name a different version than the one that fed the piece, and a record that can
 * disagree with reality is worse than no record.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  loadBrandIdentity: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
}))
vi.mock('@/lib/brand/brand-identity', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/brand-identity')>()
  return { ...actual, loadBrandIdentity: mocks.loadBrandIdentity }
})
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
}))

import {
  buildAgentSystemPromptWithManifest,
  buildAgentSystemPrompt,
} from '@/lib/agent/workspace-context'
import { findEntry, WRITER_INPUT_SECTIONS } from '@/lib/agent/writer-input-manifest'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

function makeClient(): SupabaseClient {
  return {
    from() {
      const b: Record<string, unknown> = {}
      const chain = () => b
      b.select = chain
      b.eq = chain
      b.or = chain
      b.order = chain
      b.is = chain
      b.in = chain
      b.limit = () => Promise.resolve({ data: [], error: null })
      b.single = () => Promise.resolve({ data: null, error: null })
      b.maybeSingle = () => Promise.resolve({ data: null, error: null })
      return b
    },
  } as unknown as SupabaseClient
}

function brand(overrides: Record<string, unknown> = {}) {
  return {
    workspaceId: WS,
    name: 'Client Co',
    lensName: 'House Voice',
    lensPayload: null,
    lensMarkdown: null,
    hasBrandKit: false,
    visualIdentity: null,
    colors: null,
    guidelines: null,
    editorialGuideline: null,
    editorialGuidelineResult: { outcome: 'none', guideline: null },
    masterLensResult: { outcome: 'none' },
    provenance: {
      lensVersionId: null,
      lensVersionNumber: null,
      lensVersionSavedAt: null,
      guidelineVersionId: null,
    },
    paletteDirective: '',
    referenceImageUrls: [],
    referenceTier: 'none',
    palette: [],
    video: { voiceSlug: null },
    voice: { tts: null, narrationSlug: null },
    ...overrides,
  }
}

function actor(workspace: Record<string, unknown> = {}) {
  return {
    ok: true,
    workspace: {
      id: WS,
      name: 'Client Co',
      agent_config: {},
      content_language: null,
      content_languages: null,
      ...workspace,
    },
    workspaceId: WS,
    actorUserId: USER,
    via: 'staff',
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.resolveWorkspaceActor.mockResolvedValue(actor())
  mocks.loadBrandIdentity.mockResolvedValue(brand())
})

describe('every declared section resolves to exactly one entry (ENG-404 U7)', () => {
  // The wiring assertion, not a behaviour one. `visual_identity` was a declared
  // WRITER_INPUT_SECTIONS member whose block WAS pushed into the prompt and which
  // `inputs.record()` was never called for — so the panel headed "what the writer reads" omitted
  // it entirely, not even as a "Not set" row, and `get_writer_inputs` gave the agent the same
  // incomplete list. `brand_kit` had the mirror-image gap: recorded when present, never marked
  // absent when missing. Neither could be caught by asserting on any single section; only by
  // asserting the SET.

  it('an empty workspace still accounts for all ten', async () => {
    const { manifest } = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())
    expect(manifest.entries.map((e) => e.section).sort()).toEqual([...WRITER_INPUT_SECTIONS].sort())
    for (const section of WRITER_INPUT_SECTIONS) {
      expect(manifest.entries.filter((e) => e.section === section)).toHaveLength(1)
    }
  })

  it('a populated workspace accounts for all ten, and no section is both present and absent', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue(
      actor({
        content_language: 'ms',
        content_languages: ['en', 'ms'],
        agent_config: { customInstructions: 'Lead with the number.' },
      }),
    )
    mocks.loadBrandIdentity.mockResolvedValue(
      brand({
        lensMarkdown: '## Voice\nDirect.',
        hasBrandKit: true,
        colors: { primary: '#123456' },
        guidelines: 'Use the wordmark.',
        visualIdentity: { palette: ['#123456'], mood: 'Sober, documentary' },
      }),
    )
    const { prompt, manifest } = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())

    expect(manifest.entries.map((e) => e.section).sort()).toEqual([...WRITER_INPUT_SECTIONS].sort())

    // The block reached the prompt, so the manifest must say so — that pairing IS the bug.
    expect(prompt).toContain('## Visual Identity')
    const vi = findEntry(manifest, 'visual_identity')
    expect(vi?.present).toBe(true)
    expect(vi?.contentHash).toBeTruthy()
    expect(findEntry(manifest, 'brand_kit')?.present).toBe(true)
  })

  it('a workspace with a brand kit but NO visual identity marks it absent, not missing', async () => {
    mocks.loadBrandIdentity.mockResolvedValue(brand({ hasBrandKit: true, visualIdentity: null }))
    const { prompt, manifest } = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())

    expect(prompt).not.toContain('## Visual Identity')
    expect(findEntry(manifest, 'visual_identity')?.present).toBe(false)
    expect(manifest.entries.map((e) => e.section).sort()).toEqual([...WRITER_INPUT_SECTIONS].sort())
  })
})

describe('buildAgentSystemPromptWithManifest', () => {
  it('names the lens version the prompt actually assembled from', async () => {
    mocks.loadBrandIdentity.mockResolvedValue(
      brand({
        lensMarkdown: '## Voice\nDirect and verified.',
        provenance: {
          lensVersionId: 'lv-42',
          lensVersionNumber: 42,
          lensVersionSavedAt: '2026-08-01T10:00:00Z',
          guidelineVersionId: null,
        },
      }),
    )
    const { prompt, manifest } = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())

    expect(prompt).toContain('## House Lens')
    expect(findEntry(manifest, 'house_lens')).toMatchObject({
      present: true,
      sourceTable: 'lens_versions',
      sourceId: 'lv-42',
      version: 42,
      savedAt: '2026-08-01T10:00:00Z',
    })
  })

  it('a workspace with no guideline records an ABSENCE, not a null-version entry', async () => {
    const { manifest } = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())
    const entry = findEntry(manifest, 'editorial_guideline')
    expect(entry).toBeDefined()
    expect(entry?.present).toBe(false)
    expect(entry?.sourceId).toBeUndefined()
  })

  it('the guideline entry carries identity PLUS hash — the row mutates in place', async () => {
    mocks.loadBrandIdentity.mockResolvedValue(
      brand({
        editorialGuideline: '# Rulebook\nNever bury the number.',
        editorialGuidelineResult: {
          outcome: 'resolved',
          guideline: { versionId: 'gv-9', markdown: '# Rulebook' },
        },
        provenance: {
          lensVersionId: null,
          lensVersionNumber: null,
          lensVersionSavedAt: null,
          guidelineVersionId: 'gv-9',
        },
      }),
    )
    const { manifest } = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())
    const entry = findEntry(manifest, 'editorial_guideline')
    expect(entry?.sourceId).toBe('gv-9')
    // Without the hash, the id alone cannot say whether the text that fed a piece is the text there
    // now — an edit changes the body under a stable version id.
    expect(entry?.contentHash).toHaveLength(32)
  })

  it('records the language settings when a directive is emitted, and their absence when not', async () => {
    const unset = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())
    expect(findEntry(unset.manifest, 'language')?.present).toBe(false)

    mocks.resolveWorkspaceActor.mockResolvedValue(
      actor({ content_language: 'ms', content_languages: ['en', 'ms'] }),
    )
    const set = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())
    expect(findEntry(set.manifest, 'language')).toMatchObject({
      present: true,
      sourceTable: 'client_workspaces',
      sourceId: WS,
    })
  })

  it('marks the manifest as the chat surface — chat and the pipeline read different things', async () => {
    const { manifest } = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())
    expect(manifest.surface).toBe('chat_turn')
  })

  it('U8 — the House Lens header carries its version and saved date', async () => {
    // R29: the agent answers "did my edit reach you?" by CITING what it is reading. It can only do
    // that if the stamp is in the prompt.
    mocks.loadBrandIdentity.mockResolvedValue(
      brand({
        lensMarkdown: '## Voice\nDirect.',
        provenance: {
          lensVersionId: 'lv-42',
          lensVersionNumber: 42,
          lensVersionSavedAt: '2026-08-01T10:00:00Z',
          guidelineVersionId: null,
        },
      }),
    )
    const { prompt } = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())
    expect(prompt).toContain('[v42 · saved 2026-08-01]')
  })

  it('U8 — the stamp is SAVED-AT, never rendered-at: two assemblies are byte-identical', async () => {
    // A per-turn clock in the header would change the prompt PREFIX every turn, and this prompt is
    // cached by prefix — a rendered-at stamp would defeat caching on every single call, for a
    // number that tells the operator nothing they asked about.
    mocks.loadBrandIdentity.mockResolvedValue(
      brand({
        lensMarkdown: '## Voice\nDirect.',
        provenance: {
          lensVersionId: 'lv-42',
          lensVersionNumber: 42,
          lensVersionSavedAt: '2026-08-01T10:00:00Z',
          guidelineVersionId: null,
        },
      }),
    )
    const first = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())
    const second = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())
    expect(first.prompt).toBe(second.prompt)
  })

  it('U8 — an edited guideline changes its stamp, so the next turn can cite the change', async () => {
    const withBody = (body: string) =>
      brand({
        editorialGuideline: body,
        editorialGuidelineResult: {
          outcome: 'resolved',
          guideline: { versionId: 'gv-9', markdown: body },
        },
        provenance: {
          lensVersionId: null,
          lensVersionNumber: null,
          lensVersionSavedAt: null,
          guidelineVersionId: 'gv-9',
        },
      })

    mocks.loadBrandIdentity.mockResolvedValue(withBody('# Rulebook\nNever bury the number.'))
    const before = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())

    mocks.loadBrandIdentity.mockResolvedValue(withBody('# Rulebook\nAlways lead with the number.'))
    const after = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())

    const stampOf = (p: string) => p.match(/## Editorial Guideline[^\n]*/)?.[0] ?? ''
    expect(stampOf(before.prompt)).not.toBe(stampOf(after.prompt))
    // The version id did NOT change — the row mutates in place — so only the content hash can carry
    // the difference. That is exactly why the stamp is a hash here and a version elsewhere.
    expect(stampOf(after.prompt)).toMatch(/\[content [0-9a-f]{8}\]/)
  })

  it('U8 — the prompt carries the input-honesty rule', async () => {
    const { prompt } = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())
    expect(prompt).toContain('INPUT HONESTY')
    expect(prompt).toContain('get_writer_inputs')
    // The mid-turn answer is scripted, because the plausible-sounding alternative ("yes I can see
    // it") is false: the prompt was assembled before the edit.
    expect(prompt).toMatch(/the writer already sees it; I will from your next message/)
  })

  it('the string entry point returns exactly the wide one’s prompt — one assembly, two doors', async () => {
    const wide = await buildAgentSystemPromptWithManifest(WS, USER, makeClient())
    const narrow = await buildAgentSystemPrompt(WS, USER, makeClient())
    expect(narrow).toBe(wide.prompt)
  })
})
