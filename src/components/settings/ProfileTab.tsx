'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import type { User } from '@supabase/supabase-js'
import type { Publisher } from '@/types/database'
import { AlertCircle, CheckCircle } from 'lucide-react'

interface ProfileTabProps { user: User; publisher: Publisher | null }

export function ProfileTab({ user, publisher }: ProfileTabProps) {
  const [name, setName] = useState(publisher?.name || '')
  const [bio, setBio] = useState(publisher?.bio || '')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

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
