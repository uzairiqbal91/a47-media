'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { HybridInterestsSelector } from './HybridInterestsSelector'
import { ChangePasswordModal } from './ChangePasswordModal'
import { SocialConnectModal } from './SocialConnectModal'
import { BillingTab } from './BillingTab'
import type { User } from '@supabase/supabase-js'
import type { Publisher, UserPreferences, SocialConnection } from '@/types/database'
import {
  User as UserIcon,
  Bell,
  Share2,
  CreditCard,
  RefreshCw,
  CheckCircle,
  AlertCircle,
  Shield,
  Camera,
  Trash2,
  Link as LinkIcon,
  Unlink,
  Facebook,
  Twitter,
  Linkedin,
  Instagram,
  Youtube,
  Loader2,
} from 'lucide-react'
import { toast } from 'sonner'

interface SettingsFormProps {
  user: User
  publisher: Publisher | null
  preferences: UserPreferences | null
  lenses: { id: string; name: string; publisher_id: string; created_at: string }[]
  formats: { id: string; format: string; spec_name: string; is_active: boolean }[]
  socialConnections: SocialConnection[]
  creditBalance: number | null
}

const AVATAR_BG_COLORS = ['#FF3C51', '#1A7F7F', '#7B3FF2', '#FFD600', '#12122E', '#0D9B9E', '#E7000B', '#4A90D9', '#F97316', '#10B981']
const AVATAR_TEXT_COLORS = ['#FFFFFF', '#FFFFFF', '#FFFFFF', '#12122E', '#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF']

function getInitials(name: string, email: string) {
  if (name && name.trim()) {
    return name.trim().split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)
  }
  return (email || 'U')[0].toUpperCase()
}

// Timezone list using Intl API
function getTimezones(): string[] {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    // Fallback for older browsers
    return [
      'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
      'America/Anchorage', 'Pacific/Honolulu', 'Europe/London', 'Europe/Paris',
      'Asia/Tokyo', 'Asia/Singapore', 'Australia/Sydney',
    ]
  }
}

const TIMEZONES = getTimezones()

// Social platform definitions
const SOCIAL_PLATFORMS = [
  { id: 'facebook' as const, name: 'Facebook', icon: <Facebook className="w-5 h-5" />, color: '#1877F2' },
  { id: 'x' as const, name: 'X (Twitter)', icon: <Twitter className="w-5 h-5" />, color: '#000000' },
  { id: 'linkedin' as const, name: 'LinkedIn', icon: <Linkedin className="w-5 h-5" />, color: '#0A66C2' },
  { id: 'instagram' as const, name: 'Instagram', icon: <Instagram className="w-5 h-5" />, color: '#E4405F' },
  { id: 'youtube' as const, name: 'YouTube', icon: <Youtube className="w-5 h-5" />, color: '#FF0000' },
  {
    id: 'tiktok' as const,
    name: 'TikTok',
    icon: (
      <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
        <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-2.88 2.5 2.89 2.89 0 01-2.88-2.88 2.89 2.89 0 012.88-2.88c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 00-.79-.05A6.34 6.34 0 003.15 15.3a6.34 6.34 0 0010.86 4.46 6.3 6.3 0 001.86-4.49V8.74a8.18 8.18 0 004.72 1.5V6.79a4.84 4.84 0 01-1-.1z" />
      </svg>
    ),
    color: '#000000',
  },
]

