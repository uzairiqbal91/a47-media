'use client'

import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Globe, Loader2, CheckCircle2, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import type { WordPressConnectionPublic } from '@/lib/social/wordpress/wordpress-connection-store'

interface WordPressConnectModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  /** Existing connection when editing (secret is never returned; password stays blank). */
  existing?: WordPressConnectionPublic | null
  onSaved: (connection: WordPressConnectionPublic) => void
}

export function WordPressConnectModal({
  open,
  onOpenChange,
  workspaceId,
  existing,
  onSaved,
}: WordPressConnectModalProps) {
  const [siteUrl, setSiteUrl] = useState('')
  const [username, setUsername] = useState('')
  const [appPassword, setAppPassword] = useState('')
  const [postStatus, setPostStatus] = useState<'draft' | 'publish'>('draft')
  const [category, setCategory] = useState('')
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  const isEditing = !!existing

  useEffect(() => {
    if (!open) return
    setSiteUrl(existing?.siteUrl ?? '')
    setUsername(existing?.username ?? '')
    setAppPassword('')
    setPostStatus(existing?.config?.postStatus ?? 'draft')
    setCategory(existing?.config?.category ?? '')
    setTestResult(null)
  }, [open, existing])

  const config = () => ({
    postStatus,
    ...(category.trim() ? { category: category.trim() } : {}),
  })

  const handleTest = async () => {
    if (!siteUrl.trim() || !username.trim() || !appPassword.trim()) {
      toast.error('Enter the site URL, username, and application password to test.')
      return
    }
    setTesting(true)
    setTestResult(null)
    try {
      const res = await fetch(`/api/w/${workspaceId}/connectors/wordpress/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteUrl, username, appPassword }),
      })
      const data = await res.json().catch(() => ({}))
      setTestResult({ ok: !!data.success, message: data.message || (data.success ? 'Connected.' : 'Connection failed.') })
    } catch {
      setTestResult({ ok: false, message: 'Could not reach the test endpoint.' })
    } finally {
      setTesting(false)
    }
  }

  const handleSave = async () => {
    // Config-only edit: existing connection, no new password entered.
    const configOnly = isEditing && !appPassword.trim()

    if (!configOnly) {
      if (!siteUrl.trim() || !username.trim() || !appPassword.trim()) {
        toast.error('Site URL, username, and application password are required.')
        return
      }
    }

    setSaving(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/connectors/wordpress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          configOnly
            ? { config: config() }
            : { siteUrl, username, appPassword, config: config() },
        ),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to save connection')
      toast.success(isEditing ? 'WordPress settings updated' : 'WordPress connected')
      onSaved(data.connection)
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save connection')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="theme-creator theme-a47 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <Globe className="w-5 h-5 text-[#21759B]" />
            {isEditing ? 'Edit WordPress connection' : 'Connect WordPress'}
          </DialogTitle>
          <p className="text-sm text-muted-foreground font-sans">
            Use a WordPress{' '}
            <a
              href="https://wordpress.org/documentation/article/application-passwords/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline"
            >
              Application Password
            </a>{' '}
            (Users → Profile → Application Passwords), not your login password.
          </p>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="wp-site">Site URL</Label>
            <Input
              id="wp-site"
              placeholder="example.com"
              value={siteUrl}
              onChange={(e) => setSiteUrl(e.target.value)}
              autoComplete="off"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="wp-user">Username</Label>
            <Input
              id="wp-user"
              placeholder="editor"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="off"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="wp-pass">Application password</Label>
            <Input
              id="wp-pass"
              type="password"
              placeholder={isEditing ? 'Leave blank to keep current' : 'xxxx xxxx xxxx xxxx xxxx xxxx'}
              value={appPassword}
              onChange={(e) => setAppPassword(e.target.value)}
              autoComplete="new-password"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="wp-status">Publish as</Label>
              <select
                id="wp-status"
                value={postStatus}
                onChange={(e) => setPostStatus(e.target.value as 'draft' | 'publish')}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="draft">Draft</option>
                <option value="publish">Published</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wp-category">Default category</Label>
              <Input
                id="wp-category"
                placeholder="Optional"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                autoComplete="off"
              />
            </div>
          </div>

          {testResult && (
            <div
              className={`flex items-start gap-2 text-xs rounded-md p-2 ${
                testResult.ok ? 'bg-success/[0.08] text-success' : 'bg-destructive/10 text-destructive'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{testResult.message}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <Button variant="outline" onClick={handleTest} disabled={testing || saving}>
              {testing ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : null}
              Test connection
            </Button>
            <Button onClick={handleSave} disabled={saving} className="bg-primary text-primary-foreground">
              {saving ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : null}
              {isEditing ? 'Save changes' : 'Connect'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
