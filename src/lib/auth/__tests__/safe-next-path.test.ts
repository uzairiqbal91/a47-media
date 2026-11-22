import { describe, expect, it } from 'vitest'
import { safeNextPath } from '../safe-next-path'

describe('safeNextPath', () => {
  it.each([
    null, '', 'https://evil.example/x', '//evil.example/x', '/\\evil.example',
    '/api/agent/x', '/auth/login', '/mission-control', '/mission-control/preview#fragment',
    '/mission-control/preview/%2f%2fevil.example',
  ])('rejects %s', (value) => {
    expect(safeNextPath(value)).toBe('/dashboard')
  })

  it('keeps a Mission Control preview path', () => {
    expect(safeNextPath('/mission-control/preview/meranti-coffee')).toBe('/mission-control/preview/meranti-coffee')
    expect(safeNextPath('/mission-control/demo?lead=close')).toBe('/mission-control/demo?lead=close')
  })

  it('keeps the Video Studio path from the About us page, without its query', () => {
    expect(safeNextPath('/dashboard/ai-videos')).toBe('/dashboard/ai-videos')
    expect(safeNextPath('/dashboard/ai-videos?x=1')).toBe('/dashboard/ai-videos')
    expect(safeNextPath('/dashboard/ai-videos/other')).toBe('/dashboard')
  })

  it('keeps the Settings path from the /mcp page, with only its API & MCP tab', () => {
    expect(safeNextPath('/dashboard/settings?tab=api')).toBe('/dashboard/settings?tab=api')
    expect(safeNextPath('/dashboard/settings?tab=api&x=https://evil.example')).toBe('/dashboard/settings?tab=api')
    expect(safeNextPath('/dashboard/settings?tab=billing')).toBe('/dashboard/settings?tab=billing')
    // ENG-2251: /pricing's Get Started keeps an offered plan, nothing else.
    expect(safeNextPath('/dashboard/settings?tab=billing&plan=editor')).toBe('/dashboard/settings?tab=billing&plan=editor')
    expect(safeNextPath('/dashboard/settings?tab=billing&plan=creator')).toBe('/dashboard/settings?tab=billing')
    expect(safeNextPath('/dashboard/settings?tab=billing&plan=editor&x=https://evil.example')).toBe('/dashboard/settings?tab=billing&plan=editor')
    expect(safeNextPath('/dashboard/settings?tab=other')).toBe('/dashboard/settings')
    expect(safeNextPath('/dashboard/settings/other')).toBe('/dashboard')
  })

  it('keeps the MCP OAuth authorize path and query', () => {
    const next = '/oauth/mcp/authorize?client_id=abc&redirect_uri=https://claude.ai/api/mcp/auth_callback'
    expect(safeNextPath(next)).toBe(next)
  })
})