export function SettingsForm({
  user,
  publisher,
  preferences,
  lenses,
  formats,
  socialConnections,
  creditBalance,
}: SettingsFormProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const defaultTab = searchParams.get('tab') || 'profile'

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

  // Preferences state
  const [emailNotifications, setEmailNotifications] = useState(preferences?.email_notifications ?? true)
  const [contentAlerts, setContentAlerts] = useState(preferences?.content_alerts ?? true)
  const [weeklyDigest, setWeeklyDigest] = useState(preferences?.weekly_digest ?? false)
  const [automationRule, setAutomationRule] = useState(preferences?.automation_rule || 'ask_everytime')
  const [defaultLensId, setDefaultLensId] = useState(publisher?.default_lens_id || 'none')
  const [defaultFormat, setDefaultFormat] = useState(publisher?.default_format || 'none')
  const [prefSaving, setPrefSaving] = useState(false)
  const prefDebounce = useRef<NodeJS.Timeout | null>(null)

  // Social connect modal
  const [connectModal, setConnectModal] = useState<{ open: boolean; platform: typeof SOCIAL_PLATFORMS[0] | null }>({
    open: false,
    platform: null,
  })
  const [disconnectingPlatform, setDisconnectingPlatform] = useState<string | null>(null)
  const [localConnections, setLocalConnections] = useState(socialConnections)

  // Handle social platform OAuth success redirects
 useEffect(() => {
 const platformNames: Record<string, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  x: 'X (Twitter)',
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
}
 const refreshConnections = async () => {
  const supabase = createClient()
const { data, error } = await supabase
  .from('social_connections')
  .select('*')
  .eq('publisher_id', publisher?.id ?? user.id)
  
  console.log('user.id:', user.id)
  console.log('connections data:', data)
  console.log('connections error:', error)
  
  if (data) setLocalConnections(data)
}

  // Ensure we always refresh connections on mount so UI reflects current state
  const code = searchParams.get('code')
const state = searchParams.get('state')

if (code) {
  const exchangeAndRefresh = async () => {
    try {
      // Detect which platform is connecting based on stored hint or state
      const pendingPlatform = sessionStorage.getItem('oauth_pending_platform') || 'youtube'
      sessionStorage.removeItem('oauth_pending_platform')

      const endpointMap: Record<string, string> = {
        youtube: '/api/youtube/access-token',
        tiktok: '/api/tiktok/access-token',
        facebook: '/api/facebook/access-token',
      }

      const endpoint = endpointMap[pendingPlatform] ?? '/api/youtube/access-token'

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, state }),
      })
      if (res.ok) {
        toast.success('YouTube connected successfully!')
        await refreshConnections()
      } else {
        toast.error('YouTube connection failed. Please try again.')
      }
    } catch {
      toast.error('YouTube connection failed. Please try again.')
    } finally {
      router.replace('/dashboard/settings?tab=integrations')
    }
  }
  exchangeAndRefresh()
  return
}

// Normal mount — refresh connections to reflect current state
refreshConnections()

let didMatch = false
for (const [platformId, platformName] of Object.entries(platformNames)) {
  if (searchParams.get(platformId) === 'connected') {
    toast.success(`${platformName} connected successfully!`)
    setTimeout(() => refreshConnections(), 500)
    didMatch = true
    break
  }
}

if (!didMatch && searchParams.get('tab') === 'integrations') {
  refreshConnections()
}

