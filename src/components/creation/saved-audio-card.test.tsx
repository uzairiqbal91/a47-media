import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { SavedAudioCard } from './saved-audio-card'

it('keeps failed Audio refund details and offers Recreate without starting generation', async () => {
  const recreate = vi.fn()
  render(<SavedAudioCard mediaKey="voice:sound-scene:failed" title="Rain" meta="Sound scene" openLabel="Open Rain" state="failed" note="Audio generation failed. $0.30 returned." onRecreate={recreate} />)
  expect(screen.getByText('Audio generation failed. $0.30 returned.')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Recreate Rain' }))
  expect(recreate).toHaveBeenCalledOnce()
  expect(screen.queryByRole('audio')).toBeNull()
})

it('opens the existing preview from compact secondary actions without recreating', async () => {
  const open = vi.fn()
  const recreate = vi.fn()
  render(<SavedAudioCard mediaKey="voice:ready" title="Rain" meta="Sound scene" openLabel="Open Rain" state="ready" onOpen={open} onRecreate={recreate} />)
  await userEvent.click(screen.getByRole('button', { name: 'Open Rain' }))
  await userEvent.tab()
  await userEvent.click(screen.getByRole('button', { name: 'More actions for Rain' }))
  expect(open).toHaveBeenCalled()
  expect(recreate).not.toHaveBeenCalled()
})
