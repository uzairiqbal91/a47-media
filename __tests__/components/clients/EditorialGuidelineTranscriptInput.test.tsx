/**
 * Tests for `<EditorialGuidelineTranscriptInput>` (U7, R9 + R10 + R12).
 *
 * Coverage:
 *   - Typing into the textarea → 1500ms debounce → exactly one save POST.
 *   - Extract button disabled while the textarea is empty.
 *   - Extract button disabled while isExtracting=true.
 *   - 409 stale → onError({ type: 'stale' }) is invoked.
 */
import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  vi,
} from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { EditorialGuidelineTranscriptInput } from '@/components/clients/EditorialGuidelineTranscriptInput'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('<EditorialGuidelineTranscriptInput>', () => {
  it('debounces save: typing triggers exactly one POST after 1500ms', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ version: 2 }),
    })

    render(
      <EditorialGuidelineTranscriptInput
        initialTranscript=""
        workspaceId="w1"
        guidelineId="g1"
        version={1}
        onPatchVersion={vi.fn()}
        onError={vi.fn()}
        onExtract={vi.fn()}
        isExtracting={false}
      />
    )

    const textarea = screen.getByLabelText(
      /operational interview transcript/i
    ) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: 'Hello world.' } })

    // No save before the debounce window expires.
    expect(fetchMock).not.toHaveBeenCalled()

    await act(async () => {
      vi.advanceTimersByTime(1500)
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/clients/w1/editorial-guideline/g1/save',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
    )
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body).toEqual({
      json_payload_patch: { transcript_draft: 'Hello world.' },
      expected_version: 1,
      edit_source: 'am_inline',
    })
  })

  it('Extract button is disabled when the transcript is empty', () => {
    render(
      <EditorialGuidelineTranscriptInput
        initialTranscript=""
        workspaceId="w1"
        guidelineId="g1"
        version={1}
        onPatchVersion={vi.fn()}
        onError={vi.fn()}
        onExtract={vi.fn()}
        isExtracting={false}
      />
    )
    const extractBtn = screen.getByRole('button', {
      name: /extract from transcript/i,
    })
    expect(extractBtn).toBeDisabled()
  })

  it('Extract button is disabled while isExtracting=true', () => {
    render(
      <EditorialGuidelineTranscriptInput
        initialTranscript="Some transcript content."
        workspaceId="w1"
        guidelineId="g1"
        version={1}
        onPatchVersion={vi.fn()}
        onError={vi.fn()}
        onExtract={vi.fn()}
        isExtracting
      />
    )
    const extractBtn = screen.getByRole('button', {
      name: /extracting/i,
    })
    expect(extractBtn).toBeDisabled()
  })

  it('409 stale response invokes onError({ type: "stale" })', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    fetchMock.mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: 'stale' }),
    })
    const onError = vi.fn()

    render(
      <EditorialGuidelineTranscriptInput
        initialTranscript=""
        workspaceId="w1"
        guidelineId="g1"
        version={1}
        onPatchVersion={vi.fn()}
        onError={onError}
        onExtract={vi.fn()}
        isExtracting={false}
      />
    )

    const textarea = screen.getByLabelText(
      /operational interview transcript/i
    ) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: 'edit' } })

    await act(async () => {
      vi.advanceTimersByTime(1500)
    })

    // The async fetch + state update needs another microtask flush.
    await act(async () => {
      await Promise.resolve()
    })

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'stale' })
    )
  })
})
