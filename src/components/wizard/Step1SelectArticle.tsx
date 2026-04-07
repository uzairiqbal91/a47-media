'use client'

import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Newspaper, Search, Loader2, Share2, Download, Pencil, ChevronLeft, ChevronRight } from 'lucide-react'
import { ArticleListView } from './right-panels/ArticleListView'
import { BrowseArticleDetail } from './right-panels/BrowseArticleDetail'
import { ResearchInputPanel } from './right-panels/ResearchInputPanel'
import { ResearchBriefView } from './right-panels/ResearchBriefView'
import { SocialPostInputPanel } from './right-panels/SocialPostInputPanel'
import { SocialPostResultsPanel } from './right-panels/SocialPostResultsPanel'
import { RightPanelLayout } from './right-panels/RightPanelLayout'
import { FigmaSlideDisplay } from '@/components/figma/FigmaSlideDisplay'
import { detectInputType } from '@/lib/search/detect-input-type'
import type { WizardData, WizardArticle, Step1State, Step1ActiveTile, SocialPostConfig, SocialPostVariation, BrandKnowledgeSource } from '@/types/wizard'

// ── Constants ──

const PAGE_SIZE = 9

// ── Types ──

interface ArticleDetailJson {
  publication?: string
  background_context?: string | null
  what_this_involves?: string | null
  why_this_matters?: string | null
  infobox_summary?: string[]
  verified_sources?: Array<{ name: string; url: string }>
  pull_quote?: string | null
}

interface ResearchSource {
  name: string
  url: string
  date?: string
}

interface Step1Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  userId: string
  nextStep: () => void
  onCancel: () => void
  autoOpenSearch?: boolean
  onRightPanelUpdate: (content: ReactNode, key: string) => void
  isActive?: boolean
  onSocialFlowChange?: (isSocial: boolean) => void
}

// ── Component ──

