'use client'

import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/LegacyButton'

interface RenderPreviewProps {
  isOpen: boolean
  onClose: () => void
  imageUrl: string | null
  onRenderAgain: () => void
}

export function RenderPreview({ isOpen, onClose, imageUrl, onRenderAgain }: RenderPreviewProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (isOpen) {
      dialog.showModal()
    } else {
      dialog.close()
    }
  }, [isOpen])

  const handleDownload = () => {
    if (!imageUrl) return
    const link = document.createElement('a')
    link.href = imageUrl
    link.download = `figma-render-${Date.now()}.png`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      className="bg-transparent backdrop:bg-black/50 p-0 max-w-3xl w-full rounded-2xl"
    >
      <div className="bg-white/90 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg p-6">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-lg font-bold text-neutral-900">Your Rendered Graphic</h3>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-neutral-100 transition-colors"
          >
            <svg className="w-5 h-5 text-neutral-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="space-y-6">
          {imageUrl && (
            <div className="relative rounded-xl overflow-hidden bg-neutral-100 border border-neutral-200 transition-all duration-300">
              <img
                src={imageUrl}
                alt="Rendered graphic"
                className="w-full h-auto"
              />
            </div>
          )}

          <div className="flex gap-3">
            <Button
              variant="primary"
              size="md"
              onClick={handleDownload}
              fullWidth
              leftIcon={
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
              }
            >
              Download PNG
            </Button>
            <Button
              variant="outline"
              size="md"
              onClick={onRenderAgain}
              leftIcon={
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              }
            >
              Render Another
            </Button>
          </div>
        </div>
      </div>
    </dialog>
  )
}
