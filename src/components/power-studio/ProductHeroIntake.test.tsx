import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProductHeroIntake } from './ProductHeroIntake'

const push = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}))

const PLAN = {
  productName: 'Ray-Ban SP 3016',
  marks: ['color: Gold'],
  surface: 'dark velvet',
  light: 'One light from the upper left',
  cameraMove: 'slow orbit' as const,
  hand: false,
  ratio: '9:16' as const,
  durationSeconds: 5,
  prompt: 'Vertical 9:16 hero prompt',
  productPhotoUrl: 'https://signed.test/product.jpg',
  productPhotoError: null,
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('ProductHeroIntake', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    push.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  it('opens the photo upload when the shop asks for a screenshot', async () => {
    fetchMock.mockResolvedValue(json({
      error: 'Allbirds didn’t let Studio read that page. Take the link out of your idea and upload a screenshot of the item instead.',
    }, 422))
    render(<ProductHeroIntake open onOpenChange={() => {}} />)
    fireEvent.change(screen.getByLabelText('Product URL'), {
      target: { value: 'https://www.allbirds.com/products/runner' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Read the page' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Allbirds')
    expect(screen.getByLabelText('Shot plan')).toBeInTheDocument()
    expect(screen.getByLabelText('Upload product photo')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open canvas' })).toBeDisabled()
  })

  it('shows the hero template and a photo upload when the page cannot be opened', async () => {
    fetchMock.mockResolvedValue(json({ error: 'This page could not be opened.' }, 422))
    render(<ProductHeroIntake open onOpenChange={() => {}} />)
    fireEvent.change(screen.getByLabelText('Product URL'), {
      target: { value: 'https://shop.example/glasses' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Read the page' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('This page could not be opened.')
    expect(screen.getByLabelText('Shot plan')).toBeInTheDocument()
    expect((screen.getByLabelText('Product hero prompt') as HTMLTextAreaElement).value).toContain(
      'Vertical 9:16',
    )
    expect(screen.getByLabelText('Upload product photo')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open canvas' })).toBeDisabled()
  })

  it('opens a canvas from an uploaded photo and the template prompt', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/ai-videos/product-hero-brief') {
        return json({ error: 'This page could not be opened.' }, 422)
      }
      if (url === '/api/v1/ai-images/upload-reference') return json({ url: 'https://signed.test/manual.jpg' })
      if (url === '/api/power-studio/projects' && init?.method === 'POST') {
        return json({ project: { id: 'ps-hero-manual' } })
      }
      return json({ error: `unmocked ${url}` }, 500)
    })

    render(<ProductHeroIntake open onOpenChange={() => {}} />)
    fireEvent.change(screen.getByLabelText('Product URL'), {
      target: { value: 'https://www.farfetch.com/item' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Read the page' }))
    expect(await screen.findByLabelText('Product hero prompt')).toBeInTheDocument()
    const file = new File(['photo'], 'shoe.jpg', { type: 'image/jpeg' })
    fireEvent.change(screen.getByLabelText('Upload product photo'), { target: { files: [file] } })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Open canvas' })).toBeEnabled()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Open canvas' }))

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/dashboard/power-studio/ps-hero-manual')
    })
    const createCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === '/api/power-studio/projects' &&
        (init as RequestInit | undefined)?.method === 'POST',
    )
    const body = JSON.parse(String((createCall![1] as RequestInit).body))
    expect(body.templateId).toBe('product_hero')
    expect(body.graphState.nodes.find((n: { id: string }) => n.id === 'prompt-hero').data.text).toContain(
      'product hero',
    )
    expect(
      body.graphState.nodes.find((n: { id: string }) => n.id === 'uploadImage-product').data.previewUrl,
    ).toBe('https://signed.test/manual.jpg')
  })

  it('keeps Open canvas disabled when the product photo failed to save', async () => {
    fetchMock.mockResolvedValue(
      json({
        ...PLAN,
        productPhotoUrl: null,
        productPhotoError: 'This page has no product photo we can save.',
      }),
    )
    render(<ProductHeroIntake open onOpenChange={() => {}} />)
    fireEvent.change(screen.getByLabelText('Product URL'), {
      target: { value: 'https://shop.example/glasses' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Read the page' }))
    expect(await screen.findByLabelText('Shot plan')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open canvas' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent(/no product photo/)
  })

  it('opens a Power Studio project with the plan prompt and product photo', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/ai-videos/product-hero-brief') return json(PLAN)
      if (url === '/api/power-studio/projects' && init?.method === 'POST') {
        return json({ project: { id: 'ps-hero-1' } })
      }
      return json({ error: `unmocked ${url}` }, 500)
    })

    render(<ProductHeroIntake open onOpenChange={() => {}} />)
    fireEvent.change(screen.getByLabelText('Product URL'), {
      target: { value: 'https://shop.example/glasses' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Read the page' }))
    expect(await screen.findByLabelText('Shot plan')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Locked' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open canvas' }))

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith('/dashboard/power-studio/ps-hero-1')
    })
    const createCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === '/api/power-studio/projects' &&
        (init as RequestInit | undefined)?.method === 'POST',
    )
    const body = JSON.parse(String((createCall![1] as RequestInit).body))
    expect(body.templateId).toBe('product_hero')
    expect(body.name).toContain('Ray-Ban')
    expect(body.graphState.nodes.find((n: { id: string }) => n.id === 'prompt-hero').data.text).toContain(
      'locked macro',
    )
    expect(
      body.graphState.nodes.find((n: { id: string }) => n.id === 'uploadImage-product').data
        .previewUrl,
    ).toBe('https://signed.test/product.jpg')
  })
})
