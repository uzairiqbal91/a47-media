'use client'

import { useState, useEffect, useCallback } from 'react'
import { FormatContentDisplay, AudioPlayer, RichText } from '@/components/content-display'
import { isStructuredTextContent } from '@/types/text-content'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'
import type { AudioFileMetadata, HeroImageMetadata } from '@/types/database'

interface FinalContentDisplayProps {
  contentData: any
  infographicImage: import('@/types/database').InfographicImageMetadata | null
  carouselStructure: any | null
  carouselCopy: any | null
  generatedImageUrls: string[] | null
  formatSpecName: string
  audioFile?: AudioFileMetadata | null
  heroImage?: HeroImageMetadata | null
  runId?: string
}

export function FinalContentDisplay({
  contentData,
  infographicImage,
  carouselStructure,
  carouselCopy,
  generatedImageUrls,
  formatSpecName,
  audioFile,
  heroImage,
}: FinalContentDisplayProps) {
  const [currentSlide, setCurrentSlide] = useState(0)
  const [modalOpen, setModalOpen] = useState(false)
  const [modalImageIndex, setModalImageIndex] = useState(0)
  const [isDownloadingZip, setIsDownloadingZip] = useState(false)

  // Old Figma-template carousels (the retired Figma engine) are detected here so
  // history renders them gracefully: the saved final image when one exists, else
  // a "format retired" placeholder. No live Figma re-render survives.
  const isFigmaMode = !!carouselCopy?.figma_template_mode

  // Filter out empty/falsy URLs so broken images don't show
  const validImageUrls = generatedImageUrls?.filter(u => !!u) || null
  const totalSlides = validImageUrls?.length || 0

  // Keyboard navigation for the fullscreen modal
  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (modalOpen) {
      if (e.key === 'Escape') setModalOpen(false)
      if (e.key === 'ArrowLeft' && totalSlides > 0) {
        setModalImageIndex(prev => (prev > 0 ? prev - 1 : totalSlides - 1))
      }
      if (e.key === 'ArrowRight' && totalSlides > 0) {
        setModalImageIndex(prev => (prev < totalSlides - 1 ? prev + 1 : 0))
      }
    }
  }, [modalOpen, totalSlides])

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleKeyDown])

  // Prevent body scroll when modal is open
  useEffect(() => {
    if (modalOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => { document.body.style.overflow = '' }
  }, [modalOpen])

  const openModal = (index: number) => {
    setModalImageIndex(index)
    setModalOpen(true)
  }

  const handleDownloadSingle = (url: string, filename: string) => {
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.target = '_blank'
    a.click()
  }

  const handleDownloadZip = async () => {
    if (!validImageUrls || validImageUrls.length === 0) return
    setIsDownloadingZip(true)
    try {
      const JSZip = (await import('jszip')).default
      const zip = new JSZip()

      for (let i = 0; i < validImageUrls.length; i++) {
        const response = await fetch(validImageUrls[i])
        const blob = await response.blob()
        const ext = blob.type === 'image/jpeg' ? 'jpg' : 'png'
        zip.file(`slide-${i + 1}.${ext}`, blob)
      }

      const zipBlob = await zip.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(zipBlob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'carousel-images.zip'
      a.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      console.error('Error creating ZIP:', error)
    } finally {
      setIsDownloadingZip(false)
    }
  }

  // ===== A) INFOGRAPHIC =====
  // ENG-179: the `infographic_image` jsonb now exists BEFORE the picture does, so the whole
  // download/lightbox apparatus below — every part of which dereferences `image_url` — must not run
  // until the render has landed. A queued or failed graphic says so instead of rendering a broken
  // <img> with a Download button that fetches `undefined`.
  if (infographicImage && !infographicImage.image_url) {
    const failed = infographicImage.status === 'failed'
    return (
      <div
        className={
          failed
            ? 'rounded-xl p-4 border border-destructive/30 bg-destructive/5 text-sm text-destructive'
            : 'rounded-xl p-4 border border-border bg-editorial-callout text-sm text-muted-foreground'
        }
      >
        {failed
          ? `The image didn’t render${infographicImage.error ? ` — ${infographicImage.error}` : ''}. You can retry it from this piece’s card in the workspace feed.`
          : 'Image queued — it will appear here once it has rendered.'}
      </div>
    )
  }
  if (infographicImage) {
    // Narrowed once, up here: the early return above proves the URL exists, but TS re-widens an
    // optional property inside the onClick callbacks below, so bind it to a const rather than
    // sprinkle non-null assertions through them.
    const infographicUrl = infographicImage.image_url as string
    return (
      <>
        <div className="bg-editorial-callout rounded-xl p-4 border border-border mb-4">
          <div className="flex items-center gap-2">
            <svg className="w-5 h-5 text-editorial-teal" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            <span className="font-bold text-foreground">Infographic</span>
            <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded-full font-semibold">
              1080 x 1920
            </span>
          </div>
        </div>

        <div className="flex justify-center">
          <div
            className="relative group max-w-sm w-full rounded-xl overflow-hidden border border bg-card shadow-sm cursor-pointer"
            onClick={() => openModal(0)}
          >
            <img
              src={infographicUrl}
              alt="Generated infographic"
              className="w-full h-auto"
              style={{ aspectRatio: '9/16' }}
            />
            <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  handleDownloadSingle(infographicUrl, 'infographic.png')
                }}
                className="px-4 py-2 bg-white text-foreground rounded-lg text-sm font-semibold hover:bg-muted transition-colors flex items-center gap-2"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Download
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  openModal(0)
                }}
                className="px-4 py-2 bg-white/90 text-foreground rounded-lg text-sm font-semibold hover:bg-white transition-colors flex items-center gap-2"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM10 7v3m0 0v3m0-3h3m-3 0H7" />
                </svg>
                Full Size
              </button>
            </div>
          </div>
        </div>

        {/* Modal */}
        {modalOpen && (
          <div
            className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
            onClick={() => setModalOpen(false)}
          >
            <button
              onClick={() => setModalOpen(false)}
              className="absolute top-4 right-4 text-white/80 hover:text-white z-10"
            >
              <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
            <div onClick={(e) => e.stopPropagation()} className="flex flex-col items-center gap-4">
              <img
                src={infographicUrl}
                alt="Infographic full size"
                className="max-h-[90vh] max-w-[90vw] object-contain rounded-lg"
              />
              <button
                onClick={() => handleDownloadSingle(infographicUrl, 'infographic.png')}
                className="px-4 py-2 bg-white text-foreground rounded-lg text-sm font-semibold hover:bg-muted transition-colors flex items-center gap-2"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Download
              </button>
            </div>
          </div>
        )}
      </>
    )
  }

  // ===== B) CAROUSEL WITH SAVED IMAGES =====
  // Covers standard image carousels AND old Figma carousels that have a saved
  // final image (rendered as plain images — no live Figma re-render).
  if (validImageUrls && validImageUrls.length > 0) {
    return (
      <>
        <div className="bg-gradient-to-br from-primary/5 to-primary/10 rounded-xl p-4 border border-primary/20 mb-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              <span className="font-bold text-foreground">Carousel</span>
              <span className="text-xs bg-primary/20 text-primary px-2 py-0.5 rounded-full font-semibold">
                {totalSlides} slides
              </span>
            </div>
            <button
              onClick={handleDownloadZip}
              disabled={isDownloadingZip}
              className="px-3 py-1.5 bg-primary text-white rounded-lg text-sm font-semibold hover:bg-primary/90 transition-colors flex items-center gap-2 disabled:opacity-50"
            >
              {isDownloadingZip ? (
                <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
              ) : (
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
              )}
              {isDownloadingZip ? 'Creating ZIP...' : 'Download All (ZIP)'}
            </button>
          </div>
        </div>

        {/* Slideshow */}
        <div className="flex flex-col items-center">
          <div className="relative w-full max-w-md">
            {/* Current slide — fade transition */}
            <div
              key={currentSlide}
              className="rounded-xl overflow-hidden border border bg-card shadow-sm cursor-pointer relative group animate-in fade-in duration-300"
              onClick={() => validImageUrls?.[currentSlide] && openModal(currentSlide)}
            >
              <img
                src={validImageUrls[currentSlide]}
                alt={`Slide ${currentSlide + 1}`}
                className="w-full h-auto"
              />
            </div>

            {/* Navigation arrows */}
            {totalSlides > 1 && (
              <>
                <button
                  onClick={() => setCurrentSlide(prev => (prev > 0 ? prev - 1 : totalSlides - 1))}
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-10 h-10 bg-black/50 hover:bg-black/70 text-white rounded-full flex items-center justify-center transition-colors"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                  </svg>
                </button>
                <button
                  onClick={() => setCurrentSlide(prev => (prev < totalSlides - 1 ? prev + 1 : 0))}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 bg-black/50 hover:bg-black/70 text-white rounded-full flex items-center justify-center transition-colors"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </>
            )}
          </div>

          {/* Slide counter */}
          <div className="mt-3 flex items-center gap-3">
            <span className="text-sm font-semibold text-foreground">
              {currentSlide + 1} / {totalSlides}
            </span>
          </div>

          {/* Thumbnail strip */}
          {totalSlides > 1 && (
            <div className="mt-3 flex gap-2 overflow-x-auto pb-2 max-w-full justify-center">
              {(validImageUrls || []).map((item, i) => (
                <div key={i} className="relative flex-shrink-0">
                  <button
                    onClick={() => setCurrentSlide(i)}
                    className={`w-14 h-14 rounded-lg overflow-hidden border-2 transition-all ${
                      i === currentSlide
                        ? 'border-primary shadow-md scale-105'
                        : 'border border-muted hover:border-foreground/20'
                    }`}
                  >
                    {item ? (
                      <img src={item} alt={`Slide ${i + 1}`} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full bg-muted/50 flex items-center justify-center text-muted-foreground text-[10px]">
                        No image
                      </div>
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Modal */}
        {modalOpen && (
          <div
            className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
            onClick={() => setModalOpen(false)}
          >
            <button
              onClick={() => setModalOpen(false)}
              className="absolute top-4 right-4 text-white/80 hover:text-white z-10"
            >
              <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
            <div onClick={(e) => e.stopPropagation()} className="flex flex-col items-center gap-4 max-w-[90vw]">
              <div className="relative">
                <img
                  src={validImageUrls?.[modalImageIndex] || ''}
                  alt={`Slide ${modalImageIndex + 1} full size`}
                  className="max-h-[85vh] max-w-[90vw] object-contain rounded-lg"
                />
                {/* Modal navigation */}
                {totalSlides > 1 && (
                  <>
                    <button
                      onClick={() => setModalImageIndex(prev => (prev > 0 ? prev - 1 : totalSlides - 1))}
                      className="absolute left-2 top-1/2 -translate-y-1/2 w-10 h-10 bg-black/50 hover:bg-black/70 text-white rounded-full flex items-center justify-center transition-colors"
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                      </svg>
                    </button>
                    <button
                      onClick={() => setModalImageIndex(prev => (prev < totalSlides - 1 ? prev + 1 : 0))}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 bg-black/50 hover:bg-black/70 text-white rounded-full flex items-center justify-center transition-colors"
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                  </>
                )}
              </div>
              <div className="flex items-center gap-4">
                <span className="text-white text-sm font-semibold">
                  {modalImageIndex + 1} / {totalSlides}
                </span>
                <button
                  onClick={() => handleDownloadSingle(
                    validImageUrls?.[modalImageIndex] || '',
                    `slide-${modalImageIndex + 1}.png`
                  )}
                  className="px-4 py-2 bg-white text-foreground rounded-lg text-sm font-semibold hover:bg-muted transition-colors flex items-center gap-2"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  Download Slide
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    )
  }

  // ===== B2) RETIRED FIGMA CAROUSEL (no saved image) =====
  // The Figma template engine was retired; an old Figma carousel with no saved
  // final image can no longer be re-rendered. Show a graceful placeholder.
  if (isFigmaMode) {
    return (
      <div className="bg-muted/50 rounded-xl border p-6 flex flex-col items-center text-center gap-2">
        <svg className="w-8 h-8 text-muted-foreground/50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
        <p className="font-semibold text-foreground">This carousel format was retired</p>
        <p className="text-sm text-muted-foreground max-w-sm">
          It was built with the old design-template engine, which is no longer available. No saved image is stored for this run.
        </p>
      </div>
    )
  }

  // Carousel without images — VPS rendering may still be in progress
  if (carouselStructure || carouselCopy) {
    return null
  }

  // ===== D) REGULAR CONTENT (text/video/audio) =====

  // D0) Hero image for text formats (rendered above text content)
  const heroImageBlock = heroImage?.status === 'completed' && heroImage.image_url ? (
    <div className="relative group w-full rounded-xl overflow-hidden border bg-muted shadow-sm mb-4">
      <img
        src={heroImage.image_url}
        alt="Hero illustration"
        className="w-full h-auto"
        style={{ aspectRatio: '4/3' }}
      />
      <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
        <button
          onClick={() => {
            if (!heroImage.image_url) return
            const link = document.createElement('a')
            link.href = heroImage.image_url
            link.download = 'hero-image.png'
            link.target = '_blank'
            link.click()
          }}
          className="px-4 py-2 bg-white text-foreground rounded-lg text-sm font-semibold hover:bg-muted transition-colors flex items-center gap-2"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
          </svg>
          Download
        </button>
        <button
          onClick={() => window.open(heroImage.image_url, '_blank')}
          className="px-4 py-2 bg-white/90 text-foreground rounded-lg text-sm font-semibold hover:bg-white transition-colors flex items-center gap-2"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
          </svg>
          Full Size
        </button>
      </div>
    </div>
  ) : null

  // D1) Structured text content — use FormatContentDisplay
  if (contentData && isStructuredTextContent(contentData)) {
    return (
      <>
        {heroImageBlock}
        <FormatContentDisplay
          content={contentData}
          formatSpecName={formatSpecName}
        />
      </>
    )
  }

  // D1.5) Podcast script content — use FormatContentDisplay + AudioPlayer
  if (contentData && isPodcastScriptOutput(contentData)) {
    return (
      <div className="space-y-6">
        <FormatContentDisplay
          content={contentData}
          formatSpecName={formatSpecName}
        />
        {audioFile && (
          <AudioPlayer audioFile={audioFile} />
        )}
      </div>
    )
  }

  // D1.6) Audio script content — use FormatContentDisplay + AudioPlayer
  if (contentData && isAudioScriptOutput(contentData)) {
    return (
      <div className="space-y-6">
        <FormatContentDisplay
          content={contentData}
          formatSpecName={formatSpecName}
        />
        {audioFile && (
          <AudioPlayer audioFile={audioFile} />
        )}
      </div>
    )
  }

  // D2) Legacy and non-text formats (video beats, audio segments, old text, etc.)
  //
  // The body may sit at the top level (legacy rows) OR nested under `content`
  // — the generic text prompt emits `{ content: { title, body, metadata } }`.
  // Only the top level was ever unwrapped, so a "Text Post" row matched no
  // branch and fell through to the raw JSON dump below. Both shapes resolve
  // here, and the body renders as rich text (it's markdown — see RichText).
  const legacyTextBody: string | null =
    typeof contentData === 'string'
      ? contentData
      : typeof contentData?.body === 'string'
      ? contentData.body
      : typeof contentData?.content?.body === 'string'
      ? contentData.content.body
      : null
  const legacyTitle: string | undefined =
    typeof contentData?.content?.title === 'string'
      ? contentData.content.title
      : undefined

  return (
    <div className="bg-muted/50 rounded-xl p-6 border">
      {!contentData && (
        <p className="text-muted-foreground">No content available</p>
      )}

      {/* String content or body property (top-level or nested) */}
      {legacyTextBody !== null && (
        <>
          {legacyTitle && (
            <h3 className="text-lg font-bold text-foreground mb-4">{legacyTitle}</h3>
          )}
          <RichText>{legacyTextBody}</RichText>
        </>
      )}

      {/* Graphic format - slides */}
      {contentData && contentData.slides && Array.isArray(contentData.slides) && (
        <div className="space-y-4">
          {contentData.title && (
            <h3 className="text-lg font-bold text-foreground mb-4">{contentData.title}</h3>
          )}
          {contentData.slides.map((slide: any, idx: number) => (
            <div key={idx} className="p-4 bg-card rounded-lg border border">
              <div className="flex items-center gap-2 mb-2">
                <span className="px-2 py-1 bg-primary/10 text-primary rounded text-xs font-semibold">
                  Slide {idx + 1}
                </span>
              </div>
              {slide.headline && (
                <h4 className="font-bold text-foreground mb-2">{slide.headline}</h4>
              )}
              {slide.body_text && (
                <p className="text-foreground mb-2">{slide.body_text}</p>
              )}
              {slide.visual_description && (
                <p className="text-sm text-muted-foreground italic">Visual: {slide.visual_description}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Video format - beats */}
      {contentData && contentData.beats && Array.isArray(contentData.beats) && (
        <div className="space-y-4">
          {contentData.beats.map((beat: any, idx: number) => (
            <div key={idx} className="p-4 bg-card rounded-lg border border">
              <div className="flex items-center gap-2 mb-2">
                <span className="px-2 py-1 bg-muted text-muted-foreground rounded text-xs font-semibold">
                  Beat {idx + 1}
                </span>
                {beat.timing && (
                  <span className="text-xs text-muted-foreground">{beat.timing}</span>
                )}
              </div>
              {beat.narration && (
                <p className="text-foreground mb-2">{beat.narration}</p>
              )}
              {beat.visuals && (
                <p className="text-sm text-muted-foreground italic">Visuals: {beat.visuals}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Audio format — handled by D1.5 route above; legacy fallback for old flat-segment content */}
      {contentData && contentData.segments && Array.isArray(contentData.segments) && !isAudioScriptOutput(contentData) && (
        <div className="space-y-4">
          {contentData.segments.map((segment: any, idx: number) => (
            <div key={idx} className="p-4 bg-card rounded-lg border border">
              <div className="flex items-center gap-2 mb-2">
                <span className="px-2 py-1 bg-green-100 text-green-700 rounded text-xs font-semibold">
                  Segment {idx + 1}
                </span>
                {segment.duration && (
                  <span className="text-xs text-muted-foreground">{segment.duration}</span>
                )}
              </div>
              {segment.script && (
                <p className="text-foreground">{segment.script}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Legacy text format - sections */}
      {contentData && contentData.sections && Array.isArray(contentData.sections) && (
        <div className="space-y-4">
          {contentData.introduction && (
            <div className="mb-4">
              <h4 className="font-bold text-foreground mb-2">Introduction</h4>
              <p className="text-foreground">{contentData.introduction.hook || contentData.introduction}</p>
            </div>
          )}
          {contentData.sections.map((section: any, idx: number) => (
            <div key={idx} className="p-4 bg-card rounded-lg border border">
              <h4 className="font-bold text-foreground mb-2">{section.heading || `Section ${idx + 1}`}</h4>
              <p className="text-foreground">{section.content || section.body}</p>
            </div>
          ))}
          {contentData.conclusion && (
            <div className="mt-4">
              <h4 className="font-bold text-foreground mb-2">Conclusion</h4>
              <p className="text-foreground">{contentData.conclusion.summary || contentData.conclusion}</p>
            </div>
          )}
        </div>
      )}

      {/* Fallback for unknown formats */}
      {contentData &&
       typeof contentData !== 'string' &&
       legacyTextBody === null &&
       !contentData.slides &&
       !contentData.beats &&
       !contentData.segments &&
       !contentData.sections && (
        <pre className="whitespace-pre-wrap font-sans text-foreground leading-relaxed text-sm">
          {JSON.stringify(contentData, null, 2)}
        </pre>
      )}
    </div>
  )
}
