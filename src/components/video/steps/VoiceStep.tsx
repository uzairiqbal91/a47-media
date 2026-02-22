'use client'

import { useState, useRef, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Loader2, Check, Play, Pause, AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { VideoWizardData, HeyGenVoice } from '@/types/video'

interface VoiceStepProps {
  wizardData: VideoWizardData
  updateWizardData: (updates: Partial<VideoWizardData>) => void
  voices: HeyGenVoice[]
  loading: boolean
  error: string | null
  onGenderChange: (gender: 'male' | 'female') => void
}

export function VoiceStep({
  wizardData,
  updateWizardData,
  voices,
  loading,
  error,
  onGenderChange,
}: VoiceStepProps) {
  const [playingId, setPlayingId] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  const playPreview = useCallback((audioUrl: string, voiceId: string) => {
    if (!audioUrl) return

    // Stop current audio
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current = null
    }

    if (playingId === voiceId) {
      setPlayingId(null)
      return
    }

    const audio = new Audio(audioUrl)
    audioRef.current = audio
    setPlayingId(voiceId)

    audio.onended = () => {
      setPlayingId(null)
      audioRef.current = null
    }
    audio.onerror = () => {
      setPlayingId(null)
      audioRef.current = null
    }

    audio.play()
  }, [playingId])

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">Loading voices...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
        <AlertCircle className="w-8 h-8 text-destructive" />
        <p className="text-sm text-destructive">{error}</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg text-foreground mb-1">
          Select Voice
        </h3>
        <p className="text-sm text-muted-foreground">
          Choose a voice for your avatar's narration
        </p>
      </div>

      {/* Gender Toggle */}
      <div className="flex items-center gap-2">
        {(['male', 'female'] as const).map((gender) => (
          <Button
            key={gender}
            variant={wizardData.gender === gender ? 'default' : 'outline'}
            size="sm"
            onClick={() => onGenderChange(gender)}
            className={cn(
              wizardData.gender === gender && 'bg-primary hover:bg-primary/85'
            )}
          >
            {gender === 'male' ? 'Male' : 'Female'}
          </Button>
        ))}
      </div>

      {/* Emotion */}
      <div className="space-y-2">
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Emotion</span>
        <div className="flex flex-wrap gap-2">
          {['Excited', 'Friendly', 'Serious', 'Soothing', 'Broadcaster'].map((emotion) => (
            <button
              key={emotion}
              onClick={() => updateWizardData({ emotion })}
              className={cn(
                'px-3 py-1.5 rounded-full text-xs font-medium border transition-colors',
                wizardData.emotion === emotion
                  ? 'bg-primary/10 text-primary border-primary/30'
                  : 'bg-muted border-border hover:bg-muted/80'
              )}
            >
              {emotion}
            </button>
          ))}
        </div>
      </div>

      {/* Voice List */}
      <div className="space-y-2 max-h-[300px] overflow-y-auto">
        {voices.map((voice) => {
          const selected = wizardData.voiceId === voice.voice_id
          const isPlaying = playingId === voice.voice_id
          return (
            <div
              key={voice.voice_id}
              className={cn(
                'flex items-center justify-between p-3 rounded-lg border-2 transition-all cursor-pointer',
                selected
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              )}
              onClick={() => updateWizardData({ voiceId: voice.voice_id })}
            >
              <div className="flex items-center gap-3">
                {selected && <Check className="w-4 h-4 text-primary flex-shrink-0" />}
                <div>
                  <p className="text-sm font-medium text-foreground">{voice.name}</p>
                  <p className="text-xs text-muted-foreground capitalize">{voice.gender}</p>
                </div>
              </div>
              {voice.preview_audio && (
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    playPreview(voice.preview_audio, voice.voice_id)
                  }}
                  className="p-2 rounded-full hover:bg-muted transition-colors"
                >
                  {isPlaying ? (
                    <Pause className="w-4 h-4 text-primary" />
                  ) : (
                    <Play className="w-4 h-4 text-muted-foreground" />
                  )}
                </button>
              )}
            </div>
          )
        })}
      </div>

      {voices.length === 0 && !loading && (
        <p className="text-sm text-muted-foreground text-center py-8">
          No voices available for this language and gender
        </p>
      )}
    </div>
  )
}
