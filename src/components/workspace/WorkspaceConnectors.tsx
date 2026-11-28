'use client'

import { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'
import { SocialConnectModal } from '@/components/settings/SocialConnectModal'
import { ChooseConnectAccountDialog } from '@/components/workspace/ChooseConnectAccountDialog'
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
import { socialConnectionErrorMessage } from '@/lib/social/connection-scope'
import { WorkspacePage, WorkspacePageTitle } from '@/components/workspace/WorkspacePage'

/**
 * Per-client Connectors tab (`/w/[workspaceId]/connectors`).
 *
 * WordPress IS per-client: it stores a workspace-scoped connection (site URL +
 * username + application password, encrypted) in `wordpress_connections`, keyed
 * by workspace. Each client can connect a different WordPress site and edit its
 * publish defaults independently.
 *
 * All six social platforms are workspace-scoped Post for Me connections.
 * Provider credentials remain in Post for Me; this UI only receives public
 * connection status and display names from our server.
 *
 * ENG-1017: allowlist users (and staff) connect and disconnect on their client. Staff keep the
 * same flow. Workspace APIs must not call `forbidIfExternal` here.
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

interface WorkspaceSocialConnection {
  platform: string
  connected: boolean
  connected_at: string | null
  platform_username: string | null
}

export function WorkspaceConnectors() {
  const { workspace } = useWorkspace()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [connections, setConnections] = useState<Record<string, WorkspaceSocialConnection>>({})
  const [socialLoading, setSocialLoading] = useState(true)

  const [connectModal, setConnectModal] = useState<{ open: boolean; platform: PlatformDef | null }>({
    open: false,
    platform: null,
  })
  const [disconnecting, setDisconnecting] = useState<string | null>(null)
  // ENG-2436: the callback brought back several usable accounts; the person picks one.
  const [choosing, setChoosing] = useState<PlatformDef | null>(null)

  // WordPress (per-client) state.
  const [wpConnection, setWpConnection] = useState<WordPressConnectionPublic | null>(null)
  const [wpLoading, setWpLoading] = useState(true)
  const [wpModalOpen, setWpModalOpen] = useState(false)
  const [wpDisconnecting, setWpDisconnecting] = useState(false)

  useEffect(() => {
    const callbackError = searchParams.get('error')
    const connectedPlatform = SOCIAL_PLATFORMS.find(
      (platform) => searchParams.get(platform.id) === 'connected',
    )
    const choosePlatform = SOCIAL_PLATFORMS.find((platform) => platform.id === searchParams.get('choose'))
    if (!callbackError && !connectedPlatform && !choosePlatform) return

    if (choosePlatform) {
      setChoosing(choosePlatform)
    } else if (callbackError) {
      toast.error(socialConnectionErrorMessage(callbackError, searchParams))
    } else if (connectedPlatform) {
      toast.success(`${connectedPlatform.name} connected successfully!`)
    }
    router.replace(`/w/${workspace.id}/connectors`)
  }, [router, searchParams, workspace.id])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setWpLoading(true)
      setSocialLoading(true)
      try {
        const [wpRes, socialRes] = await Promise.all([
          fetch(`/api/w/${workspace.id}/connectors/wordpress`),
          fetch(`/api/w/${workspace.id}/connectors/social`),
        ])
        const [wpData, socialData] = await Promise.all([
          wpRes.json().catch(() => ({})),
          socialRes.json().catch(() => ({})),
        ])
        if (!cancelled && wpRes.ok) setWpConnection(wpData.connection ?? null)
        if (!cancelled && socialRes.ok) {
          const map = (socialData.connections ?? []).reduce(
            (
              acc: Record<string, WorkspaceSocialConnection>,
              connection: WorkspaceSocialConnection,
            ) => {
              acc[connection.platform] = connection
              return acc
            },
            {},
          )
          setConnections(map)
        }
      } catch {
        // Non-fatal — card renders as "not connected".
      } finally {
        if (!cancelled) {
          setWpLoading(false)
          setSocialLoading(false)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [workspace.id])

  const handleDisconnect = async (platformId: string, platformName: string) => {
    setDisconnecting(platformId)
    try {
      const res = await fetch(`/api/w/${workspace.id}/connectors/social`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: platformId }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Disconnect failed')
      }
      setConnections((current) => {
        const next = { ...current }
        delete next[platformId]
        return next
      })
      toast.success(`${platformName} disconnected`)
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
    <WorkspacePage>
      <WorkspacePageTitle
        description={`Connect the destinations ${workspace.name} publishes to. Approved content can be pushed to any connected platform.`}
      >
        Connectors
      </WorkspacePageTitle>
      <div className="max-w-3xl">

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
              <Badge variant="outline" className="border-success/30 text-success font-semibold">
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
              className="bg-primary hover:bg-primary/85 text-primary-foreground text-xs shrink-0"
              title="Connect WordPress"
            >
              <LinkIcon className="w-3.5 h-3.5 mr-1.5" />
              Connect
            </Button>
          )}
        </div>
      </div>

      {/* Social platforms — per-client Post for Me bindings */}
      <h2 className="font-sans text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
        Social
      </h2>
      <p className="font-sans text-xs text-muted-foreground mb-3">
        Connected separately for {workspace.name} through our posting partner.
      </p>
      <div className="grid sm:grid-cols-2 gap-4">
        {SOCIAL_PLATFORMS.map((platform) => {
          const connected = connections[platform.id]?.connected ?? false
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
                      : socialLoading
                        ? 'Loading…'
                        : 'Not connected'}
                  </p>
                </div>
              </div>

              {connected ? (
                <div className="flex items-center gap-2 shrink-0">
                  <Badge
                    variant="outline"
                    className="border-success/30 text-success font-semibold"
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
                  className="bg-primary hover:bg-primary/85 text-primary-foreground text-xs shrink-0"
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

      <ChooseConnectAccountDialog
        workspaceId={workspace.id}
        platformId={choosing?.id ?? null}
        platformName={choosing?.name ?? ''}
        onClose={() => setChoosing(null)}
        onConnected={(username) => {
          if (!choosing) return
          const platform = choosing
          setConnections((current) => ({
            ...current,
            [platform.id]: {
              platform: platform.id,
              connected: true,
              connected_at: new Date().toISOString(),
              platform_username: username,
            },
          }))
          setChoosing(null)
          toast.success(`${platform.name} connected successfully!`)
        }}
      />

      {connectModal.platform && (
        <SocialConnectModal
          open={connectModal.open}
          onOpenChange={(open) => setConnectModal({ ...connectModal, open })}
          platform={connectModal.platform.name}
          platformId={connectModal.platform.id}
          icon={connectModal.platform.icon}
          workspaceId={workspace.id}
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
    </WorkspacePage>
  )
}
