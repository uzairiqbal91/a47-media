'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar'
import { Loader2, Upload, X, Info } from 'lucide-react'
import { toast } from 'sonner'

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$/
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const ALLOWED_EXTS = ['jpg', 'jpeg', 'png', 'webp']
const MAX_SIZE = 4 * 1024 * 1024

function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30)
}

interface AddPresenterDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: (presenter: { slug: string; name: string; thumbnail_url: string }) => void
  userId: string
}

export function AddPresenterDialog({ open, onOpenChange, onSuccess, userId }: AddPresenterDialogProps) {
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugManual, setSlugManual] = useState(false)
  const [gender, setGender] = useState<'male' | 'female'>('male')
  const [portraitFile, setPortraitFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [slugError, setSlugError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const isSubmittingRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)

  // Reset form when dialog closes
  useEffect(() => {
    if (!open) {
      setName('')
      setSlug('')
      setSlugManual(false)
      setGender('male')
      setPortraitFile(null)
      setSlugError(null)
      setIsSubmitting(false)
      isSubmittingRef.current = false
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      setPreviewUrl(null)
    }
  }, [open])

  // Clean up preview URL on unmount
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  function handleNameChange(value: string) {
    setName(value)
    if (!slugManual) {
      setSlug(generateSlug(value))
      setSlugError(null)
    }
  }

  function handleSlugChange(value: string) {
    setSlugManual(true)
    setSlug(value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30))
    setSlugError(null)
  }

  function validateFile(file: File): string | null {
    const ext = file.name.split('.').pop()?.toLowerCase() || ''
    if (!ALLOWED_TYPES.includes(file.type) || !ALLOWED_EXTS.includes(ext)) {
      return 'Portrait must be JPG, PNG, or WebP'
    }
    if (file.size > MAX_SIZE) {
      return 'Portrait must be under 4MB'
    }
    return null
  }

  function setFile(file: File) {
    const error = validateFile(file)
    if (error) {
      toast.error(error)
      return
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPortraitFile(file)
    setPreviewUrl(URL.createObjectURL(file))
  }

  function clearFile() {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPortraitFile(null)
    setPreviewUrl(null)
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) setFile(file)
  }

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) setFile(file)
    if (e.target) e.target.value = ''
  }

  const isValid = name.trim().length > 0 && slug.length >= 2 && SLUG_REGEX.test(slug) && portraitFile !== null

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmittingRef.current || !isValid) return
    isSubmittingRef.current = true
    setIsSubmitting(true)

    const controller = new AbortController()
    abortRef.current = controller

    try {
      const formData = new FormData()
      formData.append('name', name.trim())
      formData.append('slug', slug)
      formData.append('gender', gender)
      formData.append('portrait', portraitFile!)

      const res = await fetch('/api/presenters', {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      })

      if (!res.ok) {
        const body = await res.json()
        if (res.status === 409) {
          setSlugError(body.error || 'This slug is already taken')
        } else {
          toast.error(body.error || 'Failed to register presenter')
        }
        return
      }

      const { presenter } = await res.json()
      toast.success('Presenter registered', {
        description: `${name.trim()} has been added to your presenter library.`,
      })
      onSuccess({
        slug: presenter.slug,
        name: presenter.name,
        thumbnail_url: presenter.thumbnail_url,
      })
      onOpenChange(false)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      toast.error('Network error. Please try again.')
    } finally {
      isSubmittingRef.current = false
      setIsSubmitting(false)
    }
  }, [name, slug, gender, portraitFile, isValid, onSuccess, onOpenChange])

  function handleClose(open: boolean) {
    if (!open) {
      abortRef.current?.abort()
    }
    onOpenChange(open)
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-xl font-bold">Add Presenter</DialogTitle>
          <DialogDescription>
            Register a new presenter with a portrait photo for video generation.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Name */}
          <div className="space-y-1.5">
            <Label htmlFor="presenter-name" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              Name
            </Label>
            <Input
              id="presenter-name"
              placeholder="e.g., Sarah Chen"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              className="h-11"
              maxLength={100}
            />
          </div>

          {/* Slug */}
          <div className="space-y-1.5">
            <Label htmlFor="presenter-slug" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              Slug
            </Label>
            <Input
              id="presenter-slug"
              placeholder="e.g., sarah-chen"
              value={slug}
              onChange={(e) => handleSlugChange(e.target.value)}
              className="h-11 font-mono text-sm"
              maxLength={30}
            />
            {slug && !SLUG_REGEX.test(slug) && (
              <p className="text-xs text-destructive mt-1">
                Must be 2-30 characters: lowercase letters, numbers, and hyphens
              </p>
            )}
            {slugError && (
              <p className="text-xs text-destructive mt-1" aria-live="polite">
                {slugError}
              </p>
            )}
          </div>

          {/* Gender — required for TTS voice defaults and display */}
          <div className="space-y-1.5">
            <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              Gender
            </Label>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Gender">
              <button
                type="button"
                role="radio"
                aria-checked={gender === 'male'}
                onClick={() => setGender('male')}
                className={`h-11 rounded-xl border text-sm font-medium transition-all ${
                  gender === 'male'
                    ? 'border-primary bg-primary/5 text-foreground'
                    : 'border-border text-muted-foreground hover:border-primary/50'
                }`}
              >
                Male
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={gender === 'female'}
                onClick={() => setGender('female')}
                className={`h-11 rounded-xl border text-sm font-medium transition-all ${
                  gender === 'female'
                    ? 'border-primary bg-primary/5 text-foreground'
                    : 'border-border text-muted-foreground hover:border-primary/50'
                }`}
              >
                Female
              </button>
            </div>
          </div>

          {/* Portrait Upload */}
          <div className="space-y-1.5">
            <Label className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              Portrait Photo
            </Label>

            {portraitFile && previewUrl ? (
              <div className="flex items-center gap-3 p-3 rounded-xl border border-border bg-muted/30">
                <Avatar className="h-16 w-16">
                  <AvatarImage src={previewUrl} alt="Preview" />
                  <AvatarFallback>{name?.[0] || '?'}</AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{portraitFile.name}</p>
                  <p className="text-xs text-muted-foreground">{(portraitFile.size / 1024 / 1024).toFixed(1)} MB</p>
                </div>
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={clearFile}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click() }}
                onDrop={handleDrop}
                onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
                onDragLeave={() => setIsDragging(false)}
                className={`flex flex-col items-center justify-center gap-2 p-6 rounded-xl border-2 border-dashed transition-all cursor-pointer ${
                  isDragging ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'
                }`}
              >
                <Upload className="h-8 w-8 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">Drag & drop or click to upload</p>
                <p className="text-xs text-muted-foreground">JPG, PNG, or WebP, max 4MB</p>
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileSelect}
              className="hidden"
            />
          </div>

          {/* Photo guidelines */}
          <div className="flex gap-2 p-3 rounded-lg bg-muted/50 border border-border/50">
            <Info className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
            <ul className="text-xs text-muted-foreground space-y-0.5">
              <li>Clear, front-facing headshot</li>
              <li>Good lighting, neutral background</li>
              <li>No glasses, hats, or masks</li>
              <li>Min 512x512px, square preferred</li>
            </ul>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleClose(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || !isValid}>
              {isSubmitting ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Registering...</>
              ) : (
                'Register Presenter'
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
