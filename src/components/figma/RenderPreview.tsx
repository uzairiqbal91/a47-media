'use client'

import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Download, RefreshCw, X, Loader2, AlertCircle } from 'lucide-react'

interface RenderPreviewProps {
  isOpen: boolean
  onClose: () => void
  imageUrl: string | null
  onRenderAgain: () => void
}

export function RenderPreview({ isOpen, onClose, imageUrl, onRenderAgain }: RenderPreviewProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const blobUrlRef = useRef<string | null>(null)
  const [isImageLoading, setIsImageLoading] = useState(true)
  const [imageError, setImageError] = useState(false)
  const [isDownloading, setIsDownloading] = useState(false)
  const [retryCount, setRetryCount] = useState(0)

  // Stable cache-busted URL — only changes when imageUrl or retryCount changes
  // Data URLs (from client-side Konva export) don't need cache-busting
  const displayUrl = useMemo(() => {
    if (!imageUrl) return null
    if (imageUrl.startsWith('data:')) return imageUrl
    return `${imageUrl}${imageUrl.includes('?') ? '&' : '?'}t=${Date.now()}`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageUrl, retryCount])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (isOpen) {
      setIsImageLoading(true)
      setImageError(false)
      dialog.showModal()
    } else {
      dialog.close()
    }
  }, [isOpen])

  // Cleanup blob URL on unmount or when imageUrl changes
  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current)
        blobUrlRef.current = null
      }
    }
  }, [imageUrl])

  const handleDownload = useCallback(async () => {
    if (!imageUrl) return
    setIsDownloading(true)

    try {
      let blobUrl: string

      if (imageUrl.startsWith('data:')) {
        // Convert data URL to blob without fetch (more reliable for large images)
        const [header, base64] = imageUrl.split(',')
        const mime = header.match(/:(.*?);/)?.[1] || 'image/png'
        const binary = atob(base64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i)
        }
        const blob = new Blob([bytes], { type: mime })
        blobUrl = URL.createObjectURL(blob)
      } else {
        // Use fetch → blob to handle cross-origin Supabase URLs
        const res = await fetch(imageUrl)
        if (!res.ok) throw new Error('Failed to fetch image')
        const blob = await res.blob()
        blobUrl = URL.createObjectURL(blob)
      }

      // Cleanup previous blob URL
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current)
      }
      blobUrlRef.current = blobUrl

      const link = document.createElement('a')
      link.href = blobUrl
      link.download = `rendered-graphic-${Date.now()}.png`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
    } catch {
      // Fallback: open in new tab
      window.open(imageUrl, '_blank')
    } finally {
      setIsDownloading(false)
    }
  }, [imageUrl])

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      className="bg-transparent backdrop:bg-black/50 p-0 max-w-3xl w-full rounded-lg"
    >
      <div className="rounded-lg border bg-card shadow-lg p-6">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-lg font-display font-bold text-foreground">Your Rendered Graphic</h3>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-muted transition-colors"
          >
            <X className="w-5 h-5 text-muted-foreground" />
          </button>
        </div>

        <div className="space-y-6">
          {displayUrl && (
            <div className="relative rounded-lg overflow-hidden bg-muted border transition-all duration-300">
              {isImageLoading && !imageError && (
                <div className="flex items-center justify-center py-20">
                  <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
                </div>
              )}

              {imageError && (
                <div className="flex flex-col items-center justify-center py-16 gap-3">
                  <AlertCircle className="w-10 h-10 text-muted-foreground/40" />
                  <p className="text-sm text-muted-foreground">Failed to load image</p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setImageError(false)
                      setIsImageLoading(true)
                      setRetryCount(c => c + 1)
                    }}
                  >
                    Retry
                  </Button>
                </div>
              )}

              {!imageError && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={displayUrl}
                  alt="Rendered graphic"
                  className="w-full h-auto transition-opacity duration-300"
                  style={{ opacity: isImageLoading ? 0 : 1, position: isImageLoading ? 'absolute' : 'relative' }}
                  onLoad={() => setIsImageLoading(false)}
                  onError={() => {
                    setIsImageLoading(false)
                    setImageError(true)
                  }}
                />
              )}
            </div>
          )}

          <div className="flex gap-3">
            <Button
              onClick={handleDownload}
              disabled={isDownloading || isImageLoading || imageError}
              className="flex-1 gap-2"
            >
              {isDownloading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              {isDownloading ? 'Downloading...' : 'Download PNG'}
            </Button>
            <Button variant="outline" onClick={onRenderAgain} className="gap-2">
              <RefreshCw className="w-4 h-4" />
              Render Another
            </Button>
          </div>
        </div>
      </div>
    </dialog>
  )
}
