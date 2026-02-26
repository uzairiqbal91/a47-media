'use client'

import { useState, useEffect, useCallback } from 'react'
import { usePodcastPolling } from './usePodcastPolling'
import { AudioPlayer } from '@/components/content-display/AudioPlayer'
import { PodcastScriptDisplay } from '@/components/content-display/PodcastScriptDisplay'
import type { PodcastEpisode } from '@/types/podcast'
import { Loader2, ChevronDown, ChevronUp, Trash2, AlertCircle, Radio } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface LensOption {
  id: string
  name: string
  versionId: string
}

interface PodcastPageClientProps {
  lensOptions: LensOption[]
}

const STAGE_LABELS: Record<string, string> = {
  pending: 'Starting...',
  generating_script: 'Writing script...',
  synthesizing_audio: 'Synthesizing voices...',
}

export function PodcastPageClient({ lensOptions }: PodcastPageClientProps) {
  const [selectedLens, setSelectedLens] = useState<string>('')
  const [topic, setTopic] = useState('')
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>([])
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [pollingEpisodeId, setPollingEpisodeId] = useState<string | null>(null)
  const [expandedEpisode, setExpandedEpisode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { episode: polledEpisode, error: pollError } = usePodcastPolling(pollingEpisodeId)

  // Fetch episode history on mount + auto-resume polling for in-progress episodes
  useEffect(() => {
    async function fetchEpisodes() {
      try {
        const res = await fetch('/api/podcasts')
        if (res.ok) {
          const data: PodcastEpisode[] = await res.json()
          setEpisodes(data)

          // Auto-resume polling for any in-progress episode
          const inProgress = data.find(ep =>
            ep.status === 'pending' || ep.status === 'generating_script' || ep.status === 'synthesizing_audio'
          )
          if (inProgress) {
            setPollingEpisodeId(inProgress.id)
            setIsGenerating(true)
          }
        }
      } catch {
        // Non-critical
      }
    }
    fetchEpisodes()
  }, [])

  // When polled episode completes, refresh episode list and stop polling
  useEffect(() => {
    if (polledEpisode?.status === 'completed' || polledEpisode?.status === 'failed') {
      setIsGenerating(false)
      setIsSubmitting(false)
      setPollingEpisodeId(null)

      if (polledEpisode.status === 'completed') {
        setEpisodes(prev => {
          const exists = prev.find(ep => ep.id === polledEpisode.id)
          if (exists) {
            return prev.map(ep => ep.id === polledEpisode.id ? polledEpisode : ep)
          }
          return [polledEpisode, ...prev]
        })
      }

      if (polledEpisode.status === 'failed') {
        setError(polledEpisode.error_message || 'Generation failed.')
      }
    }
  }, [polledEpisode?.status, polledEpisode?.id])

  // Handle generate
  const handleGenerate = useCallback(async () => {
    const trimmedTopic = topic.trim()
    if (!trimmedTopic) return

    setError(null)
    setIsSubmitting(true)

    try {
      const res = await fetch('/api/podcasts/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: trimmedTopic,
          lensVersionId: selectedLens || undefined,
        }),
      })

      const data = await res.json()

      if (!res.ok) {
        if (res.status === 409 && data.episodeId) {
          setIsGenerating(true)
          setPollingEpisodeId(data.episodeId)
          return
        }
        throw new Error(data.error || 'Failed to start generation')
      }

      setIsGenerating(true)
      setPollingEpisodeId(data.episodeId)
      setTopic('')
    } catch (err) {
      setIsSubmitting(false)
      setIsGenerating(false)
      setError(err instanceof Error ? err.message : 'Failed to start generation')
    }
  }, [topic, selectedLens])

  // Handle delete
  const handleDelete = useCallback(async (episodeId: string) => {
    try {
      const res = await fetch(`/api/podcasts/${episodeId}`, { method: 'DELETE' })
      if (res.ok) {
        setEpisodes(prev => prev.filter(ep => ep.id !== episodeId))
      }
    } catch {
      // Non-critical
    }
  }, [])

  // Current generation stage label
  const stageLabel = isGenerating && polledEpisode
    ? STAGE_LABELS[polledEpisode.status] || 'Processing...'
    : isGenerating
    ? 'Selecting articles...'
    : null

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      {/* Header section */}
      <div>
        <h1 className="text-2xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">
          News Roundup Podcasts
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Type any topic and generate a two-person podcast covering relevant stories
        </p>
      </div>

      {/* Error banner */}
      {(error || pollError) && (
        <div className="bg-destructive/5 border border-destructive/20 text-destructive rounded-lg px-4 py-3 flex items-center gap-2 text-sm">
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          {error || pollError}
        </div>
      )}

      {/* Topic input + generate */}
      <div className="bg-card border rounded-lg p-6 space-y-4">
        <div className="flex gap-3">
          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isSubmitting && !isGenerating && topic.trim()) {
                handleGenerate()
              }
            }}
            placeholder="What topic do you want a podcast about?"
            maxLength={500}
            disabled={isSubmitting || isGenerating}
            className="flex-1 text-sm border rounded-lg px-4 py-3 bg-background text-foreground placeholder:text-muted-foreground disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-smooth"
          />
          <Button
            onClick={handleGenerate}
            disabled={!topic.trim() || isSubmitting || isGenerating}
            className="px-6"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Selecting...
              </>
            ) : isGenerating ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Generating...
              </>
            ) : (
              <>
                <Radio className="h-4 w-4 mr-2" />
                Generate
              </>
            )}
          </Button>
        </div>

        {/* Lens selector */}
        {lensOptions.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Voice:</span>
            <select
              value={selectedLens}
              onChange={(e) => setSelectedLens(e.target.value)}
              disabled={isSubmitting || isGenerating}
              className="text-xs border rounded-md px-2 py-1 bg-background text-foreground disabled:opacity-50"
            >
              <option value="">Neutral tone</option>
              {lensOptions.map((lens) => (
                <option key={lens.versionId} value={lens.versionId}>
                  {lens.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Generation progress */}
        {stageLabel && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span>{stageLabel}</span>
          </div>
        )}
      </div>

      {/* Episode history */}
      {episodes.length > 0 && (
        <div>
          <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">
            Episode History
          </h2>
          <div className="space-y-4">
            {episodes.map((ep) => (
              <EpisodeCard
                key={ep.id}
                episode={ep}
                isExpanded={expandedEpisode === ep.id}
                onToggleExpand={() =>
                  setExpandedEpisode(expandedEpisode === ep.id ? null : ep.id)
                }
                onDelete={() => handleDelete(ep.id)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ============================================
// EPISODE CARD
// ============================================

function EpisodeCard({
  episode,
  isExpanded,
  onToggleExpand,
  onDelete,
}: {
  episode: PodcastEpisode
  isExpanded: boolean
  onToggleExpand: () => void
  onDelete: () => void
}) {
  const articleCount = episode.podcast_episode_articles?.length || 0
  const articleTitles = episode.podcast_episode_articles
    ?.sort((a, b) => a.display_order - b.display_order)
    .map((a) => (a.news as any)?.title || `Article ${a.news_id}`)
    || []

  // Truncate topic for display
  const topicLabel = episode.category.length > 60
    ? episode.category.slice(0, 57) + '...'
    : episode.category

  const formatDuration = (seconds: number | null) => {
    if (!seconds) return '—'
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return `${m}:${s.toString().padStart(2, '0')}`
  }

  return (
    <div className="bg-card border rounded-lg overflow-hidden">
      {/* Episode header */}
      <div
        className="px-5 py-4 flex items-center gap-4 cursor-pointer hover:bg-muted/50 transition-colors"
        onClick={onToggleExpand}
      >
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-semibold px-2 py-0.5 bg-primary/10 text-primary rounded-full max-w-[200px] truncate">
              {topicLabel}
            </span>
            <span className="text-xs text-muted-foreground">
              {new Date(episode.created_at).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </span>
            <span className="text-xs text-muted-foreground">
              {formatDuration(episode.estimated_duration_seconds)}
            </span>
            <span className="text-xs text-muted-foreground">
              {articleCount} stories
            </span>
          </div>
          <p className="text-sm text-muted-foreground truncate">
            {articleTitles.slice(0, 3).join(' / ')}
            {articleTitles.length > 3 && ` +${articleTitles.length - 3} more`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={(e) => {
              e.stopPropagation()
              onDelete()
            }}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
          {isExpanded ? (
            <ChevronUp className="h-4 w-4 text-muted-foreground" />
          ) : (
            <ChevronDown className="h-4 w-4 text-muted-foreground" />
          )}
        </div>
      </div>

      {/* Expanded content */}
      {isExpanded && (
        <div className="border-t px-5 py-4 space-y-4">
          {/* Audio player */}
          {episode.audio_url && (
            <AudioPlayer
              audioFile={{
                file_url: episode.audio_url,
                storage_path: episode.storage_path || '',
                voice_id: episode.host_voice,
                guest_voice_id: episode.guest_voice,
                provider: episode.tts_provider,
                model: 'qwen3-tts-instruct-flash',
                generated_at: episode.completed_at || episode.created_at,
                total_segments: episode.script_json?.script.segments.length || 0,
                news_id: '',
                content_version: 1,
              }}
            />
          )}

          {/* Transcript */}
          {episode.script_json && (
            <div className="mt-4">
              <PodcastScriptDisplay data={episode.script_json} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
