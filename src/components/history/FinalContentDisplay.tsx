'use client'

import { useState, useEffect, useCallback } from 'react'
import { FormatContentDisplay, AudioPlayer } from '@/components/content-display'
import { isStructuredTextContent } from '@/types/text-content'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'
import type { AudioFileMetadata } from '@/types/database'

interface FinalContentDisplayProps {
  contentData: any
  infographicImage: {
    image_url: string
    storage_path: string
    prompt_used: string
    model: string
    mime_type: string
    generated_at: string
    news_id: string
    artifact_id: string
    text_response?: string | null
  } | null
  carouselStructure: any | null
  carouselCopy: any | null
  generatedImageUrls: string[] | null
  formatSpecName: string
  audioFile?: AudioFileMetadata | null
}

export function FinalContentDisplay({
  contentData,
  infographicImage,
  carouselStructure,
  carouselCopy,
  generatedImageUrls,
  formatSpecName,
  audioFile,
}: FinalContentDisplayProps) {
  const [currentSlide, setCurrentSlide] = useState(0)
  const [modalOpen, setModalOpen] = useState(false)
  const [modalImageIndex, setModalImageIndex] = useState(0)
  const [isDownloadingZip, setIsDownloadingZip] = useState(false)

  const totalSlides = generatedImageUrls?.length || 0

  // Keyboard navigation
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
    if (!generatedImageUrls || generatedImageUrls.length === 0) return
    setIsDownloadingZip(true)
    try {
      const JSZip = (await import('jszip')).default
      const zip = new JSZip()
      for (let i = 0; i < generatedImageUrls.length; i++) {
        const response = await fetch(generatedImageUrls[i])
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
  if (infographicImage) {
    return (
      <>
        <div className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-xl p-4 border border-purple-200 mb-4">
          <div className="flex items-center gap-2">
            <svg className="w-5 h-5 text-purple-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            <span className="font-bold text-neutral-900">Infographic</span>
            <span className="text-xs bg-purple-200 text-purple-700 px-2 py-0.5 rounded-full font-semibold">
              1080 x 1920
            </span>
          </div>
        </div>

        <div className="flex justify-center">
          <div
            className="relative group max-w-sm w-full rounded-xl overflow-hidden border border-neutral-200 bg-white shadow-sm cursor-pointer"
            onClick={() => openModal(0)}
          >
            <img
              src={infographicImage.image_url}
              alt="Generated infographic"
              className="w-full h-auto"
              style={{ aspectRatio: '9/16' }}
            />
            <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  handleDownloadSingle(infographicImage.image_url, 'infographic.png')
                }}
                className="px-4 py-2 bg-white text-neutral-900 rounded-lg text-sm font-semibold hover:bg-neutral-100 transition-colors flex items-center gap-2"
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
                className="px-4 py-2 bg-white/90 text-neutral-900 rounded-lg text-sm font-semibold hover:bg-white transition-colors flex items-center gap-2"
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
                src={infographicImage.image_url}
                alt="Infographic full size"
                className="max-h-[90vh] max-w-[90vw] object-contain rounded-lg"
              />
              <button
                onClick={() => handleDownloadSingle(infographicImage.image_url, 'infographic.png')}
                className="px-4 py-2 bg-white text-neutral-900 rounded-lg text-sm font-semibold hover:bg-neutral-100 transition-colors flex items-center gap-2"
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

  // ===== B) CAROUSEL WITH IMAGES =====
  if (generatedImageUrls && generatedImageUrls.length > 0) {
    return (
      <>
        <div className="bg-gradient-to-br from-brand/5 to-brand/10 rounded-xl p-4 border border-brand/20 mb-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              <span className="font-bold text-neutral-900">Carousel</span>
              <span className="text-xs bg-brand/20 text-brand px-2 py-0.5 rounded-full font-semibold">
                {totalSlides} slides
              </span>
            </div>
            <button
              onClick={handleDownloadZip}
              disabled={isDownloadingZip}
              className="px-3 py-1.5 bg-brand text-white rounded-lg text-sm font-semibold hover:bg-brand/90 transition-colors flex items-center gap-2 disabled:opacity-50"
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
            {/* Current slide */}
            <div
              className="rounded-xl overflow-hidden border border-neutral-200 bg-white shadow-sm cursor-pointer"
              onClick={() => openModal(currentSlide)}
            >
              <img
                src={generatedImageUrls[currentSlide]}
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
            <span className="text-sm font-semibold text-neutral-700">
              {currentSlide + 1} / {totalSlides}
            </span>
          </div>

          {/* Thumbnail strip */}
          {totalSlides > 1 && (
            <div className="mt-3 flex gap-2 overflow-x-auto pb-2 max-w-full">
              {generatedImageUrls.map((url, i) => (
                <button
                  key={i}
                  onClick={() => setCurrentSlide(i)}
                  className={`flex-shrink-0 w-14 h-14 rounded-lg overflow-hidden border-2 transition-all ${
                    i === currentSlide
                      ? 'border-brand shadow-md'
                      : 'border-neutral-200 hover:border-neutral-400'
                  }`}
                >
                  <img src={url} alt={`Slide ${i + 1}`} className="w-full h-full object-cover" />
                </button>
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
                  src={generatedImageUrls[modalImageIndex]}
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
                    generatedImageUrls[modalImageIndex],
                    `slide-${modalImageIndex + 1}.png`
                  )}
                  className="px-4 py-2 bg-white text-neutral-900 rounded-lg text-sm font-semibold hover:bg-neutral-100 transition-colors flex items-center gap-2"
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

  // ===== C) CAROUSEL WITHOUT IMAGES =====
  if (carouselStructure || carouselCopy) {
    return null
  }

  // ===== D) REGULAR CONTENT (text/video/audio) =====

  // D1) Structured text content — use FormatContentDisplay
  if (contentData && isStructuredTextContent(contentData)) {
    return (
      <FormatContentDisplay
        content={contentData}
        formatSpecName={formatSpecName}
      />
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
  return (
    <div className="bg-neutral-50 rounded-xl p-6 border border-neutral-200">
      {!contentData && (
        <p className="text-neutral-500">No content available</p>
      )}

      {/* String content or body property */}
      {contentData && (typeof contentData === 'string' || contentData.body) && (
        <pre className="whitespace-pre-wrap font-sans text-neutral-800 leading-relaxed">
          {typeof contentData === 'string' ? contentData : contentData.body}
        </pre>
      )}

      {/* Graphic format - slides */}
      {contentData && contentData.slides && Array.isArray(contentData.slides) && (
        <div className="space-y-4">
          {contentData.title && (
            <h3 className="text-lg font-bold text-neutral-900 mb-4">{contentData.title}</h3>
          )}
          {contentData.slides.map((slide: any, idx: number) => (
            <div key={idx} className="p-4 bg-white rounded-lg border border-neutral-200">
              <div className="flex items-center gap-2 mb-2">
                <span className="px-2 py-1 bg-brand/10 text-brand rounded text-xs font-semibold">
                  Slide {idx + 1}
                </span>
              </div>
              {slide.headline && (
                <h4 className="font-bold text-neutral-900 mb-2">{slide.headline}</h4>
              )}
              {slide.body_text && (
                <p className="text-neutral-700 mb-2">{slide.body_text}</p>
              )}
              {slide.visual_description && (
                <p className="text-sm text-neutral-500 italic">Visual: {slide.visual_description}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Video format - beats */}
      {contentData && contentData.beats && Array.isArray(contentData.beats) && (
        <div className="space-y-4">
          {contentData.beats.map((beat: any, idx: number) => (
            <div key={idx} className="p-4 bg-white rounded-lg border border-neutral-200">
              <div className="flex items-center gap-2 mb-2">
                <span className="px-2 py-1 bg-purple-100 text-purple-700 rounded text-xs font-semibold">
                  Beat {idx + 1}
                </span>
                {beat.timing && (
                  <span className="text-xs text-neutral-500">{beat.timing}</span>
                )}
              </div>
              {beat.narration && (
                <p className="text-neutral-800 mb-2">{beat.narration}</p>
              )}
              {beat.visuals && (
                <p className="text-sm text-neutral-500 italic">Visuals: {beat.visuals}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Audio format — handled by D1.5 route above; legacy fallback for old flat-segment content */}
      {contentData && contentData.segments && Array.isArray(contentData.segments) && !isAudioScriptOutput(contentData) && (
        <div className="space-y-4">
          {contentData.segments.map((segment: any, idx: number) => (
            <div key={idx} className="p-4 bg-white rounded-lg border border-neutral-200">
              <div className="flex items-center gap-2 mb-2">
                <span className="px-2 py-1 bg-green-100 text-green-700 rounded text-xs font-semibold">
                  Segment {idx + 1}
                </span>
                {segment.duration && (
                  <span className="text-xs text-neutral-500">{segment.duration}</span>
                )}
              </div>
              {segment.script && (
                <p className="text-neutral-800">{segment.script}</p>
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
              <h4 className="font-bold text-neutral-900 mb-2">Introduction</h4>
              <p className="text-neutral-700">{contentData.introduction.hook || contentData.introduction}</p>
            </div>
          )}
          {contentData.sections.map((section: any, idx: number) => (
            <div key={idx} className="p-4 bg-white rounded-lg border border-neutral-200">
              <h4 className="font-bold text-neutral-900 mb-2">{section.heading || `Section ${idx + 1}`}</h4>
              <p className="text-neutral-700">{section.content || section.body}</p>
            </div>
          ))}
          {contentData.conclusion && (
            <div className="mt-4">
              <h4 className="font-bold text-neutral-900 mb-2">Conclusion</h4>
              <p className="text-neutral-700">{contentData.conclusion.summary || contentData.conclusion}</p>
            </div>
          )}
        </div>
      )}

      {/* Fallback for unknown formats */}
      {contentData &&
       typeof contentData !== 'string' &&
       !contentData.body &&
       !contentData.slides &&
       !contentData.beats &&
       !contentData.segments &&
       !contentData.sections && (
        <pre className="whitespace-pre-wrap font-sans text-neutral-800 leading-relaxed text-sm">
          {JSON.stringify(contentData, null, 2)}
        </pre>
      )}
    </div>
  )
}
