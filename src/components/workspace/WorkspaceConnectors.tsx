'use client'

import { useState } from 'react'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'
import { useSocialConnections } from '@/hooks/use-social-connections'
import { SocialConnectModal } from '@/components/settings/SocialConnectModal'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Link as LinkIcon,
  Unlink,
  Facebook,
  Twitter,
  Linkedin,
  Instagram,
  Youtube,
  Globe,
  Loader2,
} from 'lucide-react'
import { toast } from 'sonner'

/**
 * Per-client Connectors tab (`/w/[workspaceId]/connectors`).
 *
 * NOTE (scope): connection state is currently publisher-scoped — the same
 * account set the account owner connects in Settings → Integrations. Binding a
 * distinct account PER client workspace (true per-client) is a follow-up
 * project: it needs `client_workspace_id` threaded through the OAuth
 * round-trip (connect → state → callback → upsert) and workspace-scoped token
 * paths. The DB unique key already supports it:
 * `(publisher_id, client_workspace_id, platform)`. Until then this tab is a
 * per-client VIEW over the account-wide connections + the connect entry point.
 *
 * WordPress is shown as a coming-soon card — its connector integration is a
 * separate project (FB/IG/YT/TT go through Post for Me; X/LinkedIn are direct).
 */

const TikTokIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor">
    <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-2.88 2.5 2.89 2.89 0 01-2.88-2.88 2.89 2.89 0 012.88-2.88c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 00-.79-.05A6.34 6.34 0 003.15 15.3a6.34 6.34 0 0010.86 4.46 6.3 6.3 0 001.86-4.49V8.74a8.18 8.18 0 004.72 1.5V6.79a4.84 4.84 0 01-1-.1z" />
  </svg>
)

type PlatformDef = {
  id: string
  name: string
  icon: React.ReactNode
  color: string
  /** Coming soon → no connect flow yet (connector integration is a later project). */
  comingSoon?: boolean
}

const PLATFORMS: PlatformDef[] = [
  { id: 'facebook', name: 'Facebook', icon: <Facebook className="w-5 h-5" />, color: '#1877F2' },
  { id: 'instagram', name: 'Instagram', icon: <Instagram className="w-5 h-5" />, color: '#E4405F' },
  { id: 'youtube', name: 'YouTube', icon: <Youtube className="w-5 h-5" />, color: '#FF0000' },
  { id: 'tiktok', name: 'TikTok', icon: <TikTokIcon className="w-5 h-5" />, color: '#000000' },
  { id: 'x', name: 'X (Twitter)', icon: <Twitter className="w-5 h-5" />, color: '#000000' },
  { id: 'linkedin', name: 'LinkedIn', icon: <Linkedin className="w-5 h-5" />, color: '#0A66C2' },
  { id: 'wordpress', name: 'WordPress', icon: <Globe className="w-5 h-5" />, color: '#21759B', comingSoon: true },
]

export function WorkspaceConnectors() {
  const { workspace } = useWorkspace()
  const { connections, isConnected, loading } = useSocialConnections()

  const [connectModal, setConnectModal] = useState<{ open: boolean; platform: PlatformDef | null }>({
    open: false,
    platform: null,
  })
  const [disconnecting, setDisconnecting] = useState<string | null>(null)

  const handleDisconnect = async (platformId: string, platformName: string) => {
    setDisconnecting(platformId)
    try {
      const res = await fetch('/api/social/disconnect', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: platformId }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Disconnect failed')
      }
      toast.success(`${platformName} disconnected`)
      // useSocialConnections reads once on mount; reload to reflect the change.
      window.location.reload()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Disconnect failed')
    } finally {
      setDisconnecting(null)
    }
  }

  return (
    <div className="flex-1 flex flex-col p-6 md:p-8 max-w-3xl">
      <h1 className="font-display text-2xl font-semibold text-foreground mb-1">Connectors</h1>
      <p className="font-sans text-sm text-muted-foreground mb-2">
        Connect the destinations {workspace.name} publishes to. Approved content can be pushed to
        any connected platform.
      </p>
      <p className="font-sans text-xs text-muted-foreground mb-8">
        Connections are managed at the account level for now — per-client accounts are coming.
      </p>

      <div className="grid sm:grid-cols-2 gap-4">
        {PLATFORMS.map((platform) => {
          const connected = !platform.comingSoon && isConnected(platform.id)
          const isDisconnecting = disconnecting === platform.id
          const username = connections[platform.id]?.connected
            ? connections[platform.id]?.platform_username ?? null
            : null

          return (
            <div
              key={platform.id}
              className="rounded-lg border p-4 flex items-center justify-between hover:border-primary/30 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                    connected ? 'text-white' : 'bg-muted text-muted-foreground'
                  }`}
                  style={connected ? { backgroundColor: platform.color } : undefined}
                >
                  {platform.icon}
                </div>
                <div className="min-w-0">
                  <h4 className="font-sans font-bold text-sm text-foreground truncate">
                    {platform.name}
                  </h4>
                  <p className="text-xs text-muted-foreground truncate">
                    {platform.comingSoon
                      ? 'Coming soon'
                      : connected
                        ? username
                          ? `Connected · ${username}`
                          : 'Connected'
                        : loading
                          ? 'Loading…'
                          : 'Not connected'}
                  </p>
                </div>
              </div>

              {platform.comingSoon ? (
                <Badge
                  variant="outline"
                  className="border-muted-foreground/25 text-muted-foreground font-semibold shrink-0"
                >
                  Coming soon
                </Badge>
              ) : connected ? (
                <div className="flex items-center gap-2 shrink-0">
                  <Badge
                    variant="outline"
                    className="border-emerald-200 text-emerald-700 font-semibold"
                  >
                    Connected
                  </Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => handleDisconnect(platform.id, platform.name)}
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
                  className="bg-primary hover:bg-primary/85 text-white text-xs shrink-0"
                  title={`Connect ${platform.name}`}
                >
                  <LinkIcon className="w-3.5 h-3.5 mr-1.5" />
                  Connect
                </Button>
              )}
            </div>
          )
        })}
      </div>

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
