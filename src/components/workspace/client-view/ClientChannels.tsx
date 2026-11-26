'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { AlertTriangle, CheckCircle2, Facebook, Info, Instagram, Linkedin, Loader2, Plus, RotateCw, Twitter, Youtube } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { ChooseConnectAccountDialog } from '@/components/workspace/ChooseConnectAccountDialog'
import { ClientPageTitle } from './ClientPageTitle'
import { useClientView } from './ClientViewProvider'
import {
  CHANNEL_CONNECT_NOTES,
  CHANNEL_PLATFORMS,
  NEEDS_RECONNECT_COPY,
  channelReturnMessage,
  orderChannels,
  type ChannelEntry,
  type ChannelPlatform,
  type ChannelPlatformId,
  type SocialConnectionRow,
} from './channel-state'
import { formatDay } from './post-slot'

const TikTokIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-2.88 2.5 2.89 2.89 0 01-2.88-2.88 2.89 2.89 0 012.88-2.88c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 00-.79-.05A6.34 6.34 0 003.15 15.3a6.34 6.34 0 0010.86 4.46 6.3 6.3 0 001.86-4.49V8.74a8.18 8.18 0 004.72 1.5V6.79a4.84 4.84 0 01-1-.1z" />
  </svg>
)

function PlatformIcon({ id, className }: { id: ChannelPlatformId; className?: string }) {
  const icons: Record<ChannelPlatformId, ReactNode> = {
    facebook: <Facebook className={className} aria-hidden />,
    instagram: <Instagram className={className} aria-hidden />,
    youtube: <Youtube className={className} aria-hidden />,
    tiktok: <TikTokIcon className={className} />,
    x: <Twitter className={className} aria-hidden />,
    linkedin: <Linkedin className={className} aria-hidden />,
  }
  return <>{icons[id]}</>
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; rows: SocialConnectionRow[] }

