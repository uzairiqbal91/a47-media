'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Loader2, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import type { ElevenLabsModel } from '@/types/database'

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$/
const VOICE_ID_REGEX = /^[a-zA-Z0-9]{15,30}$/

function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30)
}

interface AddVoiceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: (voice: { slug: string; name: string }) => void
  userId: string
}

export function AddVoiceDialog({ open, onOpenChange, onSuccess, userId }: AddVoiceDialogProps) {
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugManual, setSlugManual] = useState(false)
  const [voiceId, setVoiceId] = useState('')
  const [model, setModel] = useState<ElevenLabsModel>('eleven_multilingual_v2')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [slugError, setSlugError] = useState<string | null>(null)
  const [voiceIdError, setVoiceIdError] = useState<string | null>(null)
  const isSubmittingRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)

  // Reset form when dialog closes
  useEffect(() => {
    if (!open) {
      setName('')
      setSlug('')
      setSlugManual(false)
      setVoiceId('')
      setModel('eleven_multilingual_v2')
      setSlugError(null)
      setVoiceIdError(null)
      setIsSubmitting(false)
      isSubmittingRef.current = false
    }
  }, [open])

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

  function handleVoiceIdChange(value: string) {
    setVoiceId(value.trim())
    setVoiceIdError(null)
  }

  const isValid = name.trim().length > 0
    && slug.length >= 2
    && SLUG_REGEX.test(slug)
    && VOICE_ID_REGEX.test(voiceId)

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmittingRef.current || !isValid) return

    // Client-side voice ID format check
    if (!VOICE_ID_REGEX.test(voiceId)) {
      setVoiceIdError('Voice ID must be 15-30 alphanumeric characters')
      return
    }

    isSubmittingRef.current = true
    setIsSubmitting(true)

    const controller = new AbortController()
    abortRef.current = controller

    try {
      const res = await fetch('/api/video-voices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          slug,
          elevenlabs_voice_id: voiceId,
          elevenlabs_model: model,
        }),
        signal: controller.signal,
      })

      if (!res.ok) {
        const body = await res.json()
        if (res.status === 409) {
          setSlugError(body.error || 'This slug is already taken')
        } else if (res.status === 400 && typeof body.error === 'string' && body.error.includes('Voice ID')) {
          setVoiceIdError(body.error)
        } else {
          const msg = typeof body.error === 'string' ? body.error : 'Failed to register voice'
          toast.error(msg)
        }
        return
      }

      const { voice } = await res.json()
      toast.success('Voice registered', {
        description: `${name.trim()} has been added to your voice library.`,
      })
      onSuccess({ slug: voice.slug, name: voice.name })
      onOpenChange(false)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      toast.error('Network error. Please try again.')
    } finally {
      isSubmittingRef.current = false
      setIsSubmitting(false)
    }
  }, [name, slug, voiceId, model, isValid, onSuccess, onOpenChange])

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
          <DialogTitle className="font-display text-xl font-bold">Add Voice</DialogTitle>
          <DialogDescription>
            Register an ElevenLabs voice for video narration.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Name */}
          <div className="space-y-1.5">
            <Label htmlFor="voice-name" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              Name
            </Label>
            <Input
              id="voice-name"
              placeholder="e.g., Emma (British)"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              className="h-11"
              maxLength={100}
            />
          </div>

          {/* Slug */}
          <div className="space-y-1.5">
            <Label htmlFor="voice-slug" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              Slug
            </Label>
            <Input
              id="voice-slug"
              placeholder="e.g., emma"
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

          {/* ElevenLabs Voice ID */}
          <div className="space-y-1.5">
            <Label htmlFor="voice-id" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              ElevenLabs Voice ID
            </Label>
            <Input
              id="voice-id"
              placeholder="e.g., TX3LPaxmHKxFdv7VOQHJ"
              value={voiceId}
              onChange={(e) => handleVoiceIdChange(e.target.value)}
              className="h-11 font-mono text-sm"
              maxLength={30}
            />
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              Find this in your{' '}
              <a
                href="https://elevenlabs.io/app/voice-lab"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline inline-flex items-center gap-0.5"
              >
                ElevenLabs dashboard
                <ExternalLink className="h-3 w-3" />
              </a>
              {' '}under Voices &gt; Voice Settings
            </p>
            {voiceIdError && (
              <p className="text-xs text-destructive mt-1" aria-live="polite">
                {voiceIdError}
              </p>
            )}
          </div>

          {/* Model */}
          <div className="space-y-1.5">
            <Label htmlFor="voice-model" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              Model
            </Label>
            <Select value={model} onValueChange={(v) => setModel(v as ElevenLabsModel)}>
              <SelectTrigger className="h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="eleven_multilingual_v2">Multilingual v2 (recommended)</SelectItem>
                <SelectItem value="eleven_flash_v2_5">Flash v2.5 (faster)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleClose(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || !isValid}>
              {isSubmitting ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Validating...</>
              ) : (
                'Register Voice'
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
