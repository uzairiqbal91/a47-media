'use client'

import type { ComponentProps, ComponentType } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { VoiceStudio } from '@/components/ai-voice/VoiceStudio'
import type { AudioSceneFeature } from '@/lib/ai/audio-scene-feature'
import { parseAudioStudioMode, type AudioStudioMode, type PublicAudioScene } from '@/lib/ai/audio-scene-model'
import { AudioModeSwitcher } from './AudioModeSwitcher'
import { AudioModeSegmented } from './AudioModeSegmented'
import { SoundSceneStudio } from './SoundSceneStudio'
import { MusicStudio } from './MusicStudio'
import type { PublicMusicGeneration } from '@/lib/ai/music-model'

export interface SoundSceneStudioSlotProps {
  active: boolean
  mode: AudioStudioMode
  onModeChange(mode: AudioStudioMode): void
  feature: AudioSceneFeature
  initialGenerations: PublicAudioScene[]
  availableModes?: readonly AudioStudioMode[]
  /** Creator New Direction (flag on): the A47 studio layout. */
  newDirection?: boolean
}

export interface MusicStudioSlotProps {
  active: boolean
  mode: AudioStudioMode
  onModeChange(mode: AudioStudioMode): void
  availableModes: readonly AudioStudioMode[]
  initialGenerations: PublicMusicGeneration[]
  newDirection?: boolean
}

export interface AudioStudioProps {
  feature: AudioSceneFeature
  voiceover: Omit<ComponentProps<typeof VoiceStudio>, 'active' | 'modeSwitcher'>
  soundScene: Pick<SoundSceneStudioSlotProps, 'initialGenerations'>
  SoundSceneComponent?: ComponentType<SoundSceneStudioSlotProps>
  music?: { enabled: boolean; initialGenerations: PublicMusicGeneration[] }
  MusicComponent?: ComponentType<MusicStudioSlotProps>
  /** Creator New Direction (flag on, read by the page): the A47 studio layout in every mode. */
  newDirection?: boolean
}

export function AudioStudio({ feature, voiceover, soundScene, SoundSceneComponent = SoundSceneStudio,
  music, MusicComponent = MusicStudio, newDirection = false }: AudioStudioProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const musicEnabled = music?.enabled ?? false
  const mode = parseAudioStudioMode(searchParams.get('mode'), feature.soundScene, musicEnabled)
  const availableModes: AudioStudioMode[] = [
    ...(feature.soundScene ? ['sound-scene' as const] : []), 'voiceover',
    ...(musicEnabled ? ['music' as const] : []),
  ]
  const selectMode = (next: AudioStudioMode) => {
    router.replace(`/dashboard/ai-audio?mode=${next}`, { scroll: false })
  }
  return (
    <>
      {feature.soundScene && (
        <section hidden={mode !== 'sound-scene'} aria-hidden={mode !== 'sound-scene'}
          className={mode === 'sound-scene' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <SoundSceneComponent {...soundScene} feature={feature} active={mode === 'sound-scene'} mode={mode} onModeChange={selectMode} availableModes={availableModes} {...(newDirection ? { newDirection } : {})} />
        </section>
      )}
      <section hidden={mode !== 'voiceover'} aria-hidden={mode !== 'voiceover'}
        className={mode === 'voiceover' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        <VoiceStudio {...voiceover} active={mode === 'voiceover'} {...(newDirection ? { newDirection } : {})}
          modeSwitcher={availableModes.length > 1
            ? newDirection
              ? <AudioModeSegmented mode={mode} onChange={selectMode} availableModes={availableModes} />
              : <AudioModeSwitcher mode={mode} onChange={selectMode} availableModes={availableModes} />
            : undefined} />
      </section>
      {musicEnabled && <section hidden={mode !== 'music'} aria-hidden={mode !== 'music'}
        className={mode === 'music' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        <MusicComponent active={mode === 'music'} mode={mode} onModeChange={selectMode}
          availableModes={availableModes} initialGenerations={music?.initialGenerations ?? []} {...(newDirection ? { newDirection } : {})} />
      </section>}
    </>
  )
}
