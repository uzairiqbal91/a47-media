import { config } from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  GOOGLE_FONTS_LICENSE,
  GOOGLE_FONTS_REPOSITORY,
  SYSTEM_FONT_SEED_FAMILIES,
  type SystemFontSeedFamily,
} from '../src/lib/brand/system-font-manifest'
import { validateFontFile } from '../src/lib/brand/font-file'
import { selectGoogleFontFiles, type GoogleFontsFile } from '../src/lib/brand/google-font-files'
import { resolveSystemFontSeedDestination } from '../src/lib/brand/system-font-seed-target'

config({ path: '.env.local' })

const apply = process.argv.includes('--apply')
const destination = apply
  ? resolveSystemFontSeedDestination(process.argv.slice(2), {
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
      SUPABASE_STAGING_URL: process.env.SUPABASE_STAGING_URL,
      SUPABASE_STAGING_SERVICE_ROLE_KEY: process.env.SUPABASE_STAGING_SERVICE_ROLE_KEY,
    })
  : null
const requestedRef = process.env.GOOGLE_FONTS_REF?.trim() || 'main'

function apiHeaders(): HeadersInit {
  return {
    accept: 'application/vnd.github+json',
    'user-agent': 'a47-system-font-catalog-seeder',
    ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
  }
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: apiHeaders() })
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${url}`)
  return response.json() as Promise<T>
}

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url, { headers: apiHeaders() })
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${url}`)
  return Buffer.from(await response.arrayBuffer())
}

async function resolveRevision(): Promise<string> {
  if (/^[0-9a-f]{40}$/i.test(requestedRef)) return requestedRef
  const commit = await getJson<{ sha: string }>(`https://api.github.com/repos/google/fonts/commits/${encodeURIComponent(requestedRef)}`)
  return commit.sha
}

async function inspectFamily(family: SystemFontSeedFamily, revision: string) {
  const directoryUrl = `https://api.github.com/repos/google/fonts/contents/ofl/${family.repoDirectory}?ref=${revision}`
  const files = await getJson<GoogleFontsFile[]>(directoryUrl)
  const license = files.find((file) => /^OFL\.txt$/i.test(file.name) && file.download_url)
  if (!license?.download_url) throw new Error(`${family.family}: OFL.txt is missing`)
  const staticDirectory = files.find((file) => file.type === 'dir' && file.name === 'static')
  const staticFiles = staticDirectory
    ? await getJson<GoogleFontsFile[]>(`https://api.github.com/repos/google/fonts/contents/${staticDirectory.path}?ref=${revision}`)
    : []
  const chosen = selectGoogleFontFiles(files, staticFiles)
  if (!chosen.length) throw new Error(`${family.family}: no TTF files found`)
  const licenseBytes = await download(license.download_url)
  const faces = []
  for (const file of chosen) {
    const bytes = await download(file.download_url!)
    const validated = validateFontFile(bytes)
    faces.push({ file, bytes, validated })
  }
  return { family, license, licenseBytes, faces }
}

async function main() {
  const revision = await resolveRevision()
  console.log(`System font catalog ${apply ? `APPLY → ${destination!.target}` : 'DRY RUN'} · google/fonts@${revision.slice(0, 12)}`)
  const inspected = []
  for (const family of SYSTEM_FONT_SEED_FAMILIES) {
    const result = await inspectFamily(family, revision)
    inspected.push(result)
    console.log(`${family.family}: ${result.faces.map(({ file, validated }) => `${/\[.+\]\.ttf$/i.test(file.name) ? 'variable' : validated.fontWeight} ${validated.fontStyle}`).join(', ')}`)
  }
  const faceCount = inspected.reduce((count, family) => count + family.faces.length, 0)
  const report = {
    mode: apply ? 'apply' : 'dry-run',
    source: GOOGLE_FONTS_REPOSITORY,
    revision,
    license: GOOGLE_FONTS_LICENSE,
    families: inspected.map((item) => ({
      family: item.family.family,
      category: item.family.category,
      licenseUrl: `${GOOGLE_FONTS_REPOSITORY}/blob/${revision}/${item.license.path}`,
      faces: item.faces.map(({ file, validated, bytes }) => ({
        filename: file.name,
        sourceUrl: `${GOOGLE_FONTS_REPOSITORY}/blob/${revision}/${file.path}`,
        detectedFamily: validated.familyName,
        detectedWeight: validated.fontWeight,
        catalogWeight: /\[.+\]\.ttf$/i.test(file.name) ? 400 : validated.fontWeight,
        style: validated.fontStyle,
        variable: /\[.+\]\.ttf$/i.test(file.name),
        sha256: validated.sha256,
        bytes: bytes.length,
      })),
    })),
  }
  const reportDirectory = path.resolve('test-output/font-catalog')
  await mkdir(reportDirectory, { recursive: true })
  await writeFile(path.join(reportDirectory, 'dry-run.json'), `${JSON.stringify(report, null, 2)}\n`)
  console.log(`Validated ${faceCount} faces across ${inspected.length} OFL families.`)
  console.log('Report: test-output/font-catalog/dry-run.json')
  if (!apply) {
    console.log('No Supabase writes performed. Re-run with --apply only after reviewing this report and applying the catalog migration.')
    return
  }

  const supabase = createClient(destination!.url, destination!.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  for (const item of inspected) {
    const licensePath = `_catalog/${item.family.repoDirectory}/${revision}/OFL.txt`
    const { error: licenseUploadError } = await supabase.storage.from('brand-fonts').upload(licensePath, item.licenseBytes, {
      contentType: 'application/octet-stream', upsert: true,
    })
    if (licenseUploadError) throw new Error(`${item.family.family}: ${licenseUploadError.message}`)
    for (const face of item.faces) {
      const fontPath = `_catalog/${item.family.repoDirectory}/${revision}/${face.validated.sha256}.${face.validated.extension}`
      const { error: uploadError } = await supabase.storage.from('brand-fonts').upload(fontPath, face.bytes, {
        contentType: face.validated.mimeType, upsert: true,
      })
      if (uploadError) throw new Error(`${item.family.family}: ${uploadError.message}`)
      const sourceUrl = `${GOOGLE_FONTS_REPOSITORY}/blob/${revision}/${face.file.path}`
      const variable = /\[.+\]\.ttf$/i.test(face.file.name)
      const { error: rowError } = await supabase.from('system_font_catalog').upsert({
        family_name: face.validated.familyName,
        family_key: face.validated.familyKey,
        postscript_name: face.validated.postscriptName,
        font_weight: variable ? 400 : face.validated.fontWeight,
        font_style: face.validated.fontStyle,
        category: item.family.category,
        tags: item.family.tags,
        storage_path: fontPath,
        sha256: face.validated.sha256,
        mime_type: face.validated.mimeType,
        file_size_bytes: face.bytes.length,
        source_provider: 'google_fonts',
        source_url: sourceUrl,
        source_revision: revision,
        license_name: GOOGLE_FONTS_LICENSE,
        license_url: `${GOOGLE_FONTS_REPOSITORY}/blob/${revision}/${item.license.path}`,
        license_text_path: licensePath,
        status: 'active',
        validation_metadata: {
          aliases: face.validated.aliases,
          seeded_at: new Date().toISOString(),
          variable,
          parsed_default_weight: face.validated.fontWeight,
          original_filename: face.file.name,
        },
      }, { onConflict: 'family_key,font_weight,font_style' })
      if (rowError) throw new Error(`${item.family.family}: ${rowError.message}`)
    }
  }
  console.log(`Uploaded and registered ${faceCount} catalog faces.`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
