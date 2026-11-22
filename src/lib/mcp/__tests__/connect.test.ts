import { describe, expect, it, vi } from 'vitest'
import {
  claudeConnectorHref,
  codexAddCommand,
  codexToml,
  cursorInstallHref,
  cursorMcpJson,
  cursorServerConfig,
  grokBotAuthorizationHeader,
  llmsTxt,
  mcpServerUrl,
} from '../connect'

const origin = 'https://stg.a47media.com'
const serverUrl = mcpServerUrl(origin)
const token = 'a47_live_secret-value'

describe('cursor install link', () => {
  it('base64-encodes the server object only, with the minted key', () => {
    const href = cursorInstallHref(serverUrl, token)
    const url = new URL(href)
    expect(url.protocol).toBe('cursor:')
    expect(url.hostname).toBe('anysphere.cursor-deeplink')
    expect(url.pathname).toBe('/mcp/install')
    expect(url.searchParams.get('name')).toBe('a47')

    const encoded = url.searchParams.get('config')
    expect(encoded).toBeTruthy()
    const config = JSON.parse(atob(encoded!))
    expect(config).toEqual(cursorServerConfig(serverUrl, token))
    expect(config).not.toHaveProperty('a47')
    expect(config).not.toHaveProperty('mcpServers')
    expect(href).not.toContain(token)
  })

  it('keeps the key out of the fallback mcp.json until one is passed in', () => {
    expect(JSON.parse(cursorMcpJson(serverUrl, null))).toEqual({
      mcpServers: {
        a47: { url: serverUrl, headers: { Authorization: 'Bearer ${env:A47_API_KEY}' } },
      },
    })
    expect(JSON.parse(cursorMcpJson(serverUrl, token))).toEqual({
      mcpServers: {
        a47: { url: serverUrl, headers: { Authorization: `Bearer ${token}` } },
      },
    })
  })
})

describe('client snippets', () => {
  it('builds the Claude confirm link and the Codex add command', () => {
    const claude = new URL(claudeConnectorHref(serverUrl))
    expect(claude.origin + claude.pathname).toBe('https://claude.ai/customize/connectors')
    expect(claude.searchParams.get('modal')).toBe('add-custom-connector')
    expect(claude.searchParams.get('connectorName')).toBe('A47')
    expect(claude.searchParams.get('connectorUrl')).toBe(serverUrl)
    expect(codexAddCommand(serverUrl)).toBe(
      `codex mcp add a47 --url ${serverUrl} --bearer-token-env-var A47_API_KEY`,
    )
  })

  it('writes the Codex config with the env var, or the minted key when one is on screen', () => {
    expect(codexToml(serverUrl)).toContain('bearer_token_env_var = "A47_API_KEY"')
    const withKey = codexToml(serverUrl, 'a47_live_secret')
    expect(withKey).toContain('http_headers = { Authorization = "Bearer a47_live_secret" }')
    expect(withKey).not.toContain('bearer_token_env_var')
  })

  it('builds the Grok Bot header with a placeholder until a key is on screen', () => {
    expect(grokBotAuthorizationHeader(null)).toBe('Authorization: Bearer a47_live_…')
    expect(grokBotAuthorizationHeader(token)).toBe(`Authorization: Bearer ${token}`)
  })
})

describe('llms.txt', () => {
  it('ENG-2119: explains brands only once the launch switch opens them to customers', () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    const before = llmsTxt(origin)
    expect(before).not.toContain('`add_brand`')
    expect(before).toContain("the ad uses the person's own brand")
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    const after = llmsTxt(origin)
    expect(after).toContain('`add_brand`')
    expect(after).toContain('`set_up_brand_voice`')
    expect(after).toContain('Which page should the Reels use? A product page is best. A website is fine if there is no product page.')
    expect(after).toContain('If they have no page, leave link out and the voice still finishes.')
    expect(after).toContain('`archive_brand`')
    expect(after).toContain('asks which brand')
    expect(after).not.toContain("the ad uses the person's own brand")
    vi.unstubAllEnvs()
  })

  it('uses the live origin and does not embed a key', () => {
    const text = llmsTxt(origin)
    expect(text).toContain(serverUrl)
    expect(text).toContain('Authorization: Bearer <your a47_live_ key>')
    expect(text).toContain('## Grok Bot')
    expect(text).toContain('add a custom connector')
    expect(text).toContain('There is no install link.')
    expect(text).toContain('https://a47media.com/api/mcp')
    expect(text).toContain('https://stg.a47media.com/api/mcp')
    expect(text).toContain('sign in on A47 (OAuth)')
    expect(text).toContain('~/.cursor/skills/a47-generate/SKILL.md')
    expect(text).toContain('~/.claude/skills/a47-generate/SKILL.md')
    expect(text).toContain('~/.codex/skills/a47-generate/SKILL.md')
    expect(text).toContain(`Read ${origin}/llms.txt`)
    expect(text).toContain('codex mcp add a47')
    expect(text).toContain('Leave `workspace_id` out when this account has one brand.')
    expect(text).toContain('show_media_gallery')
    expect(text).toContain('Codex CLI and Claude Code do not draw UI')
    expect(text).toContain('structuredContent')
    expect(text).toContain('developer mode')
    expect(text).not.toContain(token)
    expect(text).not.toContain('Bearer a47_live_')
  })
})
