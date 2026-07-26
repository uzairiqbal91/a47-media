/**
 * ENG-179 U4 → ENG-185 — how the compliance gate reads a graphic that carries a caption.
 *
 * ENG-179 pinned that the caption did not disturb the row's classification: `content` stays the
 * `'INFOGRAPHIC_FORMAT'` sentinel (KD5), and the caption only entered the artifact HASH via `media`.
 * It also pinned `scanContent: {}` — which was the gap ENG-185 exists to close, not an invariant.
 *
 * ENG-185 changes exactly two of those expectations and nothing else: the scan surface is now the
 * caption, and the disclaimer target is `infographic_image`. The sentinel, the classification and
 * the hash coverage are unchanged, and there are now tests that say so explicitly — those are the
 * properties two other readers (`gate.ts`'s own branch, `resolveArticleBody`) depend on.
 */
import { describe, it, expect } from 'vitest'
import { loadPieceArtifact } from '@/lib/compliance/gate'
import { COMPLIANCE_DISCLAIMER_KEY } from '@/lib/compliance/disclaimers'

function clientFor(row: Record<string, unknown>, onUpdate?: (patch: Record<string, unknown>) => void): never {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: row, error: null }) }) }),
      update: (patch: Record<string, unknown>) => {
        onUpdate?.(patch)
        return { eq: async () => ({ error: null }) }
      },
    }),
  } as never
}

const BASE = {
  id: 'co-1',
  content: 'INFOGRAPHIC_FORMAT',
  carousel_copy: null,
  carousel_structure: null,
  language: 'en',
  generated_image_urls: null,
  hero_image: null,
  video_url: null,
  audio_file: null,
}

describe('loadPieceArtifact on a graphic carrying a caption', () => {
  it('still classifies it as a non-carousel piece — the sentinel decides, not the jsonb', async () => {
    const artifact = await loadPieceArtifact(
      clientFor({ ...BASE, infographic_image: { caption: 'A caption', status: 'completed', image_url: 'u' } }),
      'co-1',
    )
    expect(artifact.format).not.toBe('carousel')
    expect(artifact.hasVideo).toBe(false)
  })

  it('resolves the graphic ruleset dimension — not `text`, which is what it used to borrow', async () => {
    const artifact = await loadPieceArtifact(
      clientFor({ ...BASE, infographic_image: { caption: 'A caption' } }),
      'co-1',
    )
    expect(artifact.format).toBe('graphic')
  })

  it('scans the CAPTION — the gap ENG-185 closed', async () => {
    const artifact = await loadPieceArtifact(
      clientFor({ ...BASE, infographic_image: { caption: 'A caption', status: 'completed' } }),
      'co-1',
    )
    expect(artifact.scanContent).toEqual({ caption: 'A caption' })
    expect(artifact.graphicCaption).toBe('A caption')
  })

  it('does NOT hand the checker the rest of the jsonb — a prompt is not publishable prose', async () => {
    // `prompt_used` is the entire image prompt and `image_url` is a URL. Scanning them would raise
    // prohibited-phrase flags about text no reader ever sees — including our own prompt wording.
    const artifact = await loadPieceArtifact(
      clientFor({
        ...BASE,
        infographic_image: {
          caption: 'A caption',
          prompt_used: 'guaranteed returns for every investor, cinematic, 8k',
          image_url: 'https://cdn/x.png',
          storage_path: 'run/v2.png',
          model: 'seedream',
        },
      }),
      'co-1',
    )
    expect(Object.keys(artifact.scanContent)).toEqual(['caption'])
  })

  it('a graphic with no caption yet scans as an explicit null, never as absent', async () => {
    const artifact = await loadPieceArtifact(
      clientFor({ ...BASE, infographic_image: { status: 'pending' } }),
      'co-1',
    )
    expect(artifact.scanContent).toEqual({ caption: null })
    expect(artifact.graphicCaption).toBeNull()
  })

  it('surfaces an existing disclaimer block from the jsonb so it can be validated', async () => {
    const block = {
      kind: 'compliance_disclaimer',
      rulesetSnapshotId: 's1',
      items: [{ ruleId: 'r1', text: 'Capital at risk.' }],
      contentHash: 'h',
    }
    const artifact = await loadPieceArtifact(
      clientFor({ ...BASE, infographic_image: { caption: 'A caption', [COMPLIANCE_DISCLAIMER_KEY]: block } }),
      'co-1',
    )
    expect(artifact.scanContent[COMPLIANCE_DISCLAIMER_KEY]).toEqual(block)
  })

  it('a queued graphic (no image yet) loads without error', async () => {
    const artifact = await loadPieceArtifact(
      clientFor({ ...BASE, infographic_image: { caption: 'A caption', status: 'pending' } }),
      'co-1',
    )
    expect(artifact.language).toBe('en')
    expect((artifact.hashInput as { media: { infographic_image: unknown } }).media.infographic_image).toMatchObject({
      status: 'pending',
    })
  })

  it('the hash covers the picture once it lands — a post-approval attach must be detectable', async () => {
    const queued = await loadPieceArtifact(
      clientFor({ ...BASE, infographic_image: { caption: 'A caption', status: 'pending' } }),
      'co-1',
    )
    const rendered = await loadPieceArtifact(
      clientFor({
        ...BASE,
        infographic_image: { caption: 'A caption', status: 'completed', image_url: 'https://cdn/x.png' },
      }),
      'co-1',
    )
    expect(JSON.stringify(queued.hashInput)).not.toBe(JSON.stringify(rendered.hashInput))
  })
})

describe('persistScanContent on a graphic — where an injected disclaimer is allowed to land', () => {
  it('writes `infographic_image` and NEVER `content`', async () => {
    // The trap this exists for: the generic branch updates `content`, which for a graphic would
    // replace the `'INFOGRAPHIC_FORMAT'` sentinel with the disclaimer object — taking gate.ts's own
    // classification and resolveArticleBody's refusal down with it.
    const patches: Record<string, unknown>[] = []
    const artifact = await loadPieceArtifact(
      clientFor({ ...BASE, infographic_image: { caption: 'A caption', status: 'completed' } }, (p) => patches.push(p)),
      'co-1',
    )
    await artifact.persistScanContent({
      caption: 'A caption\n\nCapital at risk.',
      [COMPLIANCE_DISCLAIMER_KEY]: { kind: 'compliance_disclaimer', items: [] },
    })

    expect(patches).toHaveLength(1)
    expect(Object.keys(patches[0])).toEqual(['infographic_image'])
    expect(patches[0]).not.toHaveProperty('content')
  })

  it('preserves the queue bookkeeping it does not own', async () => {
    // `status` / `image_url` / `attempts` belong to the graphics-queue cron. A wholesale column
    // write would silently undo whatever it landed between our read and our write.
    const patches: Record<string, unknown>[] = []
    const artifact = await loadPieceArtifact(
      clientFor(
        {
          ...BASE,
          infographic_image: { caption: 'A caption', status: 'completed', image_url: 'https://cdn/x.png', attempts: 2 },
        },
        (p) => patches.push(p),
      ),
      'co-1',
    )
    await artifact.persistScanContent({ caption: 'A caption\n\nCapital at risk.' })

    expect(patches[0].infographic_image).toMatchObject({
      caption: 'A caption\n\nCapital at risk.',
      status: 'completed',
      image_url: 'https://cdn/x.png',
      attempts: 2,
    })
  })
})
