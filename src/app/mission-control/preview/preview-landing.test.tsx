import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import PreviewLandingPage from './page'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('introduces Mission Control before linking into the immersive product', () => {
  render(<PreviewLandingPage />)

  expect(screen.getByRole('heading', { level: 1, name: 'Run every client from one place.' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'See what needs you now.' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Move from direction to scheduled.' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'An agent that understands the work.' })).toBeInTheDocument()

  const callsToAction = screen.getAllByRole('link', { name: 'Preview' })
  expect(callsToAction).toHaveLength(2)
  for (const callToAction of callsToAction) {
    expect(callToAction).toHaveAttribute('href', '/mission-control/preview/clients')
    expect(callToAction).toHaveTextContent(/^Preview$/)
  }

  expect(screen.queryByText(/interactive preview|demo workspace|fictional data/i)).not.toBeInTheDocument()
})
