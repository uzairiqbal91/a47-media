/**
 * Guard tests for the shared Generate/Regenerate in-flight lock in
 * `useEditorialGuidelineActions`.
 *
 * Why this exists: `handleGenerate` and `handleRegenerate` POST the SAME
 * endpoint (`/editorial-guideline/generate`), which serialises per workspace
 * behind a lease and 409s the loser. Before the shared ref guard, each handler
 * only checked its own `isGenerating` / `isRegenerating` state — so a second
 * call could fire a real POST that could only ever earn a 409.
 *
 * These tests assert the guard at the level that matters: the number of
 * fetches actually issued.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useEditorialGuidelineActions } from '@/lib/clients/use-editorial-guideline-actions'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))

const WORKSPACE_ID = 'ws-1'

function renderActions() {
  return renderHook(() =>
    useEditorialGuidelineActions({
      workspaceId: WORKSPACE_ID,
      initialCurrentVersion: null,
      initialVersions: [],
    }),
  )
}

/** Count only the POSTs to the generate endpoint — the hook also GETs the
 *  version-history list via refetchEverything. */
function generatePostCount(fetchSpy: ReturnType<typeof vi.fn>): number {
  return fetchSpy.mock.calls.filter(
    ([url, init]) =>
      String(url).endsWith('/editorial-guideline/generate') &&
      (init as RequestInit | undefined)?.method === 'POST',
  ).length
}

describe('useEditorialGuidelineActions — shared generate in-flight guard', () => {
  let fetchSpy: ReturnType<typeof vi.fn>
  /** Resolves the in-flight generate POST, so we control the overlap window. */
  let releaseGenerate: () => void

  beforeEach(() => {
    vi.clearAllMocks()
    releaseGenerate = () => {}

    fetchSpy = vi.fn((url: string, init?: RequestInit) => {
      if (
        String(url).endsWith('/editorial-guideline/generate') &&
        init?.method === 'POST'
      ) {
        // Hangs until the test releases it — mimics the ~90s server run.
        return new Promise(resolve => {
          releaseGenerate = () =>
            resolve({ ok: true, status: 201, json: async () => ({}) })
        })
      }
      // refetchEverything's version-history GET.
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ versions: [] }),
      })
    })
    vi.stubGlobal('fetch', fetchSpy)
  })

  it('does not fire a second POST when Regenerate is clicked during an in-flight Generate', async () => {
    const { result } = renderActions()

    // Start a generate and leave it hanging.
    let generatePromise: Promise<void>
    act(() => {
      generatePromise = result.current.actions.handleGenerate()
    })
    await waitFor(() => expect(result.current.state.isGenerating).toBe(true))
    expect(generatePostCount(fetchSpy)).toBe(1)

    // The real overlap: handleGenerate awaits refetchEverything (which mounts
    // the Regenerate badge) before its finally clears isGenerating.
    await act(async () => {
      await result.current.actions.handleRegenerate()
    })

    expect(generatePostCount(fetchSpy)).toBe(1)
    expect(result.current.state.isRegenerating).toBe(false)

    releaseGenerate()
    await act(async () => {
      await generatePromise
    })
  })

  it('does not fire a second POST on two Generate calls in the same tick', async () => {
    const { result } = renderActions()

    // Same tick — both calls read `isGenerating === false`, because setState is
    // async. Only the synchronous ref can catch this.
    let calls: Promise<void>[]
    act(() => {
      calls = [
        result.current.actions.handleGenerate(),
        result.current.actions.handleGenerate(),
      ]
    })

    expect(generatePostCount(fetchSpy)).toBe(1)

    releaseGenerate()
    await act(async () => {
      await Promise.all(calls)
    })
  })

  it('releases the guard once a generate settles, so a later regenerate still runs', async () => {
    const { result } = renderActions()

    let generatePromise: Promise<void>
    act(() => {
      generatePromise = result.current.actions.handleGenerate()
    })
    await waitFor(() => expect(result.current.state.isGenerating).toBe(true))

    releaseGenerate()
    await act(async () => {
      await generatePromise
    })
    await waitFor(() => expect(result.current.state.isGenerating).toBe(false))

    // Guard is clear — this must issue a real POST, not be swallowed.
    act(() => {
      void result.current.actions.handleRegenerate()
    })
    await waitFor(() => expect(generatePostCount(fetchSpy)).toBe(2))

    releaseGenerate()
  })

  it('surfaces a 409 from a genuinely concurrent caller as an info toast, not an error', async () => {
    const { toast } = await import('sonner')
    fetchSpy.mockImplementation((url: string, init?: RequestInit) => {
      if (
        String(url).endsWith('/editorial-guideline/generate') &&
        init?.method === 'POST'
      ) {
        return Promise.resolve({
          ok: false,
          status: 409,
          json: async () => ({ error: 'generate_in_progress' }),
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ versions: [] }),
      })
    })

    const { result } = renderActions()
    await act(async () => {
      await result.current.actions.handleGenerate()
    })

    expect(toast.info).toHaveBeenCalledTimes(1)
    expect(toast.error).not.toHaveBeenCalled()
    // The guard must clear even on the 409 path, or the CTA deadlocks.
    expect(result.current.state.isGenerateRunning).toBe(false)
  })
})
