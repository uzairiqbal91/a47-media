'use client'

import { useRef, useCallback } from 'react'
import type { WizardData } from '@/types/wizard'

const SKIP_STORYBOARD_ENTIRELY = ['Quote Card', 'Single-page carousel']

interface UseSilentStoryboardOptions {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  setGeneratingStatus: (status: string | null) => void
}

interface UseSilentStoryboardReturn {
  generateSilentStoryboard: (parentSignal: AbortSignal) => Promise<void>
  abortRef: React.RefObject<AbortController | null>
}

export function useSilentStoryboard({
  wizardData,
  updateWizardData,
  setGeneratingStatus,
}: UseSilentStoryboardOptions): UseSilentStoryboardReturn {
  const abortRef = useRef<AbortController | null>(null)

  const generateSilentStoryboard = useCallback(async (parentSignal: AbortSignal) => {
    const isTextFormat = (wizardData.format?.format || '').toLowerCase() === 'text'
    const needsSilent = !wizardData.storyboard
      && !isTextFormat
      && !SKIP_STORYBOARD_ENTIRELY.includes(wizardData.format?.spec_name || '')

    if (!needsSilent) return

    const runId = wizardData.runId
    if (!runId) return

    setGeneratingStatus('Preparing content structure...')
    const storyboardController = new AbortController()
    abortRef.current = storyboardController
    parentSignal.addEventListener('abort', () => storyboardController.abort())

    const res = await fetch(`/api/runs/${runId}/storyboard`, {
      method: 'POST',
      signal: storyboardController.signal,
    })

    abortRef.current = null
    if (parentSignal.aborted) return

    if (!res.ok) {
      throw new Error('Failed to prepare content structure. Please try again.')
    }

    const result = await res.json()
    if (result.data) {
      updateWizardData({ storyboard: result.data })
    }
    setGeneratingStatus(null)
  }, [wizardData.format, wizardData.storyboard, wizardData.runId, updateWizardData, setGeneratingStatus])

  return { generateSilentStoryboard, abortRef }
}
