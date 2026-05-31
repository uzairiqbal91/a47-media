'use client'

/* eslint-disable @typescript-eslint/no-explicit-any */
import { Loader2, Share2 } from 'lucide-react'
import { FinalContentDisplay } from '@/components/history/FinalContentDisplay'

interface SocialMediaResultsPanelProps {
  contentType: string
  videoTaskId: string | null
  videoUrl: string | null
  imageUrl: string | null
  mediaError: string | null
  carouselRunId: string | null
  carouselCopy: any
  carouselGeneratedImageUrls: string[] | null
}

/**
 * Right-panel media output for the social-post flow: video-generating indicator,
 * carousel preview, video/image players with download + copy, error, and the
 * captions-only fallback. Rendered inside RightPanelLayout by Step1SelectArticle.
 */
export function SocialMediaResultsPanel({
  contentType,
  videoTaskId,
  videoUrl,
  imageUrl,
  mediaError,
  carouselRunId,
  carouselCopy,
  carouselGeneratedImageUrls,
}: SocialMediaResultsPanelProps) {
  return (
    <div className="space-y-4">
      {/* Video generating indicator */}
      {videoTaskId && !videoUrl && (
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

      {/* Carousel preview — reuses the same widget as library detail screen */}
      {carouselRunId && carouselCopy && (
        <FinalContentDisplay
          contentData={null}
          infographicImage={null}
          carouselStructure={null}
          carouselCopy={carouselCopy}
          generatedImageUrls={carouselGeneratedImageUrls || null}
          formatSpecName="graphic"
          isEditable={!!carouselCopy?.figma_template_mode}
          runId={carouselRunId}
        />
      )}

      {/* Video player */}
      {videoUrl && (
        <>
          <h3 className="text-sm font-semibold text-foreground font-sans">
            Generated Video
          </h3>
          <div className="rounded-xl overflow-hidden border border-border bg-black">
            <video
              src={videoUrl}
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
              href={videoUrl}
              download="social-post-video.mp4"
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 text-center px-3 py-2 rounded-lg bg-primary text-white text-sm font-sans font-medium hover:bg-primary/90 transition-colors"
            >
              Download Video
            </a>
            <button
              onClick={() => { navigator.clipboard.writeText(videoUrl) }}
              className="px-3 py-2 rounded-lg border border-border text-sm font-sans font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
            >
              Copy URL
            </button>
          </div>
        </>
      )}

      {/* Image preview — only for image content type, not video */}
      {imageUrl && contentType === 'image' && (
        <>
          <h3 className="text-sm font-semibold text-foreground font-sans">
            Generated Image
          </h3>
          <div className="rounded-xl overflow-hidden border border-border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageUrl}
              alt="Generated social post image"
              className="w-full h-auto object-cover"
            />
          </div>
          <div className="flex gap-2">
            <a
              href={imageUrl}
              download="social-post-image.png"
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 text-center px-3 py-2 rounded-lg bg-primary text-white text-sm font-sans font-medium hover:bg-primary/90 transition-colors"
            >
              Download Image
            </a>
            <button
              onClick={() => { navigator.clipboard.writeText(imageUrl) }}
              className="px-3 py-2 rounded-lg border border-border text-sm font-sans font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
            >
              Copy URL
            </button>
          </div>
        </>
      )}

      {/* Media generation error */}
      {mediaError && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/20 p-4">
          <h3 className="text-sm font-semibold text-red-600 dark:text-red-400 font-sans mb-1">
            {contentType === 'video' ? 'Video Generation Failed' : 'Image Generation Failed'}
          </h3>
          <p className="text-xs text-red-500 dark:text-red-400/80 font-sans">
            {mediaError}
          </p>
          <p className="text-xs text-muted-foreground font-sans mt-2">
            Your captions are still available on the left. You can try regenerating.
          </p>
        </div>
      )}

      {/* No media fallback — captions are on the left */}
      {!videoUrl && !videoTaskId && !imageUrl && !mediaError && !carouselRunId && (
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
  )
}
