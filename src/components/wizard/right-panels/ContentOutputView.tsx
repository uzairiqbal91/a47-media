'use client'

import React, { useState, useEffect } from 'react'
import { motion } from 'motion/react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { FinalContentDisplay } from '@/components/history/FinalContentDisplay'
import { FormatContentDisplay, AudioPlayer } from '@/components/content-display'
import type { AudioFileMetadata, HeroImageMetadata, CarouselSlideCopy } from '@/types/database'
import { sectionCardStagger, sectionCardItem } from '@/lib/animations'

interface ContentOutputViewProps {
  content: any
  formatSpecName: string
  isCarouselFormat: boolean
  isInfographicFormat: boolean
  isAudioFormat: boolean
  imagePollingState: 'idle' | 'polling' | 'ready' | 'timeout'
  generatedImageUrls: string[] | null
  expectedSlideCount: number
  onCheckAgain: () => void
  audioFile: AudioFileMetadata | null
  currentVersion: number
  runId: string | null | undefined
  heroImage?: HeroImageMetadata | null
  onRegenerateHeroImage?: () => void
  // Video state
  isVideoFormat?: boolean
  videoPollingState?: 'idle' | 'polling' | 'ready' | 'failed'
  videoUrl?: string | null
  videoProgress?: number
  videoStage?: string | null
  videoPollingElapsed?: number
  onVideoRetry?: () => void
  // Carousel editing
  isEditable?: boolean
  templateLimitsLookup?: Record<string, Record<string, { min_words: number; max_words: number; max_characters?: number }>> | null
  onSlideUpdated?: (position: number, newImageUrl: string, newCopy: CarouselSlideCopy) => void
}

