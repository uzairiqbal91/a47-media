import { describe, expect, it } from 'vitest'
import {
  MAX_VISUAL_SYSTEM_ASSETS,
  resolveApprovedVisualSystem,
  resolveColourTokens,
  resolveTypographyToken,
  selectVisualSystemAssets,
  type BrandAssetCandidate,
  type VisualEvidence,
} from '../resolved-visual-system'

const imageEvidence: VisualEvidence = {
  kind: 'image_analysis',
  sourceId: 'asset-1',
  confidence: 'medium',
}

describe('selectVisualSystemAssets', () => {
  it('is recent-first, deterministic, image-only, and capped at twelve', () => {
    const assets: BrandAssetCandidate[] = Array.from({ length: 15 }, (_, index) => ({
      id: `asset-${String(index).padStart(2, '0')}`,
      createdAt: new Date(Date.UTC(2026, 6, index + 1)).toISOString(),
      kind: 'image',
      ingestRunId: 'run-1',
      isUsable: true,
    }))
    assets.push({
      id: 'logo-newer',
      createdAt: '2026-08-01T00:00:00.000Z',
      kind: 'logo',
      ingestRunId: null,
    })

    const selected = selectVisualSystemAssets(assets)

    expect(selected).toHaveLength(MAX_VISUAL_SYSTEM_ASSETS)
    expect(selected[0].id).toBe('asset-14')
    expect(selected.at(-1)?.id).toBe('asset-03')
    expect(selected.some((asset) => asset.kind === 'logo')).toBe(false)
  })

  it('uses the asset id as a stable tiebreak and retains text-heavy layout evidence', () => {
    const selected = selectVisualSystemAssets([
      {
        id: 'b',
        createdAt: '2026-07-20T00:00:00.000Z',
        kind: 'image',
        ingestRunId: 'run-1',
        isUsable: true,
        textDensity: 0.9,
      },
      {
        id: 'a',
        createdAt: '2026-07-20T00:00:00.000Z',
        kind: 'image',
        ingestRunId: 'run-1',
        isUsable: true,
        textDensity: 0,
      },
    ])

    expect(selected.map((asset) => asset.id)).toEqual(['a', 'b'])
  })
})

describe('resolveTypographyToken', () => {
  it('does not accept an exact family claim from flattened image evidence', () => {
    const token = resolveTypographyToken({
      role: 'heading',
      claimedFamily: 'Helvetica Neue',
      mappedFamily: 'Inter',
      characteristics: { classification: 'sans_serif', weight: 'bold' },
      evidence: [imageEvidence],
    })

    expect(token.family).toBe('Inter')
    expect(token.familyMatch).toBe('mapped')
  })

  it('accepts an exact family when verified CSS supports it', () => {
    const token = resolveTypographyToken({
      role: 'heading',
      claimedFamily: 'Sora',
      mappedFamily: 'Inter',
      evidence: [
        imageEvidence,
        { kind: 'website_css', sourceId: 'https://brand.example', confidence: 'high' },
      ],
    })

    expect(token.family).toBe('Sora')
    expect(token.familyMatch).toBe('exact')
    expect(token.evidence).toEqual([
      { kind: 'website_css', sourceId: 'https://brand.example', confidence: 'high' },
    ])
  })
})

describe('resolveColourTokens', () => {
  it('normalises, deduplicates, rejects invented values, and preserves provenance', () => {
    const tokens = resolveColourTokens([
      {
        hex: '#ABC',
        evidence: [{ kind: 'website_css', sourceId: 'site', confidence: 'high' }],
      },
      { hex: '#aabbcc', evidence: [imageEvidence] },
      { hex: 'warm red', evidence: [imageEvidence] },
    ])

    expect(tokens).toEqual([
      {
        role: 'primary',
        hex: '#aabbcc',
        evidence: [
          { kind: 'website_css', sourceId: 'site', confidence: 'high' },
          imageEvidence,
        ],
      },
    ])
  })
})

describe('resolveApprovedVisualSystem', () => {
  const guideline = {
    id: 'guideline-v7',
    isApproved: true,
    jsonPayload: {
      sections: {
        section_16: {
          fields: {
            'section_16.palette': { value: ['#ff0000', '#0000ff'] },
            'section_16.composition': { value: 'Asymmetric editorial grid' },
            'section_16.photography_style': { value: 'Hard flash' },
            'section_16.mood': { value: 'Urgent' },
            'section_16.recurring_subjects': { value: ['people', 'architecture'] },
          },
        },
      },
    },
  }

  it('uses only approved §16 and evidence-backed colours', () => {
    const system = resolveApprovedVisualSystem({
      workspaceId: 'workspace-1',
      guideline,
      resolvedAt: '2026-07-28T00:00:00.000Z',
      selectedAssets: [
        {
          id: 'asset-1',
          createdAt: '2026-07-27T00:00:00.000Z',
          kind: 'image',
          ingestRunId: 'run-1',
        },
      ],
      colourCandidates: [
        { hex: '#0000ff', evidence: [imageEvidence] },
        // Approved §16 asks for red, but no deterministic evidence supports it.
        { hex: '#00ff00', evidence: [imageEvidence] },
      ],
      typography: [],
    })

    expect(system.guidelineVersionId).toBe('guideline-v7')
    expect(system.supportingAssetIds).toEqual(['asset-1'])
    expect(system.colours.map((colour) => colour.hex)).toEqual(['#0000ff', '#00ff00'])
    expect(system.colours.map((colour) => colour.hex)).not.toContain('#ff0000')
    expect(system.composition).toBe('Asymmetric editorial grid')
  })

  it('rejects a draft guideline snapshot', () => {
    expect(() =>
      resolveApprovedVisualSystem({
        workspaceId: 'workspace-1',
        guideline: { ...guideline, isApproved: false },
        resolvedAt: '2026-07-28T00:00:00.000Z',
        selectedAssets: [],
        colourCandidates: [],
        typography: [],
      }),
    ).toThrow(/approved guideline/)
  })
})
