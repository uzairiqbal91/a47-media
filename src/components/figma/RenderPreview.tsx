'use client'

import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Download, RefreshCw, X } from 'lucide-react'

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
          {imageUrl && (
            <div className="relative rounded-lg overflow-hidden bg-muted border transition-all duration-300">
              <img
                src={imageUrl}
                alt="Rendered graphic"
                className="w-full h-auto"
              />
            </div>
          )}

          <div className="flex gap-3">
            <Button onClick={handleDownload} className="flex-1 gap-2">
              <Download className="w-4 h-4" />
              Download PNG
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
