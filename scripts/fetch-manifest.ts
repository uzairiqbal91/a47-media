/**
 * Prebuild script: fetches templates/manifest.json from the plugin GitHub repo
 * and writes src/lib/templates/manifest-data.ts.
 *
 * Runs as `npm run prebuild` before `next build`.
 * On failure: logs warning, preserves last committed manifest-data.ts.
 */

import { writeFileSync, existsSync, readFileSync } from 'fs'
import { resolve } from 'path'
import type { PipelineFlag } from '../src/lib/templates/types'

// Use GitHub API (not raw.githubusercontent.com) to support private repos with GITHUB_TOKEN
const MANIFEST_API_URL =
  'https://api.github.com/repos/S-W-Leong/a47-10x-team-plugins/contents/templates/manifest.json?ref=master'
const OUTPUT_PATH = resolve(__dirname, '../src/lib/templates/manifest-data.ts')
const SUPABASE_STORAGE_BASE =
  'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47'

interface ManifestInput {
  key: string
  type: string
  label: string
  min?: number
  max?: number
  required?: boolean
}

interface ManifestTemplate {
  id: string
  name: string
  description: string
  command: string
  commandTrailingFlags?: string[]
  status: string
  inputs: ManifestInput[]
  options?: {
    supportsPresenter?: boolean
    supportsVoice?: boolean
    supportsFromScript?: boolean
    pipelineFlags?: PipelineFlag[]
  }
  assets: {
    storagePath: string
    previewVideoUrl?: string | null
    previewImageUrl?: string | null
  }
  previewLinkUrl?: string | null
  previewLinkLabel?: string | null
  tags?: string[]
  fileSize?: string
  guide?: string
  guideMarkdown?: string
}

interface Manifest {
  version: string
  templates: ManifestTemplate[]
}

function validate(data: unknown): data is Manifest {
  if (!data || typeof data !== 'object') return false
  const m = data as Record<string, unknown>
  if (typeof m.version !== 'string') return false
  if (!Array.isArray(m.templates)) return false
  for (const t of m.templates) {
    if (typeof t.id !== 'string' || typeof t.name !== 'string' || typeof t.command !== 'string') {
      return false
    }
    if (!Array.isArray(t.inputs)) return false
    if (!t.assets || typeof t.assets.storagePath !== 'string') return false
  }
  return true
}

/**
 * Validate pipelineFlags. Shape violations throw (build fails fast → fallback to
 * committed manifest-data.ts snapshot via the outer catch). Soft cross-flag
 * issues warn only, since the renderer handles them at runtime.
 */
function validatePipelineFlags(
  templateId: string,
  flags: PipelineFlag[],
  trailingFlags: string[]
): void {
  const flagKeys = new Set(flags.map((f) => f.key))
  const trailingKeys = new Set(trailingFlags.map((f) => f.split(' ')[0].replace(/^--/, '')))
  const SAFE_KEY = /^[a-z][a-z0-9-]*$/

  for (const flag of flags) {
    const ctx = `template "${templateId}" flag "${flag.key}"`

    if (!SAFE_KEY.test(flag.key)) {
      throw new Error(`[fetch-manifest] ${ctx}: key must match /^[a-z][a-z0-9-]*$/`)
    }
    if (typeof flag.flag !== 'string' || !flag.flag.startsWith('--')) {
      throw new Error(`[fetch-manifest] ${ctx}: flag must be a string starting with "--"`)
    }
    // Defensive runtime check — JSON input may not match the typed union.
    const runtimeType: string = (flag as { type: string }).type
    if (runtimeType !== 'select' && runtimeType !== 'slider' && runtimeType !== 'toggle') {
      throw new Error(`[fetch-manifest] ${ctx}: unknown type "${runtimeType}"`)
    }

    if (flag.type === 'select') {
      if (!Array.isArray(flag.choices) || flag.choices.length === 0) {
        throw new Error(`[fetch-manifest] ${ctx}: select requires non-empty "choices"`)
      }
      const choiceValues = new Set(flag.choices.map((c) => c.value))
      if (typeof flag.default !== 'string' || !choiceValues.has(flag.default)) {
        throw new Error(`[fetch-manifest] ${ctx}: default "${String(flag.default)}" not in choices`)
      }
    } else if (flag.type === 'slider') {
      if (typeof flag.min !== 'number' || typeof flag.max !== 'number' || typeof flag.step !== 'number') {
        throw new Error(`[fetch-manifest] ${ctx}: slider requires numeric min/max/step`)
      }
      if (flag.min >= flag.max) {
        throw new Error(`[fetch-manifest] ${ctx}: slider min (${flag.min}) must be < max (${flag.max})`)
      }
      if (typeof flag.default !== 'number' || flag.default < flag.min || flag.default > flag.max) {
        throw new Error(`[fetch-manifest] ${ctx}: default ${String(flag.default)} outside [${flag.min}, ${flag.max}]`)
      }
    } else if (flag.type === 'toggle') {
      if (typeof flag.default !== 'boolean') {
        throw new Error(`[fetch-manifest] ${ctx}: toggle default must be boolean`)
      }
    }

    // Soft checks — runtime tolerates these
    if (flag.showWhen && !flagKeys.has(flag.showWhen.key)) {
      console.warn(
        `[fetch-manifest] WARNING: ${ctx} showWhen references non-existent key "${flag.showWhen.key}"`
      )
    }
    if (trailingKeys.has(flag.key)) {
      console.warn(
        `[fetch-manifest] WARNING: ${ctx} collides with trailingFlags`
      )
    }
  }
}

