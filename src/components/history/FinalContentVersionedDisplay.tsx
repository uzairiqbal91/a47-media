'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { FinalContentDisplay } from '@/components/history/FinalContentDisplay'
import { CopyButton } from '@/components/ui/CopyButton'
import { PublishModal } from '@/components/library/PublishModal'
import { createClient } from '@/lib/supabase/client'
import type { ContentOutput } from '@/types/database'
import { Send } from 'lucide-react'
import { downloadFile } from '@/components/ai-videos/utils'
import { useSignedLinkRefresh } from '@/hooks/use-signed-link-refresh'
import { keepSignedLinks } from '@/lib/storage/keep-signed-links'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'
import { PlainButton } from '@/components/ui/plain-button'

interface FinalContentVersionedDisplayProps {
  versions: ContentOutput[]
  formatSpecName: string
  formatCategory?: string
  runId: string
  articleTitle?: string | null
  articleSummary?: string | null
  articleCategory?: string | null
  clonedVoiceNameMap?: Record<string, string>
}

function getContentText(version: ContentOutput | null): string {
  if (!version) return 'No content available'
  if (typeof version.content === 'string') return version.content
  if (version.content?.body) return version.content.body
  if (version.content?.text) return version.content.text
  if (version.video_url) return `Video version ${version.version_number}`
  return JSON.stringify(version.content, null, 2)
}

function hasDisplayableContent(version: ContentOutput | null): boolean {
  if (!version) return false
  const isCarouselFormat = !!(version.carousel_structure || version.carousel_copy)
  if (isCarouselFormat) return true // Show carousel structure/copy even without rendered images
  return !isCarouselFormat && !!version.content && version.video_status !== 'completed'
}

function getVoiceLabel(voiceId: string | undefined, clonedVoiceNameMap: Record<string, string>): string | null {
  if (!voiceId) return null
  if (!voiceId.startsWith('clone:')) return voiceId
  const rawId = voiceId.replace('clone:', '')
  const mappedName = clonedVoiceNameMap[rawId]
  if (mappedName) return `Cloned (${mappedName})`
  if (rawId.length <= 24) return `Cloned (${rawId})`
  return `Cloned (${rawId.slice(0, 12)}...${rawId.slice(-8)})`
}

function getVoiceSummary(version: ContentOutput, clonedVoiceNameMap: Record<string, string>): string | null {
  if (!version.audio_file?.voice_id) return null
  const host = getVoiceLabel(version.audio_file.voice_id, clonedVoiceNameMap)
  const guest = getVoiceLabel(version.audio_file.guest_voice_id, clonedVoiceNameMap)
  return guest ? `Host: ${host} | Guest: ${guest}` : `Host: ${host}`
}

