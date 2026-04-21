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
  fileSize?: string
  tags?: string[]
  previewVideoUrl?: string
  previewImageUrl?: string
  /** Optional link shown as "View full →" on the card */
  previewLinkUrl?: string
  previewLinkLabel?: string
}

export const A47_INTERNAL_TEMPLATES: DownloadableTemplate[] = [
  {
    id: 'weekly-replay',
    name: 'Weekly Replay',
    description: 'Template for weekly recap videos. Extract to your project folder and run the command below in Claude Code.',
    downloadUrl: 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/weekly-replay-template-latest.zip',
    command: '/video news-presenter',
    commandTrailingFlags: ['--format weekly-replay'],
    minUrls: 2,
    maxUrls: 4,
    tags: ['video', 'weekly'],
    previewVideoUrl: 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/weekly-replay-preview.mp4',
    previewImageUrl: 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/weekly-replay-preview.jpg',
    previewLinkUrl: 'https://www.instagram.com/reels/DWq_F9FDOhP/',
    previewLinkLabel: 'View full reel',
  },
]
