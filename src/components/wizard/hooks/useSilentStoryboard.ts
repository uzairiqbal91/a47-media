'use client'

import { useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { WizardData } from '@/types/wizard'
import { SKIP_STORYBOARD_ENTIRELY } from '@/lib/wizard/format-config'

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

    // Cache check: use existing storyboard if one already exists for this run
    const supabase = createClient()
    const { data: existing } = await supabase
      .from('artifacts')
      .select('content')
      .eq('run_id', runId)
      .eq('artifact_type', 'storyboard')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (existing?.content) {
      updateWizardData({ storyboard: existing.content })
      return
    }

    // Check abort after the DB query (not wired to signal)
    if (parentSignal.aborted) return

    setGeneratingStatus('Preparing content structure...')
    const storyboardController = new AbortController()
    abortRef.current = storyboardController
    parentSignal.addEventListener('abort', () => storyboardController.abort(), { once: true })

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
