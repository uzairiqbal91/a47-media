'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Sparkles, Loader2, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useDebouncedSave } from '@/lib/clients/use-debounced-save'

/**
 * Transcript input + Extract trigger for Step 5 (U7, R9 + R10 + R12).
 *
 * The AM pastes the operational-interview transcript here. The textarea
 * auto-saves to `.../save` every 1500ms of inactivity, mirroring the
 * InterviewStep pattern. The transcript is persisted at the top of the
 * payload (`transcript_draft`) so it survives reload AND is available to
 * the Transcript Extractor without an additional fetch.
 *
 * The "Extract from transcript" button delegates to the parent — the
 * extractor runs server-side, returns `FieldOverride[]`, and the parent
 * opens `EditorialGuidelineMergeDialog` with the results. The button is
 * disabled while empty OR while an extraction is in flight.
 *
 * Auto-save indicator (small "Saved" check) fades in 500ms after a successful
 * save and fades out 1s later — matches the precedent in InterviewStep
 * without bloating the AM's screen.
 */
export interface EditorialGuidelineTranscriptInputProps {
  initialTranscript: string
  workspaceId: string
  guidelineId: string
  version: number
  /** Called when the save returns a new version so the parent can re-sync. */
  onPatchVersion: (newVersion: number) => void
  /** Called when a save fails (409 stale or network) so the parent can toast / reload. */
  onError: (err: {
    type: 'stale' | 'network' | 'needs_tech_immutable'
    message?: string
  }) => void
  /** Triggered by the Extract button with the current transcript text. */
  onExtract: (transcript: string) => Promise<void>
  /** Whether an extraction is currently in flight (parent owns this state). */
  isExtracting: boolean
  /** Disable both the textarea and the Extract button (e.g. during regenerate). */
  disabled?: boolean
}

export function EditorialGuidelineTranscriptInput({
  initialTranscript,
  workspaceId,
  guidelineId,
  version,
  onPatchVersion,
  onError,
  onExtract,
  isExtracting,
  disabled = false,
}: EditorialGuidelineTranscriptInputProps) {
  const [transcript, setTranscript] = useState(initialTranscript)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [showSaved, setShowSaved] = useState(false)

  // Latest-version + latest-callback refs so the debounced saver never
  // closes over a stale version on rapid edits. Same pattern as
  // EditorialGuidelineEditor (per `use-callback-stale-closure-video-
  // autosave-failure.md` learning).
  const versionRef = useRef(version)
  versionRef.current = version
  const onPatchVersionRef = useRef(onPatchVersion)
  onPatchVersionRef.current = onPatchVersion
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

  const saveTranscript = useCallback(
    async (next: string) => {
      // Skip the no-op save when the local text equals the initial — useful
      // because `useDebouncedSave` already skips the first render, but a
      // controlled re-mount could otherwise emit a redundant POST.
      try {
        const res = await fetch(
          `/api/clients/${workspaceId}/editorial-guideline/${guidelineId}/save`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              json_payload_patch: { transcript_draft: next },
              expected_version: versionRef.current,
              edit_source: 'am_inline',
            }),
            signal: AbortSignal.timeout(45_000),
          }
        )

        if (res.status === 409) {
          onErrorRef.current({ type: 'stale' })
          return
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string
          }
          onErrorRef.current({
            type: 'network',
            message: body.error ?? `Save failed (${res.status})`,
          })
          return
        }

        const body = (await res.json()) as { version: number }
        if (typeof body.version === 'number') {
          onPatchVersionRef.current(body.version)
        }
        setSavedAt(Date.now())
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Network error'
        onErrorRef.current({ type: 'network', message })
      }
    },
    [workspaceId, guidelineId]
  )

  useDebouncedSave(transcript, saveTranscript, 1500)

  // Saved indicator fade-in/fade-out: delay 500ms after success, hold 1s.
  useEffect(() => {
    if (savedAt === null) return
    const showTimer = setTimeout(() => setShowSaved(true), 500)
    const hideTimer = setTimeout(() => setShowSaved(false), 1500)
    return () => {
      clearTimeout(showTimer)
      clearTimeout(hideTimer)
    }
  }, [savedAt])

  const trimmed = transcript.trim()
  const isExtractDisabled = disabled || isExtracting || trimmed.length === 0

  async function handleExtract() {
    if (isExtractDisabled) return
    await onExtract(transcript)
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label
          htmlFor="editorial-guideline-transcript"
          className="text-sm font-medium text-foreground"
        >
          Operational interview transcript
        </label>
        {showSaved && (
          <span className="inline-flex items-center gap-1 text-xs text-success transition-opacity">
            <Check className="w-3 h-3" aria-hidden="true" />
            Saved
          </span>
        )}
      </div>
      <Textarea
        id="editorial-guideline-transcript"
        value={transcript}
        onChange={e => setTranscript(e.target.value)}
        disabled={disabled}
        placeholder="Paste the offline interview transcript here. Auto-saves every 1.5 seconds."
        className="min-h-[200px] leading-relaxed"
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Auto-saves every 1.5s. Click Extract to surface proposed field
          overrides.
        </p>
        <Button
          type="button"
          onClick={handleExtract}
          disabled={isExtractDisabled}
          className="gap-2"
        >
          {isExtracting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Extracting…
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" />
              Extract from transcript
            </>
          )}
        </Button>
      </div>
    </div>
  )
}