function manifestToTypeScript(manifest: Manifest): { entries: string } {
  const entries = manifest.templates
    .filter((t) => t.status === 'active')
    .map((t) => {
      const urlInput = t.inputs.find((i) => i.key === 'urls')
      const downloadUrl = `${SUPABASE_STORAGE_BASE}/${t.assets.storagePath}`
      const pipelineFlags = t.options?.pipelineFlags ?? []
      const trailingFlags = t.commandTrailingFlags ?? []

      // Validate pipelineFlags
      if (pipelineFlags.length > 0) {
        validatePipelineFlags(t.id, pipelineFlags, trailingFlags)
      }

      return `  {
    id: ${JSON.stringify(t.id)},
    name: ${JSON.stringify(t.name)},
    description: ${JSON.stringify(t.description)},
    command: ${JSON.stringify(t.command)},
    commandTrailingFlags: ${JSON.stringify(trailingFlags)},
    downloadUrl: ${JSON.stringify(downloadUrl)},
    minUrls: ${urlInput?.min ?? 1},
    maxUrls: ${urlInput?.max ?? 1},
    options: {
      supportsPresenter: ${t.options?.supportsPresenter ?? true},
      supportsVoice: ${t.options?.supportsVoice ?? true},
      supportsFromScript: ${t.options?.supportsFromScript ?? false},
      pipelineFlags: ${JSON.stringify(pipelineFlags)},
    },
    fileSize: ${JSON.stringify(t.fileSize ?? undefined)},
    tags: ${JSON.stringify(t.tags ?? [])},
    previewVideoUrl: ${JSON.stringify(t.assets.previewVideoUrl ?? undefined)},
    previewImageUrl: ${JSON.stringify(t.assets.previewImageUrl ?? undefined)},
    previewLinkUrl: ${JSON.stringify(t.previewLinkUrl ?? undefined)},
    previewLinkLabel: ${JSON.stringify(t.previewLinkLabel ?? undefined)},
    guideMarkdown: ${t.guideMarkdown ? JSON.stringify(t.guideMarkdown) : 'undefined'},
  }`
    })

  return { entries: entries.join(',\n') }
}

