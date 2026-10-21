import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import React from 'react'
import { createPowerNodeData, type PowerNodeData } from './power-studio-graph'
import { optionsForSourceSize, ReframeBlockFace, ReframeInspectorFields, reframeSummary } from './ReframeBlockControls'

const source = { generationId: 'gen-1' }

function reframe(patch: Partial<PowerNodeData> = {}): PowerNodeData {
  return { ...createPowerNodeData('reframe'), ...patch }
}

function face(data: PowerNodeData, wired: { source: typeof source | null; durationSec: number | null }) {
  return render(
    <ReframeBlockFace
      data={data}
      source={wired.source}
      sourceUrl={null}
      sourceDurationSec={wired.durationSec}
      onPatch={vi.fn()}
      wait={<p>waiting</p>}
      well={<p>result well</p>}
    />,
  )
}

function inspector(data: PowerNodeData, wired: { source: typeof source | null; durationSec: number | null }, onPatch = vi.fn()) {
  render(
    <ReframeInspectorFields
      data={data}
      source={wired.source}
      sourceDurationSec={wired.durationSec}
      fieldClassName=""
      onPatch={onPatch}
    />,
  )
  return onPatch
}

const quote = {
  cents: 216,
  mode: 'ai_fill',
  aspectRatio: '9:16',
  providerAspectRatio: '9:16',
  resolution: '720p',
  durationSec: 8,
  source: { width: 1280, height: 720, frameRate: 24 },
  output: { width: 720, height: 1280 },
  direction: 'above and below',
  prompt: 'Extend the room above and below.',
  cropRunsLeft: null,
  usageLeftCents: 5000,
  poster: null,
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Reframe block (settings live in the Inspector)', () => {
  it('sums up the choice in one line, like a video block', () => {
    expect(reframeSummary(reframe())).toBe('9:16 · 720p')
    expect(reframeSummary(reframe({ options: { reframeRatio: '16:9', reframeResolution: '1080p' } }))).toBe('16:9 · 1080p')
  })

  it('shows only the well once a clip is wired — no shape, price or Get price', () => {
    face(reframe(), { source, durationSec: 8 })
    expect(screen.getByText('result well')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /get price/i })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Shape' })).toBeNull()
    expect(screen.queryByText(/about \$/i)).toBeNull()
  })

  it('asks for a video when none is wired', () => {
    face(reframe(), { source: null, durationSec: null })
    expect(screen.getByText('Wire in a video to reframe it.')).toBeInTheDocument()
  })

  it('names a clip that is too long, in the server wording', () => {
    face(reframe(), { source, durationSec: 12.34 })
    expect(screen.getByText('This clip is 12.3 seconds. Reframe takes up to 10. Use a shorter clip.')).toBeInTheDocument()
    expect(screen.queryByText('result well')).toBeNull()
  })

  it('shows a refusal the server gave for this clip', () => {
    const message = 'This clip is 3840×2160 at 120 fps. Reframe takes up to 4K at 60 fps. Use a smaller clip.'
    face(reframe({ options: { reframeRefusal: message } }), { source, durationSec: 8 })
    expect(screen.getByText(message)).toBeInTheDocument()
  })

  it('shows the wait screen while it runs', () => {
    face(reframe({ status: 'running', options: { reframeJobId: 'job-1' } }), { source, durationSec: 8 })
    expect(screen.getByText('waiting')).toBeInTheDocument()
  })
})

describe('shape when a clip is wired in', () => {
  it('moves the template\'s 16:9 off a 16:9 clip, to 9:16', () => {
    const next = optionsForSourceSize(reframe({ options: { reframeRatio: '16:9' } }), { width: 1920, height: 1080 })
    expect(next).toMatchObject({ reframeRatio: '9:16', reframeSourceSize: '1920x1080' })
  })
  it('moves a tall clip\'s own 9:16 to 16:9', () => {
    expect(optionsForSourceSize(reframe(), { width: 1080, height: 1920 }).reframeRatio).toBe('16:9')
  })
  it('keeps a shape the person picked that differs from the clip', () => {
    expect(optionsForSourceSize(reframe({ options: { reframeRatio: '1:1' } }), { width: 1920, height: 1080 }).reframeRatio).toBe('1:1')
  })
})