export const ContentOutputView = React.memo(function ContentOutputView({
  content,
  formatSpecName,
  isCarouselFormat,
  isInfographicFormat,
  isAudioFormat,
  imagePollingState,
  generatedImageUrls,
  expectedSlideCount,
  onCheckAgain,
  audioFile,
  currentVersion,
  runId,
  heroImage,
  onRegenerateHeroImage,
  isVideoFormat,
  videoPollingState,
  videoUrl,
  videoProgress = 0,
  videoStage,
  videoPollingElapsed = 0,
  onVideoRetry,
  isEditable,
  templateLimitsLookup,
  onSlideUpdated,
}: ContentOutputViewProps) {
  const imageCount = generatedImageUrls?.length || 0
  const pollingProgressPercent = expectedSlideCount > 0
    ? Math.min((imageCount / expectedSlideCount) * 100, 100)
    : 0

  const handleDownloadInfographic = () => {
    if (!content?.infographic_image?.image_url) return
    const link = document.createElement('a')
    link.href = content.infographic_image.image_url
    link.download = `infographic-v${currentVersion}.png`
    link.target = '_blank'
    link.click()
  }

  return (
    <div className="p-6" role="region" aria-label="Generated content output">
      <motion.div variants={sectionCardStagger} initial="hidden" animate="visible" className="space-y-5">
        {/* Video Polling State */}
        {isVideoFormat && videoPollingState === 'polling' && (
          <motion.div variants={sectionCardItem} className="flex flex-col items-center justify-center py-16">
            <Spinner className="h-16 w-16 text-primary mb-6" />
            <p className="text-xl font-bold text-foreground mb-3 font-['Saira_Semi_Condensed',sans-serif]">
              Generating Your Video...
            </p>
            <p className="text-muted-foreground text-center max-w-md mb-6 font-['Montserrat',sans-serif]">
              {videoStage || 'Processing scenes with AI...'}
            </p>
            <div className="w-full max-w-xs">
              <div className="h-2 bg-muted rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all duration-1000 ease-linear"
                  style={{ width: `${videoProgress}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground text-center mt-2">
                {videoProgress}% — {Math.floor(videoPollingElapsed / 1000)}s elapsed
              </p>
            </div>
          </motion.div>
        )}

        {/* Video Ready State */}
        {isVideoFormat && videoPollingState === 'ready' && videoUrl && (
          <motion.div variants={sectionCardItem} className="space-y-4">
            <div className="bg-primary/5 rounded-xl p-4 border border-primary/20">
              <div className="flex items-center gap-2 mb-1">
                <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                </svg>
                <h4 className="font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">Video Ready</h4>
              </div>
              <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
                Your video has been generated successfully.
              </p>
            </div>
            <div className="flex justify-center">
              <video
                src={videoUrl}
                controls
                className="w-full max-w-sm rounded-xl border shadow-sm"
                style={{ aspectRatio: '9/16' }}
              />
            </div>
          </motion.div>
        )}

        {/* Video Failed State */}
        {isVideoFormat && videoPollingState === 'failed' && (
          <motion.div variants={sectionCardItem}>
            <div className="bg-destructive/5 border border-destructive/20 rounded-xl p-6">
              <div className="flex items-start gap-3">
                <svg className="w-6 h-6 text-destructive flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <div className="flex-1">
                  <p className="font-semibold text-destructive mb-1 font-['Saira_Semi_Condensed',sans-serif]">Video Generation Failed</p>
                  <p className="text-sm text-destructive/80 font-['Montserrat',sans-serif]">
                    {videoStage || 'The video generation process encountered an error or timed out.'}
                  </p>
                  {onVideoRetry && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={onVideoRetry}
                      className="mt-3"
                    >
                      Try Again
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {/* Infographic Display */}
        {content.infographic_image && (
          <motion.div variants={sectionCardItem} className="space-y-4">
            <div className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-xl p-4 border border-purple-200">
              <div className="flex items-center gap-2 mb-1">
                <svg className="w-5 h-5 text-purple-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                <h4 className="font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">Infographic</h4>
                <span className="text-xs bg-purple-200 text-purple-700 px-2 py-0.5 rounded-full font-semibold">
                  {content.infographic_image.aspect_ratio || '9:16'}
                </span>
              </div>
              <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
                AI-generated infographic ready for Instagram Story.
              </p>
            </div>

            <div className="flex justify-center">
              <div className="relative group max-w-sm w-full rounded-xl overflow-hidden border bg-white shadow-sm">
                <img
                  src={content.infographic_image.image_url}
                  alt="Generated infographic"
                  className="w-full h-auto"
                  style={{ aspectRatio: (content.infographic_image.aspect_ratio || '9:16').replace(':', '/') }}
                />
                <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
                  <Button variant="default" size="sm" onClick={handleDownloadInfographic}>
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                    </svg>
                    Download
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => window.open(content.infographic_image.image_url, '_blank')}
                    className="bg-white/90"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                    </svg>
                    Full Size
                  </Button>
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {/* Carousel Display */}
        {isCarouselFormat && (content.carousel_structure || content.carousel_copy) && (
          <motion.div variants={sectionCardItem} className="space-y-4">
            {/* Polling progress banner */}
            {imagePollingState === 'polling' && (
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
                <div className="flex items-center gap-3">
                  <Spinner className="h-5 w-5 text-blue-600 flex-shrink-0" />
                  <div className="flex-1">
                    <p className="font-semibold text-blue-900 text-sm font-['Montserrat',sans-serif]">
                      Generating slide images — {imageCount} of {expectedSlideCount}
                    </p>
                  </div>
                </div>
                <div className="mt-3">
                  <div className="h-1.5 bg-blue-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-500 rounded-full transition-all duration-1000 ease-linear"
                      style={{ width: `${pollingProgressPercent}%` }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Timeout banner */}
            {imagePollingState === 'timeout' && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                <div className="flex items-start gap-3">
                  <svg className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
                  </svg>
                  <div className="flex-1">
                    <p className="font-semibold text-amber-900 text-sm font-['Montserrat',sans-serif]">
                      {imageCount > 0
                        ? `${imageCount} of ${expectedSlideCount} images generated — some are still processing`
                        : 'Image generation timed out'}
                    </p>
                    <p className="text-xs text-amber-700 mt-0.5 font-['Montserrat',sans-serif]">
                      {imageCount > 0
                        ? 'Click "Check Again" to see if more images have arrived.'
                        : 'Images may still be processing. Your carousel content is shown below.'}
                    </p>
                    <div className="flex items-center gap-3 mt-2">
                      <Button variant="outline" size="sm" onClick={onCheckAgain}>
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                        Check Again
                      </Button>
                      {runId && (
                        <a
                          href={`/dashboard/history/${runId}`}
                          className="text-xs text-primary hover:text-primary/80 font-semibold"
                        >
                          View in History
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Figma slide composition progress */}
            {/* Slideshow when images ready, structured preview otherwise */}
            {imagePollingState === 'ready' && generatedImageUrls ? (
              <FinalContentDisplay
                contentData={null}
                infographicImage={null}
                carouselStructure={content.carousel_structure}
                carouselCopy={content.carousel_copy}
                generatedImageUrls={generatedImageUrls}
                formatSpecName={formatSpecName}
                isEditable={isEditable}
                runId={runId ?? undefined}
                templateLimitsLookup={templateLimitsLookup}
                onSlideUpdated={onSlideUpdated}
              />
            ) : (
              <div className="bg-muted/50 rounded-xl border overflow-hidden">
                <div className="bg-primary/5 px-5 py-3 border-b flex items-center gap-2">
                  <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  <h4 className="font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">Carousel Preview</h4>
                  <span className="text-xs bg-primary/20 text-primary px-2 py-0.5 rounded-full font-semibold">
                    {content.carousel_structure?.total_slides || content.carousel_copy?.slides?.length || 0} slides
                  </span>
                </div>
                <div className="p-5 space-y-3">
                  {(() => {
                    const slides = content.carousel_structure?.slides || []
                    const copySlides = content.carousel_copy?.slides || []
                    return slides.map((slide: any, idx: number) => {
                      const copy = copySlides[idx]
                      const slideImageUrl = generatedImageUrls?.[idx]
                      return (
                        <div key={idx} className="flex gap-4 p-3 bg-muted/50 rounded-lg border">
                          {slideImageUrl ? (
                            <div className="flex-shrink-0 relative">
                              <img src={slideImageUrl} alt={`Slide ${idx + 1}`} className="w-12 h-12 rounded-lg object-cover border" />
                              <div className="absolute -top-1 -right-1 w-4 h-4 bg-green-500 rounded-full flex items-center justify-center">
                                <svg className="w-2.5 h-2.5 text-white" fill="currentColor" viewBox="0 0 20 20">
                                  <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                                </svg>
                              </div>
                            </div>
                          ) : imagePollingState === 'polling' ? (
                            <div className="flex-shrink-0 w-12 h-12 rounded-lg bg-muted flex items-center justify-center">
                              <Spinner className="w-4 h-4 text-muted-foreground/60" />
                            </div>
                          ) : (
                            <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center text-sm font-bold">
                              {idx + 1}
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <span className="text-xs font-semibold text-muted-foreground uppercase">{slide.slide_type || 'Slide'}</span>
                              <span className="text-xs text-muted-foreground/60">·</span>
                              <span className="text-xs text-muted-foreground/60 truncate">{slide.figma_template_name || slide.template_id}</span>
                            </div>
                            {(() => {
                              // Figma templates store fields in copy.content, standard templates put them directly on copy
                              const headline = copy?.content?.headline || copy?.headline
                              const body = copy?.content?.body || copy?.content?.subtitle || copy?.body
                              const cta = copy?.content?.cta || copy?.cta
                              const hasContent = headline || body || cta
                              return (
                                <>
                                  {headline && <p className="text-sm font-semibold text-foreground mb-0.5">{headline}</p>}
                                  {body && <p className="text-xs text-muted-foreground line-clamp-2">{body}</p>}
                                  {cta && <p className="text-xs text-primary font-semibold mt-1">{cta}</p>}
                                  {!hasContent && slide.purpose && (
                                    <p className="text-xs text-muted-foreground italic">{slide.purpose}</p>
                                  )}
                                </>
                              )
                            })()}
                          </div>
                        </div>
                      )
                    })
                  })()}
                  {content.carousel_copy?.story_summary && (
                    <p className="text-xs text-muted-foreground mt-2 pt-2 border-t">
                      {content.carousel_copy.story_summary}
                    </p>
                  )}
                </div>
              </div>
            )}
          </motion.div>
        )}

        {/* Hero Image for Text Formats */}
        {heroImage && !isCarouselFormat && !isInfographicFormat && !isAudioFormat && (
          <motion.div variants={sectionCardItem}>
            {heroImage.status === 'completed' && heroImage.image_url ? (
              <div className="relative group w-full rounded-xl overflow-hidden border bg-muted shadow-sm">
                <img
                  src={heroImage.image_url}
                  alt="Hero illustration"
                  className="w-full h-auto"
                  style={{ aspectRatio: '4/3' }}
                />
                <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
                  <Button
                    variant="default"
                    size="sm"
                    onClick={() => {
                      if (!heroImage.image_url) return
                      const link = document.createElement('a')
                      link.href = heroImage.image_url
                      link.download = `hero-image-v${currentVersion}.png`
                      link.target = '_blank'
                      link.click()
                    }}
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                    </svg>
                    Download
                  </Button>
                  {onRegenerateHeroImage && (
                    <Button variant="outline" size="sm" onClick={onRegenerateHeroImage} className="bg-white/90">
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                      </svg>
                      Regenerate
                    </Button>
                  )}
                </div>
              </div>
            ) : heroImage.status === 'generating' ? (
              <div className="w-full rounded-xl border bg-muted shadow-sm animate-pulse" style={{ aspectRatio: '4/3' }} />
            ) : heroImage.status === 'failed' ? (
              <div className="w-full rounded-xl border border-destructive/20 bg-destructive/5 flex flex-col items-center justify-center gap-2 py-8">
                <p className="text-xs text-destructive font-['Montserrat',sans-serif]">
                  Image generation failed
                </p>
                {onRegenerateHeroImage && (
                  <Button variant="outline" size="sm" onClick={onRegenerateHeroImage}>
                    Generate Image
                  </Button>
                )}
              </div>
            ) : null}
          </motion.div>
        )}

        {/* Audio: Collapsible Script + Player */}
        {isAudioFormat && !content.carousel_structure && !content.carousel_copy && !content.infographic_image ? (
          <AudioScriptSection
            content={content}
            formatSpecName={formatSpecName}
            audioFile={audioFile}
          />
        ) : (
          <>
            {/* Regular Content Display (non-carousel, non-infographic) */}
            {!content.carousel_structure && !content.carousel_copy && !content.infographic_image && (
              <motion.div variants={sectionCardItem}>
                <FormatContentDisplay content={content} formatSpecName={formatSpecName} />
              </motion.div>
            )}
          </>
        )}
      </motion.div>
    </div>
  )
})

/** Collapsible script + audio player for audio formats */
function AudioScriptSection({
  content,
  formatSpecName,
  audioFile,
}: {
  content: any
  formatSpecName: string
  audioFile: AudioFileMetadata | null
}) {
  const [scriptExpanded, setScriptExpanded] = useState(true)

  // Auto-collapse script when audio is synthesized
  useEffect(() => {
    if (audioFile) setScriptExpanded(false)
  }, [audioFile])

  return (
    <>
      <motion.div variants={sectionCardItem}>
        <button
          onClick={() => setScriptExpanded(!scriptExpanded)}
          className="w-full flex items-center justify-between px-4 py-3 rounded-xl bg-muted/50 border hover:bg-muted/80 transition-colors"
        >
          <span className="text-sm font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
            Script
          </span>
          {scriptExpanded ? (
            <ChevronUp className="w-4 h-4 text-muted-foreground" />
          ) : (
            <ChevronDown className="w-4 h-4 text-muted-foreground" />
          )}
        </button>
        {scriptExpanded && (
          <div className="mt-2">
            <FormatContentDisplay content={content} formatSpecName={formatSpecName} />
          </div>
        )}
      </motion.div>

      {audioFile && (
        <motion.div variants={sectionCardItem} className="mt-4">
          <AudioPlayer audioFile={audioFile} />
        </motion.div>
      )}
    </>
  )
}