async function main() {
  const token = process.env.GITHUB_TOKEN
  console.log(`[fetch-manifest] Fetching manifest from GitHub API...${token ? ' (authenticated)' : ' (no GITHUB_TOKEN — will fail on private repos)'}`)

  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github.v3.raw',
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`
    }

    const res = await fetch(MANIFEST_API_URL, { headers, signal: AbortSignal.timeout(10_000) })

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${res.statusText}`)
    }

    const data = await res.json()

    if (!validate(data)) {
      throw new Error('Manifest validation failed — missing required fields')
    }

    // Fetch guide markdown files per template
    const guideBaseUrl = (id: string) =>
      `https://api.github.com/repos/S-W-Leong/a47-10x-team-plugins/contents/plugins/a47-10x-team/skills/video/references/guides/${id}.md?ref=master`

    for (const template of data.templates) {
      if (!template.guide) continue
      const guideId = template.guide.replace(/\.md$/, '')
      try {
        const guideRes = await fetch(guideBaseUrl(guideId), {
          headers: { ...headers, Accept: 'application/vnd.github.v3+json' },
          signal: AbortSignal.timeout(10_000),
        })
        if (guideRes.ok) {
          const guideData = await guideRes.json()
          template.guideMarkdown = Buffer.from(guideData.content, 'base64').toString('utf-8')
          console.log(`[fetch-manifest] Loaded guide for ${template.id}`)
        } else {
          console.warn(`[fetch-manifest] WARNING: no guide found for "${template.id}" (HTTP ${guideRes.status})`)
        }
      } catch (guideErr) {
        console.warn(`[fetch-manifest] WARNING: failed to fetch guide for "${template.id}": ${guideErr instanceof Error ? guideErr.message : guideErr}`)
      }
    }

    // Warn about templates without guides
    for (const template of data.templates) {
      if (!template.guideMarkdown) {
        console.warn(`[fetch-manifest] WARNING: template "${template.id}" has no guide — omitted from /handbook`)
      }
    }

    // Fetch handbook docs from the plugin repo
    const docUrl = (filename: string) =>
      `https://api.github.com/repos/S-W-Leong/a47-10x-team-plugins/contents/docs/${filename}?ref=master`

    async function fetchDoc(filename: string): Promise<string | null> {
      try {
        const res = await fetch(docUrl(filename), {
          headers: { ...headers, Accept: 'application/vnd.github.v3+json' },
          signal: AbortSignal.timeout(10_000),
        })
        if (!res.ok) {
          console.warn(`[fetch-manifest] WARNING: ${filename} not found (HTTP ${res.status})`)
          return null
        }
        const data = await res.json()
        console.log(`[fetch-manifest] Loaded ${filename}`)
        return Buffer.from(data.content, 'base64').toString('utf-8')
      } catch (err) {
        console.warn(`[fetch-manifest] WARNING: failed to fetch ${filename}: ${err instanceof Error ? err.message : err}`)
        return null
      }
    }

    const [usageGuideMarkdown, onboardingHandbookMarkdown] = await Promise.all([
      fetchDoc('VIDEO_SKILL_USAGE_GUIDE.md'),
      fetchDoc('VIDEO_EDITOR_ONBOARDING_HANDBOOK.md'),
    ])

    const { entries } = manifestToTypeScript(data)
    const ts = `// AUTO-GENERATED by scripts/fetch-manifest.ts — do not edit manually
// Last fetched: ${new Date().toISOString()}
// Source: ${MANIFEST_API_URL}

import type { DownloadableTemplate } from '@/components/video-templates/a47-internal-templates-types'

export const MANIFEST_TEMPLATES: DownloadableTemplate[] = [
${entries}
]

export const USAGE_GUIDE_MARKDOWN: string | null = ${JSON.stringify(usageGuideMarkdown)}

export const ONBOARDING_HANDBOOK_MARKDOWN: string | null = ${JSON.stringify(onboardingHandbookMarkdown)}
`
    writeFileSync(OUTPUT_PATH, ts, 'utf-8')
    console.log(
      `[fetch-manifest] Written ${data.templates.length} templates to ${OUTPUT_PATH}`
    )
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.warn(`[fetch-manifest] WARNING: ${msg}`)

    if (existsSync(OUTPUT_PATH)) {
      console.warn('[fetch-manifest] Keeping existing manifest-data.ts as fallback')
    } else {
      console.error('[fetch-manifest] No fallback manifest-data.ts exists — build may fail')
      process.exit(1)
    }
  }
}

main()
