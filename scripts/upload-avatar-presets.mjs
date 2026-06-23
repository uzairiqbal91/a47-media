/**
 * One-time seeding for AI Avatar Studio presets.
 *
 * Presets render as native HeyGen stock avatars via v2 (/v2/video/generate with
 * avatar_id) → full-bleed 9:16, no source cropping. So we just curate a few
 * front-facing studio avatars and print a ready-to-paste PRESET_AVATARS array
 * for src/lib/ai/ai-avatar-models.ts (no asset upload required).
 *
 * Usage:  node scripts/upload-avatar-presets.mjs
 * Requires HEYGEN_API_KEY in .env.local.
 */
import fs from 'node:fs'

const key = (fs.readFileSync('.env.local', 'utf8').match(/^HEYGEN_API_KEY=(.*)$/m)?.[1] ?? '')
  .trim().replace(/^["']|["']$/g, '')
if (!key) { console.error('HEYGEN_API_KEY not found in .env.local'); process.exit(1) }

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

async function main() {
  const res = await fetch('https://api.heygen.com/v2/avatars', { headers: { 'x-api-key': key } })
  const { data } = await res.json()
  const all = (data?.avatars ?? []).filter(a => a.preview_image_url)

  // Curate: front-facing "Upper Body" studio looks, 2 female + 2 male.
  const studio = all.filter(a => /upper body/i.test(a.avatar_name))
  const pick = [
    ...studio.filter(a => a.gender === 'female').slice(0, 2),
    ...studio.filter(a => a.gender === 'male').slice(0, 2),
  ]

  const entries = pick.map(a => ({
    id: slug(a.avatar_name),
    name: a.avatar_name.replace(/\s*\(.*\)\s*/, '').trim(),
    angle: 'front',
    previewUrl: a.preview_image_url,
    avatarId: a.avatar_id,
  }))

  console.log('// ---- paste into PRESET_AVATARS in src/lib/ai/ai-avatar-models.ts ----')
  console.log(JSON.stringify(entries, null, 2))
}
main().catch(e => { console.error(e); process.exit(1) })
