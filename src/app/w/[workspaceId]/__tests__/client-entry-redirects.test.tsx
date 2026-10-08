/**
 * ENG-1073 — the staff entry pages send an invited client to the client view before anything
 * staff-only renders, and render as before for everyone else.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'

const mocks = vi.hoisted(() => ({ redirectClientViewer: vi.fn() }))

vi.mock('@/lib/workspace/client-view-gate', () => ({ redirectClientViewer: mocks.redirectClientViewer }))
vi.mock('../WorkspaceChatFeedPage', () => ({ default: () => null }))
vi.mock('../library/WorkspaceLibraryPage', () => ({ default: () => null }))
vi.mock('@/components/workspace/WorkspaceConnectors', () => ({ WorkspaceConnectors: () => null }))
vi.mock('@/components/workspace/DesktopOnly', () => ({ DesktopOnly: ({ children }: { children: unknown }) => children }))

import WorkspacePage from '../page'
import LibraryPage from '../library/page'
import WorkspaceConnectorsPage from '../connectors/page'
import WorkspaceChatFeedPage from '../WorkspaceChatFeedPage'
import WorkspaceLibraryPage from '../library/WorkspaceLibraryPage'

const WS = '04cc1ba2-822d-4435-91e5-c1bec04dcf87'
const params = Promise.resolve({ workspaceId: WS })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.redirectClientViewer.mockResolvedValue(undefined)
})

describe('client entry redirects', () => {
  it('Chat + Feed sends a client to Approvals, and renders for staff', async () => {
    const page = (await WorkspacePage({ params })) as ReactElement
    expect(mocks.redirectClientViewer).toHaveBeenCalledWith(WS, 'approvals')
    expect(page.type).toBe(WorkspaceChatFeedPage)
  })

  it('Content Library sends a client to Approvals, and renders for staff', async () => {
    const page = (await LibraryPage({ params })) as ReactElement
    expect(mocks.redirectClientViewer).toHaveBeenCalledWith(WS, 'approvals')
    expect(page.type).toBe(WorkspaceLibraryPage)
  })

  it('Connectors sends a client to Channels with the OAuth result kept', async () => {
    await WorkspaceConnectorsPage({ params, searchParams: Promise.resolve({ instagram: 'connected' }) })
    expect(mocks.redirectClientViewer).toHaveBeenCalledWith(WS, 'channels', '?instagram=connected')
  })

  it('Connectors passes an empty query when there is none', async () => {
    await WorkspaceConnectorsPage({ params, searchParams: Promise.resolve({}) })
    expect(mocks.redirectClientViewer).toHaveBeenCalledWith(WS, 'channels', '')
  })

  it('stops before rendering when the gate redirects', async () => {
    mocks.redirectClientViewer.mockRejectedValue(new Error('REDIRECT'))
    await expect(WorkspacePage({ params })).rejects.toThrow('REDIRECT')
  })
})
