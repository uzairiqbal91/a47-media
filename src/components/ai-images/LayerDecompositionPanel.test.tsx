import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LayerDecompositionPanel } from './LayerDecompositionPanel'

const downloadFileMock = vi.hoisted(() => vi.fn())
vi.mock('@/components/ai-videos/utils', () => ({
  downloadFile: downloadFileMock,
}))

const requestKey = '11111111-1111-4111-8111-111111111111'

function jsonResponse(body: unknown, ok = true) {
  return { ok, json: async () => body } as Response
}

describe('LayerDecompositionPanel', () => {
  beforeEach(() => {
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(requestKey)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('starts one idempotent layer job with the selected prompt and size', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ decomposition: null }))
      .mockResolvedValueOnce(jsonResponse({
        decomposition: {
          id: 'job-1', status: 'queued', size: '1.5K',
          expected_asset_count: null, error_message: null,
        },
      }))
    vi.stubGlobal('fetch', fetchMock)

    render(<LayerDecompositionPanel startEndpoint="/api/v1/ai-images/image-1/decompositions" />)
    await screen.findByRole('button', { name: 'Split into layers' })
    fireEvent.change(screen.getByPlaceholderText(/describe which elements/i), {
      target: { value: 'Separate the presenter and headline' },
    })
    fireEvent.change(screen.getByLabelText('Output size'), { target: { value: '1.5K' } })
    fireEvent.click(screen.getByRole('button', { name: 'Split into layers' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/v1/ai-images/image-1/decompositions', {
      cache: 'no-store',
    })
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/ai-images/image-1/decompositions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Separate the presenter and headline',
        size: '1.5K',
        requestKey,
      }),
    })
    expect(await screen.findByText('Splitting and saving layers…')).toBeInTheDocument()
  })

  it('does not describe an unknown provider outcome as a failed or refundable job', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(jsonResponse({ decomposition: null }))
      .mockResolvedValueOnce(jsonResponse({
        decomposition: {
          id: 'job-unknown', status: 'provider_unknown', size: 'auto',
          expected_asset_count: null, error_message: null,
        },
      })))

    render(<LayerDecompositionPanel startEndpoint="/api/start" />)
    await screen.findByRole('button', { name: 'Split into layers' })
    fireEvent.click(screen.getByRole('button', { name: 'Split into layers' }))

    expect(await screen.findByText('Provider outcome needs reconciliation')).toBeInTheDocument()
    expect(screen.getByText(/usage stays held/i)).toBeInTheDocument()
    expect(screen.queryByText('Layer split failed')).not.toBeInTheDocument()
  })

  it('restores a completed decomposition when the panel is reopened', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        decomposition: {
          id: 'job-ready', status: 'ready', size: 'auto',
          expected_asset_count: 2, error_message: null,
        },
      }))
      .mockResolvedValueOnce(jsonResponse({
        decomposition: {
          id: 'job-ready', status: 'ready', size: 'auto',
          expected_asset_count: 2, error_message: null,
        },
        assets: [
          {
            id: 'base-1', kind: 'base', z_index: 0, name: null, description: null,
            width: 1024, height: 1024, output_format: 'png',
            bounding_box_absolute: null, bounding_box_normalized: null,
            byte_size: 100, url: '/base.png',
          },
          {
            id: 'layer-1', kind: 'layer', z_index: 1, name: 'Presenter', description: null,
            width: 500, height: 800, output_format: 'png',
            bounding_box_absolute: [100, 100, 600, 900],
            bounding_box_normalized: [98, 98, 586, 879],
            byte_size: 50, url: '/presenter.png',
          },
        ],
      }))
    vi.stubGlobal('fetch', fetchMock)

    render(<LayerDecompositionPanel startEndpoint="/api/v1/ai-images/image-1/decompositions" />)

    expect(await screen.findByText('Presenter')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /download layer bundle/i })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/v1/ai-images/image-1/decompositions', {
      cache: 'no-store',
    })
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/v1/ai-images/decompositions/job-ready', {
      cache: 'no-store',
    })
  })

  it('keeps the current ready bundle visible when queueing another split fails', async () => {
    const ready = {
      id: 'job-ready', status: 'ready', prompt: null, size: 'auto',
      expected_asset_count: 2, error_message: null,
      created_at: '2026-09-08T01:00:00Z', completed_at: '2026-09-08T01:01:00Z',
    }
    const assets = [
      {
        id: 'base-1', kind: 'base', z_index: 0, name: null, description: null,
        width: 1024, height: 1024, output_format: 'png',
        bounding_box_absolute: null, bounding_box_normalized: null,
        byte_size: 100, url: '/base.png',
      },
      {
        id: 'layer-1', kind: 'layer', z_index: 1, name: 'Presenter', description: null,
        width: 500, height: 800, output_format: 'png',
        bounding_box_absolute: [100, 100, 600, 900],
        bounding_box_normalized: [98, 98, 586, 879],
        byte_size: 50, url: '/presenter.png',
      },
    ]
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ decomposition: ready, decompositions: [ready] }))
      .mockResolvedValueOnce(jsonResponse({ decomposition: ready, assets }))
      .mockResolvedValueOnce(jsonResponse({ error: 'Queue unavailable' }, false))
    vi.stubGlobal('fetch', fetchMock)

    render(<LayerDecompositionPanel startEndpoint="/api/start" />)
    expect(await screen.findByText('Presenter')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/describe which elements/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Create another split' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start new split' }))

    expect(await screen.findByText('Queue unavailable')).toBeInTheDocument()
    expect(screen.getByText('Presenter')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /download layer bundle/i })).toBeInTheDocument()
  })

  it('shows failed history without hiding an older ready bundle', async () => {
    const failed = {
      id: 'job-failed', status: 'failed', prompt: 'Only the towers', size: 'auto',
      expected_asset_count: null, error_message: 'Provider rejected the split',
      created_at: '2026-09-08T02:00:00Z', completed_at: '2026-09-08T02:01:00Z',
      billing: { status: 'released', credits_charged: 0 },
    }
    const ready = {
      id: 'job-ready', status: 'ready', prompt: null, size: '1.5K',
      expected_asset_count: 2, error_message: null,
      created_at: '2026-09-08T01:00:00Z', completed_at: '2026-09-08T01:01:00Z',
      billing: { status: 'charged', credits_charged: 1 },
    }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ decomposition: failed, decompositions: [failed, ready] }))
      .mockResolvedValueOnce(jsonResponse({ decomposition: failed, assets: [] }))
      .mockResolvedValueOnce(jsonResponse({
        decomposition: ready,
        assets: [
          {
            id: 'base-old', kind: 'base', z_index: 0, name: null, description: null,
            width: 1024, height: 1024, output_format: 'png',
            bounding_box_absolute: null, bounding_box_normalized: null,
            byte_size: 100, url: '/base-old.png',
          },
          {
            id: 'layer-old', kind: 'layer', z_index: 1, name: 'Older presenter', description: null,
            width: 500, height: 800, output_format: 'png',
            bounding_box_absolute: [100, 100, 600, 900],
            bounding_box_normalized: [98, 98, 586, 879],
            byte_size: 50, url: '/older-presenter.png',
          },
        ],
      }))
    vi.stubGlobal('fetch', fetchMock)

    render(<LayerDecompositionPanel startEndpoint="/api/start" />)
    expect(await screen.findByText('Layer split failed')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Saved splits'), { target: { value: 'job-ready' } })

    expect(await screen.findByText('Older presenter')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /download layer bundle/i })).toBeInTheDocument()
  })

  it('explains BytePlus moderation failures without exposing raw provider JSON', async () => {
    const failed = {
      id: 'job-moderated', status: 'failed', prompt: null, size: 'auto',
      expected_asset_count: null,
      error_message: 'Seedream layer decomposition error 400: {"error":{"code":"OutputImageSensitiveContentDetected.PolicyViolation","message":"The output image may be related to copyright restrictions"}}',
      created_at: '2026-09-08T02:00:00Z', completed_at: '2026-09-08T02:01:00Z',
      billing: { status: 'released', credits_charged: 0 },
    }
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(jsonResponse({ decomposition: failed, decompositions: [failed] }))
      .mockResolvedValueOnce(jsonResponse({ decomposition: failed, assets: [] })))

    render(<LayerDecompositionPanel startEndpoint="/api/start" />)

    expect(await screen.findByText('BytePlus blocked this layer split')).toBeInTheDocument()
    expect(screen.getByText(/content or copyright policy/i)).toBeInTheDocument()
    expect(screen.getByText(/temporary \$0\.55 hold was returned/i)).toBeInTheDocument()
    expect(screen.queryByText(/OutputImageSensitiveContentDetected/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create another split' })).toBeInTheDocument()
  })

  it('explains an unprocessable image rejection without exposing raw provider JSON', async () => {
    const failed = {
      id: 'job-invalid-image', status: 'failed', prompt: null, size: 'auto',
      expected_asset_count: null,
      error_message: 'Seedream layer decomposition error 400: {"error":{"code":"InvalidParameter","message":"The parameter `image` specified in the request are not valid: the image content could not be processed for layer decomposition."}}',
      created_at: '2026-09-09T02:52:52Z', completed_at: '2026-09-09T02:53:02Z',
      billing: { status: 'released', credits_charged: 0 },
    }
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(jsonResponse({ decomposition: failed, decompositions: [failed] }))
      .mockResolvedValueOnce(jsonResponse({ decomposition: failed, assets: [] })))

    render(<LayerDecompositionPanel startEndpoint="/api/start" />)

    expect(await screen.findByText('BytePlus could not process this image')).toBeInTheDocument()
    expect(screen.getByText(/no layers were created/i)).toBeInTheDocument()
    expect(screen.getByText(/temporary \$0\.55 hold was returned/i)).toBeInTheDocument()
    expect(screen.queryByText(/InvalidParameter/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create another split' })).toBeInTheDocument()
  })

  it('requires a second click to start another split and supports cancelling the form', async () => {
    const ready = {
      id: 'job-ready', status: 'ready', prompt: null, size: 'auto',
      expected_asset_count: 1, error_message: null,
      created_at: '2026-09-08T01:00:00Z', completed_at: '2026-09-08T01:01:00Z',
    }
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(jsonResponse({ decomposition: ready, decompositions: [ready] }))
      .mockResolvedValueOnce(jsonResponse({
        decomposition: ready,
        assets: [{
          id: 'base-1', kind: 'base', z_index: 0, name: null, description: null,
          width: 1024, height: 1024, output_format: 'png',
          bounding_box_absolute: null, bounding_box_normalized: null,
          byte_size: 100, url: '/base.png',
        }],
      })))

    render(<LayerDecompositionPanel startEndpoint="/api/start" />)
    await screen.findByRole('button', { name: 'Create another split' })
    expect(screen.queryByRole('button', { name: 'Start new split' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Create another split' }))
    expect(screen.getByRole('button', { name: 'Start new split' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('button', { name: 'Start new split' })).not.toBeInTheDocument()
  })

  it('guards against duplicate submissions before React has rerendered the button', async () => {
    let resolvePost: ((response: Response) => void) | undefined
    const post = new Promise<Response>(resolve => { resolvePost = resolve })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ decomposition: null, decompositions: [] }))
      .mockReturnValue(post)
    vi.stubGlobal('fetch', fetchMock)

    render(<LayerDecompositionPanel startEndpoint="/api/start" />)
    const button = await screen.findByRole('button', { name: 'Split into layers' })
    fireEvent.click(button)
    fireEvent.click(button)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    resolvePost?.(jsonResponse({
      decomposition: {
        id: 'job-one', status: 'queued', size: 'auto', reused: false,
        created_at: '2026-09-08T03:00:00Z',
      },
    }))
    expect(await screen.findByText('Splitting and saving layers…')).toBeInTheDocument()
  })

  it('downloads an individual layer using downloadFile with a real filename', async () => {
    const ready = {
      id: 'job-ready', status: 'ready', prompt: null, size: 'auto',
      expected_asset_count: 2, error_message: null,
      created_at: '2026-09-08T01:00:00Z', completed_at: '2026-09-08T01:01:00Z',
    }
    const assets = [
      {
        id: 'base-1', kind: 'base', z_index: 0, name: null, description: null,
        width: 1024, height: 1024, output_format: 'png',
        bounding_box_absolute: null, bounding_box_normalized: null,
        byte_size: 100, url: 'https://storage.example/base.png',
      },
      {
        id: 'layer-1', kind: 'layer', z_index: 1, name: 'Presenter', description: null,
        width: 500, height: 800, output_format: 'png',
        bounding_box_absolute: [100, 100, 600, 900],
        bounding_box_normalized: [98, 98, 586, 879],
        byte_size: 50, url: 'https://storage.example/layer-1.png',
      },
    ]
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ decomposition: ready, decompositions: [ready] }))
      .mockResolvedValueOnce(jsonResponse({ decomposition: ready, assets }))
    vi.stubGlobal('fetch', fetchMock)

    render(<LayerDecompositionPanel startEndpoint="/api/start" />)
    await screen.findByText('Presenter')

    downloadFileMock.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Download Presenter' }))
    expect(downloadFileMock).toHaveBeenCalledWith('https://storage.example/layer-1.png', 'layer-1.png')

    downloadFileMock.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Download base' }))
    expect(downloadFileMock).toHaveBeenCalledWith('https://storage.example/base.png', 'base-image.png')
  })
})
