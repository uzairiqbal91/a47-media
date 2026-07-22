import { Button } from '@/components/ui/button'
import { Youtube, Facebook, Twitter, Instagram, Linkedin, Globe, Loader2 } from 'lucide-react'
import type { SocialPlatform } from '@/lib/social/posting-registry'

interface PlatformButtonProps {
  platform: SocialPlatform
  label: string
  connected: boolean
  posted: boolean
  uploading?: boolean
  postUrl?: string | null
  /** Destination surfaced but not yet wired (e.g. WordPress) — disabled + "Coming soon". */
  comingSoon?: boolean
  onClick?: () => void
}

function TikTokIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-2.88 2.5 2.89 2.89 0 01-2.88-2.88 2.89 2.89 0 012.88-2.88c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 00-.79-.05A6.34 6.34 0 003.15 15.3a6.34 6.34 0 0010.86 4.46 6.3 6.3 0 001.86-4.49V8.74a8.18 8.18 0 004.72 1.5V6.79a4.84 4.84 0 01-1-.1z" />
    </svg>
  )
}

function getPlatformIcon(platform: SocialPlatform) {
  switch (platform) {
    case 'youtube':
      return <Youtube className="w-4 h-4 text-[#FF0000]" />
    case 'tiktok':
      return <TikTokIcon className="w-4 h-4" />
    case 'facebook':
      return <Facebook className="w-4 h-4 text-[#1877F2]" />
    case 'x':
      return <Twitter className="w-4 h-4" />
    case 'instagram':
      return <Instagram className="w-4 h-4 text-[#E4405F]" />
    case 'linkedin':
      return <Linkedin className="w-4 h-4 text-[#0A66C2]" />
    case 'wordpress':
      return <Globe className="w-4 h-4 text-[#21759B]" />
    default:
      return null
  }
}

function getPlatformName(platform: SocialPlatform): string {
  switch (platform) {
    case 'youtube':
      return 'YouTube'
    case 'tiktok':
      return 'TikTok'
    case 'facebook':
      return 'Facebook'
    case 'x':
      return 'X'
    case 'instagram':
      return 'Instagram'
    case 'linkedin':
      return 'LinkedIn'
    case 'wordpress':
      return 'WordPress'
    default:
      return platform
  }
}

export function PlatformButton({ platform, label, connected, posted, uploading, postUrl, comingSoon, onClick }: PlatformButtonProps) {
  const platformName = getPlatformName(platform)
  const canPost = !comingSoon && connected && !posted && !uploading

  let title = `Post to ${platformName}`
  if (comingSoon) {
    title = `${platformName} publishing is coming soon`
  } else if (uploading) {
    title = `Posting to ${platformName}...`
  } else if (posted) {
    title = `Already posted to ${platformName}`
  } else if (!connected) {
    title = `Connect ${platformName} in Settings > Integrations`
  }

  // When posted with a URL, avoid `disabled` on the button so the View link
  // remains clickable (disabled suppresses pointer events on children).
  const hasViewLink = posted && !!postUrl

  return (
    <Button
      type="button"
      variant="outline"
      className={`w-full justify-start gap-2 items-start whitespace-normal h-auto py-2 text-left${
        hasViewLink ? ' opacity-80 cursor-default' : ''
      }`}
      disabled={!canPost && !hasViewLink}
      title={title}
      onClick={() => {
        if (canPost) onClick?.()
      }}
    >
      {uploading ? (
        <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
      ) : (
        getPlatformIcon(platform)
      )}
      <span className="min-w-0 flex-1 whitespace-normal break-words leading-snug">
        {uploading ? 'Posting...' : posted ? 'Posted' : label}
        {comingSoon && (
          <span className="ml-1.5 text-[10px] uppercase tracking-wide text-muted-foreground">
            Soon
          </span>
        )}
      </span>
      {hasViewLink && (
        <a
          href={postUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="ml-auto text-[10px] uppercase tracking-wide text-primary hover:text-primary/80 hover:underline"
        >
          View ↗
        </a>
      )}
    </Button>
  )
}
