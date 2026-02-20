'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { InterestsModal } from './InterestsModal'
import type { User } from '@supabase/supabase-js'
import {
  User as UserIcon,
  Bell,
  Share2,
  RefreshCw,
  CheckCircle,
  AlertCircle,
  X,
  Shield,
  Zap,
  ArrowRight,
  Plus,
} from 'lucide-react'

interface SettingsFormProps {
  user: User
  publisher: any
}

const AVATAR_BG_COLORS = ['#FF3C51', '#1A7F7F', '#7B3FF2', '#FFD600', '#12122E', '#0D9B9E', '#E7000B', '#4A90D9', '#F97316', '#10B981']
const AVATAR_TEXT_COLORS = ['#FFFFFF', '#FFFFFF', '#FFFFFF', '#12122E', '#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF', '#FFFFFF']

function getInitials(name: string, email: string) {
  if (name && name.trim()) {
    return name.trim().split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)
  }
  return (email || 'U')[0].toUpperCase()
}

export function SettingsForm({ user, publisher }: SettingsFormProps) {
  const [isLoading, setIsLoading] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Profile state
  const [name, setName] = useState(publisher?.name || '')
  const [bio, setBio] = useState(publisher?.bio || '')
  const [phone, setPhone] = useState(publisher?.phone || '')

  // Password state
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  // Avatar state
  const [avatarColorIndex, setAvatarColorIndex] = useState(0)

  // Interests
  const [interests, setInterests] = useState<string[]>(publisher?.interests || [])
  const [showInterestsModal, setShowInterestsModal] = useState(false)

  // Preferences
  const [emailNotifications, setEmailNotifications] = useState(true)
  const [contentAlerts, setContentAlerts] = useState(true)
  const [weeklyDigest, setWeeklyDigest] = useState(false)
  const [automationRule, setAutomationRule] = useState('Ask Every-time')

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
          interests,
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

  // Save interests to DB when modal closes
  const handleInterestsChange = (newInterests: string[]) => {
    setInterests(newInterests)
  }

  useEffect(() => {
    if (!showInterestsModal && interests !== (publisher?.interests || [])) {
      const supabase = createClient()
      supabase
        .from('publishers')
        .update({ interests })
        .eq('publisher_id', user.id)
        .then(({ error }) => {
          if (error) console.error('Failed to save interests:', error)
        })
    }
  }, [showInterestsModal])

  const integrations = [
    {
      name: 'Figma',
      description: 'Import templates directly from Figma',
      icon: (
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none">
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
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none">
          <rect width="24" height="24" rx="4" fill="#EA4B71"/>
          <text x="12" y="16" textAnchor="middle" fill="white" fontSize="10" fontWeight="bold">n8n</text>
        </svg>
      ),
      connected: true,
    },
  ]

  return (
    <div className="space-y-6">
      <Tabs defaultValue="profile" className="space-y-6">
        <TabsList className="bg-gray-100 p-1 rounded-lg w-full grid grid-cols-3 h-auto">
          <TabsTrigger
            value="profile"
            onClick={() => setMessage(null)}
            className="font-['Montserrat',sans-serif] font-semibold px-2 py-2.5 rounded-md data-[state=active]:bg-[#FF3C51] data-[state=active]:text-white data-[state=active]:shadow-sm flex items-center justify-center gap-2 transition-all"
          >
            <UserIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Profile</span>
          </TabsTrigger>
          <TabsTrigger
            value="preferences"
            onClick={() => setMessage(null)}
            className="font-['Montserrat',sans-serif] font-semibold px-2 py-2.5 rounded-md data-[state=active]:bg-[#FF3C51] data-[state=active]:text-white data-[state=active]:shadow-sm flex items-center justify-center gap-2 transition-all"
          >
            <Bell className="h-4 w-4" />
            <span className="hidden sm:inline">Preferences</span>
          </TabsTrigger>
          <TabsTrigger
            value="integrations"
            onClick={() => setMessage(null)}
            className="font-['Montserrat',sans-serif] font-semibold px-2 py-2.5 rounded-md data-[state=active]:bg-[#FF3C51] data-[state=active]:text-white data-[state=active]:shadow-sm flex items-center justify-center gap-2 transition-all"
          >
            <Share2 className="h-4 w-4" />
            <span className="hidden sm:inline">Integrations</span>
          </TabsTrigger>
        </TabsList>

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
        <TabsContent value="profile" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left Column */}
            <div className="lg:col-span-1 space-y-6">
              {/* Avatar */}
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

              {/* Interests */}
              <div className="rounded-lg border bg-card p-6">
                <div className="flex items-center justify-between mb-3">
                  <label className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg text-foreground">
                    Interests
                  </label>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowInterestsModal(true)}
                    className="text-[#FF3C51] hover:text-[#FF3C51] hover:bg-[#FF3C51]/10 h-8 px-2"
                  >
                    <Plus className="h-4 w-4 mr-1" /> Manage
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {interests.length === 0 ? (
                    <p className="text-xs text-muted-foreground italic">No interests selected yet.</p>
                  ) : (
                    interests.map((interest) => (
                      <Badge
                        key={interest}
                        className="px-3 py-1.5 rounded-full text-xs font-['Montserrat',sans-serif] font-semibold bg-[#FF3C51] text-white shadow-md hover:bg-[#E7000B] cursor-pointer transition-all"
                        onClick={() => setInterests(interests.filter(i => i !== interest))}
                      >
                        {interest}
                        <X className="w-3 h-3 ml-1.5" />
                      </Badge>
                    ))
                  )}
                </div>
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
                      <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-gray-500">
                        Full Name
                      </Label>
                      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className="h-11" />
                    </div>
                    <div className="space-y-2">
                      <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-gray-500">
                        Email
                      </Label>
                      <Input type="email" value={user.email} disabled className="h-11 bg-gray-50 text-gray-500 cursor-not-allowed" />
                    </div>
                    <div className="space-y-2">
                      <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-gray-500">
                        Phone Number
                      </Label>
                      <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+1 (555) 000-0000" className="h-11" />
                    </div>
                    <div className="space-y-2">
                      <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-gray-500">
                        Timezone
                      </Label>
                      <Input defaultValue="PST (UTC -8:00)" className="h-11" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label className="font-['Montserrat',sans-serif] font-semibold text-xs uppercase text-gray-500">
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
                  <div className="flex justify-end pt-4 border-t border-gray-100">
                    <Button
                      type="submit"
                      disabled={isLoading}
                      className="bg-[#FF3C51] hover:bg-[#E7000B] text-white font-['Montserrat',sans-serif] font-bold px-8 shadow-lg shadow-red-200"
                    >
                      {isLoading ? 'Saving...' : 'Save Profile Changes'}
                    </Button>
                  </div>
                </form>
              </div>

              {/* Security Card */}
              <div className="rounded-lg border bg-gray-50/50 p-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="bg-[#12122E] p-2 rounded-lg text-white">
                    <Shield className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="font-['Montserrat',sans-serif] font-bold text-sm text-foreground">Account Security</h4>
                    <p className="text-xs text-muted-foreground">Manage your password and account security</p>
                  </div>
                </div>
                <Button variant="outline" size="sm" className="bg-white font-bold text-xs">
                  Change Password
                </Button>
              </div>
            </div>
          </div>
        </TabsContent>

        {/* Preferences Tab */}
        <TabsContent value="preferences">
          <div className="rounded-lg border bg-card p-6 space-y-6">
            <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-foreground">
              Notification Preferences
            </h3>

            <div className="space-y-0">
              {/* Automation Rules */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-4 border-b border-gray-100">
                <div className="max-w-md">
                  <h4 className="font-['Montserrat',sans-serif] font-bold text-foreground">Automation Rules</h4>
                  <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
                    Define how the AI handles automated content generation.
                  </p>
                </div>
                <Select value={automationRule} onValueChange={setAutomationRule}>
                  <SelectTrigger className="w-[180px] font-['Montserrat',sans-serif] font-semibold">
                    <SelectValue placeholder="Select rule" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Ask Every-time">Ask Every-time</SelectItem>
                    <SelectItem value="Notify Every-time">Notify Every-time</SelectItem>
                    <SelectItem value="Don't Ask">Don&apos;t Ask</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between py-4 border-b border-gray-100">
                <div>
                  <p className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">Email Notifications</p>
                  <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">Receive email updates about your content</p>
                </div>
                <Switch checked={emailNotifications} onCheckedChange={setEmailNotifications} />
              </div>

              <div className="flex items-center justify-between py-4 border-b border-gray-100">
                <div>
                  <p className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">Content Alerts</p>
                  <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">Get notified when automated content is ready</p>
                </div>
                <Switch checked={contentAlerts} onCheckedChange={setContentAlerts} />
              </div>

              <div className="flex items-center justify-between py-4">
                <div>
                  <p className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">Weekly Digest</p>
                  <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">Weekly summary of trending topics and content performance</p>
                </div>
                <Switch checked={weeklyDigest} onCheckedChange={setWeeklyDigest} />
              </div>
            </div>
          </div>
        </TabsContent>

        {/* Integrations Tab */}
        <TabsContent value="integrations">
          <div className="rounded-lg border bg-card p-6 space-y-6">
            <div>
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-foreground">
                Connected Integrations
              </h3>
              <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
                Connect your social media accounts and other services to enable direct publishing.
              </p>
            </div>

            <div className="space-y-0">
              {integrations.map((integration) => (
                <div key={integration.name} className="flex items-center justify-between py-4 border-b border-gray-100 last:border-0">
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-full flex items-center justify-center ${
                      integration.connected ? 'bg-[#12122E] text-white' : 'bg-gray-100 text-gray-400'
                    }`}>
                      {integration.icon}
                    </div>
                    <div>
                      <h4 className="font-['Montserrat',sans-serif] font-bold text-sm text-foreground">{integration.name}</h4>
                      <p className="text-xs text-muted-foreground">{integration.description}</p>
                    </div>
                  </div>
                  {integration.connected ? (
                    <Badge variant="outline" className="border-emerald-200 text-emerald-600 font-semibold">Connected</Badge>
                  ) : (
                    <Button size="sm" className="bg-[#FF3C51] hover:bg-[#E7000B] text-white text-xs">
                      Connect
                    </Button>
                  )}
                </div>
              ))}
            </div>

            {/* Navy promo card */}
            <div className="bg-[#12122E] rounded-2xl p-8 text-white relative overflow-hidden group mt-8">
              <div className="absolute top-0 right-0 p-8 opacity-10 group-hover:scale-110 transition-transform duration-500">
                <Zap className="h-24 w-24" />
              </div>
              <div className="relative z-10 space-y-4 max-w-xl">
                <div className="inline-flex items-center gap-2 px-3 py-1 bg-[#FF3C51] rounded-full text-[10px] font-bold uppercase tracking-wider">
                  New Feature
                </div>
                <h4 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-3xl leading-tight">
                  Automated Content Plan
                </h4>
                <p className="text-gray-300 font-['Montserrat',sans-serif] leading-relaxed">
                  Take full control of your news distribution. Automatically create, refine, and schedule content.
                </p>
                <div className="pt-4">
                  <Button className="bg-[#FF3C51] hover:bg-[#E7000B] text-white font-['Montserrat',sans-serif] font-bold h-12 px-8 text-lg shadow-xl shadow-red-900/20 group/btn transition-all">
                    Configure Automation Rules
                    <ArrowRight className="ml-2 h-5 w-5 group-hover/btn:translate-x-1 transition-transform" />
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </TabsContent>
      </Tabs>

      {/* Interests Modal */}
      <InterestsModal
        open={showInterestsModal}
        onOpenChange={setShowInterestsModal}
        interests={interests}
        onInterestsChange={handleInterestsChange}
      />
    </div>
  )
}
