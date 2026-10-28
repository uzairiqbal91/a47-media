/**
 * ENG-1562 — refine on the open set in Customise (pick D, "Point at it"), played against the sample
 * provider: click a part of the big slide, write the note (the logo can go on every slide), make V2,
 * watch it paint, land in Compare with what changed, use V1 again. A set without parts takes a click
 * anywhere and asks which part. Refusals show the engine's own line.
 */
import { useMemo, useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { CustomiseStep } from '../CustomiseStep'
import type { RefineActions } from '../RefineDeck'
import { createSampleProvider, type SampleStore, type StoredSampleRound } from '@/lib/brand/style-set-generator-sample'
import type { StyleRound, StyleRoundVariation, StyleSetProvider } from '@/lib/brand/style-set-generator'

async function setup({ painted = true } = {}) {
  let now = 1_000_000
  let stored: StoredSampleRound | null = null
  const store: SampleStore = { read: () => stored, write: (round) => { stored = round } }
  const provider = createSampleProvider(store, { now: () => now })
  const advance = (s: number) => { now += s * 1000 }
  const { id } = await provider.startRound({ kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: 's1' } })
  advance(3)
  await provider.approveReading(id, { keep: [], leaveOut: [] })
  advance(painted ? 25 : 16)
  const initial = await provider.readRound(id)
  const onPick = vi.fn<(variation: StyleRoundVariation) => void>()
  render(<Harness provider={provider} id={id} initial={initial} onPick={onPick} />)
  const poll = async () => { await act(async () => { fireEvent.click(screen.getByText('poll')) }) }
  return { advance, poll, onPick, initial }
}

function Harness({ provider, id, initial, onPick }: { provider: StyleSetProvider; id: string; initial: StyleRound; onPick: (variation: StyleRoundVariation) => void }) {
  const [round, setRound] = useState(initial)
  const actions = useMemo<RefineActions>(() => ({
    async refine(variation, input) { const next = await provider.refineVariation(id, variation.letter, input); setRound(next); return next },
    async restore(variation, version) { const next = await provider.restoreVariation(id, variation.letter, version); setRound(next); return next },
    readVersion: (variation, version) => provider.readVariationVersion(id, variation.letter, version),
  }), [provider, id])
  return (
    <>
      <button type="button" onClick={async () => setRound(await provider.readRound(id))}>poll</button>
      <CustomiseStep round={round} busyLetters={new Set()} onRetry={() => undefined} onPick={onPick} refine={actions} />
    </>
  )
}

async function noteOnPart(part: string, text: string, every = false) {
  fireEvent.click(screen.getByTestId(`refine-part-${part}`))
  const box = await screen.findByTestId('refine-note-box')
  expect(within(box).queryByRole('radiogroup')).not.toBeInTheDocument()
  expect(within(box).getByTestId('refine-note-save')).toBeDisabled()
  fireEvent.change(within(box).getByRole('textbox', { name: 'Note' }), { target: { value: text } })
  if (every) fireEvent.click(within(box).getByTestId('refine-every'))
  fireEvent.click(within(box).getByTestId('refine-note-save'))
}

