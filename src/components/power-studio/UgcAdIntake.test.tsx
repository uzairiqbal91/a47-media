import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UgcAdIntake } from './UgcAdIntake'

const push = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}))

const brief = {
  reason: 'It cuts the morning rush.',
  durationSec: 8,
  productName: 'Rush soap',
  personName: 'Mina',
  whyFilming: 'She is late.',
  tone: 'Plain',
  personCard: '32, grey hoodie, chipped nail',
  room: 'A small bathroom',
  prompt: 'locked prompt',
  characterPrompt: 'Character sheet',
  slices: [
    {
      startSec: 0,
      endSec: 4,
      camera: 'Phone on the sink',
      action: 'She rushes',
      line: 'Mornings run long.',
      emotion: 'rushed',
      tone: 'flat',
      pace: 'quick',
    },
    {
      startSec: 4,
      endSec: 8,
      camera: 'Closer phone',
      action: 'She holds it',
      line: 'This soap ends it.',
      emotion: 'relieved',
      tone: 'warm',
      pace: 'easy',
    },
  ],
  character: {
    age: '32',
    skin: 'warm medium skin',
    hair: 'dark hair tied up',
    mark: 'a chipped nail',
    accessory: 'a hair tie',
    occupation: 'nurse',
    personality: 'direct',
    outfit: 'a grey hoodie',
    palette: ['grey', 'white', 'brown', 'steel', 'blue'] as [
      string,
      string,
      string,
      string,
      string,
    ],
    expressions: ['Neutral', 'Soft smile', 'rushed', 'relieved', 'talking'] as [
      string,
      string,
      string,
      string,
      string,
    ],
    note: 'Mornings run long.',
  },
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('UgcAdIntake', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    push.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  it('reads a product page and shows the free script before opening the canvas', async () => {
    fetchMock.mockResolvedValue(
      json({
        brief,
        productPhotoUrl: 'https://signed.test/product.jpg',
        productPhotoError: null,
      }),
    )

    render(<UgcAdIntake open onOpenChange={() => {}} />)
    fireEvent.change(screen.getByLabelText('Product page link'), {
      target: { value: 'https://shop.example/soap' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Read the page' }))

    expect(await screen.findByText(/It cuts the morning rush/)).toBeInTheDocument()
    expect(screen.getByLabelText('Line 1')).toHaveValue('Mornings run long.')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/ai-videos/ugc-brief')
  })

  it('opens a Power Studio project with the brief prompt and product photo', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/ai-videos/ugc-brief') {
        return json({
          brief,
          productPhotoUrl: 'https://signed.test/product.jpg',
          productPhotoError: null,
          productSize: { heightCm: 7.3, widthCm: 4.4, depthCm: 4.5, source: 'photo' },
        })
      }
      if (url === '/api/power-studio/projects' && init?.method === 'POST') {
        return json({ project: { id: 'ps-ugc-1' } })
      }
      return json({ error: `unmocked ${url}` }, 500)
    })

    render(<UgcAdIntake open onOpenChange={() => {}} />)
    fireEvent.change(screen.getByLabelText('Product page link'), {
      target: { value: 'https://shop.example/soap' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Read the page' }))
    expect(await screen.findByText(/It cuts the morning rush/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open canvas' }))

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/dashboard/power-studio/ps-ugc-1')
    })
    const createCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === '/api/power-studio/projects' &&
        (init as RequestInit | undefined)?.method === 'POST',
    )
    expect(createCall).toBeTruthy()
    const body = JSON.parse(String((createCall![1] as RequestInit).body))
    expect(body.templateId).toBe('ugc_ad')
    expect(body.name).toContain('Rush soap')
    expect(body.graphState.nodes.find((n: { id: string }) => n.id === 'prompt-ugc').data.text).toBe(
      'locked prompt',
    )
    expect(
      body.graphState.nodes.find((n: { id: string }) => n.id === 'uploadImage-product').data
        .previewUrl,
    ).toBe('https://signed.test/product.jpg')
    expect(
      body.graphState.nodes.find((n: { id: string }) => n.id === 'uploadImage-product').data.options,
    ).toMatchObject({ heightCm: 7.3, widthCm: 4.4, depthCm: 4.5, sizeSource: 'photo' })
  })

  it('surfaces a plain error when the page cannot be read', async () => {
    fetchMock.mockResolvedValue(json({ error: 'That page could not be opened.' }, 422))
    render(<UgcAdIntake open onOpenChange={() => {}} />)
    fireEvent.change(screen.getByLabelText('Product page link'), {
      target: { value: 'https://shop.example/missing' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Read the page' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be opened/)
  })
})