export function Step1SelectArticle({
  wizardData,
  updateWizardData,
  userId,
  nextStep,
  onCancel,
  autoOpenSearch,
  onRightPanelUpdate,
  isActive = true,
  onSocialFlowChange,
}: Step1Props) {
  const article = wizardData.article

  // ── Core state ──
  const [activeTile, setActiveTile] = useState<Step1ActiveTile | null>(null)

  // Notify parent when social flow is toggled
  useEffect(() => {
    onSocialFlowChange?.(activeTile === 'social')
  }, [activeTile, onSocialFlowChange])
  const [viewState, setViewState] = useState<Step1State>({ view: 'empty' })
  const [carouselPreviewIndex, setCarouselPreviewIndex] = useState(0)
  const isProcessing = viewState.view === 'research-processing' || viewState.view === 'social-generating'

  // ── Browse data ──
  const [browseArticles, setBrowseArticles] = useState<WizardArticle[]>([])
  const [browseLoading, setBrowseLoading] = useState(false)
  const [browseHasMore, setBrowseHasMore] = useState(true)
  const [browseOffset, setBrowseOffset] = useState(0)

  // ── Research data ──
  const [researchSources, setResearchSources] = useState<ResearchSource[]>([])
  const [researchError, setResearchError] = useState<string | null>(null)

  // ── Refs ──
  const abortRef = useRef<AbortController | null>(null)
  const requestIdRef = useRef(0)
  const isSubmittingRef = useRef(false)
  const extractionCache = useRef<Map<string, ArticleDetailJson>>(new Map())
  const hasInitialized = useRef(false)
  const prevActiveRef = useRef(isActive)

  // ── Cleanup on unmount ──
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  // ── Article fetch ──
  const fetchArticles = useCallback(async (offset: number) => {
    setBrowseLoading(true)
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('news')
        .select('news_id, title, summary, category, date, created_at, trending_velocity, image_scrape_url, "Geo region", source_type, original_url')
        .or(`source_type.eq.editorial,publisher_id.eq.${userId}`)
        .order('date', { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1)

      if (error) throw error

      const articles = (data || []) as unknown as WizardArticle[]
      setBrowseArticles(prev => {
        const combined = offset === 0 ? articles : [...prev, ...articles]
        const seen = new Set<string | number>()
        return combined.filter(a => {
          if (seen.has(a.news_id)) return false
          seen.add(a.news_id)
          return true
        })
      })
      setBrowseHasMore(articles.length === PAGE_SIZE)
      setBrowseOffset(offset + PAGE_SIZE)
    } catch (err) {
      console.error('Failed to fetch articles:', err)
    } finally {
      setBrowseLoading(false)
    }
  }, [userId])

  // Auto-fetch articles on first browse
  useEffect(() => {
    if (viewState.view === 'browse-list' && browseArticles.length === 0) {
      fetchArticles(0)
    }
  }, [viewState.view, browseArticles.length, fetchArticles])

  const handleLoadMore = useCallback(() => {
    fetchArticles(browseOffset)
  }, [browseOffset, fetchArticles])

  // ── Tile click handlers ──
  const handleBrowseClick = useCallback(() => {
    if (isProcessing) return
    setActiveTile('browse')
    setViewState({ view: 'browse-list' })
  }, [isProcessing])

  const handleResearchClick = useCallback(() => {
    if (isProcessing) return
    setActiveTile('research')
    setViewState({ view: 'research-input' })
    setResearchError(null)
  }, [isProcessing])

  const handleSocialClick = useCallback(() => {
    if (isProcessing) return
    setActiveTile('social')
    setViewState({ view: 'social-input' })
  }, [isProcessing])

  // ── Article actions ──
  const handleArticleClick = useCallback((a: WizardArticle) => {
    setViewState({ view: 'browse-detail', detailArticle: a })
  }, [])

  const handleCreateContent = useCallback((selectedArticle: WizardArticle) => {
    updateWizardData({ article: selectedArticle })
    nextStep()
  }, [updateWizardData, nextStep])

  // ── Research pipeline ──
  const handleResearchSubmit = useCallback(async (input: string) => {
    if (isSubmittingRef.current) return
    isSubmittingRef.current = true

    // Abort any previous request
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const thisRequestId = ++requestIdRef.current

    const { type, normalizedUrl } = detectInputType(input)

    setViewState({ view: 'research-processing', query: input })
    setActiveTile('research')
    setResearchSources([])
    setResearchError(null)

    try {
      if (type === 'url') {
        // URL path: single call to /api/search/process
        const res = await fetch('/api/search/process', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: normalizedUrl,
            title: input,
            keyword: input,
            source_name: '',
          }),
          signal: controller.signal,
        })
        if (!res.ok) throw new Error(`Research failed (${res.status})`)
        if (requestIdRef.current !== thisRequestId) return

        const data = await res.json()

        // Fetch the inserted article from Supabase
        const supabase = createClient()
        const { data: articleData, error: fetchErr } = await supabase
          .from('news')
          .select('news_id, title, summary, category, date, created_at, trending_velocity, image_scrape_url, "Geo region", source_type, original_url, deep_research_article, publisher_id')
          .eq('news_id', data.news_id)
          .single()
        if (fetchErr) throw new Error('Failed to load research result')
        if (requestIdRef.current !== thisRequestId) return

        const researchArticle = articleData as unknown as WizardArticle

        // Extract sources from article data
        setResearchSources([{
          name: data.title || 'Source',
          url: normalizedUrl!,
          date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
        }])

        setViewState({ view: 'research-brief', researchBrief: researchArticle })
      } else {
        // Topic path: call /api/search/topic (does Grok research + Claude synthesis + INSERT)
        const res = await fetch('/api/search/topic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ topic: input }),
          signal: controller.signal,
        })
        if (!res.ok) {
          const errData = await res.json().catch(() => ({ error: 'Research failed' }))
          throw new Error(errData.error || `Research failed (${res.status})`)
        }
        if (requestIdRef.current !== thisRequestId) return

        const data = await res.json()
        if (!data.success || !data.article) {
          throw new Error('No research data returned')
        }

        const topicArticle = data.article as WizardArticle

        // Extract sources from response
        if (data.article.sources && Array.isArray(data.article.sources)) {
          setResearchSources(
            data.article.sources.map((s: { title?: string; source_name?: string; url?: string }) => ({
              name: s.title || s.source_name || 'Source',
              url: s.url || '',
              date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
            }))
          )
        }

        setViewState({ view: 'research-brief', researchBrief: topicArticle })
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (requestIdRef.current !== thisRequestId) return
      setResearchError(err instanceof Error ? err.message : 'Research failed. Please try again.')
    } finally {
      isSubmittingRef.current = false
    }
  }, [])

  const handleCancelResearch = useCallback(() => {
    abortRef.current?.abort()
    isSubmittingRef.current = false
    setViewState({ view: 'research-input' })
    setResearchError(null)
  }, [])

  const handleRetryResearch = useCallback(() => {
    if (viewState.view === 'research-processing') {
      const query = viewState.query
      setResearchError(null)
      setViewState({ view: 'research-input' })
      // Re-submit after state update
      setTimeout(() => handleResearchSubmit(query), 0)
    }
  }, [viewState, handleResearchSubmit])

  // ── Video polling ref ──
  const videoPollRef = useRef<NodeJS.Timeout | null>(null)
  const videoPollStartRef = useRef<number>(0)
  const VIDEO_POLL_TIMEOUT_MS = 5 * 60 * 1000 // 5 minutes

  // Cleanup video polling on unmount
  useEffect(() => {
    return () => {
      if (videoPollRef.current) clearInterval(videoPollRef.current)
    }
  }, [])

  // ── Poll for video completion ──
  const startVideoPolling = useCallback((taskId: string) => {
    if (videoPollRef.current) clearInterval(videoPollRef.current)
    videoPollStartRef.current = Date.now()

    videoPollRef.current = setInterval(async () => {
      // Timeout — stop polling after 5 minutes
      if (Date.now() - videoPollStartRef.current > VIDEO_POLL_TIMEOUT_MS) {
        if (videoPollRef.current) clearInterval(videoPollRef.current)
        videoPollRef.current = null
        console.warn(`[SocialPost] Video polling timed out after 5 min for task ${taskId}`)
        setViewState(prev => {
          if (prev.view === 'social-results') {
            return { ...prev, videoTaskId: null }
          }
          return prev
        })
        return
      }

      try {
        const res = await fetch(`/api/social-post/video-status?taskId=${encodeURIComponent(taskId)}`)
        if (!res.ok) return

        const data = await res.json()
        console.log(`[SocialPost] Video poll: taskId=${taskId}, status=${data.status}`)

        if (data.status === 'succeeded' && data.videoUrl) {
          if (videoPollRef.current) clearInterval(videoPollRef.current)
          videoPollRef.current = null
          // Update state with the video URL
          setViewState(prev => {
            if (prev.view === 'social-results') {
              return { ...prev, videoUrl: data.videoUrl, videoTaskId: null }
            }
            return prev
          })
        } else if (data.status === 'failed') {
          if (videoPollRef.current) clearInterval(videoPollRef.current)
          videoPollRef.current = null
          console.error('Video generation failed:', data.errorMessage)
          setViewState(prev => {
            if (prev.view === 'social-results') {
              return { ...prev, videoTaskId: null }
            }
            return prev
          })
        }
        // pending/processing — keep polling
      } catch {
        // Network error — keep polling
      }
    }, 5000)
  }, [])

  // ── Social post generation ──
  const handleSocialSubmit = useCallback(async (config: SocialPostConfig) => {
    if (videoPollRef.current) {
      clearInterval(videoPollRef.current)
      videoPollRef.current = null
    }
    setViewState({ view: 'social-generating', config })

    try {
      const res = await fetch('/api/social-post/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: config.platform,
          postType: config.postType,
          topic: config.topic,
          contentType: config.contentType,
          creativeDirection: config.creativeDirection,
          productImageUrls: config.productImageUrls,
          uploadedVideoUrl: config.uploadedVideoUrl,
          videoScript: config.videoScript,
          modelAppearance: config.modelAppearance,
          templateId: config.templateId,
          slideCount: config.slideCount,
          carouselImageMode: config.carouselImageMode,
        }),
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({ error: 'Generation failed' }))
        throw new Error(errData.error || `Generation failed (${res.status})`)
      }

      const data = await res.json()
      if (!data.success || !data.variations) {
        throw new Error('No variations returned')
      }

      const variations: SocialPostVariation[] = data.variations
      const imageUrl: string | null = data.imageUrl || null
      const videoTaskId: string | null = data.videoTaskId || null
      const videoUrl: string | null = data.videoUrl || null
      const brandKnowledgeUsed: BrandKnowledgeSource[] = data.brandKnowledgeUsed || []
      const mediaError: string | null = data.videoError || data.imageError || null
      const carouselRunId: string | null = data.carouselRunId || null
      const carouselPreview = data.carouselPreview || null
      setCarouselPreviewIndex(0)
      updateWizardData({ socialPostConfig: config, socialPostVariations: variations })
      setViewState({ view: 'social-results', config, variations, imageUrl, videoUrl, videoTaskId, brandKnowledgeUsed, mediaError, carouselRunId, carouselPreview })

      // Start polling for video if a task was submitted
      if (videoTaskId) {
        startVideoPolling(videoTaskId)
      }
    } catch (err) {
      console.error('Social post generation failed:', err)
      setViewState({ view: 'social-input' })
    }
  }, [updateWizardData, startVideoPolling])

  const handleSocialRegenerate = useCallback(() => {
    const currentState = viewState
    if (currentState.view === 'social-results') {
      handleSocialSubmit(currentState.config)
    }
  }, [viewState, handleSocialSubmit])

  const handleSocialPostSelect = useCallback((_variation: SocialPostVariation) => {
    // Social posts are self-contained — no wizard progression needed.
    // User copies from the results panel directly.
  }, [])

  // ── Right panel sync function ──
  const syncRightPanel = useCallback(() => {
    switch (viewState.view) {
      case 'empty':
        onRightPanelUpdate(
          <RightPanelLayout label="Welcome">
            <div className="flex flex-col items-center justify-center h-full text-center py-16">
              <h3 className="text-lg font-display font-semibold text-foreground mb-2">
                Select a source to get started
              </h3>
              <p className="text-sm text-muted-foreground font-sans max-w-sm">
                Browse the A47 news feed, research a topic, or create a social post with your brand voice.
              </p>
            </div>
          </RightPanelLayout>,
          'step1-empty'
        )
        break

      case 'browse-list':
        onRightPanelUpdate(
          <ArticleListView
            articles={browseArticles}
            isLoading={browseLoading}
            hasMore={browseHasMore}
            onLoadMore={handleLoadMore}
            onArticleClick={handleArticleClick}
            mode="browse"
          />,
          'step1-browse-list'
        )
        break

      case 'browse-detail':
        onRightPanelUpdate(
          <RightPanelLayout label="Article detail">
            <BrowseArticleDetail
              article={viewState.detailArticle}
              cachedExtraction={extractionCache.current.get(String(viewState.detailArticle.news_id)) ?? null}
              onExtractionLoaded={(data) => extractionCache.current.set(String(viewState.detailArticle.news_id), data)}
              onCreateContent={handleCreateContent}
              onBack={() => setViewState({ view: 'browse-list' })}
            />
          </RightPanelLayout>,
          `step1-detail-${viewState.detailArticle.news_id}`
        )
        break

      case 'research-input':
        onRightPanelUpdate(
          <RightPanelLayout label="Research input">
            <ResearchInputPanel onSubmit={handleResearchSubmit} />
          </RightPanelLayout>,
          'step1-research-input'
        )
        break

      case 'research-processing':
      case 'research-brief':
        onRightPanelUpdate(
          <RightPanelLayout label="Research brief">
            <ResearchBriefView
              state={viewState}
              sources={researchSources}
              error={researchError}
              onCreateContent={handleCreateContent}
              onTryDifferent={() => {
                setViewState({ view: 'research-input' })
                setResearchError(null)
              }}
              onCancel={handleCancelResearch}
              onRetry={handleRetryResearch}
            />
          </RightPanelLayout>,
          'step1-research-brief'
        )
        break

      case 'social-input':
      case 'social-generating':
        // Social post flow input/generating — show placeholder in right panel
        onRightPanelUpdate(
          <RightPanelLayout label="Social post">
            <div className="flex flex-col items-center justify-center h-full text-center py-16">
              <Share2 className="w-8 h-8 text-primary/40 mb-3" />
              <h3 className="text-lg font-display font-semibold text-foreground mb-2">
                Social Post Creator
              </h3>
              <p className="text-sm text-muted-foreground font-sans max-w-sm">
                Create platform-optimized posts using your brand voice and knowledge.
              </p>
            </div>
          </RightPanelLayout>,
          'step1-social-placeholder'
        )
        break

      case 'social-results':
        // Show generated media (video + image) in right panel
        onRightPanelUpdate(
          <RightPanelLayout label="Generated media">
            <div className="space-y-4">
              {/* Video generating indicator */}
              {viewState.videoTaskId && !viewState.videoUrl && (
                <div className="rounded-xl border border-border bg-muted/30 p-6 flex flex-col items-center text-center">
                  <Loader2 className="w-6 h-6 text-primary animate-spin mb-3" />
                  <h3 className="text-sm font-semibold text-foreground font-sans mb-1">
                    Generating Video...
                  </h3>
                  <p className="text-xs text-muted-foreground font-sans">
                    Your video is being created. This usually takes 1-3 minutes. It will appear here automatically.
                  </p>
                </div>
              )}

              {/* Carousel preview — single slide with prev/next navigation */}
              {viewState.carouselRunId && viewState.carouselPreview && (() => {
                const slides = viewState.carouselPreview!.slides
                const total = slides.length
                const idx = Math.min(carouselPreviewIndex, total - 1)
                const slide = slides[idx]
                return (
                  <div className="space-y-3">
                    {/* Slide display with navigation arrows */}
                    <div className="relative rounded-xl overflow-hidden border border-border bg-black">
                      <div data-carousel-slide>
                        {viewState.carouselPreview!.templateId ? (
                          <FigmaSlideDisplay
                            templateId={viewState.carouselPreview!.templateId}
                            slideContent={slide.content}
                            sourceImageUrl={slide.imageUrl}
                            containerWidth={420}
                          />
                        ) : (
                          <div className="relative w-full aspect-square bg-gradient-to-br from-muted to-muted/60 flex flex-col items-center justify-center p-8 text-center" style={{ width: 420 }}>
                            {slide.imageUrl && (
                              <img src={slide.imageUrl} alt={`Slide ${idx + 1}`} className="absolute inset-0 w-full h-full object-cover opacity-30" />
                            )}
                            <div className="relative z-10 space-y-3">
                              {slide.content.headline && (
                                <h3 className="text-xl font-bold text-foreground font-sans">{slide.content.headline}</h3>
                              )}
                              {slide.content.body && (
                                <p className="text-sm text-muted-foreground font-sans leading-relaxed">{slide.content.body}</p>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                      {/* Prev arrow */}
                      {idx > 0 && (
                        <button
                          onClick={() => setCarouselPreviewIndex(idx - 1)}
                          className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/50 hover:bg-black/70 flex items-center justify-center text-white transition-colors"
                        >
                          <ChevronLeft className="w-5 h-5" />
                        </button>
                      )}
                      {/* Next arrow */}
                      {idx < total - 1 && (
                        <button
                          onClick={() => setCarouselPreviewIndex(idx + 1)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/50 hover:bg-black/70 flex items-center justify-center text-white transition-colors"
                        >
                          <ChevronRight className="w-5 h-5" />
                        </button>
                      )}
                    </div>

                    {/* Slide counter + actions */}
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-foreground font-sans">
                        {idx + 1} / {total}
                      </span>
                      <div className="flex gap-2">
                        <button
                          onClick={async () => {
                            try {
                              const canvas = document.querySelector<HTMLCanvasElement>('[data-carousel-slide] canvas')
                              if (!canvas) return
                              // Need to render all slides — mount them temporarily
                              const JSZip = (await import('jszip')).default
                              const zip = new JSZip()
                              // Export the currently visible canvas
                              const dataUrl = canvas.toDataURL('image/png')
                              const base64 = dataUrl.split(',')[1]
                              if (base64) zip.file(`slide-${idx + 1}.png`, base64, { base64: true })
                              // For other slides, download from Supabase if available
                              for (let i = 0; i < total; i++) {
                                if (i === idx) continue
                                const slideImg = slides[i].imageUrl
                                if (slideImg) {
                                  try {
                                    const resp = await fetch(slideImg)
                                    const blob = await resp.blob()
                                    zip.file(`slide-${i + 1}.png`, blob)
                                  } catch { /* skip */ }
                                }
                              }
                              const blob = await zip.generateAsync({ type: 'blob' })
                              const url = URL.createObjectURL(blob)
                              const a = document.createElement('a')
                              a.href = url
                              a.download = `carousel-${viewState.carouselRunId}.zip`
                              a.click()
                              URL.revokeObjectURL(url)
                            } catch (err) {
                              console.error('ZIP download failed:', err)
                            }
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-xs font-sans font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download ZIP
                        </button>
                        <a
                          href={`/dashboard/carousel/${viewState.carouselRunId}/edit`}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-sans font-medium hover:bg-primary/90 transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Edit
                        </a>
                      </div>
                    </div>

                    {/* Slide strip thumbnails */}
                    <div className="flex gap-1.5 overflow-x-auto pb-1">
                      {slides.map((_, i) => (
                        <button
                          key={i}
                          onClick={() => setCarouselPreviewIndex(i)}
                          className={`flex-shrink-0 w-10 h-10 rounded-md border-2 flex items-center justify-center text-xs font-bold font-sans transition-all ${
                            i === idx
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border bg-muted/30 text-muted-foreground hover:border-primary/40'
                          }`}
                        >
                          {i + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })()}

              {/* Video player */}
              {viewState.videoUrl && (
                  <>
                    <h3 className="text-sm font-semibold text-foreground font-sans">
                      {viewState.config.contentType === 'upload_video' ? 'Your Video' : 'Generated Video'}
                    </h3>
                    <div className="rounded-xl overflow-hidden border border-border bg-black">
                      <video
                        src={viewState.videoUrl}
                        controls
                        autoPlay
                        loop
                        muted
                        playsInline
                        className="w-full h-auto"
                      />
                    </div>
                    <div className="flex gap-2">
                      <a
                        href={viewState.videoUrl}
                        download="social-post-video.mp4"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 text-center px-3 py-2 rounded-lg bg-primary text-white text-sm font-sans font-medium hover:bg-primary/90 transition-colors"
                      >
                        Download Video
                      </a>
                      <button
                        onClick={async () => {
                          if (viewState.view === 'social-results' && viewState.videoUrl) {
                            await navigator.clipboard.writeText(viewState.videoUrl)
                          }
                        }}
                        className="px-3 py-2 rounded-lg border border-border text-sm font-sans font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                      >
                        Copy URL
                      </button>
                    </div>
                  </>
                )}

                {/* Image preview — only for image content type, not video */}
                {viewState.imageUrl && viewState.config.contentType === 'image' && (
                  <>
                    <h3 className="text-sm font-semibold text-foreground font-sans">
                      Generated Image
                    </h3>
                    <div className="rounded-xl overflow-hidden border border-border">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={viewState.imageUrl}
                        alt="Generated social post image"
                        className="w-full h-auto object-cover"
                      />
                    </div>
                    <div className="flex gap-2">
                      <a
                        href={viewState.imageUrl}
                        download="social-post-image.png"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 text-center px-3 py-2 rounded-lg bg-primary text-white text-sm font-sans font-medium hover:bg-primary/90 transition-colors"
                      >
                        Download Image
                      </a>
                      <button
                        onClick={async () => {
                          if (viewState.view === 'social-results' && viewState.imageUrl) {
                            await navigator.clipboard.writeText(viewState.imageUrl)
                          }
                        }}
                        className="px-3 py-2 rounded-lg border border-border text-sm font-sans font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                      >
                        Copy URL
                      </button>
                    </div>
                  </>
                )}
                {/* Media generation error */}
                {viewState.mediaError && (
                  <div className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/20 p-4">
                    <h3 className="text-sm font-semibold text-red-600 dark:text-red-400 font-sans mb-1">
                      {viewState.config.contentType === 'video' ? 'Video Generation Failed' : 'Image Generation Failed'}
                    </h3>
                    <p className="text-xs text-red-500 dark:text-red-400/80 font-sans">
                      {viewState.mediaError}
                    </p>
                    <p className="text-xs text-muted-foreground font-sans mt-2">
                      Your captions are still available on the left. You can try regenerating.
                    </p>
                  </div>
                )}
                {/* No media fallback — captions are on the left */}
                {!viewState.videoUrl && !viewState.videoTaskId && !viewState.imageUrl && !viewState.mediaError && !viewState.carouselRunId && (
                  <div className="flex flex-col items-center justify-center text-center py-12">
                    <Share2 className="w-8 h-8 text-primary/40 mb-3" />
                    <h3 className="text-lg font-display font-semibold text-foreground mb-2">
                      Captions Generated
                    </h3>
                    <p className="text-sm text-muted-foreground font-sans max-w-sm">
                      Your captions are ready. Select a variation on the left and copy it to your clipboard.
                    </p>
                  </div>
                )}
            </div>
          </RightPanelLayout>,
          `step1-social-media-${viewState.carouselRunId || viewState.videoUrl || viewState.videoTaskId || viewState.imageUrl || 'none'}`
        )
        break
    }
  }, [
    viewState, browseArticles, browseLoading, browseHasMore,
    researchSources, researchError,
    handleLoadMore, handleArticleClick, handleCreateContent,
    handleResearchSubmit, handleCancelResearch, handleRetryResearch,
    handleSocialSubmit, handleSocialPostSelect, handleSocialRegenerate,
    onRightPanelUpdate,
  ])

  // ── Right panel push on viewState/data changes ──
  useEffect(() => {
    if (!isActive) return
    syncRightPanel()
  }, [isActive, syncRightPanel])

  // ── Re-sync right panel when step becomes active again (back-navigation) ──
  useEffect(() => {
    if (isActive && !prevActiveRef.current) {
      syncRightPanel()
    }
    prevActiveRef.current = isActive
  }, [isActive, syncRightPanel])

  // ── URL param initialization ──
  useEffect(() => {
    if (hasInitialized.current) return
    if (wizardData.article && viewState.view === 'empty') {
      hasInitialized.current = true
      setActiveTile('browse')
      setViewState({ view: 'browse-detail', detailArticle: wizardData.article })
    } else if (autoOpenSearch && viewState.view === 'empty') {
      hasInitialized.current = true
      setActiveTile('research')
      setViewState({ view: 'research-input' })
    }
  }, [wizardData.article, autoOpenSearch, viewState.view])

  // ── Continue handler ──
  const handleContinue = () => {
    if (article) nextStep()
  }

  // ── Is this the social post flow? ──
  const isSocialFlow = activeTile === 'social'

  // ── Render ──
  return (
    <div className="p-6">
      {/* Header */}
      <div className="mb-6">
        <h3 className="text-lg font-bold text-foreground font-display mb-1">
          Find Your Source
        </h3>
        <p className="text-sm text-muted-foreground font-sans">
          Choose the foundation for your content
        </p>
      </div>

      {/* Top row: Browse Feed + Research & Create */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        {/* Browse Feed */}
        <button
          onClick={handleBrowseClick}
          disabled={isProcessing}
          className={`rounded-xl border-2 p-5 text-left transition-all ${
            isProcessing
              ? 'opacity-50 cursor-not-allowed border-border bg-muted/30'
              : activeTile === 'browse'
              ? 'border-primary bg-primary/5'
              : 'border-dashed border-border hover:border-primary hover:bg-primary/5 cursor-pointer'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 transition-colors ${
              activeTile === 'browse' ? 'bg-primary/20' : 'bg-primary/10'
            }`}>
              <Newspaper className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-foreground font-display mb-0.5">
                Browse Feed
              </h4>
              <p className="text-xs text-muted-foreground font-sans">
                Browse A47&apos;s curated news feed
              </p>
            </div>
          </div>
        </button>

        {/* Research & Create */}
        <button
          onClick={handleResearchClick}
          disabled={isProcessing}
          className={`rounded-xl border-2 p-5 text-left transition-all ${
            isProcessing
              ? 'opacity-50 cursor-not-allowed border-border bg-muted/30'
              : activeTile === 'research'
              ? 'border-primary bg-primary/5'
              : 'border-dashed border-border hover:border-primary hover:bg-primary/5 cursor-pointer'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 transition-colors ${
              activeTile === 'research' ? 'bg-primary/20' : 'bg-primary/10'
            }`}>
              <Search className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-foreground font-display mb-0.5">
                Research &amp; Create
              </h4>
              <p className="text-xs text-muted-foreground font-sans">
                Type a topic or paste a URL
              </p>
            </div>
          </div>
        </button>
      </div>

      {/* Second row: Social Post (full width) */}
      <button
        onClick={handleSocialClick}
        disabled={isProcessing}
        className={`w-full rounded-xl border-2 p-5 text-left transition-all mb-6 ${
          isProcessing
            ? 'opacity-50 cursor-not-allowed border-border bg-muted/30'
            : activeTile === 'social'
            ? 'border-primary bg-primary/5'
            : 'border-dashed border-border hover:border-primary hover:bg-primary/5 cursor-pointer'
        }`}
      >
        <div className="flex items-start gap-3">
          <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 transition-colors ${
            activeTile === 'social' ? 'bg-primary/20' : 'bg-primary/10'
          }`}>
            <Share2 className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-foreground font-display mb-0.5">
              Social Post
            </h4>
            <p className="text-xs text-muted-foreground font-sans">
              Create platform-optimized posts using your brand voice &amp; knowledge
            </p>
          </div>
        </div>
      </button>

      {/* ── Social post inline flow (self-contained, no wizard progression) ── */}
      {isSocialFlow && viewState.view === 'social-input' && (
        <div className="mb-6">
          <SocialPostInputPanel onSubmit={handleSocialSubmit} />
        </div>
      )}

      {isSocialFlow && viewState.view === 'social-generating' && (
        <div className="mb-6 flex flex-col items-center justify-center py-12 text-center">
          <Loader2 className="w-8 h-8 text-primary animate-spin mb-4" />
          <h3 className="text-base font-display font-semibold text-foreground mb-1">
            {viewState.config.contentType === 'carousel'
              ? 'Creating carousel...'
              : viewState.config.contentType === 'video'
              ? 'Generating post, image & video...'
              : viewState.config.contentType === 'upload_video'
              ? 'Generating captions...'
              : 'Generating your post...'}
          </h3>
          <p className="text-sm text-muted-foreground font-sans">
            Using your brand voice and knowledge to craft {viewState.config.platform} content
            {viewState.config.contentType === 'video' && (
              <span className="block mt-1 text-xs">Video generation may take up to 2 minutes</span>
            )}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-1.5">
            {['Brand Voice', 'Brand Profile', 'Brand Documents', 'Visual Style'].map((source) => (
              <span
                key={source}
                className="inline-flex items-center gap-1 text-xs font-sans font-medium bg-muted text-muted-foreground px-2 py-1 rounded-md animate-pulse"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/40 flex-shrink-0" />
                {source}
              </span>
            ))}
          </div>
        </div>
      )}

      {isSocialFlow && viewState.view === 'social-results' && (
        <div className="mb-6 space-y-4">
          {/* Brand knowledge sources used */}
          {viewState.brandKnowledgeUsed.length > 0 && (
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-xs font-semibold text-muted-foreground font-sans uppercase tracking-wide mb-2">
                Brand Knowledge Used
              </p>
              <div className="flex flex-wrap gap-1.5">
                {viewState.brandKnowledgeUsed.map((source) => (
                  <span
                    key={source.key}
                    className="inline-flex items-center gap-1 text-xs font-sans font-medium bg-primary/10 text-primary px-2 py-1 rounded-md"
                    title={source.detail || source.label}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-primary/60 flex-shrink-0" />
                    {source.label}
                    {source.detail && (
                      <span className="text-primary/60 font-normal">({source.detail})</span>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          <SocialPostResultsPanel
            config={viewState.config}
            variations={viewState.variations}
            onSelect={handleSocialPostSelect}
            onRegenerate={handleSocialRegenerate}
            isRegenerating={false}
          />
        </div>
      )}

      {/* ── Contextual hints for Browse / Research ── */}
      {!isSocialFlow && isProcessing && viewState.view === 'research-processing' && (
        <div className="mb-6 bg-muted/50 rounded-xl border p-4">
          <div className="flex items-center gap-3">
            <Loader2 className="w-4 h-4 text-primary animate-spin flex-shrink-0" />
            <div>
              <p className="text-sm font-semibold text-foreground font-sans">
                Researching...
              </p>
              <p className="text-xs text-muted-foreground font-sans truncate max-w-[240px]">
                &quot;{viewState.query}&quot;
              </p>
            </div>
          </div>
        </div>
      )}

      {activeTile === 'browse' && !isProcessing && (
        <div className="mb-6 text-xs text-muted-foreground font-sans">
          Browse A47&apos;s curated news feed — click any article to preview
        </div>
      )}

      {activeTile === 'research' && !isProcessing && viewState.view === 'research-input' && (
        <div className="mb-6 text-xs text-muted-foreground font-sans">
          Enter a topic or paste a URL to research
        </div>
      )}

      {/* Navigation Buttons — only for Browse/Research flow, not social */}
      {!isSocialFlow && (
        <div className="flex items-center justify-between pt-6 border-t">
          <Button variant="ghost" size="lg" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="default"
            size="lg"
            onClick={handleContinue}
            disabled={!article}
          >
            Continue
            <svg className="w-5 h-5 ml-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </Button>
        </div>
      )}

      {/* Social flow: Back button only */}
      {isSocialFlow && (
        <div className="flex items-center pt-6 border-t">
          <Button
            variant="ghost"
            size="lg"
            onClick={() => {
              setActiveTile(null)
              setViewState({ view: 'empty' })
              updateWizardData({ socialPostConfig: null, socialPostVariations: null })
            }}
          >
            Back to sources
          </Button>
        </div>
      )}
    </div>
  )
}
