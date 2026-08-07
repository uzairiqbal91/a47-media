/**
 * U16 (ENG-258 · R47) review finding 5 — the extractor merge-apply path surfaces dropped keys.
 *
 * `handleMergeApply` used to discard the saver's `droppedKeys` and toast unconditional success:
 * the exact silent-discard the loud saver retires, one seam over from the editor. Now the
 * alarming classes reach a warning toast that names the keys; a `read_only` echo stays quiet
 * (it is not data loss); a fully-persisted apply keeps the success toast.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useEditorialGuidelineActions } from '@/lib/clients/use-editorial-guideline-actions'
import type { EditorialGuidelineVersion } from '@/types/database'
import type { FieldOverride } from '@/lib/clients/editorial-guideline-types'
import { toast } from 'sonner'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))

function makeVersion(): EditorialGuidelineVersion {
  return {
    id: 'version-1',
    editorial_guideline_id: 'guideline-1',
    version_number: 1,
    json_payload: {} as EditorialGuidelineVersion['json_payload'],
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
  }
}

const OVERRIDES: FieldOverride[] = [
  {
    field_key: 'section_3.primary_beats',
    current_value: ['old'],
    proposed_value: ['new'],
    rationale: 'from interview',
  } as unknown as FieldOverride,
  {
    field_key: 'section_3.bogus_key',
    current_value: null,
    proposed_value: 'garbage',
    rationale: 'forged',
  } as unknown as FieldOverride,
]

function mockFetchWithSaveResponse(droppedKeys: Array<{ key: string; reason: string }>) {
  return vi.fn().mockImplementation(async (url: string) => {
    if (String(url).includes('/save')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          version: 2,
          json_payload: { schema_version: 1, sections: {} },
          dropped_keys: droppedKeys,
        }),
      }
    }
    // refetchEverything's version-history GET.
    return { ok: true, status: 200, json: async () => ({ versions: [] }) }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('handleMergeApply — dropped-keys surfacing (U16 finding 5)', () => {
  it('warns, naming the dropped keys, when the saver discarded part of the apply', async () => {
    global.fetch = mockFetchWithSaveResponse([
      { key: 'section_3.fields.section_3.bogus_key', reason: 'unknown' },
    ]) as never

    const { result } = renderHook(() =>
      useEditorialGuidelineActions({
        workspaceId: 'ws-1',
        initialCurrentVersion: makeVersion(),
        initialVersions: [],
      }),
    )

    await act(async () => {
      await result.current.actions.handleMergeApply(OVERRIDES)
    })

    expect(toast.warning).toHaveBeenCalledTimes(1)
    const message = vi.mocked(toast.warning).mock.calls[0][0] as string
    expect(message).toContain('section_3.fields.section_3.bogus_key')
    expect(message).toMatch(/could not save/i)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('keeps the plain success toast when everything persisted', async () => {
    global.fetch = mockFetchWithSaveResponse([]) as never

    const { result } = renderHook(() =>
      useEditorialGuidelineActions({
        workspaceId: 'ws-1',
        initialCurrentVersion: makeVersion(),
        initialVersions: [],
      }),
    )

    await act(async () => {
      await result.current.actions.handleMergeApply(OVERRIDES)
    })

    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it('a read_only-only echo stays quiet — recognized, deliberately unwritable, not data loss', async () => {
    global.fetch = mockFetchWithSaveResponse([{ key: 'schema_version', reason: 'read_only' }]) as never

    const { result } = renderHook(() =>
      useEditorialGuidelineActions({
        workspaceId: 'ws-1',
        initialCurrentVersion: makeVersion(),
        initialVersions: [],
      }),
    )

    await act(async () => {
      await result.current.actions.handleMergeApply(OVERRIDES)
    })

    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.warning).not.toHaveBeenCalled()
  })
})
