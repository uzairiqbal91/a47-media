'use client'

import { useState, useEffect } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Loader2 } from 'lucide-react'

interface SocialConnectModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  platform: string
  platformId: string
  icon: React.ReactNode
}

export function SocialConnectModal({ open, onOpenChange, platform, platformId, icon }: SocialConnectModalProps) {
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Reset state when modal opens or platform changes
  useEffect(() => {
    if (open) {
      setError(null)
      setIsLoading(false)
    }
  }, [open, platformId])

  const handleYouTubeConnect = async () => {
    setIsLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/youtube')
      const data = await res.json()
      if (!res.ok || !data.auth_url) {
        throw new Error(data.error || 'Failed to start YouTube connection')
      }
      // Redirect to Google OAuth consent screen
      window.location.href = data.auth_url
    } catch (err) {
      setError((err as Error).message)
      setIsLoading(false)
    }
  }

  const handleTikTokConnect = async () => {
    setIsLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/tiktok')
      const data = await res.json()
      if (!res.ok || !data.auth_url) {
        throw new Error(data.error || 'Failed to start TikTok connection')
      }
      // Redirect to TikTok OAuth consent screen
      window.location.href = data.auth_url
    } catch (err) {
      setError((err as Error).message)
      setIsLoading(false)
    }
  }

  // YouTube gets a real OAuth flow
  if (platformId === 'youtube') {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold flex items-center gap-3">
              {icon}
              Connect {platform}
            </DialogTitle>
          </DialogHeader>

          <div className="py-4 space-y-4">
            <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] leading-relaxed">
              Connect your YouTube account to post generated videos directly from Media Workbench.
              You&apos;ll be redirected to Google to authorize access.
            </p>

            <div className="bg-muted/50 rounded-lg p-4">
              <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                We only request permission to:
              </p>
              <ul className="mt-2 space-y-1 text-xs text-foreground font-['Montserrat',sans-serif]">
                <li>• Upload videos to your YouTube channel</li>
              </ul>
            </div>

            {error && (
              <div className="bg-destructive/5 border border-destructive/20 rounded-lg p-3 text-sm text-destructive font-['Montserrat',sans-serif]">
                {error}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3">
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isLoading}
              className="font-['Montserrat',sans-serif] font-semibold"
            >
              Cancel
            </Button>
            <Button
              onClick={handleYouTubeConnect}
              disabled={isLoading}
              className="bg-[#FF0000] hover:bg-[#FF0000]/85 text-white font-['Montserrat',sans-serif] font-semibold"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Connecting...
                </>
              ) : (
                'Connect YouTube'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  // TikTok gets a real OAuth flow
  if (platformId === 'tiktok') {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold flex items-center gap-3">
              {icon}
              Connect {platform}
            </DialogTitle>
          </DialogHeader>

          <div className="py-4 space-y-4">
            <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] leading-relaxed">
              Connect your TikTok account to post generated videos directly from Media Workbench.
              You&apos;ll be redirected to TikTok to authorize access.
            </p>

            <div className="bg-muted/50 rounded-lg p-4">
              <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                We only request permission to:
              </p>
              <ul className="mt-2 space-y-1 text-xs text-foreground font-['Montserrat',sans-serif]">
                <li>• Post videos to your TikTok account</li>
                <li>• View your basic profile info</li>
              </ul>
            </div>

            {error && (
              <div className="bg-destructive/5 border border-destructive/20 rounded-lg p-3 text-sm text-destructive font-['Montserrat',sans-serif]">
                {error}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3">
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isLoading}
              className="font-['Montserrat',sans-serif] font-semibold"
            >
              Cancel
            </Button>
            <Button
              onClick={handleTikTokConnect}
              disabled={isLoading}
              className="bg-[#000000] hover:bg-[#000000]/85 text-white font-['Montserrat',sans-serif] font-semibold"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Connecting...
                </>
              ) : (
                'Connect TikTok'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  // Facebook gets a real OAuth flow
  if (platformId === 'facebook') {
    const handleFacebookConnect = async () => {
      setIsLoading(true)
      setError(null)
      try {
        const res = await fetch('/api/facebook')
        const data = await res.json()
        if (!res.ok || !data.auth_url) {
          throw new Error(data.error || 'Failed to start Facebook connection')
        }
        // Redirect to Facebook OAuth consent screen
        window.location.href = data.auth_url
      } catch (err) {
        setError((err as Error).message)
        setIsLoading(false)
      }
    }

    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold flex items-center gap-3">
              {icon}
              Connect {platform}
            </DialogTitle>
          </DialogHeader>

          <div className="py-4 space-y-4">
            <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] leading-relaxed">
              Connect your Facebook account to post generated videos directly from Media Workbench.
              You&apos;ll be redirected to Facebook to authorize access.
            </p>

            <div className="bg-muted/50 rounded-lg p-4">
              <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                We only request permission to:
              </p>
              <ul className="mt-2 space-y-1 text-xs text-foreground font-['Montserrat',sans-serif]">
                <li>• Post videos to your Facebook Pages</li>
                <li>• View your managed Pages</li>
              </ul>
            </div>

            {error && (
              <div className="bg-destructive/5 border border-destructive/20 rounded-lg p-3 text-sm text-destructive font-['Montserrat',sans-serif]">
                {error}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3">
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isLoading}
              className="font-['Montserrat',sans-serif] font-semibold"
            >
              Cancel
            </Button>
            <Button
              onClick={handleFacebookConnect}
              disabled={isLoading}
              className="bg-[#1877F2] hover:bg-[#1877F2]/85 text-white font-['Montserrat',sans-serif] font-semibold"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Connecting...
                </>
              ) : (
                'Connect Facebook'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  // Other platforms: show "Coming Soon" placeholder
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold flex items-center gap-3">
            {icon}
            Connect {platform}
          </DialogTitle>
        </DialogHeader>

        <div className="py-4 space-y-4">
          <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] leading-relaxed">
            Connect your <strong>{platform}</strong> account to publish content directly from Media Workbench.
            This integration is coming soon — we&apos;ll notify you when it&apos;s available.
          </p>

          <div className="bg-muted/50 rounded-lg p-4">
            <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
              When connected, you&apos;ll be able to:
            </p>
            <ul className="mt-2 space-y-1 text-xs text-foreground font-['Montserrat',sans-serif]">
              <li>• Publish content directly to {platform}</li>
              <li>• Schedule posts for optimal timing</li>
              <li>• Track engagement metrics</li>
            </ul>
          </div>
        </div>

        <div className="flex justify-end">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="font-['Montserrat',sans-serif] font-semibold"
          >
            Got it
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
