'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { initials } from '@/lib/format/initials'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import type { User } from '@supabase/supabase-js'
import type { Publisher } from '@/types/database'
import { AlertCircle, CheckCircle, Loader2, Upload } from 'lucide-react'

interface ProfileTabProps { user: User; publisher: Publisher | null }

export function ProfileTab({ user, publisher }: ProfileTabProps) {
  const router = useRouter()
  const [name, setName] = useState(publisher?.name || '')
  const [bio, setBio] = useState(publisher?.bio || '')
  const [avatarUrl, setAvatarUrl] = useState(publisher?.avatar_url || null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  async function uploadAvatar(file: File) {
    const localPreviewUrl = URL.createObjectURL(file)
    setPreviewUrl(localPreviewUrl)
    setUploadingAvatar(true)
    setMessage(null)

    try {
      const formData = new FormData()
      formData.append('file', file)
      const response = await fetch('/api/settings/avatar', { method: 'POST', body: formData })
      const result = await response.json().catch(() => null)

      if (!response.ok || !result?.avatar_url) {
        throw new Error(result?.error || 'Failed to upload profile photo')
      }

      setAvatarUrl(`${result.avatar_url}${result.avatar_url.includes('?') ? '&' : '?'}v=${Date.now()}`)
      setPreviewUrl(null)
      setMessage({ type: 'success', text: 'Profile photo updated successfully' })
      router.refresh()
    } catch (error) {
      console.error('[ProfileTab] Avatar upload error:', error)
      setPreviewUrl(null)
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Failed to upload profile photo' })
    } finally {
      setUploadingAvatar(false)
    }
  }

  function handleAvatarSelect(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (file) void uploadAvatar(file)
    event.target.value = ''
  }

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    setMessage(null)

    try {
      const { error } = await createClient()
        .from('publishers')
        .update({ name, bio, updated_at: new Date().toISOString() })
        .eq('id', user.id)

      if (error) throw error
      setMessage({ type: 'success', text: 'Profile updated successfully' })
      router.refresh()
    } catch (error) {
      console.error('[ProfileTab] Profile update error:', error)
      setMessage({ type: 'error', text: 'Failed to update profile' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="max-w-2xl">
      {message && (
        <div
          role="alert"
          aria-live="polite"
          className={message.type === 'success'
            ? 'mb-6 flex gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-700'
            : 'mb-6 flex gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-destructive'}
        >
          {message.type === 'success'
            ? <CheckCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
            : <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />}
          <p className="text-sm font-medium">{message.text}</p>
        </div>
      )}

      <form onSubmit={saveProfile} className="space-y-8">
        <section className="space-y-5 rounded-xl border border-border bg-card p-5 sm:p-6">
          <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-center">
            <Avatar
              data-testid="avatar-preview"
              data-avatar-url={previewUrl || avatarUrl || ''}
              className="h-20 w-20 border border-border"
            >
              <AvatarImage src={previewUrl || avatarUrl || undefined} alt="Profile photo preview" />
              <AvatarFallback className="bg-secondary text-lg font-semibold text-secondary-foreground">
                {initials(name) || initials(user.email || '')}
              </AvatarFallback>
            </Avatar>
            <div className="space-y-2">
              <div>
                <p className="text-base font-medium">Profile photo</p>
                <p className="text-sm text-muted-foreground">PNG, JPEG, or WebP. Maximum file size 5 MB.</p>
              </div>
              <Button
                type="button"
                variant="outline"
                className="min-h-10"
                disabled={uploadingAvatar}
                onClick={() => avatarInputRef.current?.click()}
              >
                {uploadingAvatar
                  ? <Loader2 className="animate-spin" aria-hidden="true" />
                  : <Upload aria-hidden="true" />}
                {uploadingAvatar ? 'Uploading…' : avatarUrl ? 'Change photo' : 'Upload photo'}
              </Button>
              <input
                ref={avatarInputRef}
                id="settings-avatar"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="Upload profile photo"
                aria-hidden="true"
                data-testid="profile-photo-input"
                tabIndex={-1}
                className="sr-only"
                onChange={handleAvatarSelect}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="settings-name">Display name</Label>
            <Input
              id="settings-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Your name"
              className="min-h-12"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="settings-email">Email</Label>
            <Input
              id="settings-email"
              value={user.email || ''}
              disabled
              className="min-h-12 bg-muted text-muted-foreground"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="settings-bio">Bio</Label>
            <Textarea
              id="settings-bio"
              value={bio}
              onChange={(event) => setBio(event.target.value)}
              rows={4}
              placeholder="Tell us about yourself…"
              className="resize-none"
            />
          </div>
        </section>

        <Button type="submit" disabled={saving} className="min-h-12 w-full text-primary-foreground sm:w-auto">
          {saving ? 'Saving…' : 'Save changes'}
        </Button>
      </form>
    </div>
  )
}
