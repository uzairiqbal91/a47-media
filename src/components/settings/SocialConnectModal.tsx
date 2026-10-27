'use client'

import { useState, useEffect } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Loader2, ShieldCheck } from 'lucide-react'
import { singleDestinationNote } from '@/lib/social/connection-scope'

interface SocialConnectModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  platform: string
  platformId: string
  icon: React.ReactNode
  /** When set, bind the connection to this client workspace instead of the operator account. */
  workspaceId?: string
}

const PLATFORM_DESCRIPTIONS: Record<string, { description: string; permissions: string[] }> = {
  youtube: {
    description: 'Connect your YouTube account to post generated videos directly from Media Workbench.',
    permissions: [
      'Upload and publish videos to your channel',
      'View basic details and status of uploaded videos',
    ],
  },
  tiktok: {
    description: 'Connect your TikTok account to post generated videos directly from Media Workbench.',
    permissions: ['Post videos to your TikTok account', 'View your basic profile info'],
  },
  facebook: {
    description: 'Connect your Facebook account to post content directly from Media Workbench.',
    permissions: ['Post videos and photos to your Facebook Pages', 'View your managed Pages'],
  },
  instagram: {
    description: 'Connect your Instagram (Business) account to publish Reels directly from Media Workbench.',
    permissions: ['Publish Reels and posts to your Instagram business accounts', 'View your managed Pages to find linked Instagram accounts'],
  },
  linkedin: {
    description: 'Connect your LinkedIn account to publish posts directly from Media Workbench.',
    permissions: ['Publish posts to your LinkedIn profile', 'View basic profile info for account display'],
  },
  x: {
    description: 'Connect your X account to post content directly from Media Workbench.',
    permissions: ['Upload media and post tweets when you explicitly publish', 'Read your basic profile info for account display'],
  },
}

const PLATFORM_COLORS: Record<string, string> = {
  youtube: '#FF0000',
  tiktok: '#000000',
  facebook: '#1877F2',
  instagram: '#E4405F',
  linkedin: '#0A66C2',
  x: '#000000',
}

export function SocialConnectModal({
  open,
  onOpenChange,
  platform,
  platformId,
  icon,
  workspaceId,
}: SocialConnectModalProps) {
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [postizWaiting, setPostizWaiting] = useState(false)

  useEffect(() => {
    if (open) {
      setError(null)
      setIsLoading(false)
      setPostizWaiting(false)
    }
  }, [open, platformId])

  const handleConnect = async () => {
    setIsLoading(true)
    setError(null)
    try {
      const endpoint = workspaceId
        ? `/api/w/${workspaceId}/connectors/social/connect`
        : '/api/social/connect'
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Record where we are standing. Post for Me's Quickstart mode has ONE
        // project-level callback URL, so the server cannot know which page
        // started the flow unless we tell it now.
        body: JSON.stringify({
          platform: platformId,
          returnTo: window.location.pathname + window.location.search,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.auth_url) {
        throw new Error(data.error || `Failed to start ${platform} connection`)
      }
      if (data.vendor === 'postiz') {
        window.open(data.auth_url, '_blank', 'noopener,noreferrer')
        setPostizWaiting(true)
        setIsLoading(false)
        return
      }
      window.location.href = data.auth_url
    } catch (err) {
      setError((err as Error).message)
      setIsLoading(false)
    }
  }

  const finishPostiz = async () => {
    setIsLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/social/postiz/complete', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(
          data.error === 'no_account_found'
            ? 'No new channel showed up yet. Finish authorizing, then try again.'
            : data.error === 'stale_connect'
              ? 'Start the connection again, then finish it from this page.'
              : data.error === 'choose_one'
                ? 'More than one new channel matched. Connect one account at a time.'
                : data.error === 'already_bound_elsewhere'
                  ? 'That channel is already connected to another client.'
                  : data.error || 'Failed to finish the connection',
        )
      }
      onOpenChange(false)
      window.location.reload()
    } catch (err) {
      setError((err as Error).message)
      setIsLoading(false)
    }
  }

  const info = PLATFORM_DESCRIPTIONS[platformId]
  const color = PLATFORM_COLORS[platformId] || '#6366f1'

  if (!info) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent kind="form">
          <DialogHeader>
            <DialogTitle className="font-heading text-xl font-bold flex items-center gap-3">
              {icon} Connect {platform}
            </DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p className="text-sm text-muted-foreground font-sans">
              This integration is coming soon.
            </p>
          </div>
          <div className="flex justify-end">
            <Button variant="outline" onClick={() => onOpenChange(false)} className="font-sans font-semibold">
              Got it
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent kind="form">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl font-bold flex items-center gap-3">
            {icon}
            Connect {platform}
          </DialogTitle>
        </DialogHeader>

        <div className="py-4 space-y-4">
          <p className="text-sm text-muted-foreground font-sans leading-relaxed">
            {info.description}
            {' '}You&apos;ll be redirected to authorize access.
          </p>
          <div className="bg-muted/50 rounded-lg p-4">
            <p className="text-xs text-muted-foreground font-sans">We only request permission to:</p>
            <ul className="mt-2 space-y-1 text-xs text-foreground font-sans">
              {info.permissions.map((perm, i) => (
                <li key={i}>• {perm}</li>
              ))}
            </ul>
          </div>
          {/*
            Shown BEFORE the redirect, not after. Once the operator is on the provider's consent
            screen there is no way back to this dialog to explain why "Select All" will be refused.
          */}
          {singleDestinationNote(platformId) && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
              <p className="font-semibold">Choose one destination on the next screen</p>
              <p className="mt-1">{singleDestinationNote(platformId)}</p>
            </div>
          )}
          <div className="bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-lg p-4 flex gap-3">
            <ShieldCheck className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-blue-900 dark:text-blue-200 font-sans">
                Secure third-party connection
              </p>
              <p className="text-xs text-blue-700 dark:text-blue-300 font-sans mt-1 leading-relaxed">
                You&apos;ll be redirected to authorize via our trusted integration
                partner. Their name will appear on the authorization screen &mdash;
                this is expected. A47 Media never sees or stores your social media
                password.
              </p>
            </div>
          </div>
          {error && (
            <div className="bg-destructive/5 border border-destructive/20 rounded-lg p-3 text-sm text-destructive font-sans">
              {error}
            </div>
          )}
          {postizWaiting ? (
            <p className="text-xs text-muted-foreground font-sans">
              Authorize in the other tab, then finish here.
            </p>
          ) : null}
        </div>

        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isLoading} className="font-sans font-semibold">
            Cancel
          </Button>
          <Button
            onClick={postizWaiting ? finishPostiz : handleConnect}
            disabled={isLoading}
            className="text-white font-sans font-semibold"
            style={{ backgroundColor: color }}
          >
            {isLoading ? (
              <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Connecting...</>
            ) : postizWaiting ? (
              `Finish ${platform} connection`
            ) : (
              `Connect ${platform}`
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
