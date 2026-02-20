'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import type { User } from '@supabase/supabase-js'
import {
  User as UserIcon,
  Bell,
  Share2,
  RefreshCw,
  CheckCircle,
  AlertCircle,
  X,
  Plus,
} from 'lucide-react'

interface SettingsFormProps {
  user: User
  publisher: any
}

// Avatar color combinations
const AVATAR_BG_COLORS = ['#FF3C51', '#1A7F7F', '#7B3FF2', '#FFD600', '#12122E', '#0D9B9E', '#E7000B', '#4A90D9', '#F97316', '#10B981']
const AVATAR_TEXT_COLORS = ['#FFFFFF', '#FFFFFF', '#FFFFFF', '#12122E', '#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF']

function getInitials(name: string, email: string) {
  if (name && name.trim()) {
    return name.trim().split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)
  }
  return (email || 'U')[0].toUpperCase()
}

export function SettingsForm({ user, publisher }: SettingsFormProps) {
  const [activeTab, setActiveTab] = useState<'profile' | 'preferences' | 'integrations'>('profile')
  const [isLoading, setIsLoading] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Profile state
  const [name, setName] = useState(publisher?.name || '')
  const [bio, setBio] = useState(publisher?.bio || '')

  // Password state (merged into profile)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  // Avatar state
  const [avatarColorIndex, setAvatarColorIndex] = useState(0)

  // Interests state
  const [interests, setInterests] = useState<string[]>(publisher?.interests || [])
  const [newInterest, setNewInterest] = useState('')
  const [deletingInterest, setDeletingInterest] = useState<string | null>(null)

  // Preferences state
  const [emailNotifications, setEmailNotifications] = useState(true)
  const [contentAlerts, setContentAlerts] = useState(true)
  const [weeklyDigest, setWeeklyDigest] = useState(false)

  const randomizeAvatar = () => {
    setAvatarColorIndex(prev => {
      let next = Math.floor(Math.random() * AVATAR_BG_COLORS.length)
      while (next === prev) next = Math.floor(Math.random() * AVATAR_BG_COLORS.length)
      return next
    })
  }

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsLoading(true)
    setMessage(null)

    try {
      const supabase = createClient()

      const { error } = await supabase
        .from('publishers')
        .update({
          name,
          bio,
          updated_at: new Date().toISOString()
        })
        .eq('publisher_id', user.id)

      if (error) throw error

      setMessage({ type: 'success', text: 'Profile updated successfully' })
    } catch (error: any) {
      console.error('Error updating profile:', error)
      setMessage({ type: 'error', text: error.message || 'Failed to update profile' })
    } finally {
      setIsLoading(false)
    }
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsLoading(true)
    setMessage(null)

    if (newPassword !== confirmPassword) {
      setMessage({ type: 'error', text: 'Passwords do not match' })
      setIsLoading(false)
      return
    }

    if (newPassword.length < 6) {
      setMessage({ type: 'error', text: 'Password must be at least 6 characters' })
      setIsLoading(false)
      return
    }

    try {
      const supabase = createClient()
      const { error } = await supabase.auth.updateUser({ password: newPassword })
      if (error) throw error

      setMessage({ type: 'success', text: 'Password changed successfully' })
      setNewPassword('')
      setConfirmPassword('')
    } catch (error: any) {
      console.error('Error changing password:', error)
      setMessage({ type: 'error', text: error.message || 'Failed to change password' })
    } finally {
      setIsLoading(false)
    }
  }

  const addInterest = () => {
    const trimmed = newInterest.trim()
    if (trimmed && !interests.includes(trimmed)) {
      setInterests([...interests, trimmed])
      setNewInterest('')
    }
  }

  const removeInterest = (interest: string) => {
    if (deletingInterest === interest) {
      setInterests(interests.filter(i => i !== interest))
      setDeletingInterest(null)
    } else {
      setDeletingInterest(interest)
      setTimeout(() => setDeletingInterest(null), 2000)
    }
  }

  const tabs = [
    { id: 'profile' as const, label: 'Profile', icon: <UserIcon className="w-4 h-4" /> },
    { id: 'preferences' as const, label: 'Preferences', icon: <Bell className="w-4 h-4" /> },
    { id: 'integrations' as const, label: 'Integrations', icon: <Share2 className="w-4 h-4" /> },
  ]

  const integrations = [
    {
      name: 'Figma',
      description: 'Import templates directly from Figma',
      icon: (
        <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none">
          <path d="M8 24c2.2 0 4-1.8 4-4v-4H8c-2.2 0-4 1.8-4 4s1.8 4 4 4z" fill="#0ACF83"/>
          <path d="M4 12c0-2.2 1.8-4 4-4h4v8H8c-2.2 0-4-1.8-4-4z" fill="#A259FF"/>
          <path d="M4 4c0-2.2 1.8-4 4-4h4v8H8C5.8 8 4 6.2 4 4z" fill="#F24E1E"/>
          <path d="M12 0h4c2.2 0 4 1.8 4 4s-1.8 4-4 4h-4V0z" fill="#FF7262"/>
          <path d="M20 12c0 2.2-1.8 4-4 4s-4-1.8-4-4 1.8-4 4-4 4 1.8 4 4z" fill="#1ABCFE"/>
        </svg>
      ),
      connected: false,
    },
    {
      name: 'Twitter / X',
      description: 'Publish content directly to X',
      icon: (
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
        </svg>
      ),
      connected: false,
    },
    {
      name: 'LinkedIn',
      description: 'Share articles to your LinkedIn network',
      icon: (
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="#0A66C2">
          <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/>
        </svg>
      ),
      connected: false,
    },
    {
      name: 'n8n',
      description: 'Workflow automation and content pipelines',
      icon: (
        <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none">
          <rect width="24" height="24" rx="4" fill="#EA4B71"/>
          <text x="12" y="16" textAnchor="middle" fill="white" fontSize="10" fontWeight="bold">n8n</text>
        </svg>
      ),
      connected: true,
    },
  ]

  return (
    <div className="space-y-6">
      {/* Tabs */}
      <div className="bg-gray-100 p-1 rounded-lg grid grid-cols-3">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => {
              setActiveTab(tab.id)
              setMessage(null)
            }}
            className={`flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold transition-all ${
              activeTab === tab.id
                ? 'bg-[#FF3C51] text-white shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {tab.icon}
            <span className="hidden sm:inline">{tab.label}</span>
          </button>
        ))}
      </div>

      {/* Message Display */}
      {message && (
        <div className={`p-4 rounded-lg ${
          message.type === 'success'
            ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
            : 'bg-destructive/5 border border-destructive/20 text-destructive'
        }`}>
          <div className="flex items-start gap-3">
            {message.type === 'success' ? (
              <CheckCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
            )}
            <p className="text-sm font-medium">{message.text}</p>
          </div>
        </div>
      )}

      {/* Profile Tab */}
      {activeTab === 'profile' && (
        <div className="grid md:grid-cols-[300px_1fr] gap-6">
          {/* Left Column: Avatar + Interests */}
          <div className="space-y-6">
            {/* Avatar Card */}
            <div className="rounded-lg border bg-card p-6 flex flex-col items-center">
              <div className="relative mb-4">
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
                <button
                  onClick={randomizeAvatar}
                  className="absolute bottom-1 right-1 bg-[#FF3C51] text-white p-2 rounded-full hover:bg-[#E7000B] transition-colors shadow-lg"
                  title="Randomize color"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg text-foreground">
                {name || 'Your Name'}
              </h3>
              <p className="text-xs text-muted-foreground">{user.email}</p>
            </div>

            {/* Interests Card */}
            <div className="rounded-lg border bg-card p-6">
              <label className="font-semibold text-xs uppercase text-gray-500 mb-3 block">
                Interests
              </label>
              <div className="flex flex-wrap gap-2 mb-3">
                {interests.length === 0 && (
                  <p className="text-xs text-muted-foreground">No interests added yet</p>
                )}
                {interests.map((interest) => (
                  <Badge
                    key={interest}
                    className={`bg-[#FF3C51] text-white rounded-full px-3 py-1 text-xs font-semibold cursor-pointer hover:bg-[#E7000B] transition-all ${
                      deletingInterest === interest ? 'animate-pulse bg-destructive' : ''
                    }`}
                    onClick={() => removeInterest(interest)}
                  >
                    {interest}
                    <X className="w-3 h-3 ml-1.5" />
                  </Badge>
                ))}
              </div>
              <div className="flex gap-2">
                <Input
                  value={newInterest}
                  onChange={(e) => setNewInterest(e.target.value)}
                  placeholder="Add interest..."
                  className="text-xs h-8"
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addInterest())}
                />
                <Button
                  type="button"
                  size="sm"
                  onClick={addInterest}
                  disabled={!newInterest.trim()}
                  className="h-8 px-3 bg-[#FF3C51] hover:bg-[#E7000B]"
                >
                  <Plus className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          </div>

          {/* Right Column: Personal Info + Password */}
          <div className="space-y-6">
            {/* Personal Info */}
            <div className="rounded-lg border bg-card p-6">
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold text-foreground mb-4">
                Personal Information
              </h3>
              <form onSubmit={handleUpdateProfile} className="space-y-4">
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label className="font-semibold text-xs uppercase text-gray-500">
                      Full Name
                    </Label>
                    <Input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name"
                      className="h-11"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="font-semibold text-xs uppercase text-gray-500">
                      Email
                    </Label>
                    <Input
                      type="email"
                      value={user.email}
                      disabled
                      className="h-11 bg-muted cursor-not-allowed"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="font-semibold text-xs uppercase text-gray-500">
                    Bio
                  </Label>
                  <textarea
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="Tell us about yourself"
                    rows={3}
                    className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 resize-none"
                  />
                </div>

                <Button
                  type="submit"
                  disabled={isLoading}
                  className="bg-[#FF3C51] hover:bg-[#E7000B]"
                >
                  {isLoading ? 'Saving...' : 'Save Changes'}
                </Button>
              </form>
            </div>

            {/* Password Change */}
            <div className="rounded-lg border bg-card p-6">
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold text-foreground mb-4">
                Change Password
              </h3>
              <form onSubmit={handleChangePassword} className="space-y-4">
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label className="font-semibold text-xs uppercase text-gray-500">
                      New Password
                    </Label>
                    <Input
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="h-11"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="font-semibold text-xs uppercase text-gray-500">
                      Confirm Password
                    </Label>
                    <Input
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="h-11"
                    />
                  </div>
                </div>
                <Button
                  type="submit"
                  variant="outline"
                  disabled={isLoading || !newPassword || !confirmPassword}
                >
                  {isLoading ? 'Updating...' : 'Update Password'}
                </Button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Preferences Tab */}
      {activeTab === 'preferences' && (
        <div className="rounded-lg border bg-card p-6 space-y-6">
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold text-foreground">
            Notifications
          </h3>

          <div className="space-y-4">
            <div className="flex items-center justify-between py-3 border-b">
              <div>
                <p className="text-sm font-semibold text-foreground">Email Notifications</p>
                <p className="text-xs text-muted-foreground">Receive email updates about your content</p>
              </div>
              <Switch
                checked={emailNotifications}
                onCheckedChange={setEmailNotifications}
              />
            </div>

            <div className="flex items-center justify-between py-3 border-b">
              <div>
                <p className="text-sm font-semibold text-foreground">Content Alerts</p>
                <p className="text-xs text-muted-foreground">Get notified when automated content is ready</p>
              </div>
              <Switch
                checked={contentAlerts}
                onCheckedChange={setContentAlerts}
              />
            </div>

            <div className="flex items-center justify-between py-3">
              <div>
                <p className="text-sm font-semibold text-foreground">Weekly Digest</p>
                <p className="text-xs text-muted-foreground">Weekly summary of trending topics and content performance</p>
              </div>
              <Switch
                checked={weeklyDigest}
                onCheckedChange={setWeeklyDigest}
              />
            </div>
          </div>

          <div className="pt-4 border-t">
            <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold text-foreground mb-4">
              Automation Rules
            </h3>
            <div className="bg-primary/5 border border-primary/20 rounded-lg p-4">
              <p className="text-sm text-muted-foreground">
                Automation preferences are configured per-automation in the Schedule & Automate section of the Dashboard.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Integrations Tab */}
      {activeTab === 'integrations' && (
        <div className="space-y-4">
          {integrations.map((integration) => (
            <div
              key={integration.name}
              className="rounded-lg border bg-card p-5 flex items-center gap-4"
            >
              <div className="w-12 h-12 rounded-lg bg-muted flex items-center justify-center flex-shrink-0">
                {integration.icon}
              </div>
              <div className="flex-1 min-w-0">
                <h4 className="font-semibold text-foreground text-sm">{integration.name}</h4>
                <p className="text-xs text-muted-foreground">{integration.description}</p>
              </div>
              <div className="flex-shrink-0">
                {integration.connected ? (
                  <Badge className="bg-emerald-50 text-emerald-600 border-0 font-semibold">
                    Connected
                  </Badge>
                ) : (
                  <Button variant="outline" size="sm" className="text-xs">
                    Connect
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
