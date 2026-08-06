/**
 * The server-follow rule in `useEditorialGuidelineActions` (R36).
 *
 * `version` and `history` are seeded from props. That was survivable while every host unmounted the
 * guideline sooner or later — `WizardAccordion` unmounts a step that is not active, so leaving the
 * step and coming back re-seeded the hook. R36 mounts `EditorialGuidelineStep` permanently in
 * `OnboardingFlow`, which removed that self-heal: without a sync, a `router.refresh()` after deep
 * research would never reach the panel again for the whole session.
 *
 * The sync's guard is the subtle half, and it is what this file exists to pin. It keys on the
 * PROP's identity moving — never on prop-vs-local difference. Local state legitimately LEADS the
 * props: an operation inside the hook sets `version` from its own response while
 * `initialCurrentVersion` still names the old one until the refetch lands. A "sync when they
 * differ" rule would clobber that fresher local value with the stale server one.
 *
 * The component-level re-seed cases live in `__tests__/components/clients/EditorialGuidelineStep.test.tsx`.
 * The no-clobber case CANNOT live there: it needs local state to actually diverge from the props,
 * which only an operation on the hook produces. Asserted at the component level with a plain
 * re-render, it passes against the wrong guard too — a vacuous test.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useEditorialGuidelineActions } from '@/lib/clients/use-editorial-guideline-actions'
import type { EditorialGuidelineVersion } from '@/types/database'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))

function makeVersion(
  overrides: Partial<EditorialGuidelineVersion> = {},
): EditorialGuidelineVersion {
  return {
    id: 'version-1',
    editorial_guideline_id: 'guideline-1',
    version_number: 1,
    json_payload: {} as EditorialGuidelineVersion['json_payload'],
    rendered_markdown: null,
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

function renderWithProp(initialCurrentVersion: EditorialGuidelineVersion | null) {
  return renderHook(
    (props: { initialCurrentVersion: EditorialGuidelineVersion | null }) =>
      useEditorialGuidelineActions({
        workspaceId: 'ws-1',
        initialCurrentVersion: props.initialCurrentVersion,
        initialVersions: [],
      }),
    { initialProps: { initialCurrentVersion } },
  )
}

describe('useEditorialGuidelineActions — follows the server without clobbering local state', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    global.fetch = vi.fn() as never
  })

  it('does NOT overwrite a local version that leads the props', () => {
    const { result, rerender } = renderWithProp(makeVersion({ id: 'version-1', version: 1 }))

    // An operation completed here and set the version from its own response. The server prop still
    // names the OLD version until the refetch lands — this is the normal window, not an error.
    act(() => {
      result.current.actions.setVersion(() => makeVersion({ id: 'version-3-local', version: 9 }))
    })
    expect(result.current.state.version?.id).toBe('version-3-local')

    // An unrelated re-render arrives with the SAME served version — a new object, same identity.
    // The prop has not moved, so it is not evidence of anything and must not win.
    rerender({ initialCurrentVersion: makeVersion({ id: 'version-1', version: 1 }) })

    expect(result.current.state.version?.id).toBe('version-3-local')
  })

  it('DOES take the server version once the prop actually moves', () => {
    const { result, rerender } = renderWithProp(makeVersion({ id: 'version-1', version: 1 }))
    act(() => {
      result.current.actions.setVersion(() => makeVersion({ id: 'version-3-local', version: 9 }))
    })

    // Deep research published a genuinely newer version. The prop moved, so the server wins even
    // though local state is non-empty — otherwise the panel is stale for the rest of the session.
    rerender({ initialCurrentVersion: makeVersion({ id: 'version-2', version: 4 }) })

    expect(result.current.state.version?.id).toBe('version-2')
  })

  it('syncs out of the empty state when the first version lands', () => {
    const { result, rerender } = renderWithProp(null)
    expect(result.current.state.version).toBeNull()

    rerender({ initialCurrentVersion: makeVersion({ id: 'version-1', version: 1 }) })

    expect(result.current.state.version?.id).toBe('version-1')
  })
})