export function FinalContentVersionedDisplay({
  versions,
  formatSpecName,
  formatCategory,
  runId,
  articleTitle,
  articleSummary,
  articleCategory,
  clonedVoiceNameMap = {},
}: FinalContentVersionedDisplayProps) {
  const router = useRouter()
  // ENG-588 step 2 — the page hands over 1-hour signed picture links. Keep the first link seen for
  // each picture (no flicker on a refresh), and fetch the page again before they expire.
  const keptVersions = useMemo(() => keepSignedLinks(versions), [versions])
  useSignedLinkRefresh(keptVersions, () => router.refresh())
  const [allVersions, setAllVersions] = useState<ContentOutput[]>(keptVersions)
  const [isUpdatingCurrent, setIsUpdatingCurrent] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [publishOpen, setPublishOpen] = useState(false)

  useEffect(() => {
    setAllVersions(keptVersions)
  }, [keptVersions])
  const sortedVersions = useMemo(
    () => [...allVersions].sort((a, b) => b.version_number - a.version_number),
    [allVersions]
  )

  const initialVersion = sortedVersions.find(v => v.is_current) || sortedVersions[0] || null
  const [selectedVersionNumber, setSelectedVersionNumber] = useState(initialVersion?.version_number || 0)

  const selectedVersion = sortedVersions.find(v => v.version_number === selectedVersionNumber) || initialVersion

  if (!selectedVersion) {
    return (
      <div className="bg-muted/50 rounded-xl border p-6">
        <p className="text-muted-foreground">No generated content found for this run.</p>
      </div>
    )
  }

  const handleMakeCurrent = async () => {
    setActionError(null)
    setIsUpdatingCurrent(true)
    try {
      const supabase = createClient()
      await supabase
        .from('content_outputs')
        .update({ is_current: false })
        .eq('run_id', runId)

      const { error } = await supabase
        .from('content_outputs')
        .update({ is_current: true })
        .eq('run_id', runId)
        .eq('version_number', selectedVersion.version_number)

      if (error) throw error

      setAllVersions(prev => prev.map(version => ({
        ...version,
        is_current: version.version_number === selectedVersion.version_number,
      })))
      router.refresh()
    } catch (error) {
      console.error('Failed to update current version:', error)
      setActionError('Failed to set this version as current. Please try again.')
    } finally {
      setIsUpdatingCurrent(false)
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-4">
      <aside className="rounded-xl border bg-muted/40 p-3">
        <div className="mb-2 px-1">
          <p className="text-sm font-semibold text-foreground">Version History</p>
          <p className="text-xs text-muted-foreground">{sortedVersions.length} total versions</p>
        </div>
        <div className="space-y-2 max-h-[420px] overflow-auto pr-1">
          {sortedVersions.map(version => {
            const isSelected = version.version_number === selectedVersion.version_number
            return (
              <PlainButton
                key={version.id}
                type="button"
                onClick={() => setSelectedVersionNumber(version.version_number)}
                className={`w-full min-h-[78px] rounded-lg border px-3 py-2 text-left transition-colors ${
                  isSelected
                    ? 'bg-primary/10 border-primary'
                    : 'bg-card border hover:border-primary/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <p className={`text-sm font-semibold ${isSelected ? 'text-primary' : 'text-foreground'}`}>
                    V{version.version_number}
                  </p>
                  {version.is_current && (
                    <span className="rounded-full bg-primary px-2 py-0.5 type-micro text-white">
                      Current
                    </span>
                  )}
                </div>
                <p className="type-micro text-muted-foreground mb-1">
                  {new Date(version.created_at).toLocaleString('en-US')}
                </p>
                <p className="type-micro text-muted-foreground line-clamp-2">
                  {getVoiceSummary(version, clonedVoiceNameMap) || 'No voice metadata'}
                </p>
              </PlainButton>
            )
          })}
        </div>
      </aside>

      <section className="space-y-4 min-w-0">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <p className="text-sm font-semibold text-foreground">
              Version {selectedVersion.version_number} of {sortedVersions.length}
            </p>
            <p className="text-xs text-muted-foreground">
              {new Date(selectedVersion.created_at).toLocaleString('en-US')}
            </p>
            {selectedVersion.audio_file?.voice_id && (
              <p className="text-xs text-muted-foreground truncate">
                Generated with {getVoiceSummary(selectedVersion, clonedVoiceNameMap)}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <PlainButton
              type="button"
              onClick={() => setPublishOpen(true)}
              disabled={!formatCategory}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs border bg-card text-foreground border hover:border-primary hover:text-primary disabled:opacity-50 disabled:cursor-not-allowed"
              title={!formatCategory ? 'Missing format metadata' : 'Publish'}
            >
              <Send className="w-3.5 h-3.5" />
              Publish
            </PlainButton>
            {!selectedVersion.is_current && (
              <PlainButton
                type="button"
                onClick={handleMakeCurrent}
                disabled={isUpdatingCurrent}
                className="px-3 py-1.5 rounded-lg text-xs border bg-primary text-white border-primary hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isUpdatingCurrent ? 'Updating...' : 'Make Current'}
              </PlainButton>
            )}
            {/* ENG-588 — a copy carries the stored picture links, never a signed one. */}
            <CopyButton text={durableDisplayLinks(getContentText(selectedVersion))} />
          </div>
        </div>
        {actionError && (
          <p className="text-xs text-destructive">{actionError}</p>
        )}

        {!!formatCategory && (
          <PublishModal
            open={publishOpen}
            onOpenChange={setPublishOpen}
            runId={runId}
            format={formatCategory}
            specName={formatSpecName}
            articleTitle={articleTitle ?? null}
            articleSummary={articleSummary ?? null}
            articleCategory={articleCategory ?? null}
            contentOutputId={selectedVersion.id}
          />
        )}

        {selectedVersion.video_url && selectedVersion.video_status === 'completed' && (
          <div className="rounded-lg border bg-card p-6">
            <div className="flex items-center gap-3 mb-4">
              <svg className="w-6 h-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
              <h2 className="text-lg font-bold text-foreground">Generated Video</h2>
            </div>
            <div className="flex justify-center mb-4">
              <video
                src={selectedVersion.video_url}
                controls
                className="w-full max-w-sm rounded-xl border shadow-sm"
                style={{ aspectRatio: '9/16' }}
              />
            </div>
            <div className="flex justify-center gap-3">
              <PlainButton
                type="button"
                onClick={() => {
                  if (selectedVersion.video_url) {
                    void downloadFile(
                      selectedVersion.video_url,
                      `video-${runId}-v${selectedVersion.version_number}.mp4`
                    )
                  }
                }}
                className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-white rounded-lg text-sm font-semibold hover:bg-primary/90 transition-colors"
              >
                Download
              </PlainButton>
              <a
                href={selectedVersion.video_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2 border rounded-lg text-sm font-semibold text-foreground hover:border-primary hover:text-primary transition-colors"
              >
                Open in New Tab
              </a>
            </div>
          </div>
        )}

        {hasDisplayableContent(selectedVersion) && (
          <FinalContentDisplay
            contentData={selectedVersion.content}
            carouselStructure={selectedVersion.carousel_structure || null}
            carouselCopy={selectedVersion.carousel_copy || null}
            generatedImageUrls={selectedVersion.generated_image_urls || null}
            formatSpecName={formatSpecName}
            audioFile={selectedVersion.audio_file || null}
            runId={runId}
          />
        )}

        {!hasDisplayableContent(selectedVersion) && !(selectedVersion.video_url && selectedVersion.video_status === 'completed') && (
          <div className="bg-muted/50 rounded-xl border p-6">
            <p className="text-muted-foreground">No renderable output found for this version.</p>
          </div>
        )}
      </section>
    </div>
  )
}