describe('Reframe Inspector', () => {
  it('turns off the chip for the clip\'s own shape, with a hint', () => {
    inspector(reframe({ options: { reframeRatio: '9:16', reframeSourceSize: '1920x1080' } }), { source, durationSec: 8 })
    expect(screen.getByRole('button', { name: '16:9 — your clip is already this shape' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '1:1' })).toBeEnabled()
  })

  it('holds the shape and quality choices and the Get price button', () => {
    const onPatch = inspector(reframe(), { source, durationSec: 8 })
    expect(screen.getByRole('group', { name: 'Shape' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '720p · $0.27/s' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /get price/i })).toBeEnabled()
    expect(screen.getByText(/About \$2\.16\./)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '16:9' }))
    expect(onPatch).toHaveBeenCalledWith({ options: expect.objectContaining({ reframeRatio: '16:9' }) })
  })

  it('keeps 1080p off for tall shapes and says why', () => {
    inspector(reframe(), { source, durationSec: 8 })
    expect(screen.getByRole('button', { name: /1080p — tall shapes are 720p only/ })).toBeDisabled()
    expect(screen.getByText('Tall videos come out in 720p.')).toBeInTheDocument()
  })

  it('shows the too-long message and no price, and will not quote', () => {
    inspector(reframe(), { source, durationSec: 12.34 })
    expect(screen.getByText('This clip is 12.3 seconds. Reframe takes up to 10. Use a shorter clip.')).toBeInTheDocument()
    expect(screen.queryByText(/About \$/)).toBeNull()
    expect(screen.getByRole('button', { name: /get price/i })).toBeDisabled()
  })

  it('quotes, then offers the editable prompt and Reframe · price', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(quote), { status: 200 }))
    inspector(reframe(), { source, durationSec: 8 })
    fireEvent.click(screen.getByRole('button', { name: /get price/i }))
    expect(await screen.findByRole('button', { name: 'Reframe · $2.16' })).toBeEnabled()
    expect(screen.getByRole('textbox', { name: 'AI fill prompt' })).toHaveValue('Extend the room above and below.')
  })

  it('marks the block when the server refuses the clip', async () => {
    const message = 'This clip is 3840×2160 at 120 fps. Reframe takes up to 4K at 60 fps. Use a smaller clip.'
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ error: message, code: 'too_heavy' }), { status: 422 }))
    const onPatch = inspector(reframe(), { source, durationSec: 8 })
    fireEvent.click(screen.getByRole('button', { name: /get price/i }))
    await waitFor(() => expect(onPatch).toHaveBeenCalledWith({ options: expect.objectContaining({ reframeRefusal: message }) }))
  })

  it('saves the job on the block before the server answers, and sends that id', async () => {
    let answer: (r: Response) => void = () => {}
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify(quote), { status: 200 }))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { answer = resolve }))
    const onPatch = inspector(reframe(), { source, durationSec: 8 })
    fireEvent.click(screen.getByRole('button', { name: /get price/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reframe · $2.16' }))
    // A reload now would find the run: the block is already running with the job id.
    const saved = onPatch.mock.calls.map(c => c[0]).find(p => p.status === 'running')
    expect(saved?.options?.reframeJobId).toMatch(/^[0-9a-f-]{36}$/)
    const startBody = JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body))
    expect(startBody.reframeId).toBe(saved?.options?.reframeJobId)
    answer(new Response(JSON.stringify({ id: startBody.reframeId, status: 'processing', cents: 216 }), { status: 202 }))
  })

  it('puts the block back when the server refuses the start (nothing charged)', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify(quote), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Insufficient credits' }), { status: 402 }))
    const onPatch = inspector(reframe(), { source, durationSec: 8 })
    fireEvent.click(screen.getByRole('button', { name: /get price/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reframe · $2.16' }))
    await waitFor(() => expect(onPatch).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'idle', runStartedAt: null })))
    expect(onPatch.mock.calls.at(-1)?.[0].options).not.toHaveProperty('reframeJobId')
  })
})

describe('a run the server never heard of', () => {
  it('gives up after 6 minutes and says nothing was charged', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ error: 'Not found' }), { status: 404 }))
    const onPatch = vi.fn()
    const startedAt = new Date(Date.now() - 7 * 60_000).toISOString()
    render(
      <ReframeBlockFace
        data={reframe({ status: 'running', runStartedAt: startedAt, options: { reframeJobId: '22222222-2222-4222-8222-222222222222' } })}
        source={source}
        sourceUrl={null}
        sourceDurationSec={8}
        onPatch={onPatch}
        wait={<p>waiting</p>}
        well={<p>result well</p>}
      />,
    )
    await waitFor(() => expect(onPatch).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' })))
  })

  it('keeps waiting while the start may still be preparing the clip', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ error: 'Not found' }), { status: 404 }))
    const onPatch = vi.fn()
    render(
      <ReframeBlockFace
        data={reframe({ status: 'running', runStartedAt: new Date().toISOString(), options: { reframeJobId: '22222222-2222-4222-8222-222222222222' } })}
        source={source}
        sourceUrl={null}
        sourceDurationSec={8}
        onPatch={onPatch}
        wait={<p>waiting</p>}
        well={<p>result well</p>}
      />,
    )
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(onPatch).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }))
    expect(screen.getByText('waiting')).toBeInTheDocument()
  })
})
