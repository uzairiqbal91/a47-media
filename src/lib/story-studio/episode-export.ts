import { downloadFile } from '@/components/ai-videos/utils'
import type { ShotWithMeta } from '@/types/story-studio'

// Offline post-editing export. Clips download client-side (blob fetch, works
// cross-origin for both Supabase + CDN URLs); no server-side ZIP (Vercel
// memory/time limits with many 720p MP4s). The manifest is the reassembly +
// voiceover key for an NLE, since clips are silent until M2.

export interface ExportShot {
  shot: ShotWithMeta
  sceneNumber: number
  scriptText: string | null
  model: 'R2V' | 'I2V'
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Story-ordered, NLE-friendly filename: scene then shot, zero-padded. */
export function clipFilename(sceneNumber: number, shotNumber: number): string {
  return `scene${pad(sceneNumber)}-shot${pad(shotNumber)}.mp4`
}

export function isDownloadable(shot: ShotWithMeta): boolean {
  return shot.video_status === 'completed' && !!shot.video_url
}

/** Download every completed clip in story order; small gap avoids the browser's
 *  multi-download throttle. Returns how many were downloaded. */
export async function downloadAllClips(items: ExportShot[]): Promise<number> {
  let count = 0
  for (const it of items) {
    if (!isDownloadable(it.shot)) continue
    await downloadFile(it.shot.video_url!, clipFilename(it.sceneNumber, it.shot.shot_number))
    count++
    await new Promise(r => setTimeout(r, 400))
  }
  return count
}

function csvCell(v: string | number | null | undefined): string {
  return `"${(v == null ? '' : String(v)).replace(/"/g, '""')}"`
}

/** Edit-decision sheet: story order, per-clip metadata, and the script text so
 *  an editor can reassemble and record the voiceover. */
export function buildManifestCsv(items: ExportShot[]): string {
  const header = ['order', 'scene', 'shot', 'duration_sec', 'model', 'vin_role', 'video_file', 'rendered', 'scene_script', 'image_prompt', 'video_prompt']
  const rows = items.map((it, i) => [
    i + 1,
    it.sceneNumber,
    it.shot.shot_number,
    it.shot.duration_sec,
    it.model,
    it.shot.vin_role ?? '',
    clipFilename(it.sceneNumber, it.shot.shot_number),
    isDownloadable(it.shot) ? 'yes' : 'no',
    it.scriptText ?? '',
    it.shot.image_prompt ?? '',
    it.shot.video_prompt ?? '',
  ].map(csvCell).join(','))
  return [header.map(csvCell).join(','), ...rows].join('\r\n')
}

function slug(name: string): string {
  return name.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'episode'
}

export function downloadManifest(projectName: string, csv: string): void {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }) // BOM → Excel reads UTF-8
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${slug(projectName)}-manifest.csv`
  a.click()
  URL.revokeObjectURL(url)
}
