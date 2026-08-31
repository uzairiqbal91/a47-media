/**
 * ENG-367 U3 (R8) — the field literally named "instructions" stops implying the writer reads it.
 *
 * The U1 capture is what promoted this from a cheap follow-up to active scope: Daman Markets (prod)
 * had 364 characters in `agent_config.customInstructions`, and every line of it was about article
 * prose ("Daman articles shouldn't lead with the US in the opening line/bullet…"). Meanwhile that
 * workspace's editorial-guideline path was provably working — the run created after the complaint
 * consumed the current approved render byte-for-byte. The instructions were not stranded by a gate;
 * they were written into the one field on either tab that the article pipeline never reads.
 *
 * Verified at HEAD: `customInstructions` is read by `buildAgentSystemPrompt`
 * (`src/lib/agent/workspace-context.ts`), which is imported by `src/workflows/agent-turn.ts` alone.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { CUSTOM_INSTRUCTIONS_SCOPE_NOTE } from '@/lib/clients/brand-setup-copy'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/workspace/ChatPreferencesPanel', () => ({
  ChatPreferencesPanel: () => <div data-testid="chat-prefs" />,
}))
vi.mock('@/components/ui/growing-textarea', () => ({
  GrowingTextarea: (props: React.ComponentProps<'textarea'>) => (
    <textarea data-testid="custom-instructions" {...props} />
  ),
}))
vi.mock('@/components/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    workspace: {
      id: 'ws-1',
      agent_config: { customInstructions: 'Paragraph line breaks — split cause from consequence.' },
    },
  }),
}))

import WorkspaceConfigPage from '../config/page'

describe('Custom Instructions honesty note', () => {
  it('renders under the textarea and names both truths', () => {
    render(<WorkspaceConfigPage />)

    const note = screen.getByText(CUSTOM_INSTRUCTIONS_SCOPE_NOTE)
    expect(note).toBeInTheDocument()

    // Both halves, or it is only half honest: chat obeys it now, articles do not read it at all.
    expect(CUSTOM_INSTRUCTIONS_SCOPE_NOTE).toMatch(/chat assistant/i)
    expect(CUSTOM_INSTRUCTIONS_SCOPE_NOTE).toMatch(/straight away|immediately/i)
    expect(CUSTOM_INSTRUCTIONS_SCOPE_NOTE).toMatch(/articles?/i)
    // ENG-421 U4 dropped "approved" from this phrase: the writer reads the CURRENT SAVED guideline
    // (ENG-404), so telling someone their article rules live in the "approved" one described a gate
    // that no longer exists. The pointer to the document is what the sentence is for.
    expect(CUSTOM_INSTRUCTIONS_SCOPE_NOTE).toMatch(/Editorial Guideline/i)
    expect(CUSTOM_INSTRUCTIONS_SCOPE_NOTE).not.toMatch(/approved Editorial Guideline/i)
  })

  it('sits after the textarea, where someone typing article rules will reach it', () => {
    const { container } = render(<WorkspaceConfigPage />)
    const textarea = screen.getByTestId('custom-instructions')
    const note = screen.getByText(CUSTOM_INSTRUCTIONS_SCOPE_NOTE)
    // DOCUMENT_POSITION_FOLLOWING === 4: the note comes after the field it describes.
    expect(textarea.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(container).toBeTruthy()
  })

  it('points at the workspace’s own Brand tab, never Mission Control', () => {
    // Defect #2, the reason U2 forks its CTA: `/mission-control/...` hard-redirects a non-staff
    // caller to `/dashboard`. Naming the Brand tab keeps ONE sentence true for every reader, which
    // is why this note needs no actor fork of its own.
    const { container } = render(<WorkspaceConfigPage />)
    expect(CUSTOM_INSTRUCTIONS_SCOPE_NOTE).toMatch(/Brand tab/i)
    expect(CUSTOM_INSTRUCTIONS_SCOPE_NOTE).not.toMatch(/mission control/i)
    const links = Array.from(container.querySelectorAll('a[href]')).map((a) => a.getAttribute('href'))
    expect(links.filter((h) => (h ?? '').includes('/mission-control'))).toHaveLength(0)
  })

  it('passes the R29 causal-claim predicate, like every other string in the module', () => {
    const CAUSAL = /approv\w*/i
    const GUIDELINE = /guideline/i
    const GO_LIVE = /unlock|onboard(ed|ing)?|before generating|before publishing|goes? live|completes onboarding/i
    expect(
      CAUSAL.test(CUSTOM_INSTRUCTIONS_SCOPE_NOTE) &&
        GUIDELINE.test(CUSTOM_INSTRUCTIONS_SCOPE_NOTE) &&
        GO_LIVE.test(CUSTOM_INSTRUCTIONS_SCOPE_NOTE),
    ).toBe(false)
  })
})
