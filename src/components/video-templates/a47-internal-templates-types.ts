// PipelineFlag schema lives in src/lib/templates/types.ts so the build script
// can import it without crossing into 'use client' files. Re-export here for
// callers already importing from this module.
export type {
  PipelineFlag,
  PipelineFlagSelect,
  PipelineFlagSlider,
  PipelineFlagToggle,
} from '@/lib/templates/types'

import type { PipelineFlag } from '@/lib/templates/types'

export interface DownloadableTemplate {
  id: string
  name: string
  description: string
  downloadUrl: string
  command: string
  /** Flags appended after presenter/voice in the generated command. Empty array = no trailing flags. */
  commandTrailingFlags?: string[]
  /** Minimum number of article URLs required (default: 1). */
  minUrls?: number
  /** Maximum number of article URLs allowed (default: 1). When > 1, shows multi-URL input. */
  maxUrls?: number
  /** Template capabilities — controls which selectors are shown */
  options?: {
    supportsPresenter?: boolean
    supportsVoice?: boolean
    supportsFromScript?: boolean
    /** Dynamic pipeline flags rendered by VideoCommandBuilder. */
    pipelineFlags?: PipelineFlag[]
  }
  fileSize?: string
  tags?: string[]
  previewVideoUrl?: string
  previewImageUrl?: string
  /** Optional link shown as "View full →" on the card */
  previewLinkUrl?: string
  previewLinkLabel?: string
  /** Raw markdown guide content fetched from references/guides/{id}.md at build time */
  guideMarkdown?: string
}
