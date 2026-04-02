'use client'

import { useState, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { SocialConnectModal } from './SocialConnectModal'
import type { User } from '@supabase/supabase-js'
import type { SocialConnection } from '@/types/database'
import {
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

interface IntegrationsTabProps {
  user: User
  publisher_id: string
  socialConnections: SocialConnection[]
}

const COMING_SOON_PLATFORMS = new Set(['facebook', 'instagram'])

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

export function IntegrationsTab({ user, publisher_id, socialConnections }: IntegrationsTabProps) {
  const router = useRouter()
  const searchParams = useSearchParams()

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
      const { data } = await supabase
        .from('social_connections')
        .select('*')
        .eq('publisher_id', publisher_id)

      if (data) setLocalConnections(data)
    }

    // Ensure we always refresh connections on mount so UI reflects current state
    const code = searchParams.get('code')
    const state = searchParams.get('state')

    if (code) {
      const exchangeAndRefresh = async () => {
        const pendingPlatform = sessionStorage.getItem('oauth_pending_platform') || 'youtube'
        const displayName = platformNames[pendingPlatform] ?? pendingPlatform
        try {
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
            toast.success(`${displayName} connected successfully!`)
            await refreshConnections()
          } else {
            toast.error(`${displayName} connection failed. Please try again.`)
          }
        } catch {
          toast.error(`${displayName} connection failed. Please try again.`)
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
  }, [searchParams, router, publisher_id])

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
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Disconnect failed')
    } finally {
      setDisconnectingPlatform(null)
    }
  }

  return (
    <div className="space-y-6">
      <Card className="hover:shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] hover:translate-y-0">
        <CardHeader>
          <CardTitle className="font-display text-xl font-bold text-foreground">
            Social Media Integrations
          </CardTitle>
          <CardDescription>
            Connect your social media accounts to publish content directly from Media Workbench.
          </CardDescription>
        </CardHeader>
        <CardContent>
        <div className="grid md:grid-cols-2 gap-4">
          {SOCIAL_PLATFORMS.map(platform => {
            const connection = localConnections.find(c => c.platform === platform.id)
            const isConnected = connection?.connected ?? false
            const isDisconnecting = disconnectingPlatform === platform.id
            const isComingSoon = COMING_SOON_PLATFORMS.has(platform.id)

            return (
              <div
                key={platform.id}
                className="rounded-lg border p-4 flex items-center justify-between hover:border-primary/30 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-full flex items-center justify-center ${
                      isConnected ? 'text-white' : 'bg-muted text-muted-foreground'
                    }`}
                    style={isConnected ? { backgroundColor: platform.color } : undefined}
                  >
                    {platform.icon}
                  </div>
                  <div>
                    <h4 className="font-sans font-bold text-sm text-foreground">{platform.name}</h4>
                    <p className="text-xs text-muted-foreground">
                      {isConnected ? 'Connected' : 'Not connected'}
                    </p>
                  </div>
                </div>
                {isConnected ? (
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="border-emerald-200 text-emerald-700 font-semibold">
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
                  <div className="flex items-center gap-2">
                    {isComingSoon && (
                      <Badge variant="outline" className="border-muted-foreground/25 text-muted-foreground font-semibold">
                        Coming soon
                      </Badge>
                    )}
                    <Button
                      size="sm"
                      onClick={() => setConnectModal({ open: true, platform })}
                      disabled={isComingSoon}
                      variant={isComingSoon ? 'outline' : 'default'}
                      className="bg-primary hover:bg-primary/85 text-white text-xs"
                      title={isComingSoon ? `${platform.name} integration is coming soon` : `Connect ${platform.name}`}
                    >
                      <LinkIcon className="w-3.5 h-3.5 mr-1.5" />
                      Connect
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
        </CardContent>
      </Card>

      {/* Social Connect Modal */}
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
