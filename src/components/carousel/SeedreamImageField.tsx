'use client'

import { useState, useCallback, useRef } from 'react'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Sparkles, Loader2, Upload, Image as ImageIcon, AlertCircle } from 'lucide-react'

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB — client-side compression handles reduction to ~3.5MB before upload
const UPLOAD_LIMIT = 3.5 * 1024 * 1024  // 3.5MB — compress before hitting Vercel's 4.5MB API route limit

/** Compress image client-side to stay under Vercel's body limit */
function compressImage(file: File, maxBytes: number): Promise<File> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      // Scale down if very large (max 2048px on longest side)
      const maxDim = 2048
      let { width, height } = img
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height)
        width = Math.round(width * scale)
        height = Math.round(height * scale)
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0, width, height)
      // Try quality levels until under limit
      const tryQuality = (q: number) => {
        canvas.toBlob(
          (blob) => {
            if (!blob) return reject(new Error('Compression failed'))
            if (blob.size <= maxBytes || q <= 0.3) {
              resolve(new File([blob], file.name, { type: 'image/jpeg' }))
            } else {
              tryQuality(q - 0.1)
            }
          },
          'image/jpeg',
          q
        )
      }
      tryQuality(0.85)
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Failed to load image')) }
    img.src = url
  })
}

interface GeneratedImage {
  url: string
  prompt: string
}

interface SeedreamImageFieldProps {
  currentImageUrl: string | null
  onImageSelect: (url: string) => void
  /** Compact layout for narrow panels (e.g. 240px properties panel) */
  compact?: boolean
}

