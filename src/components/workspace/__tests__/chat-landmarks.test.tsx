/**
 * ENG-507 — on `/w/[id]` the conversation is the page's main content. The shell (`AppShell`) owns the one `<main>`; the
 * workspace layout used to nest a second `<main>` round the Feed only, so screen readers and text extraction were handed
 * the Feed as the main content and the transcript sat outside it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { ChatPanelWrapper } from '../ChatPanelWrapper'
import { setPhone } from './fixtures/viewport'

vi.mock('next/navigation', () => ({
  usePathname: () => '/w/ws-1',
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('../ChatPanel', () => ({ ChatPanel: () => <div data-testid="chat-panel">chat</div> }))

const root = join(__dirname, '..', '..', '..', '..')
const source = (path: string) => readFileSync(join(root, path), 'utf8')

afterEach(() => setPhone(false))

describe('the chat is a labelled region of the main content', () => {
  it('on a desktop', async () => {
    setPhone(false)
    render(<ChatPanelWrapper workspaceId="ws-1" />)
    await waitFor(() => expect(screen.getByTestId('chat-panel')).toBeInTheDocument())
    const region = screen.getByRole('region', { name: 'Chat' })
    expect(region).toContainElement(screen.getByTestId('chat-panel'))
    // Same box as before: only the element changed.
    expect(region.className).toBe('relative flex-shrink-0 hidden lg:block')
  })

  it('on a phone', async () => {
    setPhone(true)
    render(<ChatPanelWrapper workspaceId="ws-1" />)
    await waitFor(() => expect(screen.getByTestId('chat-panel')).toBeInTheDocument())
    expect(screen.getByRole('region', { name: 'Chat' }).className).toBe('flex min-w-0 flex-1 flex-col mobile-nav-clearance')
  })
})

describe('one <main>, and it holds the chat', () => {
  it('the workspace layout renders no <main> of its own: the shell\'s holds the tabs, the chat and the page', () => {
    const layout = source('src/app/w/[workspaceId]/layout.tsx')
    expect(layout).not.toMatch(/^\s*<main[\s>]/m)
    // The page column keeps its classes, so nothing moves.
    expect(layout).toContain('<div className="workspace-page-column flex-1 min-h-0 overflow-y-auto mobile-nav-clearance empty:hidden">')
    expect(layout).toContain('<MissionControlFrame')
    expect(source('src/components/mission-control/MissionControlFrame.tsx')).toContain('<AppShell')
    expect(source('src/components/shell/app-shell.tsx')).toMatch(/<main\s+id="main-content"/)
  })

  it('the Brand Book still prints whole: its print stylesheet releases the page column (review)', () => {
    expect(source('src/components/workspace/brand/print.css')).toContain('body.brand-book-print-mode .workspace-page-column {')
  })
})
