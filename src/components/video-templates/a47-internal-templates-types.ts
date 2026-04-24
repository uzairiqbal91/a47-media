export interface DownloadableTemplate {
  id: string
  name: string
  description: string
  downloadUrl: string
  command: string
  /** Flags appended after presenter/voice in the generated command. Empty array = no trailing flags. */
  commandTrailingFlags?: string[]
  /** Default flags from the template format (e.g. {broll: "ai", layout: "black-bars"}) */
  defaultFlags?: Record<string, string>
  /** Minimum number of article URLs required (default: 1). */
  minUrls?: number
  /** Maximum number of article URLs allowed (default: 1). When > 1, shows multi-URL input. */
  maxUrls?: number
  /** Template capabilities — controls which selectors are shown */
  options?: {
    supportsPresenter?: boolean
    supportsVoice?: boolean
    supportsBroll?: boolean
    supportsMode?: boolean
    supportsLipsyncResolution?: boolean
    supportsFromScript?: boolean
    supportsNoReview?: boolean
    supportsNoPremiere?: boolean
  }
  fileSize?: string
  tags?: string[]
  previewVideoUrl?: string
  previewImageUrl?: string
  /** Optional link shown as "View full →" on the card */
  previewLinkUrl?: string
  previewLinkLabel?: string
}
