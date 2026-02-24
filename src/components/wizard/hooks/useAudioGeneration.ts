'use client'

import { useState, useRef, useCallback } from 'react'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'
import type { QwenTTSVoice } from '@/lib/ai/dashscope-tts'
import type { AudioFileMetadata } from '@/types/database'
import type { WizardContent } from '@/types/wizard'

interface UseAudioGenerationOptions {
  runId: string | null
  content: WizardContent | null
  selectedVoice: QwenTTSVoice
  selectedGuestVoice: QwenTTSVoice
  onVersionsRefresh: () => Promise<void>
}

interface UseAudioGenerationReturn {
  isGeneratingAudio: boolean
  audioFile: AudioFileMetadata | null
  setAudioFile: (file: AudioFileMetadata | null) => void
  audioProgress: string | null
  audioError: string | null
  setAudioError: (error: string | null) => void
  previewingVoice: string | null
  handleGenerateAudio: () => Promise<void>
  playVoicePreview: (previewUrl: string, voiceId: string) => void
  stopVoicePreview: () => void
}

export function useAudioGeneration({
  runId,
  content,
  selectedVoice,
  selectedGuestVoice,
  onVersionsRefresh,
}: UseAudioGenerationOptions): UseAudioGenerationReturn {
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false)
  const [audioFile, setAudioFile] = useState<AudioFileMetadata | null>(null)
  const [audioProgress, setAudioProgress] = useState<string | null>(null)
  const [audioError, setAudioError] = useState<string | null>(null)
  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null)
  const previewAudioRef = useRef<HTMLAudioElement | null>(null)

  // Monotonic counter to tag each audio instance — prevents stale cleanup
  const audioInstanceIdRef = useRef(0)

  const playVoicePreview = useCallback((previewUrl: string, voiceId: string) => {
    if (!previewUrl) return

    if (previewAudioRef.current) {
      previewAudioRef.current.pause()
      previewAudioRef.current = null
    }

    if (previewingVoice === voiceId) {
      setPreviewingVoice(null)
      return
    }

    const instanceId = ++audioInstanceIdRef.current
    const audio = new Audio(previewUrl)
    previewAudioRef.current = audio
    setPreviewingVoice(voiceId)

    const cleanup = () => {
      // Only act if this is still the active instance
      if (audioInstanceIdRef.current !== instanceId) return
      setPreviewingVoice(null)
      previewAudioRef.current = null
    }

    audio.onended = cleanup
    audio.onerror = cleanup
    audio.play().catch(cleanup)
  }, [previewingVoice])

  const stopVoicePreview = useCallback(() => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause()
      previewAudioRef.current = null
      setPreviewingVoice(null)
    }
  }, [])

  const handleGenerateAudio = useCallback(async () => {
    if (!runId || !content) return

    stopVoicePreview()
    setIsGeneratingAudio(true)
    setAudioError(null)
    setAudioProgress('Starting synthesis...')

    try {
      const totalSegments = isAudioScriptOutput(content)
        ? content.script.segments.length
        : 0

      setAudioProgress(`Synthesising ${totalSegments} segments...`)

      const isPodcast = isPodcastScriptOutput(content)
      const response = await fetch(`/api/runs/${runId}/audio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voice: selectedVoice,
          ...(isPodcast ? { guestVoice: selectedGuestVoice } : {}),
        }),
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to generate audio')
      }

      const result = await response.json()

      if (!result.success || !result.audio_file) {
        throw new Error('No audio generated. Please try again.')
      }

      setAudioFile(result.audio_file)
      setAudioProgress(null)

      await onVersionsRefresh()
    } catch (error: unknown) {
      console.error('Error generating audio:', error)
      setAudioError(error instanceof Error ? error.message : 'Failed to generate audio. Please try again.')
      setAudioProgress(null)
    } finally {
      setIsGeneratingAudio(false)
    }
  }, [runId, content, selectedVoice, selectedGuestVoice, stopVoicePreview, onVersionsRefresh])

  return {
    isGeneratingAudio,
    audioFile,
    setAudioFile,
    audioProgress,
    audioError,
    setAudioError,
    previewingVoice,
    handleGenerateAudio,
    playVoicePreview,
    stopVoicePreview,
  }
}
