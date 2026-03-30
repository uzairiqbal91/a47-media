/**
 * Format presets for exporting templates/carousels at different social media dimensions.
 * Shared between the template render page and carousel editor.
 */

export interface FormatPreset {
  id: string
  label: string
  description: string
  width: number
  height: number
}

export function getFormatPresets(nativeW: number, nativeH: number): FormatPreset[] {
  return [
    { id: 'original', label: 'Original', description: `${nativeW}x${nativeH} — Template size`, width: nativeW, height: nativeH },
    { id: 'ig-post', label: 'Instagram Post', description: '1080x1080 — Square 1:1', width: 1080, height: 1080 },
    { id: 'ig-portrait', label: 'Instagram Portrait', description: '1080x1350 — 4:5 ratio', width: 1080, height: 1350 },
    { id: 'ig-story', label: 'Story / Reels / TikTok', description: '1080x1920 — 9:16 vertical', width: 1080, height: 1920 },
    { id: 'pinterest', label: 'Pinterest Pin', description: '1000x1500 — 2:3 vertical', width: 1000, height: 1500 },
    { id: 'fb-post', label: 'Facebook Post', description: '1200x630 — Landscape', width: 1200, height: 630 },
    { id: 'x-post', label: 'X (Twitter) Post', description: '1600x900 — 16:9 ratio', width: 1600, height: 900 },
    { id: 'linkedin', label: 'LinkedIn Post', description: '1200x627 — Landscape', width: 1200, height: 627 },
    { id: 'yt-thumb', label: 'YouTube Thumbnail', description: '1280x720 — 16:9 HD', width: 1280, height: 720 },
  ]
}