if (didMatch) {
  router.replace('/dashboard/settings?tab=integrations')
}
}, [searchParams, router, user.id])

  const handleDisconnect = async (platformId: string) => {
    setDisconnectingPlatform(platformId)
    try {
      const res = await fetch(`/api/${platformId}/disconnect`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Disconnect failed')
      }
      setLocalConnections(prev =>
        prev.map(c => c.platform === platformId ? { ...c, connected: false, connected_at: null } : c)
      )
      toast.success(`${platformId.charAt(0).toUpperCase() + platformId.slice(1)} disconnected`)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setDisconnectingPlatform(null)
    }
  }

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

  // Tab change handler — update URL
  const handleTabChange = (value: string) => {
    router.replace(`/dashboard/settings?tab=${value}`, { scroll: false })
  }

  // ========== PROFILE HANDLERS ==========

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
      console.error('[SettingsForm] Profile update error:', error)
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
    } catch (error: any) {
      console.error('[SettingsForm] Avatar upload error:', error)
      setProfileMessage({ type: 'error', text: error.message || 'Failed to upload photo' })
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
      console.error('[SettingsForm] Avatar delete error:', error)
      setProfileMessage({ type: 'error', text: 'Failed to remove photo' })
    } finally {
      setIsUploadingAvatar(false)
    }
  }

  // ========== PREFERENCES HANDLERS ==========

  const savePreferences = useCallback(async (updates: Partial<{
    email_notifications: boolean
    content_alerts: boolean
    weekly_digest: boolean
    automation_rule: string
  }>) => {
    setPrefSaving(true)
    try {
      const supabase = createClient()
      const prefData = {
        publisher_id: user.id,
        email_notifications: updates.email_notifications ?? emailNotifications,
        content_alerts: updates.content_alerts ?? contentAlerts,
        weekly_digest: updates.weekly_digest ?? weeklyDigest,
        automation_rule: updates.automation_rule ?? automationRule,
        updated_at: new Date().toISOString(),
      }

      const { error } = await supabase
        .from('user_preferences')
        .upsert(prefData, { onConflict: 'publisher_id' })

      if (error) throw error
    } catch (error) {
      console.error('[SettingsForm] Preferences save error:', error)
    } finally {
      setPrefSaving(false)
    }
  }, [user.id, emailNotifications, contentAlerts, weeklyDigest, automationRule])

  const debouncedSavePreferences = useCallback((updates: Parameters<typeof savePreferences>[0]) => {
    if (prefDebounce.current) clearTimeout(prefDebounce.current)
    prefDebounce.current = setTimeout(() => savePreferences(updates), 500)
  }, [savePreferences])

  const handleDefaultLensChange = async (value: string) => {
    setDefaultLensId(value)
    try {
      const supabase = createClient()
      await supabase
        .from('publishers')
        .update({
          default_lens_id: value === 'none' ? null : value,
          updated_at: new Date().toISOString(),
        })
        .eq('id', user.id)
    } catch (error) {
      console.error('[SettingsForm] Default lens save error:', error)
    }
  }

  const handleDefaultFormatChange = async (value: string) => {
    setDefaultFormat(value)
    try {
      const supabase = createClient()
      await supabase
        .from('publishers')
        .update({
          default_format: value === 'none' ? null : value,
          updated_at: new Date().toISOString(),
        })
        .eq('id', user.id)
    } catch (error) {
      console.error('[SettingsForm] Default format save error:', error)
    }
  }

  // Filtered timezones
  const filteredTimezones = timezoneSearch
    ? TIMEZONES.filter(tz => tz.toLowerCase().includes(timezoneSearch.toLowerCase()))
    : TIMEZONES

  return (
    <div className="space-y-6">
      <Tabs defaultValue={defaultTab} onValueChange={handleTabChange} className="space-y-6">
        <TabsList className="bg-muted p-1 rounded-lg w-full grid grid-cols-4 h-auto">
          {[
            { value: 'profile', icon: UserIcon, label: 'Profile' },
            { value: 'preferences', icon: Bell, label: 'Preferences' },
            { value: 'integrations', icon: Share2, label: 'Integrations' },
            { value: 'billing', icon: CreditCard, label: 'Billing' },
          ].map(tab => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              className="font-['Montserrat',sans-serif] font-semibold px-2 py-2.5 rounded-md data-[state=active]:bg-primary data-[state=active]:text-white data-[state=active]:shadow-sm flex items-center justify-center gap-2 transition-all"
            >
              <tab.icon className="h-4 w-4" />
              <span className="hidden sm:inline">{tab.label}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        {/* ==================== PROFILE TAB ==================== */}
        <TabsContent value="profile" className="space-y-6">
          {/* Message */}
          {profileMessage && (
            <div className={`p-4 rounded-lg ${
              profileMessage.type === 'success'
                ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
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
              <div className="rounded-lg border bg-card p-6 flex flex-col items-center">
                <div className="relative mb-4">
                  {avatarUrl ? (
                    <div className="h-32 w-32 rounded-full border-4 border-white shadow-xl overflow-hidden">
                      <img
                        src={avatarUrl}
                        alt="Profile"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : (
                    <div
                      className="h-32 w-32 rounded-full border-4 border-white shadow-xl flex items-center justify-center"
                      style={{ backgroundColor: AVATAR_BG_COLORS[avatarColorIndex] }}
                    >
                      <span
                        className="font-['Saira_Semi_Condensed',sans-serif] text-4xl font-bold"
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

                <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg text-foreground">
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
              </div>

              {/* Interests */}
              <div className="rounded-lg border bg-card p-6">
                <label className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg text-foreground block mb-3">
                  Interests
                </label>
                <HybridInterestsSelector
                  interests={interests}
                  onInterestsChange={setInterests}
                />
              </div>
            </div>

            {/* Right Column */}
            <div className="lg:col-span-2 space-y-6">
              {/* Personal Info */}
              <div className="rounded-lg border bg-card p-6">
                <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-foreground mb-1">
                  Personal Information
                </h3>
                <p className="text-sm text-muted-foreground mb-6">Update your public profile details and contact information.</p>
                <form onSubmit={handleUpdateProfile} className="space-y-4">
                  <div className="grid md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                        Full Name
                      </Label>
                      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className="h-11" />
                    </div>
                    <div className="space-y-2">
                      <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                        Email
                      </Label>
                      <Input type="email" value={user.email || ''} disabled className="h-11 bg-muted text-muted-foreground cursor-not-allowed" />
                    </div>
                    <div className="space-y-2">
                      <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                        Phone Number
                      </Label>
                      <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+1 (555) 000-0000" className="h-11" />
                    </div>
                    <div className="space-y-2" ref={timezoneRef}>
                      <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                        Timezone
                      </Label>
                      <div className="relative">
                        <Input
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
                        />
                        {showTimezoneDropdown && (
                          <div className="absolute z-50 w-full mt-1 bg-card border rounded-md shadow-lg max-h-48 overflow-y-auto">
                            {filteredTimezones.slice(0, 50).map(tz => (
                              <button
                                key={tz}
                                type="button"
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
                    <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                      Short Bio
                    </Label>
                    <textarea
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      placeholder="Tell us about yourself..."
                      rows={3}
                      className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 resize-none min-h-[100px] font-['Montserrat',sans-serif]"
                    />
                  </div>
                  <div className="flex justify-end pt-4 border-t">
                    <Button
                      type="submit"
                      disabled={profileLoading}
                      className="bg-primary hover:bg-primary/85 text-white font-['Montserrat',sans-serif] font-bold px-8 shadow-lg shadow-red-200"
                    >
                      {profileLoading ? 'Saving...' : 'Save Profile Changes'}
                    </Button>
                  </div>
                </form>
              </div>

              {/* Security Card — only show Change Password for users with email/password identity */}
              {user.identities?.some((i) => i.provider === 'email') && (
              <div className="rounded-lg border bg-muted/30 p-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="bg-secondary p-2 rounded-lg text-white">
                    <Shield className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="font-['Montserrat',sans-serif] font-bold text-sm text-foreground">Account Security</h4>
                    <p className="text-xs text-muted-foreground">Manage your password and account security</p>
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowPasswordModal(true)}
                  className="bg-white font-bold text-xs"
                >
                  Change Password
                </Button>
              </div>
              )}
            </div>
          </div>
        </TabsContent>

        {/* ==================== PREFERENCES TAB ==================== */}
        <TabsContent value="preferences" className="space-y-6">
          {/* Notification Preferences */}
          <div className="rounded-lg border bg-card p-6 space-y-6">
            <div>
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-foreground">
                Notification Preferences
              </h3>
              {prefSaving && (
                <p className="text-xs text-primary font-['Montserrat',sans-serif] mt-1">Saving...</p>
              )}
            </div>

            <div className="space-y-0">
              {/* Automation Rules */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-4 border-b">
                <div className="max-w-md">
                  <h4 className="font-['Montserrat',sans-serif] font-bold text-foreground">Automation Rules</h4>
                  <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
                    Define how the AI handles automated content generation.
                  </p>
                </div>
                <Select
                  value={automationRule}
                  onValueChange={(value: 'ask_everytime' | 'notify_everytime' | 'dont_ask') => {
                    setAutomationRule(value)
                    debouncedSavePreferences({ automation_rule: value })
                  }}
                >
                  <SelectTrigger className="w-[180px] font-['Montserrat',sans-serif] font-semibold">
                    <SelectValue placeholder="Select rule" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ask_everytime">Ask Every-time</SelectItem>
                    <SelectItem value="notify_everytime">Notify Every-time</SelectItem>
                    <SelectItem value="dont_ask">Don&apos;t Ask</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between py-4 border-b">
                <div>
                  <p className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">Email Notifications</p>
                  <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                    Receive email updates about your content
                  </p>
                  <p className="text-[10px] text-primary/70 font-['Montserrat',sans-serif] mt-0.5">
                    Email delivery coming soon — in-app notifications are active now
                  </p>
                </div>
                <Switch
                  checked={emailNotifications}
                  onCheckedChange={(checked) => {
                    setEmailNotifications(checked)
                    debouncedSavePreferences({ email_notifications: checked })
                  }}
                />
              </div>

              <div className="flex items-center justify-between py-4 border-b">
                <div>
                  <p className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">Content Alerts</p>
                  <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">Get notified when automated content is ready</p>
                </div>
                <Switch
                  checked={contentAlerts}
                  onCheckedChange={(checked) => {
                    setContentAlerts(checked)
                    debouncedSavePreferences({ content_alerts: checked })
                  }}
                />
              </div>

              <div className="flex items-center justify-between py-4">
                <div>
                  <p className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">Weekly Digest</p>
                  <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">Weekly summary of trending topics and content performance</p>
                </div>
                <Switch
                  checked={weeklyDigest}
                  onCheckedChange={(checked) => {
                    setWeeklyDigest(checked)
                    debouncedSavePreferences({ weekly_digest: checked })
                  }}
                />
              </div>
            </div>
          </div>

          {/* Content Defaults */}
          <div className="rounded-lg border bg-card p-6 space-y-6">
            <div>
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-foreground">
                Content Defaults
              </h3>
              <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
                Set defaults to speed up your content creation workflow.
              </p>
            </div>

            <div className="grid md:grid-cols-2 gap-6">
              {/* Default Lens */}
              <div className="space-y-2">
                <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                  Default House Lens
                </Label>
                {lenses.length === 0 ? (
                  <div className="bg-muted/50 rounded-lg p-4 text-center">
                    <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif] mb-2">
                      No lenses created yet
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => router.push('/dashboard/lens')}
                      className="text-xs"
                    >
                      Create Your First Lens
                    </Button>
                  </div>
                ) : (
                  <Select value={defaultLensId} onValueChange={handleDefaultLensChange}>
                    <SelectTrigger className="font-['Montserrat',sans-serif]">
                      <SelectValue placeholder="No default (select each time)" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No default</SelectItem>
                      {lenses.map(lens => (
                        <SelectItem key={lens.id} value={lens.id}>{lens.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                  Auto-selects this lens when creating new content
                </p>
              </div>

              {/* Default Format */}
              <div className="space-y-2">
                <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-muted-foreground">
                  Default Content Format
                </Label>
                <Select value={defaultFormat} onValueChange={handleDefaultFormatChange}>
                  <SelectTrigger className="font-['Montserrat',sans-serif]">
                    <SelectValue placeholder="No default (select each time)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No default</SelectItem>
                    {formats.map(f => (
                      <SelectItem key={f.id} value={f.spec_name}>{f.spec_name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                  Auto-selects this format when creating new content
                </p>
              </div>
            </div>
          </div>
        </TabsContent>

        {/* ==================== INTEGRATIONS TAB ==================== */}
        <TabsContent value="integrations">
          <div className="rounded-lg border bg-card p-6 space-y-6">
            <div>
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-foreground">
                Social Media Integrations
              </h3>
              <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
                Connect your social media accounts to publish content directly from Media Workbench.
              </p>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              {SOCIAL_PLATFORMS.map(platform => {
                const connection = localConnections.find(c => c.platform === platform.id)
                const isConnected = connection?.connected ?? false
                const isDisconnecting = disconnectingPlatform === platform.id

                return (
                  <div
                    key={platform.id}
                    className="rounded-lg border p-4 flex items-center justify-between hover:border-primary/30 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className="w-10 h-10 rounded-full flex items-center justify-center text-white"
                        style={{ backgroundColor: isConnected ? platform.color : '#E5E7EB' }}
                      >
                        <span className={isConnected ? '' : 'text-gray-400'}>
                          {platform.icon}
                        </span>
                      </div>
                      <div>
                        <h4 className="font-['Montserrat',sans-serif] font-bold text-sm text-foreground">{platform.name}</h4>
                        <p className="text-xs text-muted-foreground">
                          {isConnected ? 'Connected' : 'Not connected'}
                        </p>
                      </div>
                    </div>
                    {isConnected ? (
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="border-emerald-200 text-emerald-600 font-semibold">
                          Connected
                        </Badge>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleDisconnect(platform.id)}
                          disabled={isDisconnecting}
                          className="text-muted-foreground hover:text-destructive h-8 w-8 p-0"
                          title={`Disconnect ${platform.name}`}
                        >
                          {isDisconnecting ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Unlink className="w-3.5 h-3.5" />
                          )}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        onClick={() => setConnectModal({ open: true, platform })}
                        className="bg-primary hover:bg-primary/85 text-white text-xs"
                      >
                        <LinkIcon className="w-3.5 h-3.5 mr-1.5" />
                        Connect
                      </Button>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </TabsContent>

        {/* ==================== BILLING TAB ==================== */}
        <TabsContent value="billing">
          <BillingTab initialBalance={creditBalance} />
        </TabsContent>
      </Tabs>

      {/* Modals */}
      <ChangePasswordModal
        open={showPasswordModal}
        onOpenChange={setShowPasswordModal}
      />

      {connectModal.platform && (
        <SocialConnectModal
          open={connectModal.open}
          onOpenChange={(open) => setConnectModal({ ...connectModal, open })}
          platform={connectModal.platform.name}
          platformId={connectModal.platform.id}
          icon={connectModal.platform.icon}
        />
      )}
    </div>
  )
}
