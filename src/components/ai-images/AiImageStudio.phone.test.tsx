import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'
import type { AutoImagePlan } from '@/lib/ai/ai-image-auto-plan'

vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => true }))

const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => toastError(...args) } }))

import { AiImageStudio } from './AiImageStudio'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

afterEach(() => {
  vi.unstubAllGlobals()
  toastError.mockReset()
})

const autoPlan: AutoImagePlan = {
  version: 1,
  inputFingerprint: 'b'.repeat(64),
  model: 'nano-banana-flash',
  aspectRatio: '1:1',
  quality: '',
  size: '1:1',
  imageCount: 1,
  reasonCode: 'fast_single_image',
  reason: 'Best for fast, cost-efficient single-image creation.',
  warnings: [],
  estimatedCredits: 1,
  source: 'ai',
}

const gptAutoPlan: AutoImagePlan = {
  ...autoPlan,
  inputFingerprint: 'c'.repeat(64),
  model: 'gpt-image-2',
  aspectRatio: '16:9',
  quality: 'high',
  size: '16:9',
  reasonCode: 'prompt_fidelity',
  reason: 'Best for precise prompt following and detailed single images.',
  warnings: ['Fine-detail generation can take longer.'],
}

describe('AiImageStudio phone generation', () => {
  it('uses one Auto state machine inside the creation sheet', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ plan: autoPlan }), { status: 200 }),
    ))

    render(<AiImageStudio initialImages={[]} />)
    await user.click(screen.getByRole('button', { name: 'Create images' }))

    expect(screen.getAllByRole('textbox', { name: 'Describe your image' })).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Choose image model' })).toHaveTextContent('Auto')
    const prompt = screen.getByRole('textbox', { name: 'Describe your image' })
    await user.type(prompt, 'A quick square newsroom graphic')
    await user.click(screen.getByRole('button', { name: 'Configure' }))

    expect(await screen.findByRole('region', { name: 'Automatic image configuration' })).toBeVisible()
    expect(screen.getByRole('dialog', { name: 'New image' })).toBeVisible()
    expect(screen.getByRole('button', { name: /^Generate 1 image/ })).toBeEnabled()

    await user.type(prompt, ' revised')
    expect(screen.queryByRole('region', { name: 'Automatic image configuration' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Configure' })).toBeEnabled()
  })

  it('preserves reference order and invalidates phone plans after reference changes', async () => {
    const user = userEvent.setup()
    const uploadedUrls = [
      'https://media.example/one.png',
      'https://media.example/two.png',
      'https://media.example/two.png',
      'https://media.example/one.png',
    ]
    let uploadIndex = 0
    const fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input === '/api/v1/ai-images/upload-reference') {
        return new Response(JSON.stringify({ url: uploadedUrls[uploadIndex++] }), { status: 200 })
      }
      if (input === '/api/v1/ai-images/configure') {
        const request = JSON.parse(String(init?.body)) as { imageCount: number }
        return new Response(JSON.stringify({
          plan: {
            ...autoPlan,
            model: 'seedream',
            aspectRatio: '',
            quality: '',
            size: '2K',
            imageCount: request.imageCount,
            estimatedCredits: request.imageCount,
          },
        }), { status: 200 })
      }
      throw new Error(`Unexpected fetch: ${String(input)}`)
    })
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio initialImages={[]} />)
    await user.click(screen.getByRole('button', { name: 'Create images' }))
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A phone image')
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    expect(input).not.toBeNull()
    await user.upload(input!, [
      new File(['one'], 'one.png', { type: 'image/png' }),
      new File(['two'], 'two.png', { type: 'image/png' }),
    ])
    await user.click(screen.getByRole('button', { name: 'Configure' }))

    expect(await screen.findByRole('region', { name: 'Automatic image configuration' })).toBeVisible()
    let configureCalls = fetch.mock.calls.filter(([input]) => input === '/api/v1/ai-images/configure')
    expect(JSON.parse(String(configureCalls[0][1]?.body))).toEqual({
      prompt: 'A phone image',
      referenceImages: uploadedUrls.slice(0, 2),
      imageCount: 1,
    })

    await user.click(screen.getByRole('button', { name: 'Clear all' }))
    expect(screen.queryByRole('region', { name: 'Automatic image configuration' })).not.toBeInTheDocument()

    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, [
      new File(['two'], 'two-again.png', { type: 'image/png' }),
      new File(['one'], 'one-again.png', { type: 'image/png' }),
    ])
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    expect(await screen.findByRole('region', { name: 'Automatic image configuration' })).toBeVisible()
    configureCalls = fetch.mock.calls.filter(([request]) => request === '/api/v1/ai-images/configure')
    expect(JSON.parse(String(configureCalls[1][1]?.body)).referenceImages).toEqual([
      uploadedUrls[2],
      uploadedUrls[3],
    ])

  })

  it('generates from the phone sheet with the exact displayed Auto plan', async () => {
    const user = userEvent.setup()
    const fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input === '/api/v1/ai-images/configure') {
        return new Response(JSON.stringify({ plan: gptAutoPlan }), { status: 200 })
      }
      if (input === '/api/v1/ai-images' && init?.method === 'POST') {
        return new Response(JSON.stringify({ images: [] }), { status: 200 })
      }
      if (input === '/api/v1/ai-images') {
        return new Response(JSON.stringify({ images: [] }), { status: 200 })
      }
      throw new Error(`Unexpected fetch: ${String(input)}`)
    })
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio initialImages={[]} />)
    await user.click(screen.getByRole('button', { name: 'Create images' }))
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A wide phone illustration')
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    expect(await screen.findByLabelText('Model')).toHaveTextContent('GPT Image 2')

    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))

    const generationCall = fetch.mock.calls.find(([input, init]) => input === '/api/v1/ai-images' && init?.method === 'POST')
    expect(JSON.parse(String(generationCall?.[1]?.body))).toMatchObject({
      model: 'gpt-image-2',
      quality: 'high',
      gpt_size: '16:9',
      autoPlan: gptAutoPlan,
    })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New image' })).not.toBeInTheDocument())
  })

  it('shows a persistent phone refusal and requires reconfiguration after a stale-plan 409', async () => {
    const user = userEvent.setup()
    const replacementPlan = { ...gptAutoPlan, model: 'nano-banana-pro' as const }
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ plan: gptAutoPlan }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: 'Image configuration is stale. Configure again.',
        plan: replacementPlan,
      }), { status: 409 }))
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio initialImages={[]} />)
    await user.click(screen.getByRole('button', { name: 'Create images' }))
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A stale phone plan')
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    await user.click(await screen.findByRole('button', { name: /^Generate 1 image/ }))

    const dialog = screen.getByRole('dialog', { name: 'New image' })
    expect(await screen.findByRole('alert')).toHaveTextContent('Image configuration is stale. Configure again.')
    expect(dialog).toContainElement(screen.getByRole('alert'))
    expect(screen.getByRole('button', { name: 'Configure' })).toBeEnabled()
    expect(screen.queryByRole('region', { name: 'Automatic image configuration' })).not.toBeInTheDocument()
    expect(screen.queryByText('Nano Banana Pro')).not.toBeInTheDocument()
  })

  it('copies the phone Auto recommendation into explicit Manual settings', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ plan: gptAutoPlan }), { status: 200 }),
    ))

    render(<AiImageStudio initialImages={[]} />)
    await user.click(screen.getByRole('button', { name: 'Create images' }))
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A wide phone illustration')
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    await user.click(await screen.findByRole('button', { name: 'Change settings' }))

    expect(screen.getByRole('button', { name: 'Choose image model' })).toHaveTextContent('GPT Image 2')
    expect(screen.getByRole('button', { name: 'Landscape' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Advanced settings' }))
    expect(screen.getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
  })

  it.each([
    ['authentication', () => Promise.resolve(new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 })), 'Unauthorized'],
    ['rate limit', () => Promise.resolve(new Response(JSON.stringify({ error: 'Rate limit reached' }), { status: 429 })), 'Rate limit reached'],
    ['model availability', () => Promise.resolve(new Response(JSON.stringify({ error: 'No configured image model can accept these inputs.' }), { status: 400 })), 'No configured image model can accept these inputs.'],
    ['network', () => Promise.reject(new Error('offline')), 'Failed to configure the image. Please try again.'],
  ])('keeps Auto %s failures visible inside the phone sheet', async (_case, response, expected) => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(response))

    render(<AiImageStudio initialImages={[]} />)
    await user.click(screen.getByRole('button', { name: 'Create images' }))
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A phone configuration')
    await user.click(screen.getByRole('button', { name: 'Configure' }))

    const dialog = screen.getByRole('dialog', { name: 'New image' })
    expect(await screen.findByRole('alert')).toHaveTextContent(expected)
    expect(dialog).toContainElement(screen.getByRole('alert'))
  })

  it('opens the image form when a home composer draft arrives', async () => {
    render(<AiImageStudio
      initialImages={[]}
      maxConcurrent={4}
      initialDraft={{ mode: 'image', prompt: 'A lunar greenhouse at dusk' }}
    />)

    expect(await screen.findByRole('dialog', { name: 'New image' })).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Describe your image' })).toHaveValue('A lunar greenhouse at dusk')
  })

  it('opens the image form for an inspiration-gallery prefill', async () => {
    saveCreationPrefill({
      mode: 'image',
      prompt: 'A moonlit botanical conservatory',
      referenceUrl: '/inspiration/images/monumental-gateway.webp',
    })

    render(<AiImageStudio initialImages={[]} maxConcurrent={4} />)

    expect(await screen.findByRole('dialog', { name: 'New image' })).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Describe your image' })).toHaveValue('A moonlit botanical conservatory')
  })

  it('aligns the model picker with the image form controls', async () => {
    const user = userEvent.setup()
    render(<AiImageStudio initialImages={[]} maxConcurrent={4} />)

    await user.click(screen.getByRole('button', { name: 'Create images' }))

    expect(screen.getByRole('button', { name: 'Choose image model' }).parentElement?.parentElement).toHaveClass('px-6')
  })

  it('keeps a refusal visible inside the creation sheet', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ error: 'Rate limit reached' }),
    }))

    render(<AiImageStudio initialImages={[]} maxConcurrent={4} />)
    await user.click(screen.getByRole('button', { name: 'Create images' }))
    await user.click(screen.getByRole('button', { name: 'Choose image model' }))
    await user.click(screen.getByRole('option', { name: 'Seedream 5.0' }))
    await user.type(await screen.findByRole('textbox', { name: 'Describe your image' }), 'A newspaper illustration')
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))

    const dialog = screen.getByRole('dialog', { name: 'New image' })
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Rate limit reached'))
    expect(dialog).toContainElement(screen.getByRole('alert'))
  })

  it('toasts an overlapping refusal so it is not lost if the first request still owns the sheet', async () => {
    const user = userEvent.setup()
    const resolvers: Array<(value: { ok: boolean; status: number; json: () => Promise<{ error: string }> }) => void> = []
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(resolve => { resolvers.push(resolve) })))

    render(<AiImageStudio initialImages={[]} maxConcurrent={4} />)
    await user.click(screen.getByRole('button', { name: 'Create images' }))
    await user.click(screen.getByRole('button', { name: 'Choose image model' }))
    await user.click(screen.getByRole('option', { name: 'Seedream 5.0' }))
    await user.type(await screen.findByRole('textbox', { name: 'Describe your image' }), 'A newspaper illustration')
    const generate = screen.getByRole('button', { name: /^Generate 1 image/ })
    await user.click(generate)
    await user.click(generate)

    resolvers[1]({ ok: false, status: 429, json: async () => ({ error: 'Second request limited' }) })
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Second request limited', { description: undefined }))

    resolvers[0]({ ok: false, status: 429, json: async () => ({ error: 'Rate limit reached' }) })
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Rate limit reached'))
  })
})