describe('RefineDeck', () => {
  it('notes a part on every slide, makes V2, then opens it in Compare, in use', async () => {
    const { advance, poll } = await setup()
    fireEvent.click(screen.getByRole('radio', { name: 'Clean Arc' }))
    expect(screen.getByTestId('refine-make')).toBeDisabled()
    expect(screen.getByTestId('refine-why')).toHaveTextContent('Leave a note first.')

    await noteOnPart('Logo', 'Bring the logo down.', true)
    expect(screen.getByTestId('refine-notes')).toHaveTextContent('Every slide · Logo')
    expect(screen.getByTestId('refine-thumb-3')).toHaveTextContent('1')
    expect(screen.getByTestId('refine-make')).toHaveTextContent('Make V2 with 1 note· up to')
    expect(screen.getByTestId('refine-why')).toHaveTextContent('3 versions left for this set')

    await act(async () => { fireEvent.click(screen.getByTestId('refine-make')) })
    expect(await screen.findByTestId('refine-painting')).toHaveTextContent('Making V2')
    expect(screen.getByTestId('version-row-1')).toHaveTextContent('in use')
    expect(screen.getByTestId('customise-pick')).toBeDisabled()

    advance(17)
    await poll()
    await waitFor(() => expect(screen.getByTestId('version-row-2')).toHaveTextContent('Latest'))
    expect(screen.getByTestId('version-row-2')).toHaveTextContent('in use')
    expect(await screen.findByTestId('refine-compare')).toBeInTheDocument()
    expect(screen.getByTestId('refine-mode-compare')).toHaveTextContent('Compare with V1')
    expect(screen.getByTestId('refine-what-changed')).toHaveTextContent('What changed in V2: Repainted slides 1, 2, 3 and 4 to follow your 4 notes.')
    expect(screen.getByTestId('refine-unasked')).toHaveTextContent('a photo of palm trees was added on slide 2')
    expect(screen.getByTestId('customise-pick')).toBeEnabled()
  })

  it('uses V1 again from the versions list', async () => {
    const { advance, poll } = await setup()
    fireEvent.click(screen.getByRole('radio', { name: 'Clean Arc' }))
    await noteOnPart('Photo', 'Rainy highway.')
    await act(async () => { fireEvent.click(screen.getByTestId('refine-make')) })
    advance(5)
    await poll()
    await waitFor(() => expect(screen.getByTestId('version-row-2')).toHaveTextContent('in use'))
    await act(async () => { fireEvent.click(screen.getByTestId('refine-use-1')) })
    await waitFor(() => expect(screen.getByTestId('version-row-1')).toHaveTextContent('in use'))
    expect(screen.queryByTestId('refine-use-1')).not.toBeInTheDocument()
    expect(screen.getByTestId('refine-use-2')).toBeInTheDocument()
  })

  it('asks which part on a slide without parts, and keeps the notes when the version fails', async () => {
    const { advance, poll } = await setup()
    fireEvent.click(screen.getByRole('radio', { name: 'Butter Front' }))
    fireEvent.click(screen.getByTestId('refine-slide'))
    const box = await screen.findByTestId('refine-note-box')
    expect(box).toHaveTextContent('Slide 1 · which part?')
    fireEvent.change(within(box).getByRole('textbox', { name: 'Note' }), { target: { value: 'This one will fail.' } })
    expect(within(box).getByTestId('refine-note-save')).toBeDisabled()
    fireEvent.click(within(box).getByRole('radio', { name: 'Body' }))
    fireEvent.click(within(box).getByTestId('refine-note-save'))
    expect(screen.getByTestId('refine-notes')).toHaveTextContent('Slide 1 · Body')

    await act(async () => { fireEvent.click(screen.getByTestId('refine-make')) })
    advance(6)
    await poll()
    expect(await screen.findByTestId('refine-failed')).toHaveTextContent('The notes could not be turned into changes. Nothing was charged; try again.')
    expect(screen.getByTestId('version-row-2')).toHaveTextContent('failed')
    expect(screen.getByTestId('refine-make')).toHaveTextContent('Try again')
    expect(screen.getByTestId('refine-notes')).toHaveTextContent('This one will fail.')
  })

  it('compares a version with the one its notes were made on, not the newest below it', async () => {
    const { advance, poll } = await setup()
    fireEvent.click(screen.getByRole('radio', { name: 'Clean Arc' }))
    await noteOnPart('Photo', 'Rainy highway.')
    await act(async () => { fireEvent.click(screen.getByTestId('refine-make')) })
    advance(5)
    await poll()
    await waitFor(() => expect(screen.getByTestId('version-row-2')).toHaveTextContent('in use'))

    // V2 is in use; open V1 and make V3 from it.
    fireEvent.click(within(screen.getByTestId('version-row-1')).getAllByRole('button')[0]!)
    await noteOnPart('Photo', 'A sunny beach instead.')
    expect(screen.getByTestId('refine-make')).toHaveTextContent('Make V3')
    await act(async () => { fireEvent.click(screen.getByTestId('refine-make')) })
    advance(5)
    await poll()
    await waitFor(() => expect(screen.getByTestId('version-row-3')).toHaveTextContent('in use'))
    expect(await screen.findByTestId('refine-mode-compare')).toHaveTextContent('Compare with V1')
  })

  it('shows a set still on its first paint as its slides filling in, not the notes deck', async () => {
    const { initial } = await setup({ painted: false })
    const firstPaint = initial.variations.find((item) => !(item.versions ?? []).some((version) => version.status === 'ready'))!
    fireEvent.click(screen.getByRole('radio', { name: firstPaint.name }))
    expect(screen.queryByTestId('refine-slide')).not.toBeInTheDocument()
    expect(screen.queryByTestId('refine-make')).not.toBeInTheDocument()
  })

  it('says why the slide takes no note while the round is still painting', async () => {
    await setup({ painted: false })
    fireEvent.click(screen.getByRole('radio', { name: 'Butter Front' }))
    fireEvent.click(screen.getByTestId('refine-slide'))
    expect(screen.getByTestId('refine-message')).toHaveTextContent('Wait for the round to finish painting, then pin your notes.')
    expect(screen.queryByTestId('refine-note-box')).not.toBeInTheDocument()
  })
})
