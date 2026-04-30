'use client'

import { useState, useEffect, useCallback, useRef, memo } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Plus, Mic, Volume2, Square } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { VideoVoice } from '@/types/database'
import { AddVoiceDialog } from './AddVoiceDialog'

type VoiceListItem = Pick<VideoVoice, 'id' | 'name' | 'slug' | 'elevenlabs_model' | 'is_default' | 'created_by'> & {
  sample_url: string | null
}

interface VoiceRowProps {
  voice: VoiceListItem
  isSelected: boolean
  isPlaying: boolean
  onSelect: () => void
  onPlayToggle: (slug: string, sampleUrl: string) => void
}

const VoiceRow = memo(function VoiceRow({ voice, isSelected, isPlaying, onSelect, onPlayToggle }: VoiceRowProps) {
  const modelLabel = voice.elevenlabs_model === 'eleven_multilingual_v2' ? 'v2' : 'flash'

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect() } }}
      className={cn(
        'flex items-center gap-3 w-full px-3 py-2.5 rounded-lg border transition-all text-left cursor-pointer',
        'hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        isSelected ? 'ring-2 ring-primary border-primary bg-primary/5' : 'border-border bg-background'
      )}
      aria-pressed={isSelected}
    >
      <div className="flex items-center justify-center w-8 h-8 rounded-full bg-muted">
        <Mic className="w-4 h-4 text-muted-foreground" />
      </div>
      <span className="text-sm font-sans font-medium text-foreground flex-1">{voice.name}</span>
      {voice.sample_url && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onPlayToggle(voice.slug, voice.sample_url!)
          }}
          className={cn(
            'flex items-center justify-center w-7 h-7 rounded-full transition-colors',
            isPlaying
              ? 'bg-primary/10 text-primary hover:bg-primary/20'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted'
          )}
          aria-label={isPlaying ? 'Stop preview' : 'Play preview'}
          title={isPlaying ? 'Stop preview' : 'Play voice preview'}
        >
          {isPlaying ? <Square className="w-3.5 h-3.5 fill-current" /> : <Volume2 className="w-3.5 h-3.5" />}
        </button>
      )}
      <Badge variant="outline" className="text-[10px] font-mono">{modelLabel}</Badge>
      {voice.is_default && (
        <Badge variant="secondary" className="text-[10px]">Default</Badge>
      )}
    </div>
  )
})

interface VoiceSelectorProps {
  selected: string
  onSelect: (slug: string) => void
}

export function VoiceSelector({ selected, onSelect }: VoiceSelectorProps) {
  const [voices, setVoices] = useState<VoiceListItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [playingSlug, setPlayingSlug] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  const loadVoices = useCallback(async (signal?: AbortSignal) => {
    setIsLoading(true)
    const supabase = createClient()
    const { data, error } = await supabase
      .from('video_voices')
      .select('id, name, slug, elevenlabs_model, is_default, created_by, sample_url')
      .eq('status', 'active')
      .order('is_default', { ascending: false })
      .order('name')
      .limit(50)
    if (signal?.aborted) return
    if (error) {
      console.warn('[VoiceSelector] Fetch error:', error.message)
      setIsLoading(false)
      return
    }
    setVoices((data || []) as VoiceListItem[])
    setIsLoading(false)
  }, [])

  useEffect(() => {
    const ac = new AbortController()
    loadVoices(ac.signal)
    return () => ac.abort()
  }, [loadVoices])

  // Stop playback + release audio handlers on unmount
  useEffect(() => {
    return () => {
      const audio = audioRef.current
      if (!audio) return
      audio.pause()
      audio.onended = null
      audio.onerror = null
      audio.src = ''
    }
  }, [])

  function handlePlayToggle(slug: string, sampleUrl: string) {
    // Tear down whatever's currently playing so leftover onended/onerror
    // handlers can't fire on a stale Audio and reset the wrong slug.
    const previous = audioRef.current
    if (previous) {
      previous.pause()
      previous.onended = null
      previous.onerror = null
      previous.src = ''
    }

    if (playingSlug === slug) {
      setPlayingSlug(null)
      return
    }

    const audio = new Audio(sampleUrl)
    audioRef.current = audio
    audio.onended = () => {
      if (audioRef.current === audio) setPlayingSlug(null)
    }
    audio.onerror = () => {
      if (audioRef.current === audio) setPlayingSlug(null)
    }
    audio.play().catch(() => {
      // Autoplay policy blocked us, or the element was torn down before
      // the promise resolved. Either way, reset UI so the button isn't stuck.
      if (audioRef.current === audio) setPlayingSlug(null)
    })
    setPlayingSlug(slug)
  }

  function handleVoiceCreated(voice: { slug: string; name: string }) {
    // Refresh from server so the canonical row replaces any stale entry,
    // then auto-select the newly created voice.
    onSelect(voice.slug)
    loadVoices()
  }

  return (
    <div>
      <label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground mb-3 block">
        Voice
      </label>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2.5 rounded-lg border border-border">
              <Skeleton className="h-8 w-8 rounded-full" />
              <Skeleton className="h-4 w-24" />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {voices.map((v) => (
            <VoiceRow
              key={v.id}
              voice={v}
              isSelected={selected === v.slug}
              isPlaying={playingSlug === v.slug}
              onSelect={() => onSelect(v.slug)}
              onPlayToggle={handlePlayToggle}
            />
          ))}
          <button
            type="button"
            onClick={() => setAddDialogOpen(true)}
            className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg border-2 border-dashed border-border hover:border-primary/50 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="flex items-center justify-center w-8 h-8 rounded-full border-2 border-dashed border-border">
              <Plus className="w-4 h-4 text-muted-foreground" />
            </div>
            <span className="text-sm font-sans text-muted-foreground">Add New Voice</span>
          </button>
        </div>
      )}

      <AddVoiceDialog
        open={addDialogOpen}
        onOpenChange={setAddDialogOpen}
        onSuccess={handleVoiceCreated}
      />
    </div>
  )
}
