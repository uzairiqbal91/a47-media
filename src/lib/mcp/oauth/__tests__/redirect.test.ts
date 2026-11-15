import { describe, expect, it } from 'vitest'
import { isAllowedRedirectUri, labelInSentence, redirectAppLabel, redirectUriMatches, registeredRedirectMatches } from '../redirect'

describe('MCP OAuth redirect URIs', () => {
  it('allows Claude and ChatGPT callbacks', () => {
    expect(isAllowedRedirectUri('https://claude.ai/api/mcp/auth_callback')).toBe(true)
    expect(isAllowedRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect')).toBe(true)
    expect(isAllowedRedirectUri('https://chatgpt.com/connector/oauth/abc123')).toBe(true)
  })

  it('allows the Cursor callbacks, including the desktop loopback', () => {
    expect(isAllowedRedirectUri('cursor://anysphere.cursor-mcp/oauth/callback')).toBe(true)
    expect(isAllowedRedirectUri('https://www.cursor.com/agents/mcp/oauth/callback')).toBe(true)
    expect(isAllowedRedirectUri('http://localhost:8787/callback')).toBe(true)
    expect(isAllowedRedirectUri('cursor://anysphere.cursor-mcp/oauth/callback/extra')).toBe(false)
    expect(isAllowedRedirectUri('https://www.cursor.com/agents/mcp/oauth/callback?next=/')).toBe(false)
    expect(isAllowedRedirectUri('https://evil.cursor.com/agents/mcp/oauth/callback')).toBe(false)
    expect(isAllowedRedirectUri('https://cursor.com/agents/mcp/oauth/callback')).toBe(false)
  })

  it('allows loopback callbacks and rejects other hosts', () => {
    expect(isAllowedRedirectUri('http://127.0.0.1:3118/callback')).toBe(true)
    expect(isAllowedRedirectUri('http://localhost:4123/callback/XuuuHAzzHOni')).toBe(true)
    expect(isAllowedRedirectUri('https://evil.example/callback')).toBe(false)
    expect(isAllowedRedirectUri('http://127.0.0.1:3118/other')).toBe(false)
  })

  it('matches loopback ports loosely', () => {
    expect(redirectUriMatches('http://127.0.0.1/callback', 'http://127.0.0.1:9999/callback')).toBe(true)
    expect(registeredRedirectMatches(
      ['https://claude.ai/api/mcp/auth_callback'],
      'https://claude.ai/api/mcp/auth_callback',
    )).toBe(true)
  })
})

describe('labelInSentence (ENG-2113)', () => {
  it('lower-cases a generic label inside a sentence, and keeps it capitalised on its own', () => {
    const label = redirectAppLabel('http://localhost:60166/callback')
    expect(label).toBe('An app on your computer')
    expect(`Allow ${labelInSentence(label)} to use your A47 media?`).toBe('Allow an app on your computer to use your A47 media?')
    expect(labelInSentence('An unknown app')).toBe('an unknown app')
  })

  it('keeps named hosts as they are', () => {
    for (const name of ['Claude', 'ChatGPT', 'Cursor']) expect(labelInSentence(name)).toBe(name)
  })
})
