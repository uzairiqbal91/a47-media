import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const approvedMock = vi.fn()
const websiteMock = vi.fn()

vi.mock('@/lib/clients/editorial-guideline-persistence', () => ({
  getCurrentApprovedVersion: (...args: unknown[]) => approvedMock(...args),
}))
vi.mock('@/lib/ingest/website', () => ({
  extractWebsiteBrand: (...args: unknown[]) => websiteMock(...args),
}))

import { loadResolvedVisualSystem } from '../load-resolved-visual-system'

const WORKSPACE = 'workspace-1'
const GUIDELINE = {
  id: 'guideline-v3',
  is_approved: true,
  json_payload: {
    sections: {
      section_16: {
        fields: {
          'section_16.palette': { value: ['#123456', '#ff0060'] },
          'section_16.typography': { value: 'Sora, geometric sans, bold headings' },
          'section_16.composition': { value: 'Asymmetric grid' },
          'section_16.photography_style': { value: 'Hard flash' },
          'section_16.mood': { value: 'Editorial' },
          'section_16.recurring_subjects': { value: ['people'] },
        },
      },
    },
  },
}

async function imageBlob(red: number, green: number, blue: number): Promise<Blob> {
  const buffer = await sharp({
    create: {
      width: 32,
      height: 32,
      channels: 3,
      background: { r: red, g: green, b: blue },
    },
  })
    .png()
    .toBuffer()
  return new Blob([Uint8Array.from(buffer)])
}

function makeClient(input: {
  assets?: unknown[]
  websiteRun?: unknown
  downloadByPath?: Record<string, Blob | Error>
  assetError?: { message: string } | null
}) {
  const workspaceFilters: Array<[string, unknown]> = []
  const assets = input.assets ?? []

  const client = {
    from(table: string) {
      const builder: Record<string, unknown> = {}
      builder.select = () => builder
      builder.eq = (column: string, value: unknown) => {
        if (column === 'client_workspace_id') workspaceFilters.push([table, value])
        return builder
      }
      builder.order = () => builder
      builder.limit = () =>
        table === 'brand_kit_assets'
          ? Promise.resolve({ data: assets, error: input.assetError ?? null })
          : builder
      builder.maybeSingle = () =>
        Promise.resolve({ data: input.websiteRun ?? null, error: null })
      return builder
    },
    storage: {
      from() {
        return {
          async download(path: string) {
            const result = input.downloadByPath?.[path]
            return result instanceof Error
              ? { data: null, error: { message: result.message } }
              : { data: result ?? null, error: result ? null : { message: 'missing' } }
          },
        }
      },
    },
  }

  return { client: client as never, workspaceFilters }
}

beforeEach(() => {
  vi.clearAllMocks()
  approvedMock.mockResolvedValue(GUIDELINE)
  websiteMock.mockResolvedValue({
    url: 'https://brand.example',
    title: 'Brand',
    description: null,
    colors: ['#123456'],
    fonts: ['Sora'],
    logoUrl: null,
    tokens: {},
  })
})

describe('loadResolvedVisualSystem', () => {
  it('loads approved §16, private assets, and verified website evidence', async () => {
    const blob = await imageBlob(255, 0, 96)
    const { client, workspaceFilters } = makeClient({
      assets: [
        {
          id: 'asset-1',
          storage_path: 'workspace-1/kit-1/a.png',
          created_at: '2026-07-28T00:00:00.000Z',
          kind: 'image',
          ingest_run_id: 'run-1',
          is_usable: true,
          text_density: 0,
        },
      ],
      websiteRun: { source_ref: 'https://brand.example' },
      downloadByPath: { 'workspace-1/kit-1/a.png': blob },
    })

    const result = await loadResolvedVisualSystem(client, WORKSPACE, {
      resolvedAt: '2026-07-28T01:00:00.000Z',
    })

    expect(result.system.guidelineVersionId).toBe('guideline-v3')
    expect(result.system.supportingAssetIds).toEqual(['asset-1'])
    expect(result.system.colours[0]).toMatchObject({ hex: '#123456' })
    expect(result.system.typography[0]).toMatchObject({
      family: 'Sora',
      familyMatch: 'exact',
    })
    expect(result.debug.websiteEvidenceLoaded).toBe(true)
    expect(result.debug.warnings).toEqual([])
    expect(workspaceFilters).toEqual([
      ['brand_kit_assets', WORKSPACE],
      ['brand_kit_ingest_runs', WORKSPACE],
    ])
  })

  it('records a stale/missing object and excludes it from supporting assets', async () => {
    websiteMock.mockRejectedValue(new Error('website offline'))
    const { client } = makeClient({
      assets: [
        {
          id: 'missing-asset',
          storage_path: 'workspace-1/kit-1/missing.png',
          created_at: '2026-07-28T00:00:00.000Z',
          kind: 'image',
          ingest_run_id: 'run-1',
          is_usable: true,
          text_density: 0,
        },
      ],
      websiteRun: { source_ref: 'https://brand.example' },
      downloadByPath: {
        'workspace-1/kit-1/missing.png': new Error('object not found'),
      },
    })

    const result = await loadResolvedVisualSystem(client, WORKSPACE)

    expect(result.debug.selectedAssetIds).toEqual(['missing-asset'])
    expect(result.debug.analysedAssetIds).toEqual([])
    expect(result.system.supportingAssetIds).toEqual([])
    expect(result.debug.warnings).toEqual([
      'asset_download_failed:missing-asset',
      'website_evidence_unavailable',
    ])
    expect(result.system.typography[0].familyMatch).toBe('mapped')
  })

  it('rejects workspaces without an approved guideline before reading assets', async () => {
    approvedMock.mockResolvedValue(null)
    const { client, workspaceFilters } = makeClient({})

    await expect(loadResolvedVisualSystem(client, WORKSPACE)).rejects.toThrow(
      /no approved editorial guideline/,
    )
    expect(workspaceFilters).toEqual([])
  })

  it('fails explicitly when the workspace-scoped asset query fails', async () => {
    const { client } = makeClient({
      assetError: { message: 'permission denied' },
    })

    await expect(loadResolvedVisualSystem(client, WORKSPACE)).rejects.toThrow(
      /Failed to load brand assets/,
    )
  })
})
