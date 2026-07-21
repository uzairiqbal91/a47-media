'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { VoiceUploader } from './VoiceUploader'
import { Mic, Trash2, Loader2 } from 'lucide-react'
import type { ClonedVoice } from '@/types/database'

/**
 * @param onVoicesChanged optional callback fired after a clone is created or deleted, so an embedding
 *   surface (e.g. the workspace Brand Setup link picker) can refresh its own view of the voice list.
 */
export function VoiceManager({ onVoicesChanged }: { onVoicesChanged?: () => void } = {}) {
  const [voices, setVoices] = useState<ClonedVoice[]>([])
  const [loading, setLoading] = useState(true)
  const [showUploader, setShowUploader] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  useEffect(() => {
    loadVoices()
  }, [])

  const loadVoices = async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/voices')
      if (res.ok) {
        const data = await res.json()
        setVoices(data.voices || data)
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
        onVoicesChanged?.()
      }
    } catch (err) {
      console.error('Failed to delete voice:', err)
    } finally {
      setDeletingId(null)
    }
  }

  const handleUploadSuccess = () => {
    setShowUploader(false)
    loadVoices()
    onVoicesChanged?.()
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
          const isDeleting = deletingId === voice.id

          return (
            <div
              key={voice.id}
              className="rounded-lg border p-4 bg-card"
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
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Created {new Date(voice.created_at).toLocaleDateString()}
                    {voice.sample_duration_seconds && ` · ${Math.round(voice.sample_duration_seconds)}s sample`}
                  </p>
                  {voice.dashscope_voice_id && (
                    <p className="text-xs text-muted-foreground mt-0.5 font-mono">
                      {voice.dashscope_voice_id}
                    </p>
                  )}
                  {voice.error_message && (
                    <p className="text-xs text-destructive mt-1">{voice.error_message}</p>
                  )}
                </div>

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
          )
        })}
      </div>
    </div>
  )
}