export function ClientChannels() {
  const { workspaceId, ownBrand } = useClientView()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [connecting, setConnecting] = useState<ChannelPlatform | null>(null)
  const handledReturn = useRef<string | null>(null)
  // ENG-2436: the callback brought back several usable accounts; the client picks one.
  const [choosing, setChoosing] = useState<ChannelPlatform | null>(null)

  // The OAuth callback lands back here with `?instagram=connected` or `?error=<code>`. Say what
  // happened once, then drop the params so a reload does not say it again.
  useEffect(() => {
    const query = searchParams.toString()
    const choosePlatform = CHANNEL_PLATFORMS.find((platform) => platform.id === searchParams.get('choose'))
    const result = choosePlatform ? null : channelReturnMessage(new URLSearchParams(query))
    if ((!result && !choosePlatform) || handledReturn.current === query) return
    handledReturn.current = query
    if (choosePlatform) setChoosing(choosePlatform)
    else if (result?.tone === 'success') toast.success(result.message)
    else if (result) toast.error(result.message)
    router.replace(`/w/${workspaceId}/channels`, { scroll: false })
  }, [router, searchParams, workspaceId])

  const load = useCallback(async () => {
    setState({ status: 'loading' })
    try {
      const res = await fetch(`/api/w/${workspaceId}/connectors/social`)
      if (!res.ok) throw new Error(`connectors ${res.status}`)
      const body = (await res.json()) as { connections?: SocialConnectionRow[] }
      setState({ status: 'ready', rows: body.connections ?? [] })
    } catch {
      setState({ status: 'error' })
    }
  }, [workspaceId])

  useEffect(() => {
    void load()
  }, [load])

  const footnote = (
    <p className="mt-4 flex max-w-[760px] items-start gap-2 text-sm text-muted-foreground">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{ownBrand ? 'You can connect or reconnect any time.' : 'You can connect or reconnect any time. To disconnect a channel, ask A47.'}</span>
    </p>
  )

  let body
  if (state.status === 'loading') {
    body = (
      <div className="max-w-[760px] space-y-3" aria-busy="true" aria-label="Loading channels">
        <Skeleton className="h-28 w-full" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Skeleton className="h-[72px]" />
          <Skeleton className="h-[72px]" />
          <Skeleton className="h-[72px]" />
        </div>
      </div>
    )
  } else if (state.status === 'error') {
    body = (
      <div role="alert" className="flex max-w-[760px] items-start gap-3 rounded-card bg-destructive/10 px-4 py-3.5 text-foreground">
        <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0">
          <b className="block font-semibold">We couldn&apos;t load your channels</b>
          Check your connection and try again.
          <div className="mt-3">
            <Button variant="outline" onClick={() => void load()} className="h-11 rounded-control border-input">
              <RotateCw aria-hidden /> Try again
            </Button>
          </div>
        </div>
      </div>
    )
  } else {
    const { live, add } = orderChannels(state.rows)
    body = (
      <>
        <h2 className="type-eyebrow mb-2.5 text-muted-foreground">Connected</h2>
        {live.length > 0 ? (
          <ul className="flex max-w-[760px] flex-col gap-4" aria-label="Connected channels">
            {live.map((entry) => (
              <LiveChannelCard key={entry.platform.id} entry={entry} onReconnect={() => setConnecting(entry.platform)} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing connected yet.</p>
        )}

        {add.length > 0 ? (
          <>
            <h2 className="type-eyebrow mb-2.5 mt-6 text-muted-foreground">Add a channel</h2>
            <ul className="grid max-w-[760px] grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Channels to add">
              {add.map((platform) => (
                <li key={platform.id}>
                  <button
                    type="button"
                    onClick={() => setConnecting(platform)}
                    aria-label={`Connect ${platform.name}`}
                    className={cn(
                      'flex min-h-[72px] w-full items-center gap-3 rounded-card border border-border bg-card px-4 py-3.5 text-left transition-[border-color,transform] duration-150',
                      'hover:border-input active:scale-[0.98] motion-reduce:active:scale-100',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                    )}
                  >
                    <span className="grid size-11 shrink-0 place-items-center rounded-card bg-muted text-foreground">
                      <PlatformIcon id={platform.id} className="size-[22px]" />
                    </span>
                    <b className="flex-1 font-medium text-foreground">{platform.name}</b>
                    <Plus className="size-[18px] text-primary" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {footnote}
      </>
    )
  }

  return (
    <div>
      <ClientPageTitle>Connected Channels</ClientPageTitle>
      {body}
      <ChooseConnectAccountDialog
        workspaceId={workspaceId}
        platformId={choosing?.id ?? null}
        platformName={choosing?.name ?? ''}
        className="theme-creator theme-a47"
        onClose={() => setChoosing(null)}
        onConnected={() => {
          if (choosing) toast.success(`${choosing.name} is connected.`)
          setChoosing(null)
          void load()
        }}
      />
      <ConnectChannelDialog
        workspaceId={workspaceId}
        platform={connecting}
        onOpenChange={(open) => {
          if (!open) setConnecting(null)
        }}
      />
    </div>
  )
}

function LiveChannelCard({ entry, onReconnect }: { entry: ChannelEntry; onReconnect: () => void }) {
  const signedOut = entry.state === 'needs_reconnect'
  const handle = entry.row?.platform_username
  const connectedOn = formatDay(entry.row?.connected_at)
  const meta = signedOut
    ? NEEDS_RECONNECT_COPY
    : [handle ? `@${handle}` : null, connectedOn ? `connected ${connectedOn}` : null].filter(Boolean).join(' · ') || 'Connected'

  return (
    <li
      className={cn('rounded-card border bg-card p-5', signedOut ? 'border-destructive' : 'border-border')}
      data-testid={`channel-${entry.platform.id}`}
    >
      <div className="flex items-start gap-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-card bg-muted text-foreground">
          <PlatformIcon id={entry.platform.id} className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <b className="font-semibold text-foreground">{entry.platform.name}</b>
          {signedOut && handle ? <span className="text-muted-foreground"> · @{handle}</span> : null}
          <p className={cn('mt-0.5 text-sm', signedOut ? 'text-destructive' : 'text-muted-foreground')}>{meta}</p>
        </div>
        {signedOut ? (
          <span className="inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full border border-destructive/30 bg-destructive/10 px-2.5 text-xs font-medium text-destructive">
            <AlertTriangle className="size-3.5" aria-hidden /> Signed out
          </span>
        ) : (
          <span className="inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full border border-success/25 bg-success/[0.08] px-2.5 text-xs font-medium text-success">
            <CheckCircle2 className="size-3.5" aria-hidden /> Connected
          </span>
        )}
      </div>
      <div className="mt-4">
        <Button
          variant={signedOut ? 'default' : 'ghost'}
          onClick={onReconnect}
          aria-label={`Reconnect ${entry.platform.name}`}
          className={cn('h-11 rounded-control type-body-md', !signedOut && 'px-3')}
        >
          {signedOut ? <RotateCw aria-hidden /> : null}
          Reconnect
        </Button>
      </div>
    </li>
  )
}

/**
 * Before leaving for the provider's sign-in: what happens next, and (for the providers whose consent
 * screen offers several destinations) to pick exactly one. Starts the same workspace-scoped connect
 * call the team's Connectors tab uses; the callback brings the client back to this page.
 */
function ConnectChannelDialog({
  workspaceId,
  platform,
  onOpenChange,
}: {
  workspaceId: string
  platform: ChannelPlatform | null
  onOpenChange: (open: boolean) => void
}) {
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [postizWaiting, setPostizWaiting] = useState(false)

  useEffect(() => {
    setStarting(false)
    setError(null)
    setPostizWaiting(false)
  }, [platform])

  const start = async () => {
    if (!platform) return
    setStarting(true)
    setError(null)
    try {
      const res = await fetch(`/api/w/${workspaceId}/connectors/social/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: platform.id, returnTo: `/w/${workspaceId}/channels` }),
      })
      const data = (await res.json().catch(() => ({}))) as { auth_url?: string; vendor?: string }
      if (!res.ok || !data.auth_url) throw new Error('connect failed')
      if (data.vendor === 'postiz') {
        window.open(data.auth_url, '_blank', 'noopener,noreferrer')
        setPostizWaiting(true)
        setStarting(false)
        return
      }
      window.location.assign(data.auth_url)
    } catch {
      setError(`We couldn’t open the ${platform.name} sign-in. Try again in a moment.`)
      setStarting(false)
    }
  }

  const finishPostiz = async () => {
    if (!platform) return
    setStarting(true)
    setError(null)
    try {
      const res = await fetch('/api/social/postiz/complete', { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        const code = data.error
        throw new Error(
          code === 'no_account_found'
            ? 'No new channel showed up yet. Finish authorizing, then try again.'
            : code === 'stale_connect'
              ? 'Start the connection again, then finish it from this page.'
              : code === 'choose_one'
                ? 'More than one new channel matched. Connect one account at a time.'
                : code === 'already_bound_elsewhere'
                  ? 'That channel is already connected to another client.'
                  : 'complete failed',
        )
      }
      onOpenChange(false)
      window.location.reload()
    } catch (err) {
      const message = err instanceof Error ? err.message : ''
      setError(
        message && message !== 'complete failed'
          ? message
          : `We couldn’t finish the ${platform.name} connection. Authorize in the other tab, then try again.`,
      )
      setStarting(false)
    }
  }

  const note = platform ? CHANNEL_CONNECT_NOTES[platform.id] : undefined

  return (
    <Dialog open={!!platform} onOpenChange={onOpenChange}>
      <DialogContent className="theme-creator theme-a47 sm:max-w-md">
        {platform ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-3 font-heading text-xl font-normal">
                <PlatformIcon id={platform.id} className="size-6" />
                Connect {platform.name}
              </DialogTitle>
              <DialogDescription className="pt-2 type-body-md text-muted-foreground">
                You&apos;ll sign in to {platform.name} on the next screen. It opens through our posting
                partner, so you may see their name there. A47 never sees your password.
                {postizWaiting ? ' After you authorize, come back here and finish the connection.' : ''}
              </DialogDescription>
            </DialogHeader>
            {note ? (
              <p className="flex items-start gap-2.5 rounded-card bg-muted px-3.5 py-3 text-sm text-foreground">
                <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                {note}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                {error}
              </p>
            ) : null}
            <DialogFooter className="gap-2 sm:gap-2">
              <Button
                variant="ghost"
                onClick={() => onOpenChange(false)}
                disabled={starting}
                className="h-11 rounded-control type-body-md"
              >
                Cancel
              </Button>
              <Button
                onClick={() => void (postizWaiting ? finishPostiz() : start())}
                disabled={starting}
                className="h-11 rounded-control type-body-md"
              >
                {starting ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {postizWaiting ? `Finish ${platform.name}` : `Continue to ${platform.name}`}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
