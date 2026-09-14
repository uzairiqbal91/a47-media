import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PreviewSessionProvider } from '../PreviewSessionProvider'
import { PreviewContent } from '../PreviewContent'
import { PreviewAutomations } from '../PreviewAutomations'
import { PreviewConnectors } from '../PreviewConnectors'
import { PreviewClientTabs } from '../PreviewClientTabs'

vi.mock('next/navigation', () => ({ usePathname: () => '/mission-control/preview/meranti-coffee' }))
afterEach(cleanup)

it.each([
  { Component: PreviewContent, trigger: 'Brew guide' },
  { Component: PreviewAutomations, trigger: 'New automation' },
  { Component: PreviewConnectors, trigger: 'Connect LinkedIn' },
  { Component: PreviewClientTabs, trigger: 'Setup' },
])('returns keyboard focus to $trigger after Escape', async ({ Component, trigger }) => {
  const user = userEvent.setup()
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Component clientSlug="meranti-coffee" /></PreviewSessionProvider>)
  const opener = screen.getByRole('button', { name: trigger })
  await user.click(opener)
  expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement)
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await waitFor(() => expect(opener).toHaveFocus())
})
