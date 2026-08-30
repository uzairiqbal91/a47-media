'use client'

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { HybridInterestsSelector } from './HybridInterestsSelector'
import type { User } from '@supabase/supabase-js'
import type { Publisher } from '@/types/database'
import { AlertCircle, CheckCircle, Pencil, Trash2 } from 'lucide-react'

interface ProfileTabProps { user: User; publisher: Publisher | null }

function initials(name: string, email: string) { return (name.trim().split(/\s+/).filter(Boolean).map((part) => part[0]).join('').slice(0, 2) || email[0] || 'U').toUpperCase() }
function timezones() { try { return Intl.supportedValuesOf('timeZone') } catch { return ['America/Los_Angeles', 'Asia/Kuala_Lumpur', 'Asia/Singapore', 'Europe/London'] } }
const TIMEZONES = timezones()
// The database stores a compact index rather than a colour. Keep the mapping semantic
// so every legacy choice remains visible without introducing a second palette.
const AVATAR_PREVIEW_STYLES = [
  'bg-primary text-primary-foreground',
  'bg-editorial-teal text-secondary-foreground',
  'bg-secondary text-secondary-foreground',
  'bg-accent text-accent-foreground',
  'bg-muted text-foreground',
  'bg-primary/80 text-primary-foreground',
  'bg-editorial-teal/80 text-secondary-foreground',
  'bg-secondary/80 text-secondary-foreground',
  'bg-primary/60 text-primary-foreground',
  'bg-editorial-teal/60 text-secondary-foreground',
] as const

