'use client'

import { useState, useEffect, useCallback } from 'react'
import { CategoryTile } from './CategoryTile'
import { usePodcastPolling } from './usePodcastPolling'
import { AudioPlayer } from '@/components/content-display/AudioPlayer'
import { PodcastScriptDisplay } from '@/components/content-display/PodcastScriptDisplay'
import { PODCAST_CATEGORIES } from '@/types/podcast'
import type { PodcastEpisode } from '@/types/podcast'
import { Loader2, ChevronDown, ChevronUp, Trash2, AlertCircle } from 'lucide-react'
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
  const [articleCounts, setArticleCounts] = useState<Record<string, number>>({})
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>([])
  const [generatingCategory, setGeneratingCategory] = useState<string | null>(null)
  const [pollingEpisodeId, setPollingEpisodeId] = useState<string | null>(null)
  const [expandedEpisode, setExpandedEpisode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadingCounts, setLoadingCounts] = useState(true)

  const { episode: polledEpisode, error: pollError } = usePodcastPolling(pollingEpisodeId)

  // Fetch article counts per category on mount
  useEffect(() => {
    async function fetchCounts() {
      try {
        const counts: Record<string, number> = {}
        // Fetch counts for each category via a simple approach
        const res = await fetch('/api/podcasts/article-counts')
        if (res.ok) {
          const data = await res.json()
          Object.assign(counts, data)
        }
        setArticleCounts(counts)
      } catch {
        // Fallback: all zeros
      } finally {
        setLoadingCounts(false)
      }
    }
    fetchCounts()
  }, [])

  // Fetch episode history on mount
  useEffect(() => {
    async function fetchEpisodes() {
      try {
        const res = await fetch('/api/podcasts')
        if (res.ok) {
          const data = await res.json()
          setEpisodes(data)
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
      setGeneratingCategory(null)
      setPollingEpisodeId(null)

      if (polledEpisode.status === 'completed') {
        // Add to episodes list (or replace if exists)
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
  const handleGenerate = useCallback(async (category: string) => {
    setError(null)
    setGeneratingCategory(category)

    try {
      const res = await fetch('/api/podcasts/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          lensVersionId: selectedLens || undefined,
        }),
      })

      const data = await res.json()

      if (!res.ok) {
        // If already generating, poll that episode
        if (res.status === 409 && data.episodeId) {
          setPollingEpisodeId(data.episodeId)
          return
        }
        throw new Error(data.error || 'Failed to start generation')
      }

      setPollingEpisodeId(data.episodeId)
    } catch (err) {
      setGeneratingCategory(null)
      setError(err instanceof Error ? err.message : 'Failed to start generation')
    }
  }, [selectedLens])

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

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      {/* Header section */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">
            News Roundup Podcasts
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Generate a two-person podcast covering top stories from a news category
          </p>
        </div>

        {/* Lens selector */}
        {lensOptions.length > 0 && (
          <select
            value={selectedLens}
            onChange={(e) => setSelectedLens(e.target.value)}
            className="text-sm border rounded-lg px-3 py-2 bg-background text-foreground"
          >
            <option value="">No lens (neutral tone)</option>
            {lensOptions.map((lens) => (
              <option key={lens.versionId} value={lens.versionId}>
                {lens.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Error banner */}
      {(error || pollError) && (
        <div className="bg-destructive/5 border border-destructive/20 text-destructive rounded-lg px-4 py-3 flex items-center gap-2 text-sm">
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          {error || pollError}
        </div>
      )}

      {/* Category grid */}
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">
          Select a Category
        </h2>
        {loadingCounts ? (
          <div className="flex items-center gap-2 text-muted-foreground py-8 justify-center">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span className="text-sm">Loading categories...</span>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {PODCAST_CATEGORIES.map((category) => (
              <CategoryTile
                key={category}
                category={category}
                articleCount={articleCounts[category] || 0}
                isGenerating={generatingCategory === category}
                generatingStage={
                  generatingCategory === category && polledEpisode
                    ? STAGE_LABELS[polledEpisode.status] || 'Processing...'
                    : generatingCategory === category
                    ? 'Starting...'
                    : undefined
                }
                onGenerate={() => handleGenerate(category)}
                disabled={generatingCategory !== null}
              />
            ))}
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
            <span className="text-xs font-semibold px-2 py-0.5 bg-primary/10 text-primary rounded-full">
              {episode.category}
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
