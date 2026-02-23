'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { VoiceUploader } from './VoiceUploader'
import { Mic, Trash2, Loader2, Link2, Unlink } from 'lucide-react'
import type { ClonedVoice } from '@/types/database'

interface VoiceManagerProps {
  brandKitVoiceId?: string | null
}

export function VoiceManager({ brandKitVoiceId }: VoiceManagerProps) {
  const [voices, setVoices] = useState<ClonedVoice[]>([])
  const [loading, setLoading] = useState(true)
  const [showUploader, setShowUploader] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [linkingId, setLinkingId] = useState<string | null>(null)

  useEffect(() => {
    loadVoices()
  }, [])

  const loadVoices = async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/voices')
      if (res.ok) {
        const data = await res.json()
        setVoices(data)
      }
    } catch (err) {
      console.error('Failed to load voices:', err)
    } finally {
      setLoading(false)
    }
  }

  const handleDelete = async (voice: ClonedVoice) => {
    if (!confirm(`Delete "${voice.name}"? This cannot be undone.`)) return

    setDeletingId(voice.id)
    try {
      const res = await fetch(`/api/voices/${voice.id}`, { method: 'DELETE' })
      if (res.ok) {
        setVoices(prev => prev.filter(v => v.id !== voice.id))
      }
    } catch (err) {
      console.error('Failed to delete voice:', err)
    } finally {
      setDeletingId(null)
    }
  }

  const handleToggleLink = async (voice: ClonedVoice) => {
    const isCurrentlyLinked = brandKitVoiceId === voice.id
    setLinkingId(voice.id)
    try {
      const res = await fetch(`/api/voices/${voice.id}/link`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ linked: !isCurrentlyLinked }),
      })
      if (res.ok) {
        // Trigger a page-level refresh to update brandKitVoiceId
        window.location.reload()
      }
    } catch (err) {
      console.error('Failed to link/unlink voice:', err)
    } finally {
      setLinkingId(null)
    }
  }

  const handleUploadSuccess = () => {
    setShowUploader(false)
    loadVoices()
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )
  }

  // Show uploader
  if (showUploader) {
    return (
      <VoiceUploader
        onSuccess={handleUploadSuccess}
        onCancel={() => setShowUploader(false)}
      />
    )
  }

  // Empty state
  if (voices.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <Mic className="w-12 h-12 text-muted-foreground/40 mb-4" />
        <h3 className="text-lg font-display font-semibold text-foreground mb-2">
          No cloned voices yet
        </h3>
        <p className="text-sm text-muted-foreground mb-6 text-center max-w-md">
          Upload or record a voice sample to create your brand voice.
          Your cloned voice will be available in the content wizard and automations.
        </p>
        <Button size="sm" onClick={() => setShowUploader(true)}>
          <Mic className="w-4 h-4 mr-2" />
          Create Voice Clone
        </Button>
      </div>
    )
  }

  // Voice list
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {voices.length} cloned voice{voices.length !== 1 ? 's' : ''}
        </p>
        <Button size="sm" onClick={() => setShowUploader(true)}>
          <Mic className="w-4 h-4 mr-2" />
          Create Voice Clone
        </Button>
      </div>

      <div className="grid gap-4">
        {voices.map(voice => {
          const isLinked = brandKitVoiceId === voice.id
          const isDeleting = deletingId === voice.id
          const isLinking = linkingId === voice.id

          return (
            <div
              key={voice.id}
              className={`rounded-lg border p-4 ${
                isLinked ? 'border-primary/30 bg-primary/5' : 'bg-card'
              }`}
            >
              <div className="flex items-start justify-between">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <h4 className="font-medium text-foreground">{voice.name}</h4>
                    <Badge
                      variant={voice.status === 'ready' ? 'default' : voice.status === 'failed' ? 'destructive' : 'secondary'}
                      className="text-xs"
                    >
                      {voice.status}
                    </Badge>
                    {isLinked && (
                      <Badge variant="outline" className="text-xs border-primary/30 text-primary">
                        Brand Voice
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Created {new Date(voice.created_at).toLocaleDateString()}
                    {voice.sample_duration_seconds && ` \u00B7 ${Math.round(voice.sample_duration_seconds)}s sample`}
                  </p>
                  {voice.error_message && (
                    <p className="text-xs text-destructive mt-1">{voice.error_message}</p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {/* Link/Unlink to brand kit */}
                  {voice.status === 'ready' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleToggleLink(voice)}
                      disabled={isLinking}
                      title={isLinked ? 'Unlink from brand kit' : 'Link to brand kit'}
                    >
                      {isLinking ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : isLinked ? (
                        <Unlink className="w-4 h-4" />
                      ) : (
                        <Link2 className="w-4 h-4" />
                      )}
                    </Button>
                  )}

                  {/* Delete */}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleDelete(voice)}
                    disabled={isDeleting}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    {isDeleting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Trash2 className="w-4 h-4" />
                    )}
                  </Button>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
