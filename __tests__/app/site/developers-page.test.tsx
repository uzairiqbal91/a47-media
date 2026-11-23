/**
 * ENG-2298: /developers ("A47 Media for Developers") shows the MCP server for the host it is served
 * on, every customer tool, and says plainly that there is no public REST API yet.
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'stg.a47media.com', 'x-forwarded-proto': 'https' }),
}))

import DevelopersPage, { metadata } from '@/app/(site)/developers/page'

describe('/developers', () => {
  it('names the product in the title and the heading', async () => {
    expect(String((metadata.title as { absolute: string }).absolute)).toContain('A47 Media for Developers')
    render(await DevelopersPage())
    expect(screen.getByRole('heading', { level: 1, name: 'A47 Media for Developers' })).toBeInTheDocument()
  })

  it('shows the server URL for this host, the tools and the REST API note', async () => {
    render(await DevelopersPage())
    expect(screen.getByText('https://stg.a47media.com/api/mcp')).toBeInTheDocument()
    expect(screen.getByText('start_video')).toBeInTheDocument()
    expect(screen.getByText('make_ad')).toBeInTheDocument()
    expect(screen.getByText(/A47 has no public REST API yet/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'llms.txt' })).toHaveAttribute('href', 'https://stg.a47media.com/llms.txt')
  })
})
