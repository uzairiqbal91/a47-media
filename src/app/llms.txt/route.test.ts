import { describe, expect, it } from 'vitest'
import { GET } from './route'

describe('GET /llms.txt', () => {
  it('follows the request host', async () => {
    const response = GET(new Request('https://stg.a47media.com/llms.txt', {
      headers: { host: 'stg.a47media.com', 'x-forwarded-proto': 'https' },
    }))
    expect(response.headers.get('content-type')).toContain('text/plain')
    const text = await response.text()
    expect(text).toContain('https://stg.a47media.com/api/mcp')
    expect(text).toContain('Ask Codex to connect using this page')
    expect(text).not.toMatch(/Bearer a47_live_[A-Za-z0-9]/)
    // ENG-2298: the llmstxt.org header comes first, with when-to-use guidance and the Developers page.
    expect(text.startsWith('# A47 Media\n\n> ')).toBe(true)
    expect(text).toContain('## When to use A47')
    expect(text).toContain('https://stg.a47media.com/developers')
    expect(text).toContain('## Connect the A47 MCP')
  })
})
