/**
 * Tests for `<EditorialGuidelineStep>` (U8).
 *
 * Orchestration smoke tests — exercises the action handlers, dialog open
 * states, and gate behavior. The deep edits-inside-the-editor flow and the
 * full merge-dialog UX are covered by their own component test files.
 *
 * Coverage:
 *   - Gate: locked placeholder when Master Lens is not Definitive.
 *   - No current version: "Generate draft" button POSTs to /generate.
 *   - Has current version: editor renders + Approve button visible.
 *   - Approve button opens the approve dialog.
 *   - Stale badge appears when masterLensDefinitiveAt > guidelineCreatedAt.
 *   - Regenerate-questions warning confirm() fires when question_set + last_extraction_at both present.
 *   - Approved version surfaces the emerald "Approved by …" badge.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { EditorialGuidelineVersion } from '@/types/database'
import type {
  EditorialGuidelinePayload,
  OperationalQuestionSet,
} from '@/lib/clients/editorial-guideline-types'

const { toastSpy } = vi.hoisted(() => ({
  toastSpy: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: toastSpy }))

// Stub `next/navigation` — `router.refresh()` is called after mutations.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))

// Stub the heavy editor — covered by its own test file. Keep the prop
// surface visible so we can assert handoff.
vi.mock('@/components/clients/EditorialGuidelineEditor', async () => {
  const actual = await vi.importActual<{
    postEditorialGuidelineSave: unknown
  }>('@/components/clients/EditorialGuidelineEditor')
  return {
    EditorialGuidelineEditor: ({
      version,
      readOnly,
    }: {
      version: number
      readOnly?: boolean
    }) => (
      <div
        data-testid="editorial-guideline-editor-stub"
        data-version={version}
        data-readonly={readOnly ? 'true' : 'false'}
      />
    ),
    postEditorialGuidelineSave: actual.postEditorialGuidelineSave,
  }
})

// Stub the dialogs — we only need to assert open/close from the step.
vi.mock('@/components/clients/EditorialGuidelineMergeDialog', () => ({
  EditorialGuidelineMergeDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="merge-dialog-stub" /> : null,
}))
vi.mock('@/components/clients/EditorialGuidelineApproveDialog', () => ({
  EditorialGuidelineApproveDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="approve-dialog-stub" /> : null,
}))
vi.mock('@/components/clients/EditorialGuidelineRollbackDialog', () => ({
  EditorialGuidelineRollbackDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="rollback-dialog-stub" /> : null,
}))

// Stub the transcript input — its full behavior is covered in its own test.
vi.mock('@/components/clients/EditorialGuidelineTranscriptInput', () => ({
  EditorialGuidelineTranscriptInput: () => (
    <div data-testid="transcript-input-stub" />
  ),
}))

beforeEach(() => {
  toastSpy.success.mockReset()
  toastSpy.error.mockReset()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

import { EditorialGuidelineStep } from '@/components/clients/EditorialGuidelineStep'

// ────────────────────────────────────────────────────────────
// Test helpers
// ────────────────────────────────────────────────────────────

function emptyPayload(
  overrides: Partial<EditorialGuidelinePayload> = {},
): EditorialGuidelinePayload {
  return {
    schema_version: 1,
    sections: {},
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
    ...overrides,
  }
}

function makeVersion(
  overrides: Partial<EditorialGuidelineVersion> = {},
): EditorialGuidelineVersion {
  return {
    id: 'version-1',
    editorial_guideline_id: 'guideline-1',
    version_number: 1,
    json_payload: emptyPayload(),
    rendered_markdown: null,
    rendered_generation_markdown: null,
    is_current: true,
    is_approved: false,
    approved_by: null,
    approved_at: null,
    approved_by_name: null,
    version_at_approval: null,
    version: 1,
    created_by: 'user-1',
    created_at: '2026-05-10T00:00:00Z',
    updated_at: '2026-05-10T00:00:00Z',
    archived_at: null,
    ...overrides,
  }
}

function defaultProps() {
  return {
    workspaceId: 'workspace-1',
    currentGuidelineVersion: null as EditorialGuidelineVersion | null,
    guidelineVersions: [] as EditorialGuidelineVersion[],
    masterLensDefinitiveSet: true,
    masterLensDefinitiveAt: '2026-05-01T00:00:00Z',
    sampleInputsUpdatedAt: null as string | null,
    currentUserId: 'user-1',
    currentUserDisplayName: 'Andre',
  }
}

// ────────────────────────────────────────────────────────────
// Tests
// ────────────────────────────────────────────────────────────

describe('<EditorialGuidelineStep>', () => {
  describe('gate behavior', () => {
    it('renders the locked placeholder when masterLensDefinitiveSet=false', () => {
      render(
        <EditorialGuidelineStep
          {...defaultProps()}
          masterLensDefinitiveSet={false}
        />,
      )
      expect(screen.getByText(/editorial guideline locked/i)).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: /generate draft/i }),
      ).not.toBeInTheDocument()
    })

    it('renders the Generate draft CTA when unlocked but no current version', () => {
      render(<EditorialGuidelineStep {...defaultProps()} />)
      expect(
        screen.getByRole('button', {
          name: /generate draft editorial guideline/i,
        }),
      ).toBeInTheDocument()
    })
  })

  describe('Generate flow', () => {
    it('POSTs to .../generate when Generate draft is clicked', async () => {
      ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          guideline_id: 'guideline-1',
          version_id: 'version-1',
          version_number: 1,
          json_payload: emptyPayload(),
        }),
      })
      // Subsequent refetch call.
      ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ versions: [] }),
      })

      render(<EditorialGuidelineStep {...defaultProps()} />)
      fireEvent.click(
        screen.getByRole('button', {
          name: /generate draft editorial guideline/i,
        }),
      )

      await waitFor(() =>
        expect(fetch).toHaveBeenCalledWith(
          '/api/clients/workspace-1/editorial-guideline/generate',
          expect.objectContaining({ method: 'POST' }),
        ),
      )
      await waitFor(() => expect(toastSpy.success).toHaveBeenCalled())
    })

    it('surfaces a toast on 400 no_definitive_master_lens', async () => {
      ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: 'no_definitive_master_lens' }),
      })
      render(<EditorialGuidelineStep {...defaultProps()} />)
      fireEvent.click(
        screen.getByRole('button', {
          name: /generate draft editorial guideline/i,
        }),
      )
      await waitFor(() =>
        expect(toastSpy.error).toHaveBeenCalledWith(
          expect.stringMatching(/master lens must be definitive/i),
        ),
      )
    })
  })

  describe('with a current version', () => {
    it('renders the editor and the Approve button', () => {
      render(
        <EditorialGuidelineStep
          {...defaultProps()}
          currentGuidelineVersion={makeVersion()}
        />,
      )
      expect(
        screen.getByTestId('editorial-guideline-editor-stub'),
      ).toBeInTheDocument()
      // Approve button — disabled or enabled but present.
      expect(
        screen.getByRole('button', { name: /^approve$/i }),
      ).toBeInTheDocument()
    })

    it('opens the approve dialog when Approve is clicked', () => {
      render(
        <EditorialGuidelineStep
          {...defaultProps()}
          currentGuidelineVersion={makeVersion()}
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: /^approve$/i }))
      expect(screen.getByTestId('approve-dialog-stub')).toBeInTheDocument()
    })

    it('renders the emerald "Approved by" badge when the version is approved', () => {
      render(
        <EditorialGuidelineStep
          {...defaultProps()}
          currentGuidelineVersion={makeVersion({
            is_approved: true,
            approved_by_name: 'Jamie',
            approved_at: '2026-05-11T00:00:00Z',
            version_at_approval: 1,
          })}
        />,
      )
      expect(screen.getByText(/approved by jamie/i)).toBeInTheDocument()
    })

    it('appends "Edits since approval" when version > version_at_approval', () => {
      render(
        <EditorialGuidelineStep
          {...defaultProps()}
          currentGuidelineVersion={makeVersion({
            is_approved: true,
            approved_by_name: 'Jamie',
            approved_at: '2026-05-11T00:00:00Z',
            version_at_approval: 1,
            version: 2,
          })}
        />,
      )
      expect(screen.getByText(/edits since approval/i)).toBeInTheDocument()
    })
  })

  describe('stale badge', () => {
    it('renders when masterLensDefinitiveAt is newer than guideline.created_at', () => {
      render(
        <EditorialGuidelineStep
          {...defaultProps()}
          masterLensDefinitiveAt="2026-06-01T00:00:00Z"
          currentGuidelineVersion={makeVersion({
            created_at: '2026-05-01T00:00:00Z',
          })}
        />,
      )
      expect(screen.getByText(/inputs updated/i)).toBeInTheDocument()
    })

    it('does not render when masterLensDefinitiveAt is older than guideline.created_at', () => {
      render(
        <EditorialGuidelineStep
          {...defaultProps()}
          masterLensDefinitiveAt="2026-04-01T00:00:00Z"
          currentGuidelineVersion={makeVersion({
            created_at: '2026-05-01T00:00:00Z',
          })}
        />,
      )
      expect(screen.queryByText(/inputs updated/i)).not.toBeInTheDocument()
    })
  })

  describe('question set regeneration warning', () => {
    it('fires confirm() when an existing question set + prior extraction are present', async () => {
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
      const questionSet: OperationalQuestionSet = {
        generated_at: '2026-05-11T00:00:00Z',
        blocks: [],
      }
      render(
        <EditorialGuidelineStep
          {...defaultProps()}
          currentGuidelineVersion={makeVersion({
            json_payload: emptyPayload({
              question_set: questionSet,
              last_extraction_at: '2026-05-11T00:00:00Z',
            }),
          })}
        />,
      )
      fireEvent.click(
        screen.getByRole('button', { name: /regenerate questions/i }),
      )
      expect(confirmSpy).toHaveBeenCalledWith(
        expect.stringMatching(/already-extracted/i),
      )
      // Confirm cancelled → no POST fires.
      expect(fetch).not.toHaveBeenCalled()
    })

    it('skips the confirm when only the question set exists (no extraction yet)', () => {
      const confirmSpy = vi.spyOn(window, 'confirm')
      const questionSet: OperationalQuestionSet = {
        generated_at: '2026-05-11T00:00:00Z',
        blocks: [],
      }
      ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ question_set: questionSet, version: 2 }),
      })
      ;(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ versions: [] }),
      })

      render(
        <EditorialGuidelineStep
          {...defaultProps()}
          currentGuidelineVersion={makeVersion({
            json_payload: emptyPayload({
              question_set: questionSet,
              last_extraction_at: null,
            }),
          })}
        />,
      )
      fireEvent.click(
        screen.getByRole('button', { name: /regenerate questions/i }),
      )
      expect(confirmSpy).not.toHaveBeenCalled()
    })
  })

  /**
   * R36 — this component is now mounted PERMANENTLY by `OnboardingFlow`, outside the wizard.
   *
   * It used to sit inside `WizardAccordion`, which unmounts a step that is not active, so moving
   * off the step and back re-seeded the hook from fresh server props. That was the only thing
   * making a `router.refresh()` visible here. Mounted forever, a hook that seeds once would show
   * the operator a stale guideline for the rest of the session — deep research finishes, refreshes
   * the page data to surface the enriched sections, and the panel never changes.
   */
  describe('follows the server across a refresh (R36)', () => {
    it('re-seeds when the served version changes underneath it', () => {
      const { rerender } = render(
        <EditorialGuidelineStep
          {...defaultProps()}
          currentGuidelineVersion={makeVersion({ id: 'version-1', version: 1 })}
        />,
      )
      expect(
        screen.getByTestId('editorial-guideline-editor-stub').getAttribute('data-version'),
      ).toBe('1')

      // Deep research lands: a new version row arrives via router.refresh().
      rerender(
        <EditorialGuidelineStep
          {...defaultProps()}
          currentGuidelineVersion={makeVersion({ id: 'version-2', version: 4 })}
        />,
      )
      expect(
        screen.getByTestId('editorial-guideline-editor-stub').getAttribute('data-version'),
      ).toBe('4')
    })

    it('re-seeds on an in-place draft edit, where only the CAS token moves', () => {
      // Same row, bumped `version`. Keying the sync on `id` alone would miss this.
      const { rerender } = render(
        <EditorialGuidelineStep
          {...defaultProps()}
          currentGuidelineVersion={makeVersion({ id: 'version-1', version: 1 })}
        />,
      )
      rerender(
        <EditorialGuidelineStep
          {...defaultProps()}
          currentGuidelineVersion={makeVersion({ id: 'version-1', version: 2 })}
        />,
      )
      expect(
        screen.getByTestId('editorial-guideline-editor-stub').getAttribute('data-version'),
      ).toBe('2')
    })

    // The companion rule — that a re-render with an UNCHANGED prop must not clobber local state
    // that legitimately leads it — is pinned in
    // `__tests__/lib/clients/use-editorial-guideline-actions-prop-sync.test.tsx`, not here.
    // Asserting it at this level needs local state to actually diverge from the props, which only
    // an operation on the hook produces; a plain re-render passes against the wrong guard too.
  })
})