export function ProfileTab({ user, publisher }: ProfileTabProps) {
  const [name, setName] = useState(publisher?.name || '')
  const [bio, setBio] = useState(publisher?.bio || '')
  const [phone, setPhone] = useState(publisher?.phone || '')
  const [timezone, setTimezone] = useState(publisher?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Los_Angeles')
  const [timezoneSearch, setTimezoneSearch] = useState('')
  const [timezoneOpen, setTimezoneOpen] = useState(false)
  const [avatarColorIndex, setAvatarColorIndex] = useState(publisher?.avatar_color_index ?? 0)
  const [avatarUrl, setAvatarUrl] = useState(publisher?.avatar_url || null)
  const [interests, setInterests] = useState<string[]>(publisher?.interests || [])
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const uploadRef = useRef<HTMLInputElement>(null)
  const timezoneRef = useRef<HTMLDivElement>(null)

  useEffect(() => { const close = (event: MouseEvent) => { if (timezoneRef.current && !timezoneRef.current.contains(event.target as Node)) setTimezoneOpen(false) }; document.addEventListener('mousedown', close); return () => document.removeEventListener('mousedown', close) }, [])
  const visibleTimezones = timezoneSearch ? TIMEZONES.filter((item) => item.toLowerCase().includes(timezoneSearch.toLowerCase())) : TIMEZONES

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setMessage(null)
    try {
      const { error } = await createClient().from('publishers').update({ name, bio, phone, timezone, avatar_color_index: avatarColorIndex, interests, updated_at: new Date().toISOString() }).eq('id', user.id)
      if (error) throw error
      setMessage({ type: 'success', text: 'Profile updated successfully' })
    } catch (error) { console.error('[ProfileTab] Profile update error:', error); setMessage({ type: 'error', text: 'Failed to update profile' }) } finally { setSaving(false) }
  }

  async function uploadAvatar(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; if (!file) return
    setUploading(true); setMessage(null)
    try { const form = new FormData(); form.append('file', file); const response = await fetch('/api/settings/avatar', { method: 'POST', body: form }); const data = await response.json(); if (!response.ok) throw new Error(data.error); setAvatarUrl(data.avatar_url); setMessage({ type: 'success', text: 'Profile photo updated' }) } catch (error) { setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Failed to upload photo' }) } finally { setUploading(false); if (uploadRef.current) uploadRef.current.value = '' }
  }

  async function removeAvatar() {
    setUploading(true); setMessage(null)
    try { const response = await fetch('/api/settings/avatar', { method: 'DELETE' }); if (!response.ok) throw new Error('Failed to remove photo'); setAvatarUrl(null); setMessage({ type: 'success', text: 'Profile photo removed' }) } catch (error) { console.error('[ProfileTab] Avatar delete error:', error); setMessage({ type: 'error', text: 'Failed to remove photo' }) } finally { setUploading(false) }
  }

  return <div className="max-w-2xl">
    {message && <div role="alert" aria-live="polite" className={message.type === 'success' ? 'mb-6 flex gap-3 border border-emerald-200 bg-emerald-50 p-4 text-emerald-700' : 'mb-6 flex gap-3 border border-destructive/20 bg-destructive/5 p-4 text-destructive'}>{message.type === 'success' ? <CheckCircle className="h-5 w-5 shrink-0" aria-hidden="true" /> : <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />}<p className="text-sm font-medium">{message.text}</p></div>}
    <form onSubmit={saveProfile} className="space-y-8">
      <section className="flex flex-col items-center border-b border-border pb-8 text-center"><div data-testid="avatar-preview" data-avatar-color-index={avatarColorIndex} className={`h-28 w-28 overflow-hidden rounded-full border border-border ${AVATAR_PREVIEW_STYLES[avatarColorIndex] ?? AVATAR_PREVIEW_STYLES[0]}`}>{avatarUrl ? <img src={avatarUrl} alt="Profile" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center font-display text-3xl font-medium">{initials(name, user.email || '')}</span>}</div><input ref={uploadRef} id="profile-avatar-upload" aria-label="Upload profile photo" type="file" accept="image/png,image/jpeg,image/webp" onChange={uploadAvatar} className="sr-only" /><div className="mt-4 flex items-center gap-2"><Button type="button" variant="ghost" size="sm" onClick={() => uploadRef.current?.click()} disabled={uploading} className="text-primary"><Pencil className="mr-1.5 h-4 w-4" aria-hidden="true" />{uploading ? 'Uploading…' : avatarUrl ? 'Change photo' : 'Upload photo'}</Button>{avatarUrl && <Button type="button" variant="ghost" size="sm" onClick={removeAvatar} disabled={uploading} className="text-muted-foreground hover:text-destructive"><Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />Remove photo</Button>}</div></section>
      <section className="space-y-5"><div className="space-y-2"><Label htmlFor="settings-name">Display name</Label><Input id="settings-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" className="min-h-12" /></div><div className="space-y-2"><Label htmlFor="settings-email">Email</Label><Input id="settings-email" value={user.email || ''} disabled className="min-h-12 bg-muted text-muted-foreground" /></div><div ref={timezoneRef} className="relative space-y-2"><Label htmlFor="settings-timezone">Timezone</Label><Input id="settings-timezone" aria-label="Timezone" value={timezoneOpen ? timezoneSearch : timezone} onFocus={() => { setTimezoneSearch(''); setTimezoneOpen(true) }} onChange={(event) => { setTimezoneSearch(event.target.value); setTimezoneOpen(true) }} role="combobox" aria-expanded={timezoneOpen} aria-controls="timezone-options" className="min-h-12" />{timezoneOpen && <div id="timezone-options" role="listbox" className="absolute z-20 max-h-52 w-full overflow-y-auto border border-border bg-card">{visibleTimezones.slice(0, 60).map((item) => <button key={item} type="button" role="option" aria-selected={timezone === item} onClick={() => { setTimezone(item); setTimezoneOpen(false); setTimezoneSearch('') }} className="block min-h-10 w-full px-3 text-left text-sm hover:bg-accent">{item}</button>)}{visibleTimezones.length === 0 && <p className="p-3 text-sm text-muted-foreground">No matching timezone</p>}</div>}</div><div className="space-y-2"><Label htmlFor="settings-bio">Bio</Label><Textarea id="settings-bio" value={bio} onChange={(event) => setBio(event.target.value)} rows={4} placeholder="Tell us about yourself…" className="resize-none" /></div></section>
      <Button type="submit" disabled={saving} className="min-h-12 w-full text-primary-foreground sm:w-auto">{saving ? 'Saving…' : 'Save changes'}</Button>
      <section className="space-y-5 border-t border-border pt-8"><h3 className="font-display text-xl font-medium">Additional details</h3><div className="space-y-2"><Label htmlFor="settings-phone">Phone number</Label><Input id="settings-phone" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+1 (555) 000-0000" /></div><div className="space-y-2"><Label>Interests</Label><HybridInterestsSelector interests={interests} onInterestsChange={setInterests} /></div><button type="button" onClick={() => setAvatarColorIndex((value) => value === 9 ? 0 : value + 1)} className="text-sm text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground">Change default avatar colour</button></section>
    </form>
  </div>
}
