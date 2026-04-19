export interface DownloadableTemplate {
  id: string
  name: string
  description: string
  downloadUrl: string
  command: string
  fileSize?: string
  tags?: string[]
}

export const A47_INTERNAL_TEMPLATES: DownloadableTemplate[] = [
  {
    id: 'weekly-replay',
    name: 'Weekly Replay',
    description: 'Template for weekly recap videos. Extract to your project folder and run the command below in Claude Code.',
    downloadUrl: 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/weekly-replay-template-latest.zip',
    command: '/video weekly-replay',
    tags: ['video', 'weekly'],
  },
]
