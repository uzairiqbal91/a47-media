/**
 * ENG-2444 phase 2c — Agent Config's "Allow game and film violence in carousel photos": off unless saved on, with its
 * help beside it, saved inside `agent_config` (no column of its own), and read by the render as on only when `true`.
 */
import { afterEach, describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { CAROUSEL_PHOTO_VIOLENCE_HELP } from '@/lib/clients/brand-setup-copy'
import { agentConfigSchema, allowsCarouselPhotoViolence } from '@/lib/workspace/workspace-types'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/workspace/ChatPreferencesPanel', () => ({ ChatPreferencesPanel: () => <div data-testid="chat-prefs" /> }))
vi.mock('@/components/workspace/LearningRulesPanel', () => ({ LearningRulesSection: () => <div data-testid="lessons" /> }))
const workspace = vi.hoisted(() => ({ agent_config: {} as Record<string, unknown> }))
vi.mock('@/components/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ workspace: { id: 'ws-1', agent_config: workspace.agent_config } }),
}))

import WorkspaceConfigPage from '../config/page'

afterEach(() => vi.unstubAllGlobals())

describe('carousel photo violence setting', () => {
  it('is ON for a workspace saved before it (Andre, 27 Nov: allowed unless a workspace says otherwise), with its help text beside it', () => {
    workspace.agent_config = { customInstructions: '' }
    render(<WorkspaceConfigPage />)
    const box = screen.getByTestId('carousel-photo-violence') as HTMLInputElement
    expect(box.checked).toBe(true)
    expect(screen.getByText('Allow game and film violence in carousel photos')).toBeInTheDocument()
    expect(screen.getByText(CAROUSEL_PHOTO_VIOLENCE_HELP)).toBeInTheDocument()
    expect(CAROUSEL_PHOTO_VIOLENCE_HELP).toMatch(/On by default/)
    expect(CAROUSEL_PHOTO_VIOLENCE_HELP).toMatch(/video games and films/)
    expect(CAROUSEL_PHOTO_VIOLENCE_HELP).toMatch(/Photos you add yourself are never left out/)
  })

  it('switched off, it is saved with the rest of the agent config', async () => {
    workspace.agent_config = {}
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchMock)
    render(<WorkspaceConfigPage />)
    fireEvent.click(screen.getByTestId('carousel-photo-violence'))
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body)).agent_config).toMatchObject({ carouselPhotoViolence: false })
  })

  it('the schema keeps it, and the render reads only an explicit `false` as off', () => {
    expect(agentConfigSchema.parse({ carouselPhotoViolence: true }).carouselPhotoViolence).toBe(true)
    expect(agentConfigSchema.safeParse({ carouselPhotoViolence: 'yes' }).success).toBe(false)
    expect(allowsCarouselPhotoViolence({ carouselPhotoViolence: false })).toBe(false)
    for (const config of [undefined, null, {}, { carouselPhotoViolence: true }, { carouselPhotoViolence: 'false' }, 'x']) {
      expect(allowsCarouselPhotoViolence(config)).toBe(true)
    }
  })
})