export function SeedreamImageField({ currentImageUrl, onImageSelect, compact = false }: SeedreamImageFieldProps) {
  const [prompt, setPrompt] = useState('')
  const [isGenerating, setIsGenerating] = useState(false)
  const [history, setHistory] = useState<GeneratedImage[]>([])
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [remaining, setRemaining] = useState<number | null>(null)

  // Upload state
  const [isUploading, setIsUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleGenerate = useCallback(async () => {
    if (!prompt.trim() || isGenerating) return

    setIsGenerating(true)
    setError(null)

    try {
      const res = await fetch('/api/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.trim() }),
      })

      const data = await res.json()

      if (!res.ok) {
        setError(data.error || 'Image generation failed')
        return
      }

      const newImage: GeneratedImage = { url: data.image_url, prompt: prompt.trim() }
      setHistory(prev => [newImage, ...prev].slice(0, 4))
      setSelectedIndex(0)
      setRemaining(data.remaining)
      onImageSelect(data.image_url)
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setIsGenerating(false)
    }
  }, [prompt, isGenerating, onImageSelect])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      handleGenerate()
    }
  }

  const handleSelectHistory = (index: number) => {
    setSelectedIndex(index)
    onImageSelect(history[index].url)
  }

  const handleFileUpload = useCallback(async (file: File) => {
    setUploadError(null)

    // Client-side type validation
    if (!ALLOWED_TYPES.includes(file.type)) {
      const isHeic = file.name?.toLowerCase().endsWith('.heic') || file.name?.toLowerCase().endsWith('.heif')
      setUploadError(
        isHeic
          ? 'HEIC files are not supported. On iPhone, go to Settings > Camera > Formats > Most Compatible, or share the photo as JPEG.'
          : 'File must be JPEG, PNG, or WebP.'
      )
      return
    }

    // Client-side size validation
    if (file.size > MAX_FILE_SIZE) {
      setUploadError(`File must be under ${MAX_FILE_SIZE / (1024 * 1024)} MB.`)
      return
    }

    setIsUploading(true)

    try {
      // Compress if over Vercel's body limit
      let uploadFile = file
      if (file.size > UPLOAD_LIMIT) {
        uploadFile = await compressImage(file, UPLOAD_LIMIT)
      }

      const formData = new FormData()
      formData.append('file', uploadFile)

      const res = await fetch('/api/carousel/upload-image', {
        method: 'POST',
        body: formData,
      })

      const data = await res.json()

      if (!res.ok) {
        setUploadError(data.error || 'Upload failed')
        return
      }

      setUploadedPreviewUrl(data.image_url)
      onImageSelect(data.image_url)
    } catch {
      setUploadError('Network error. Please try again.')
    } finally {
      setIsUploading(false)
    }
  }, [onImageSelect])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFileUpload(file)
  }, [handleFileUpload])

  const handleFileInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) handleFileUpload(file)
    // Reset input so the same file can be re-selected
    e.target.value = ''
  }, [handleFileUpload])

  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'}>
      {!compact && (
        <label className="text-sm font-medium text-foreground flex items-center gap-1.5">
          <ImageIcon className="w-4 h-4" />
          Slide Image
        </label>
      )}

      <Tabs defaultValue={currentImageUrl ? 'current' : 'generate'} className="w-full">
        <TabsList className="w-full">
          <TabsTrigger value="current" className={compact ? 'flex-1 text-[10px] px-1' : 'flex-1 text-xs'}>
            Current
          </TabsTrigger>
          <TabsTrigger value="generate" className={compact ? 'flex-1 text-[10px] px-1 gap-0.5' : 'flex-1 text-xs'}>
            <Sparkles className={compact ? 'w-2.5 h-2.5' : 'w-3 h-3 mr-1'} />
            {compact ? 'AI' : 'AI Generate'}
          </TabsTrigger>
          <TabsTrigger value="upload" className={compact ? 'flex-1 text-[10px] px-1 gap-0.5' : 'flex-1 text-xs'}>
            <Upload className={compact ? 'w-2.5 h-2.5' : 'w-3 h-3 mr-1'} />
            Upload
          </TabsTrigger>
        </TabsList>

        <TabsContent value="current">
          {currentImageUrl ? (
            <div className="rounded-lg overflow-hidden border bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={currentImageUrl}
                alt="Current slide image"
                className={compact ? 'w-full h-auto max-h-28 object-contain' : 'w-full h-auto max-h-48 object-contain'}
              />
            </div>
          ) : (
            <div className={compact ? 'rounded-lg border border-dashed bg-muted/50 p-3 text-center' : 'rounded-lg border border-dashed bg-muted/50 p-6 text-center'}>
              <p className={compact ? 'text-[10px] text-muted-foreground' : 'text-sm text-muted-foreground'}>No image assigned</p>
            </div>
          )}
        </TabsContent>

        <TabsContent value="generate" className={compact ? 'space-y-2' : 'space-y-3'}>
          {/* Prompt input */}
          <div>
            <textarea
              value={prompt}
              onChange={e => setPrompt(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={compact ? 'Describe the image...' : "Describe the image you want (e.g., 'A professional office setting with warm lighting')"}
              className={compact
                ? 'w-full px-2 py-1.5 text-[11px] rounded-lg border bg-background resize-none focus:outline-none focus:ring-2 focus:ring-primary/50'
                : 'w-full px-3 py-2 text-sm rounded-lg border bg-background resize-none focus:outline-none focus:ring-2 focus:ring-primary/50'
              }
              rows={compact ? 2 : 3}
              disabled={isGenerating}
            />
            {!compact && (
              <p className="text-xs text-muted-foreground mt-1" suppressHydrationWarning>
                {typeof window !== 'undefined' && navigator.platform?.includes('Mac') ? '⌘' : 'Ctrl'}+Enter to generate
              </p>
            )}
          </div>

          {/* Generate button */}
          <button
            onClick={handleGenerate}
            disabled={isGenerating || !prompt.trim()}
            className={compact
              ? 'w-full px-3 py-1.5 bg-primary text-white rounded-lg text-[11px] font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5'
              : 'w-full px-4 py-2 bg-primary text-white rounded-lg text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2'
            }
          >
            {isGenerating ? (
              <>
                <Loader2 className={compact ? 'w-3 h-3 animate-spin' : 'w-4 h-4 animate-spin'} />
                {compact ? 'Generating...' : 'Generating...'}
              </>
            ) : (
              <>
                <Sparkles className={compact ? 'w-3 h-3' : 'w-4 h-4'} />
                Generate
              </>
            )}
          </button>

          {/* Error message */}
          {error && (
            <div className="rounded-lg bg-destructive/5 border border-destructive/20 px-3 py-2">
              <p className="text-sm text-destructive">{error}</p>
            </div>
          )}

          {/* Rate limit counter */}
          {remaining !== null && (
            <p className={`text-xs ${remaining <= 5 ? 'text-amber-600 font-medium' : 'text-muted-foreground'}`}>
              {remaining} generation{remaining !== 1 ? 's' : ''} remaining today
            </p>
          )}

          {/* Gallery strip */}
          {history.length > 0 && (
            <div className="space-y-1.5">
              <p className={compact ? 'text-[10px] font-medium text-muted-foreground' : 'text-xs font-medium text-muted-foreground'}>Recent</p>
              <div className="flex gap-1.5 flex-wrap">
                {history.map((img, i) => (
                  <button
                    key={`${img.url}-${i}`}
                    onClick={() => handleSelectHistory(i)}
                    className={`flex-shrink-0 rounded-lg overflow-hidden border-2 transition-all ${
                      compact ? 'w-12 h-12' : 'w-16 h-16'
                    } ${
                      i === selectedIndex
                        ? 'border-primary shadow-md ring-2 ring-primary/20'
                        : 'border-transparent hover:border-foreground/20'
                    }`}
                    title={img.prompt}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={img.url} alt={`Generated ${i + 1}`} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Loading placeholder for first generation */}
          {isGenerating && history.length === 0 && (
            <div className={compact
              ? 'rounded-lg border border-dashed bg-muted/50 p-4 flex flex-col items-center gap-1.5'
              : 'rounded-lg border border-dashed bg-muted/50 p-8 flex flex-col items-center gap-2'
            }>
              <Loader2 className={compact ? 'w-5 h-5 animate-spin text-muted-foreground' : 'w-8 h-8 animate-spin text-muted-foreground'} />
              <p className={compact ? 'text-[11px] text-muted-foreground' : 'text-sm text-muted-foreground'}>Generating...</p>
              {!compact && <p className="text-xs text-muted-foreground">This typically takes 5-10 seconds</p>}
            </div>
          )}
        </TabsContent>

        <TabsContent value="upload" className={compact ? 'space-y-2' : 'space-y-3'}>
          {/* Upload success preview */}
          {uploadedPreviewUrl && !isUploading && (
            <div className="rounded-lg overflow-hidden border bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={uploadedPreviewUrl}
                alt="Uploaded image"
                className={compact ? 'w-full h-auto max-h-28 object-contain' : 'w-full h-auto max-h-48 object-contain'}
              />
              <p className={compact ? 'text-[10px] text-muted-foreground text-center py-1' : 'text-xs text-muted-foreground text-center py-1.5'}>Image applied</p>
            </div>
          )}

          {/* Drop zone */}
          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => !isUploading && fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-lg text-center cursor-pointer transition-all ${
              compact ? 'p-3' : 'p-6'
            } ${
              isUploading
                ? 'border-muted-foreground/20 bg-muted/30 cursor-wait'
                : dragOver
                  ? 'border-primary bg-primary/5'
                  : 'border-muted-foreground/20 hover:border-primary/40 hover:bg-muted/50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={handleFileInputChange}
            />

            {isUploading ? (
              <div className="flex flex-col items-center gap-1.5">
                <Loader2 className={compact ? 'w-5 h-5 animate-spin text-muted-foreground' : 'w-8 h-8 animate-spin text-muted-foreground'} />
                <p className={compact ? 'text-[11px] text-muted-foreground' : 'text-sm text-muted-foreground'}>Uploading...</p>
              </div>
            ) : (
              <>
                <Upload className={compact ? 'w-5 h-5 text-muted-foreground/30 mx-auto mb-1' : 'w-8 h-8 text-muted-foreground/30 mx-auto mb-2'} />
                <p className={compact ? 'text-[11px] font-medium text-foreground mb-0.5' : 'text-sm font-medium text-foreground mb-1'}>
                  {uploadedPreviewUrl ? 'Upload different' : (compact ? 'Drop or browse' : 'Drop image here or click to browse')}
                </p>
                <p className={compact ? 'text-[10px] text-muted-foreground' : 'text-xs text-muted-foreground'}>JPEG, PNG, WebP</p>
              </>
            )}
          </div>

          {/* Upload error */}
          {uploadError && (
            <div className="flex items-start gap-2 bg-destructive/5 border border-destructive/20 text-destructive px-3 py-2 rounded-lg text-sm">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              {uploadError}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
