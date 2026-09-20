import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { PreviewClientTabs } from '../PreviewClientTabs'
import PreviewClientLayout from '@/app/mission-control/preview/[clientSlug]/layout'
import PreviewTodayPage from '@/app/mission-control/preview/[clientSlug]/page'

const navigation = vi.hoisted(() => ({ pathname: '/mission-control/preview/meranti-coffee' }))
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))
afterEach(() => { cleanup(); navigation.pathname = '/mission-control/preview/meranti-coffee' })

it.each(['today', 'chat', 'content', 'brand', 'automations', 'connectors'])('provides the six exact desktop destinations with %s current', (tab) => {
  navigation.pathname += tab === 'today' ? '' : `/${tab}`
  render(<PreviewClientTabs clientSlug="meranti-coffee" />)
  const desktop = within(screen.getByRole('navigation', { name: 'Client tabs' }))
  const links = desktop.getAllByRole('link')
  expect(links.map((link) => link.textContent)).toEqual(['Today', 'Agent Chat', 'Content', 'Brand', 'Automations', 'Connectors'])
  expect(links.map((link) => link.getAttribute('href'))).toEqual(['', '/chat', '/content', '/brand', '/automations', '/connectors'].map((suffix) => `/mission-control/preview/meranti-coffee${suffix}`))
  expect(links.filter((link) => link.getAttribute('aria-current') === 'page')).toHaveLength(1)
  expect(links.find((link) => link.getAttribute('aria-current') === 'page')).toHaveAttribute('href', navigation.pathname)
})

it('keeps the first three tabs reachable on mobile and opens the remaining three in Setup', () => {
  navigation.pathname += '/brand'
  render(<PreviewClientTabs clientSlug="meranti-coffee" />)
  const mobile = within(screen.getByRole('navigation', { name: 'Mobile client tabs' }))
  expect(mobile.getAllByRole('link').map((link) => link.textContent)).toEqual(['Today', 'Agent Chat', 'Content'])
  const setup = mobile.getByRole('button', { name: 'Setup' })
  expect(setup).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(setup)
  const sheet = within(screen.getByRole('dialog', { name: 'Setup' }))
  expect(sheet.getAllByRole('link').map((link) => link.textContent)).toEqual(['Brand', 'Automations', 'Connectors'])
  const brand = sheet.getByRole('link', { name: 'Brand' })
  expect(brand).toHaveAttribute('aria-current', 'page')
  brand.addEventListener('click', (event) => event.preventDefault())
  fireEvent.click(brand)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('rejects an unknown client before rendering its layout or Today page', async () => {
  await expect(PreviewClientLayout({ params: Promise.resolve({ clientSlug: 'unknown' }), children: <p>Content</p> })).rejects.toThrow('NEXT_NOT_FOUND')
  await expect(PreviewTodayPage({ params: Promise.resolve({ clientSlug: 'unknown' }) })).rejects.toThrow('NEXT_NOT_FOUND')
})

it('resolves a valid client into the header and preview navigation', async () => {
  render(await PreviewClientLayout({ params: Promise.resolve({ clientSlug: 'meranti-coffee' }), children: <p>Client content</p> }))
  expect(screen.getByRole('heading', { name: 'Meranti Coffee' })).toBeInTheDocument()
  expect(screen.getByText('Food & beverage')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'All clients' })).toHaveAttribute('href', '/mission-control/preview/clients')
  for (const link of screen.getAllByRole('link')) expect(link.getAttribute('href')).toMatch(/^\/mission-control\/preview(?:\/|$)/)
})
