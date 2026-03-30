'use client'

import { useState, useEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { HybridInterestsSelector } from './HybridInterestsSelector'
import { ChangePasswordModal } from './ChangePasswordModal'
import type { User } from '@supabase/supabase-js'
import type { Publisher } from '@/types/database'
import {
  RefreshCw,
  CheckCircle,
  AlertCircle,
  Shield,
  Camera,
  Trash2,
} from 'lucide-react'

interface ProfileTabProps {
  user: User
  publisher: Publisher | null
}

const AVATAR_BG_COLORS = ['#FF3C51', '#1A7F7F', '#7B3FF2', '#FFD600', '#12122E', '#0D9B9E', '#E7000B', '#4A90D9', '#F97316', '#10B981']
const AVATAR_TEXT_COLORS = ['#FFFFFF', '#FFFFFF', '#FFFFFF', '#12122E', '#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF']

function getInitials(name: string, email: string) {
  if (name && name.trim()) {
    return name.trim().split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)
  }
  return (email || 'U')[0].toUpperCase()
}

function getTimezones(): string[] {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return [
      'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
      'America/Anchorage', 'Pacific/Honolulu', 'Europe/London', 'Europe/Paris',
      'Asia/Tokyo', 'Asia/Singapore', 'Australia/Sydney',
    ]
  }
}

const TIMEZONES = getTimezones()

