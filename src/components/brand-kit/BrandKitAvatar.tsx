'use client'

import { useState, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { MAX_AVATAR_SIZE, ALLOWED_AVATAR_TYPES } from '@/types/brand-kit'
import { Loader2, CheckCircle2, AlertCircle, User } from 'lucide-react'

interface BrandKitAvatarProps {
  avatarUrl: string
  onAvatarUrlChange: (url: string) => void
}

export function BrandKitAvatar({ avatarUrl, onAvatarUrlChange }: BrandKitAvatarProps) {
  const [isUploading, setIsUploading] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (file.size > MAX_AVATAR_SIZE) {
      setMessage({ type: 'error', text: 'File must be under 10MB' })
      return
    }

    if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
      setMessage({ type: 'error', text: 'File must be PNG, JPEG, WebP, or GIF' })
      return
    }

    setIsUploading(true)
    setMessage(null)

    try {
      const formData = new FormData()
      formData.append('file', file)

      const response = await fetch('/api/brand-kit/avatar', {
        method: 'POST',
        body: formData,
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to upload avatar')
      }

      onAvatarUrlChange(data.avatar_url)
      setMessage({ type: 'success', text: 'Avatar uploaded successfully!' })
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message || 'Failed to upload avatar' })
    } finally {
      setIsUploading(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  const handleRemove = async () => {
    setIsUploading(true)
    setMessage(null)

    try {
      const response = await fetch('/api/brand-kit/avatar', {
        method: 'DELETE',
      })

      if (!response.ok) {
        throw new Error('Failed to remove avatar')
      }

      onAvatarUrlChange('')
      setMessage({ type: 'success', text: 'Avatar removed successfully!' })
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message || 'Failed to remove avatar' })
    } finally {
      setIsUploading(false)
    }
  }

  return (
    <div className="rounded-lg border bg-card overflow-hidden">
      <div className="p-6 space-y-6">
        <div>
          <h3 className="text-lg font-display font-bold text-foreground mb-1">AI Avatar</h3>
          <p className="text-muted-foreground text-sm">
            Upload a reference image for your AI avatar. This will be used when generating video content with an AI host.
          </p>
        </div>

        <div className="flex flex-col items-center">
          {/* Avatar Preview */}
          <div className="w-48 h-48 rounded-full bg-muted border-2 border-dashed border flex items-center justify-center overflow-hidden mb-6">
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt="AI Avatar"
                className="w-full h-full object-cover"
              />
            ) : (
              <User className="w-16 h-16 text-muted-foreground/60" />
            )}
          </div>

          {/* Upload Controls */}
          <div className="flex gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={handleUpload}
              className="hidden"
            />
            <Button
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              size="sm"
            >
              {isUploading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {isUploading ? 'Uploading...' : avatarUrl ? 'Change Avatar' : 'Upload Avatar'}
            </Button>
            {avatarUrl && (
              <Button
                variant="outline"
                onClick={handleRemove}
                disabled={isUploading}
                size="sm"
                className="text-destructive hover:text-destructive"
              >
                Remove
              </Button>
            )}
          </div>

          <p className="text-sm text-muted-foreground mt-4 text-center">
            Supported formats: PNG, JPEG, WebP, GIF. Maximum size: 10MB.
          </p>
        </div>

        {/* Message */}
        {message && (
          <div className={cn(
            'flex items-center gap-2 text-sm font-medium justify-center',
            message.type === 'success' ? 'text-green-700' : 'text-destructive'
          )}>
            {message.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <AlertCircle className="w-4 h-4" />
            )}
            {message.text}
          </div>
        )}
      </div>
    </div>
  )
}
