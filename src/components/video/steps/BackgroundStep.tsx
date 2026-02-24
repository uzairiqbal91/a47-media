'use client'

import { useState, useRef } from 'react'
import Image from 'next/image'
import { Button } from '@/components/ui/button'
import { Loader2, Upload, X, AlertCircle, ImageIcon } from 'lucide-react'
import type { VideoWizardData } from '@/types/video'

interface BackgroundStepProps {
  wizardData: VideoWizardData
  updateWizardData: (updates: Partial<VideoWizardData>) => void
  uploading: boolean
  error: string | null
  onUpload: (file: File) => Promise<string | null>
}

export function BackgroundStep({
  wizardData,
  updateWizardData,
  uploading,
  error,
  onUpload,
}: BackgroundStepProps) {
  const [preview, setPreview] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setLocalError(null)

    if (!file.type.startsWith('image/')) {
      setLocalError('Please select an image file')
      return
    }

    if (file.size > 10 * 1024 * 1024) {
      setLocalError('File size must be less than 10MB')
      return
    }

    // Preview
    const reader = new FileReader()
    reader.onloadend = () => setPreview(reader.result as string)
    reader.readAsDataURL(file)

    // Upload
    const url = await onUpload(file)
    if (url) {
      updateWizardData({ backgroundUrl: url })
    }
  }

  const handleRemove = () => {
    setPreview(null)
    updateWizardData({ backgroundUrl: null })
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const displayError = localError || error

  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg text-foreground mb-1">
          Background Image
        </h3>
        <p className="text-sm text-muted-foreground">
          Upload a custom background or skip to use the default
        </p>
      </div>

      {/* Preview / Upload Area */}
      {preview || wizardData.backgroundUrl ? (
        <div className="relative rounded-lg overflow-hidden border bg-muted">
          <div className="relative aspect-video">
            <Image
              src={preview || wizardData.backgroundUrl!}
              alt="Background preview"
              fill
              className="object-cover"
            />
          </div>
          <button
            onClick={handleRemove}
            className="absolute top-2 right-2 p-1.5 rounded-full bg-card/90 hover:bg-card border shadow-sm transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
          {wizardData.backgroundUrl && (
            <div className="absolute bottom-2 left-2">
              <span className="text-xs font-medium bg-primary/90 text-white px-2 py-1 rounded">
                Uploaded
              </span>
            </div>
          )}
        </div>
      ) : (
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="w-full border-2 border-dashed rounded-lg p-12 flex flex-col items-center gap-3 text-center hover:border-primary/50 hover:bg-muted/50 transition-all"
        >
          {uploading ? (
            <>
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
              <p className="text-sm text-muted-foreground">Uploading...</p>
            </>
          ) : (
            <>
              <ImageIcon className="w-8 h-8 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium text-foreground">Click to upload</p>
                <p className="text-xs text-muted-foreground">PNG, JPG up to 10MB</p>
              </div>
            </>
          )}
        </button>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />

      {displayError && (
        <div className="flex items-center gap-2 text-sm text-destructive bg-destructive/5 border border-destructive/20 rounded-lg p-3">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          {displayError}
        </div>
      )}

      <p className="text-xs text-muted-foreground text-center">
        This step is optional. You can skip it to use the default background.
      </p>
    </div>
  )
}
