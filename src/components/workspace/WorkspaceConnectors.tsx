'use client'

import { useEffect, useState } from 'react'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'
import { useSocialConnections } from '@/hooks/use-social-connections'
import { SocialConnectModal } from '@/components/settings/SocialConnectModal'
import { WordPressConnectModal } from '@/components/workspace/WordPressConnectModal'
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
  Settings2,
} from 'lucide-react'
import { toast } from 'sonner'
import type { WordPressConnectionPublic } from '@/lib/social/wordpress/wordpress-connection-store'

/**
 * Per-client Connectors tab (`/w/[workspaceId]/connectors`).
 *
 * WordPress IS per-client: it stores a workspace-scoped connection (site URL +
 * username + application password, encrypted) in `wordpress_connections`, keyed
 * by workspace. Each client can connect a different WordPress site and edit its
 * publish defaults independently.
 *
 * The social platforms (FB/IG/YT/TT via Post for Me; X/LinkedIn direct) remain
 * account-scoped for now — a follow-up threads `client_workspace_id` through the
 * OAuth round-trip. Until then those cards are a per-client view over the
 * account-wide connections.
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
}

const SOCIAL_PLATFORMS: PlatformDef[] = [
  { id: 'facebook', name: 'Facebook', icon: <Facebook className="w-5 h-5" />, color: '#1877F2' },
  { id: 'instagram', name: 'Instagram', icon: <Instagram className="w-5 h-5" />, color: '#E4405F' },
  { id: 'youtube', name: 'YouTube', icon: <Youtube className="w-5 h-5" />, color: '#FF0000' },
  { id: 'tiktok', name: 'TikTok', icon: <TikTokIcon className="w-5 h-5" />, color: '#000000' },
  { id: 'x', name: 'X (Twitter)', icon: <Twitter className="w-5 h-5" />, color: '#000000' },
  { id: 'linkedin', name: 'LinkedIn', icon: <Linkedin className="w-5 h-5" />, color: '#0A66C2' },
]

const WORDPRESS_COLOR = '#21759B'

export function WorkspaceConnectors() {
  const { workspace } = useWorkspace()
  const { connections, isConnected, loading } = useSocialConnections()

  const [connectModal, setConnectModal] = useState<{ open: boolean; platform: PlatformDef | null }>({
    open: false,
    platform: null,
  })
  const [disconnecting, setDisconnecting] = useState<string | null>(null)

  // WordPress (per-client) state.
  const [wpConnection, setWpConnection] = useState<WordPressConnectionPublic | null>(null)
  const [wpLoading, setWpLoading] = useState(true)
  const [wpModalOpen, setWpModalOpen] = useState(false)
  const [wpDisconnecting, setWpDisconnecting] = useState(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setWpLoading(true)
      try {
        const res = await fetch(`/api/w/${workspace.id}/connectors/wordpress`)
        const data = await res.json().catch(() => ({}))
        if (!cancelled && res.ok) setWpConnection(data.connection ?? null)
      } catch {
        // Non-fatal — card renders as "not connected".
      } finally {
        if (!cancelled) setWpLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [workspace.id])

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
      window.location.reload()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Disconnect failed')
    } finally {
      setDisconnecting(null)
    }
  }

  const handleWordPressDisconnect = async () => {
    setWpDisconnecting(true)
    try {
      const res = await fetch(`/api/w/${workspace.id}/connectors/wordpress`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Disconnect failed')
      }
      setWpConnection(null)
      toast.success('WordPress disconnected')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Disconnect failed')
    } finally {
      setWpDisconnecting(false)
    }
  }

  const wpConnected = !!wpConnection

  return (
    <div className="flex-1 flex flex-col p-6 md:p-8 max-w-3xl">
      <h1 className="font-display text-2xl font-semibold text-foreground mb-1">Connectors</h1>
      <p className="font-sans text-sm text-muted-foreground mb-8">
        Connect the destinations {workspace.name} publishes to. Approved content can be pushed to
        any connected platform.
      </p>

      {/* WordPress — per-client */}
      <h2 className="font-sans text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
        Publishing
      </h2>
      <div className="mb-8">
        <div className="rounded-lg border p-4 flex items-center justify-between gap-3 hover:border-primary/30 transition-colors">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                wpConnected ? 'text-white' : 'bg-muted text-muted-foreground'
              }`}
              style={wpConnected ? { backgroundColor: WORDPRESS_COLOR } : undefined}
            >
              <Globe className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h4 className="font-sans font-bold text-sm text-foreground truncate">
                {wpConnected ? wpConnection?.siteUrl : 'WordPress'}
              </h4>
              <p className="text-xs text-muted-foreground truncate">
                {wpLoading
                  ? 'Loading…'
                  : wpConnected
                    ? `WordPress · ${
                        wpConnection?.config?.postStatus === 'publish'
                          ? 'Publishes live'
                          : 'Saves as draft'
                      }`
                    : 'Not connected · connect a site to publish approved content'}
              </p>
            </div>
          </div>

          {wpConnected ? (
            <div className="flex items-center gap-2 shrink-0">
              <Badge variant="outline" className="border-emerald-200 text-emerald-700 font-semibold">
                Connected
              </Badge>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setWpModalOpen(true)}
                className="text-muted-foreground hover:text-foreground h-8 w-8 p-0"
                title="Edit WordPress settings"
              >
                <Settings2 className="w-3.5 h-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={handleWordPressDisconnect}
                disabled={wpDisconnecting}
                className="text-muted-foreground hover:text-destructive h-8 w-8 p-0"
                title="Disconnect WordPress"
              >
                {wpDisconnecting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Unlink className="w-3.5 h-3.5" />
                )}
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              onClick={() => setWpModalOpen(true)}
              disabled={wpLoading}
              className="bg-primary hover:bg-primary/85 text-white text-xs shrink-0"
              title="Connect WordPress"
            >
              <LinkIcon className="w-3.5 h-3.5 mr-1.5" />
              Connect
            </Button>
          )}
        </div>
      </div>

      {/* Social platforms — account-scoped */}
      <h2 className="font-sans text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
        Social
      </h2>
      <p className="font-sans text-xs text-muted-foreground mb-3">
        Managed at the account level for now — per-client accounts are coming.
      </p>
      <div className="grid sm:grid-cols-2 gap-4">
        {SOCIAL_PLATFORMS.map((platform) => {
          const connected = isConnected(platform.id)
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
                    {connected
                      ? username
                        ? `Connected · ${username}`
                        : 'Connected'
                      : loading
                        ? 'Loading…'
                        : 'Not connected'}
                  </p>
                </div>
              </div>

              {connected ? (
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

      <WordPressConnectModal
        open={wpModalOpen}
        onOpenChange={setWpModalOpen}
        workspaceId={workspace.id}
        existing={wpConnection}
        onSaved={(connection) => setWpConnection(connection)}
      />
    </div>
  )
}
