// PipelineFlag schema lives in src/lib/templates/types.ts so the build script
// can import it without crossing into 'use client' files. Re-export here for
// callers already importing from this module.
export type {
  PipelineFlag,
  PipelineFlagChoice,
  PipelineFlagSelect,
  PipelineFlagSlider,
  PipelineFlagToggle,
  PipelineFlagNumber,
  PipelineFlagText,
} from '@/lib/templates/types'

import type { PipelineFlag } from '@/lib/templates/types'

/** Free-text prompt input — alternative to URL inputs (e.g. film template).
 * Always required: the command builder enforces ≥1 character (or `minLength` if set)
 * before generating the command. No explicit `required` flag — text-prompt inputs
 * cannot be empty by design. */
export interface TextPromptInput {
  key: string
  label: string
  placeholder?: string
  /** Minimum character length before the command can be generated. */
  minLength?: number
}

export interface DownloadableTemplate {
  id: string
  name: string
  description: string
  downloadUrl: string
  command: string
  /** Flags appended after presenter/voice in the generated command. Empty array = no trailing flags. */
  commandTrailingFlags?: string[]
  /** Minimum number of article URLs required (default: 1, or 0 when textPrompt is set). */
  minUrls?: number
  /** Maximum number of article URLs allowed (default: 1). When > 1, shows multi-URL input. */
  maxUrls?: number
  /**
   * Free-text prompt input (e.g. film template). When set, the command builder
   * renders a textarea instead of URL inputs and the prompt becomes the
   * positional command argument.
   */
  textPrompt?: TextPromptInput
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
