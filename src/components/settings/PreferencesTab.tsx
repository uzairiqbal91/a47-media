'use client'

import { useState, useCallback, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import type { User } from '@supabase/supabase-js'
import type { Publisher, UserPreferences } from '@/types/database'

interface PreferencesTabProps {
  user: User
  preferences: UserPreferences | null
  publisher: Publisher | null
  lenses: { id: string; name: string; publisher_id: string; created_at: string }[]
  formats: { id: string; format: string; spec_name: string; is_active: boolean }[]
}

export function PreferencesTab({ user, preferences, publisher, lenses, formats }: PreferencesTabProps) {
  // Preferences state
  const [emailNotifications, setEmailNotifications] = useState(preferences?.email_notifications ?? true)
  const [contentAlerts, setContentAlerts] = useState(preferences?.content_alerts ?? true)
  const [weeklyDigest, setWeeklyDigest] = useState(preferences?.weekly_digest ?? false)
  const [automationRule, setAutomationRule] = useState(preferences?.automation_rule || 'ask_everytime')
  const [defaultLensId, setDefaultLensId] = useState(publisher?.default_lens_id || 'none')
  const [defaultFormat, setDefaultFormat] = useState(publisher?.default_format || 'none')
  const [prefSaving, setPrefSaving] = useState(false)
  const [prefMessage, setPrefMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const prefDebounce = useRef<NodeJS.Timeout | null>(null)

  const savePreferences = useCallback(async (updates: Partial<{
    email_notifications: boolean
    content_alerts: boolean
    weekly_digest: boolean
    automation_rule: string
  }>) => {
    setPrefSaving(true)
    setPrefMessage(null)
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
      setPrefMessage({ type: 'success', text: 'Preferences saved' })
    } catch (error) {
      console.error('[PreferencesTab] Preferences save error:', error)
      setPrefMessage({ type: 'error', text: 'Failed to save preferences' })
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
      console.error('[PreferencesTab] Default lens save error:', error)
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
      console.error('[PreferencesTab] Default format save error:', error)
    }
  }

  return (
    <div className="max-w-2xl space-y-8">
      {prefMessage && (
        <p role={prefMessage.type === 'error' ? 'alert' : 'status'} aria-live="polite" className={prefMessage.type === 'error' ? 'border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive' : 'border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700'}>
          {prefMessage.text}
        </p>
      )}
      {/* Notification Preferences */}
      <Card className="rounded-sm border-border shadow-none">
        <CardHeader>
          <CardTitle className="font-display text-xl font-bold text-foreground">
            Notification Preferences
          </CardTitle>
          <p className="text-xs text-primary font-sans" aria-live="polite">
            {prefSaving ? 'Saving...' : ''}
          </p>
        </CardHeader>
        <CardContent>
        <div className="space-y-0">
          {/* Automation Rules */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-4 border-b">
            <div className="max-w-md">
              <h4 className="font-sans font-bold text-foreground">Automation Rules</h4>
              <p className="text-sm text-muted-foreground font-sans">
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
              <SelectTrigger className="w-[180px] font-sans font-semibold">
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
              <p className="text-sm font-semibold text-foreground font-sans">Email Notifications</p>
              <p className="text-xs text-muted-foreground font-sans">
                Receive email updates about your content
              </p>
              <p className="text-xs text-primary/70 font-sans mt-0.5">
                Email delivery coming soon — in-app notifications are active now
              </p>
            </div>
            <Switch
              aria-label="Email notifications"
              checked={emailNotifications}
              onCheckedChange={(checked) => {
                setEmailNotifications(checked)
                debouncedSavePreferences({ email_notifications: checked })
              }}
            />
          </div>

          <div className="flex items-center justify-between py-4 border-b">
            <div>
              <p className="text-sm font-semibold text-foreground font-sans">Content Alerts</p>
              <p className="text-xs text-muted-foreground font-sans">Get notified when automated content is ready</p>
            </div>
            <Switch
              aria-label="Content alerts"
              checked={contentAlerts}
              onCheckedChange={(checked) => {
                setContentAlerts(checked)
                debouncedSavePreferences({ content_alerts: checked })
              }}
            />
          </div>

          <div className="flex items-center justify-between py-4">
            <div>
              <p className="text-sm font-semibold text-foreground font-sans">Weekly Digest</p>
              <p className="text-xs text-muted-foreground font-sans">Weekly summary of trending topics and content performance</p>
            </div>
            <Switch
              aria-label="Weekly digest"
              checked={weeklyDigest}
              onCheckedChange={(checked) => {
                setWeeklyDigest(checked)
                debouncedSavePreferences({ weekly_digest: checked })
              }}
            />
          </div>
        </div>
        </CardContent>
      </Card>

      <Card className="rounded-sm border-border shadow-none">
        <CardHeader>
          <CardTitle className="font-display text-xl font-bold text-foreground">
            Content Defaults
          </CardTitle>
          <CardDescription>
            Set defaults to speed up your content creation workflow.
          </CardDescription>
        </CardHeader>
        <CardContent>

        <div className="grid md:grid-cols-2 gap-6">
          {/* Default Lens */}
          <div className="space-y-2">
            <Label htmlFor="settings-default-lens" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              Default House Lens
            </Label>
            {lenses.length === 0 ? (
              <div className="bg-muted/50 rounded-lg p-4 text-center">
                <p className="text-xs text-muted-foreground font-sans">
                  No lenses available yet. Lenses are created during client onboarding.
                </p>
              </div>
            ) : (
              <Select value={defaultLensId} onValueChange={handleDefaultLensChange}>
                <SelectTrigger className="font-sans">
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
            <p className="text-xs text-muted-foreground font-sans">
              Auto-selects this lens when creating new content
            </p>
          </div>

          {/* Default Format */}
          <div className="space-y-2">
            <Label htmlFor="settings-default-format" className="font-sans font-semibold text-xs uppercase tracking-wide text-muted-foreground">
              Default Content Format
            </Label>
            <Select value={defaultFormat} onValueChange={handleDefaultFormatChange}>
              <SelectTrigger className="font-sans">
                <SelectValue placeholder="No default (select each time)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No default</SelectItem>
                {formats.map(f => (
                  <SelectItem key={f.id} value={f.spec_name}>{f.spec_name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground font-sans">
              Auto-selects this format when creating new content
            </p>
          </div>
        </div>
        </CardContent>
      </Card>
    </div>
  )
}