export function ProfileTab({ user, publisher }: ProfileTabProps) {
  // Profile state
  const [name, setName] = useState(publisher?.name || '')
  const [bio, setBio] = useState(publisher?.bio || '')
  const [phone, setPhone] = useState(publisher?.phone || '')
  const [timezone, setTimezone] = useState(
    publisher?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Los_Angeles'
  )
  const [timezoneSearch, setTimezoneSearch] = useState('')
  const [showTimezoneDropdown, setShowTimezoneDropdown] = useState(false)
  const timezoneRef = useRef<HTMLDivElement>(null)

  // Avatar state
  const [avatarColorIndex, setAvatarColorIndex] = useState(publisher?.avatar_color_index ?? 0)
  const [avatarUrl, setAvatarUrl] = useState(publisher?.avatar_url || null)
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Interests
  const [interests, setInterests] = useState<string[]>(publisher?.interests || [])

  // Password modal
  const [showPasswordModal, setShowPasswordModal] = useState(false)

  // Profile save state
  const [profileLoading, setProfileLoading] = useState(false)
  const [profileMessage, setProfileMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Close timezone dropdown on outside click
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (timezoneRef.current && !timezoneRef.current.contains(e.target as Node)) {
        setShowTimezoneDropdown(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    setProfileLoading(true)
    setProfileMessage(null)

    try {
      const supabase = createClient()
      const { error } = await supabase
        .from('publishers')
        .update({
          name,
          bio,
          phone,
          timezone,
          avatar_color_index: avatarColorIndex,
          interests,
          updated_at: new Date().toISOString(),
        })
        .eq('id', user.id)

      if (error) throw error
      setProfileMessage({ type: 'success', text: 'Profile updated successfully' })
    } catch (error) {
      console.error('[ProfileTab] Profile update error:', error)
      setProfileMessage({ type: 'error', text: 'Failed to update profile' })
    } finally {
      setProfileLoading(false)
    }
  }

  const randomizeAvatar = () => {
    setAvatarColorIndex(prev => {
      let next = Math.floor(Math.random() * AVATAR_BG_COLORS.length)
      while (next === prev) next = Math.floor(Math.random() * AVATAR_BG_COLORS.length)
      return next
    })
  }

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setIsUploadingAvatar(true)
    try {
      const formData = new FormData()
      formData.append('file', file)

      const res = await fetch('/api/settings/avatar', { method: 'POST', body: formData })
      const data = await res.json()

      if (!res.ok) throw new Error(data.error)
      setAvatarUrl(data.avatar_url)
    } catch (error: unknown) {
      console.error('[ProfileTab] Avatar upload error:', error)
      setProfileMessage({ type: 'error', text: error instanceof Error ? error.message : 'Failed to upload photo' })
    } finally {
      setIsUploadingAvatar(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleAvatarDelete = async () => {
    setIsUploadingAvatar(true)
    try {
      const res = await fetch('/api/settings/avatar', { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to remove photo')
      setAvatarUrl(null)
    } catch (error) {
      console.error('[ProfileTab] Avatar delete error:', error)
      setProfileMessage({ type: 'error', text: 'Failed to remove photo' })
    } finally {
      setIsUploadingAvatar(false)
    }
  }

  const filteredTimezones = timezoneSearch
    ? TIMEZONES.filter(tz => tz.toLowerCase().includes(timezoneSearch.toLowerCase()))
    : TIMEZONES

  return (
    <div className="space-y-6">
      {/* Message */}
      {profileMessage && (
        <div className={`p-4 rounded-lg ${
          profileMessage.type === 'success'
            ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
            : 'bg-destructive/5 border border-destructive/20 text-destructive'
        }`} role="alert" aria-live="polite">
          <div className="flex items-start gap-3">
            {profileMessage.type === 'success' ? (
              <CheckCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
            )}
            <p className="text-sm font-medium">{profileMessage.text}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column */}
        <div className="lg:col-span-1 space-y-6">
          {/* Avatar */}
          <Card className="hover:shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] hover:translate-y-0">
            <CardContent className="p-6 flex flex-col items-center">
            <div className="relative mb-4">
              {avatarUrl ? (
                <div className="h-32 w-32 rounded-full border-4 border-card shadow-xl overflow-hidden">
                  <img
                    src={avatarUrl}
                    alt="Profile"
                    className="w-full h-full object-cover"
                  />
                </div>
              ) : (
                <div
                  className="h-32 w-32 rounded-full border-4 border-card shadow-xl flex items-center justify-center"
                  style={{ backgroundColor: AVATAR_BG_COLORS[avatarColorIndex] }}
                >
                  <span
                    className="font-display text-4xl font-bold"
                    style={{ color: AVATAR_TEXT_COLORS[avatarColorIndex] }}
                  >
                    {getInitials(name, user.email || '')}
                  </span>
                </div>
              )}
              {!avatarUrl && (
                <button
                  onClick={randomizeAvatar}
                  className="absolute bottom-1 right-1 bg-primary text-white p-2 rounded-full hover:bg-primary/85 transition-colors shadow-lg"
                  title="Randomize color"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <h3 className="font-display font-bold text-lg text-foreground">
              {name || 'Your Name'}
            </h3>
            <p className="text-xs text-muted-foreground mb-4">{user.email}</p>

            {/* Upload / Remove buttons */}
            <div className="flex gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleAvatarUpload}
                className="hidden"
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploadingAvatar}
                className="text-xs"
              >
                <Camera className="w-3.5 h-3.5 mr-1.5" />
                {isUploadingAvatar ? 'Uploading...' : 'Upload Photo'}
              </Button>
              {avatarUrl && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleAvatarDelete}
                  disabled={isUploadingAvatar}
                  className="text-xs text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                  Remove
                </Button>
              )}
            </div>
          </CardContent>
          </Card>

          {/* Interests */}
          <Card className="hover:shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] hover:translate-y-0">
            <CardContent className="p-6">
              <label className="font-display font-bold text-lg text-foreground block mb-3">
                Interests
              </label>
              <HybridInterestsSelector
                interests={interests}
                onInterestsChange={setInterests}
              />
            </CardContent>
          </Card>
        </div>

        {/* Right Column */}
        <div className="lg:col-span-2 space-y-6">
          {/* Personal Info */}
          <Card className="hover:shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] hover:translate-y-0">
            <CardHeader>
              <CardTitle className="font-display text-xl font-bold text-foreground">
                Personal Information
              </CardTitle>
              <CardDescription>Update your public profile details and contact information.</CardDescription>
            </CardHeader>
            <CardContent>
            <form onSubmit={handleUpdateProfile} className="space-y-4">
              <div className="grid md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="settings-name" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                    Full Name
                  </Label>
                  <Input id="settings-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className="h-11" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="settings-email" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                    Email
                  </Label>
                  <Input id="settings-email" type="email" value={user.email || ''} disabled className="h-11 bg-muted text-muted-foreground cursor-not-allowed" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="settings-phone" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                    Phone Number
                  </Label>
                  <Input id="settings-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+1 (555) 000-0000" className="h-11" />
                </div>
                <div className="space-y-2" ref={timezoneRef}>
                  <Label htmlFor="settings-timezone" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                    Timezone
                  </Label>
                  <div className="relative">
                    <Input
                      id="settings-timezone"
                      value={showTimezoneDropdown ? timezoneSearch : timezone}
                      onChange={(e) => {
                        setTimezoneSearch(e.target.value)
                        if (!showTimezoneDropdown) setShowTimezoneDropdown(true)
                      }}
                      onFocus={() => {
                        setShowTimezoneDropdown(true)
                        setTimezoneSearch('')
                      }}
                      placeholder="Search timezone..."
                      className="h-11"
                      role="combobox"
                      aria-expanded={showTimezoneDropdown}
                      aria-controls="timezone-listbox"
                      aria-autocomplete="list"
                    />
                    {showTimezoneDropdown && (
                      <div id="timezone-listbox" role="listbox" className="absolute z-50 w-full mt-1 bg-card border rounded-md shadow-[0px_15px_30px_0px_rgba(10,10,31,0.05)] max-h-48 overflow-y-auto">
                        {filteredTimezones.slice(0, 50).map(tz => (
                          <button
                            key={tz}
                            type="button"
                            role="option"
                            aria-selected={timezone === tz}
                            onClick={() => {
                              setTimezone(tz)
                              setShowTimezoneDropdown(false)
                              setTimezoneSearch('')
                            }}
                            className={`w-full text-left px-3 py-2 text-sm hover:bg-muted transition-colors ${
                              timezone === tz ? 'bg-primary/10 text-primary font-medium' : 'text-foreground'
                            }`}
                          >
                            {tz}
                          </button>
                        ))}
                        {filteredTimezones.length === 0 && (
                          <p className="px-3 py-2 text-sm text-muted-foreground">No matching timezone</p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="settings-bio" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                  Short Bio
                </Label>
                <Textarea
                  id="settings-bio"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Tell us about yourself..."
                  rows={3}
                  className="resize-none min-h-[100px] font-sans"
                />
              </div>
              <div className="flex justify-end pt-4 border-t">
                <Button
                  type="submit"
                  disabled={profileLoading}
                  className="bg-primary hover:brightness-110 text-white font-sans font-bold px-8 shadow-[0px_10px_15px_rgba(255,60,81,0.2),0px_4px_6px_rgba(255,60,81,0.2)] hover:shadow-[0px_14px_20px_rgba(255,60,81,0.3),0px_6px_8px_rgba(255,60,81,0.3)] transition-all duration-300"
                >
                  {profileLoading ? 'Saving...' : 'Save Profile Changes'}
                </Button>
              </div>
            </form>
          </CardContent>
          </Card>

          {/* Security Card */}
          {user.identities?.some((i) => i.provider === 'email') && (
          <div className="rounded-lg border bg-muted/30 p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="bg-secondary p-2 rounded-lg text-white">
                <Shield className="h-5 w-5" />
              </div>
              <div>
                <h4 className="font-sans font-bold text-sm text-foreground">Account Security</h4>
                <p className="text-xs text-muted-foreground">Manage your password and account security</p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowPasswordModal(true)}
              className="bg-card font-bold text-xs"
            >
              Change Password
            </Button>
          </div>
          )}
        </div>
      </div>

      {/* Password Modal */}
      <ChangePasswordModal
        open={showPasswordModal}
        onOpenChange={setShowPasswordModal}
      />
    </div>
  )
}
