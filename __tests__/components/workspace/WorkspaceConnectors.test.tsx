import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

const workspaceState = vi.hoisted(() => ({ isExternalUser: false }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

vi.mock('@/components/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    workspace: { id: 'ws-1', name: 'Preview Smoke Test' },
    isExternalUser: workspaceState.isExternalUser,
  }),
}))

vi.mock('@/components/settings/SocialConnectModal', () => ({
  SocialConnectModal: () => null,
}))

vi.mock('@/components/workspace/WordPressConnectModal', () => ({
  WordPressConnectModal: () => null,
}))

import { WorkspaceConnectors } from '@/components/workspace/WorkspaceConnectors'

beforeEach(() => {
  workspaceState.isExternalUser = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo) => {
      const url = String(input)
      if (url.includes('/connectors/wordpress')) {
        return new Response(JSON.stringify({ connection: { siteUrl: 'client.example' } }), { status: 200 })
      }
      return new Response(
        JSON.stringify({
          connections: [
            { platform: 'linkedin', connected: true, connected_at: '2026-09-01T00:00:00Z', platform_username: 'nike' },
          ],
        }),
        { status: 200 },
      )
    }),
  )
})

describe('<WorkspaceConnectors /> — ENG-1017', () => {
  it('keeps Connect and Disconnect for staff', async () => {
    render(<WorkspaceConnectors />)
    expect(await screen.findByTitle('Disconnect LinkedIn')).toBeTruthy()
    expect(screen.getByTitle('Connect Facebook')).toBeTruthy()
    expect(screen.getByTitle('Disconnect WordPress')).toBeTruthy()
  })

  it('keeps Connect and Disconnect for an allowlist user', async () => {
    workspaceState.isExternalUser = true
    render(<WorkspaceConnectors />)
    expect(await screen.findByTitle('Disconnect LinkedIn')).toBeTruthy()
    expect(screen.getByTitle('Connect Facebook')).toBeTruthy()
    expect(screen.getByTitle('Disconnect WordPress')).toBeTruthy()
    expect(screen.getByTitle('Edit WordPress settings')).toBeTruthy()
  })
})
