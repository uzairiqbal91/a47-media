/**
 * ENG-2298, ENG-2304: /developers ("A47 Media API and MCP for Developers") shows the MCP server and the API
 * for the host it is served on, every customer tool, and the OpenAPI document.
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'stg.a47media.com', 'x-forwarded-proto': 'https' }),
}))

import DevelopersPage, { metadata } from '@/app/(site)/developers/page'

describe('/developers', () => {
  it('names the product in the title and the heading', async () => {
    expect(String((metadata.title as { absolute: string }).absolute)).toBe('A47 Media API and MCP for Developers | A47 Media')
    render(await DevelopersPage())
    expect(screen.getByRole('heading', { level: 1, name: 'A47 Media API and MCP for Developers' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'A47 Media API' })).toBeInTheDocument()
  })

  it('shows the server URL for this host, the tools and the API', async () => {
    render(await DevelopersPage())
    expect(screen.getByText('https://stg.a47media.com/api/mcp')).toBeInTheDocument()
    expect(screen.getByText('start_video')).toBeInTheDocument()
    expect(screen.getByText('make_ad')).toBeInTheDocument()
    expect(screen.getByText(/POST https:\/\/stg\.a47media\.com\/api\/v1\/tools\/\{tool\}/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'OpenAPI 3.1 description' })).toHaveAttribute('href', 'https://stg.a47media.com/openapi.json')
    expect(screen.getByText(/curl -X POST https:\/\/stg\.a47media\.com\/api\/v1\/tools\/usage_left/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'llms.txt' })).toHaveAttribute('href', 'https://stg.a47media.com/llms.txt')
  })
})
