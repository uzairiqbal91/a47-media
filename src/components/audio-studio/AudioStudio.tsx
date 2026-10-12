'use client'

import { useMemo, type ComponentProps, type ComponentType } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { savedRecreationUrl } from '@/lib/dashboard/saved-recreation'
import type { SavedRecreation, SoundSceneRecreation, MusicRecreation } from '@/lib/dashboard/saved-recreation'
import { VoiceStudio, type VoiceStudioGallery } from '@/components/ai-voice/VoiceStudio'
import type { AudioSceneFeature } from '@/lib/ai/audio-scene-feature'
import { parseAudioStudioMode, type AudioStudioMode, type PublicAudioScene } from '@/lib/ai/audio-scene-model'
import { AudioModeSwitcher } from './AudioModeSwitcher'
import { AudioModeSegmented } from './AudioModeSegmented'
import { SoundSceneStudio } from './SoundSceneStudio'
import { MusicStudio } from './MusicStudio'
import type { PublicMusicGeneration } from '@/lib/ai/music-model'

export interface SoundSceneStudioSlotProps {
  initialRecreation?: SoundSceneRecreation
  onRecreate?: (id: string) => void
  active: boolean
  mode: AudioStudioMode
  onModeChange(mode: AudioStudioMode): void
  feature: AudioSceneFeature
  initialGenerations: PublicAudioScene[]
  /** Unawaited sound-scene history. Only the library list calls `use()`. */
  galleryPromise?: Promise<PublicAudioScene[]>
  availableModes?: readonly AudioStudioMode[]
  /** Creator New Direction (flag on): the A47 studio layout. */
  newDirection?: boolean
}

export interface MusicStudioSlotProps {
  initialRecreation?: MusicRecreation
  onRecreate?: (id: string) => void
  active: boolean
  mode: AudioStudioMode
  onModeChange(mode: AudioStudioMode): void
  availableModes: readonly AudioStudioMode[]
  initialGenerations: PublicMusicGeneration[]
  /** Unawaited music history. Only the library list calls `use()`. */
  galleryPromise?: Promise<PublicMusicGeneration[]>
  newDirection?: boolean
}

export interface AudioStudioGallery {
  voiceover: VoiceStudioGallery
  soundScene: { initialGenerations: PublicAudioScene[] }
  music: { initialGenerations: PublicMusicGeneration[] }
}

export interface AudioStudioProps {
  initialRecreation?: SavedRecreation
  feature: AudioSceneFeature
  voiceover: Omit<ComponentProps<typeof VoiceStudio>, 'active' | 'modeSwitcher'>
  soundScene: Pick<SoundSceneStudioSlotProps, 'initialGenerations'>
  SoundSceneComponent?: ComponentType<SoundSceneStudioSlotProps>
  music?: { enabled: boolean; initialGenerations: PublicMusicGeneration[] }
  MusicComponent?: ComponentType<MusicStudioSlotProps>
  /** Unawaited studio history. Each mode suspends only its gallery. */
  galleryPromise?: Promise<AudioStudioGallery>
  /** Creator New Direction (flag on, read by the page): the A47 studio layout in every mode. */
  newDirection?: boolean
}

/**
 * A promise passed from the server page is a flight thenable: `.then()` notifies
 * listeners but returns undefined. Adopt it before slicing so each studio gets a
 * real promise and `use()` can show the gallery skeleton.
 */
function sliceGallery<T>(
  promise: Promise<AudioStudioGallery> | undefined,
  select: (gallery: AudioStudioGallery) => T,
): Promise<T> | undefined {
  if (!promise) return undefined
  return Promise.resolve(promise).then(select)
}

export function AudioStudio({ feature, voiceover, soundScene, SoundSceneComponent = SoundSceneStudio,
  music, MusicComponent = MusicStudio, galleryPromise, initialRecreation, newDirection = false }: AudioStudioProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const musicEnabled = music?.enabled ?? false
  const voiceGalleryPromise = useMemo(
    () => sliceGallery(galleryPromise, (gallery) => gallery.voiceover),
    [galleryPromise],
  )
  const sceneGalleryPromise = useMemo(
    () => sliceGallery(galleryPromise, (gallery) => gallery.soundScene.initialGenerations),
    [galleryPromise],
  )
  const musicGalleryPromise = useMemo(
    () => sliceGallery(galleryPromise, (gallery) => gallery.music.initialGenerations),
    [galleryPromise],
  )
  const mode = parseAudioStudioMode(searchParams.get('mode'), feature.soundScene, musicEnabled)
  const availableModes: AudioStudioMode[] = [
    ...(feature.soundScene ? ['sound-scene' as const] : []), 'voiceover',
    ...(musicEnabled ? ['music' as const] : []),
  ]
  const recreate = (kind: SavedRecreation['kind'], id: string) => {
    if (initialRecreation?.kind === kind && initialRecreation.id === id) router.refresh()
    else router.push(savedRecreationUrl(kind, id))
  }
  const selectMode = (next: AudioStudioMode) => {
    router.replace(`/dashboard/ai-audio?mode=${next}`, { scroll: false })
  }
  return (
    <>
      {feature.soundScene && (
        <section hidden={mode !== 'sound-scene'} aria-hidden={mode !== 'sound-scene'}
          className={mode === 'sound-scene' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <SoundSceneComponent onRecreate={id => recreate('sound-scene', id)} initialRecreation={initialRecreation?.kind === 'sound-scene' ? initialRecreation : undefined} {...soundScene} feature={feature} active={mode === 'sound-scene'} mode={mode} onModeChange={selectMode} availableModes={availableModes} {...(sceneGalleryPromise ? { galleryPromise: sceneGalleryPromise } : {})} {...(newDirection ? { newDirection } : {})} />
        </section>
      )}
      <section hidden={mode !== 'voiceover'} aria-hidden={mode !== 'voiceover'}
        className={mode === 'voiceover' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        <VoiceStudio onRecreate={id => recreate('voiceover', id)} initialRecreation={initialRecreation?.kind === 'voiceover' ? initialRecreation : undefined} {...voiceover} active={mode === 'voiceover'} {...(voiceGalleryPromise ? { galleryPromise: voiceGalleryPromise } : {})} {...(newDirection ? { newDirection } : {})}
          modeSwitcher={availableModes.length > 1
            ? newDirection
              ? <AudioModeSegmented mode={mode} onChange={selectMode} availableModes={availableModes} />
              : <AudioModeSwitcher mode={mode} onChange={selectMode} availableModes={availableModes} />
            : undefined} />
      </section>
      {musicEnabled && <section hidden={mode !== 'music'} aria-hidden={mode !== 'music'}
        className={mode === 'music' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        <MusicComponent onRecreate={id => recreate('music', id)} initialRecreation={initialRecreation?.kind === 'music' ? initialRecreation : undefined} active={mode === 'music'} mode={mode} onModeChange={selectMode}
          availableModes={availableModes} initialGenerations={music?.initialGenerations ?? []} {...(musicGalleryPromise ? { galleryPromise: musicGalleryPromise } : {})} {...(newDirection ? { newDirection } : {})} />
      </section>}
    </>
  )
}
