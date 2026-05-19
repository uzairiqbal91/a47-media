/**
 * Prebuild script: fetches templates/manifest.json from the plugin GitHub repo
 * and writes src/lib/templates/manifest-data.ts.
 *
 * Runs as `npm run prebuild` before `next build`.
 * On failure: logs warning, preserves last committed manifest-data.ts.
 */

import { writeFileSync, existsSync, readFileSync } from 'fs'
import { resolve } from 'path'
import { createHash } from 'node:crypto'
import type { PipelineFlag } from '../src/lib/templates/types'

// Use GitHub API (not raw.githubusercontent.com) to support private repos with GITHUB_TOKEN
const MANIFEST_API_URL =
  'https://api.github.com/repos/S-W-Leong/a47-10x-team-plugins/contents/templates/manifest.json?ref=master'
const OUTPUT_PATH = resolve(__dirname, '../src/lib/templates/manifest-data.ts')
const SUPABASE_STORAGE_BASE =
  'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47'

interface ManifestInput {
  key: string
  /** Currently 'url-list' | 'text-prompt'. Kept loose here to forward-tolerate new types. */
  type: string
  label: string
  /** url-list */
  min?: number
  max?: number
  /** text-prompt */
  placeholder?: string
  minLength?: number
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
  /**
   * Asset bundle for downloadable templates. Optional — skill-based templates
   * (e.g. news-presenter, film) run from `/video` and have no ZIP to download.
   */
  assets?: {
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

/**
 * Per-input shape validation. Throws on a malformed input so the build fails
 * loudly in CI (process.exit(1) in the outer catch) rather than emitting
 * `undefined`/`NaN` into the generated TypeScript and breaking the renderer.
 */
function validateInputs(templateId: string, inputs: unknown[]): void {
  for (const raw of inputs) {
    if (!raw || typeof raw !== 'object') {
      throw new Error(`[fetch-manifest] template "${templateId}" input: not an object`)
    }
    const input = raw as Record<string, unknown>
    const key = input.key
    const type = input.type

    if (typeof key !== 'string' || key.length === 0) {
      throw new Error(`[fetch-manifest] template "${templateId}" input: "key" must be a non-empty string`)
    }
    if (typeof type !== 'string' || type.length === 0) {
      throw new Error(`[fetch-manifest] template "${templateId}" input "${key}": "type" must be a non-empty string`)
    }

    if (type === 'text-prompt') {
      if (typeof input.label !== 'string') {
        throw new Error(`[fetch-manifest] template "${templateId}" input "${key}": text-prompt requires string "label"`)
      }
      if (input.placeholder !== undefined && typeof input.placeholder !== 'string') {
        throw new Error(`[fetch-manifest] template "${templateId}" input "${key}": text-prompt "placeholder" must be a string when set`)
      }
      if (input.minLength !== undefined) {
        if (typeof input.minLength !== 'number' || !Number.isInteger(input.minLength) || input.minLength < 0) {
          throw new Error(`[fetch-manifest] template "${templateId}" input "${key}": text-prompt "minLength" must be a non-negative integer`)
        }
      }
    }
  }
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
    // Assets are optional (skill-based templates have no downloadable ZIP).
    // When present, must be an object with a string storagePath. Reject
    // non-object truthy or falsy-but-defined values like `false`/`0`/`''`.
    if (t.assets !== undefined) {
      if (typeof t.assets !== 'object' || t.assets === null || typeof (t.assets as { storagePath?: unknown }).storagePath !== 'string') return false
    }
    // Per-input shape — throws on violation so CI fails loudly.
    validateInputs(t.id, t.inputs)
  }
  return true
}

/**
 * Validate pipelineFlags. Shape violations throw — build fails LOUDLY in CI
 * (process.exit(1) in the outer catch when VERCEL=1 / CI=1) and falls back to
 * the committed manifest-data.ts snapshot in local dev. Soft cross-flag issues
 * warn only, since the renderer handles them at runtime.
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
    const runtimeType = String((flag as { type?: unknown }).type)
    if (
      runtimeType !== 'select' &&
      runtimeType !== 'slider' &&
      runtimeType !== 'toggle' &&
      runtimeType !== 'number' &&
      runtimeType !== 'text'
    ) {
      throw new Error(`[fetch-manifest] ${ctx}: unknown type "${runtimeType}"`)
    }

    if (flag.type === 'select') {
      if (!Array.isArray(flag.choices) || flag.choices.length === 0) {
        throw new Error(`[fetch-manifest] ${ctx}: select requires non-empty "choices"`)
      }
      const choiceValues = new Set(flag.choices.map((c) => c.value))
      for (const choice of flag.choices) {
        if (choice.previewVideoUrl !== undefined && typeof choice.previewVideoUrl !== 'string') {
          throw new Error(`[fetch-manifest] ${ctx}: choice "${choice.value}" previewVideoUrl must be a string when set`)
        }
        if (choice.previewImageUrl !== undefined && typeof choice.previewImageUrl !== 'string') {
          throw new Error(`[fetch-manifest] ${ctx}: choice "${choice.value}" previewImageUrl must be a string when set`)
        }
      }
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
    } else if (flag.type === 'number') {
      if (flag.default !== null && typeof flag.default !== 'number') {
        throw new Error(`[fetch-manifest] ${ctx}: number default must be a number or null (got ${typeof flag.default})`)
      }
      if (flag.min !== undefined && typeof flag.min !== 'number') {
        throw new Error(`[fetch-manifest] ${ctx}: number min must be numeric when set`)
      }
      if (flag.max !== undefined && typeof flag.max !== 'number') {
        throw new Error(`[fetch-manifest] ${ctx}: number max must be numeric when set`)
      }
      if (flag.step !== undefined && typeof flag.step !== 'number') {
        throw new Error(`[fetch-manifest] ${ctx}: number step must be numeric when set`)
      }
      if (typeof flag.min === 'number' && typeof flag.max === 'number' && flag.min >= flag.max) {
        throw new Error(`[fetch-manifest] ${ctx}: number min (${flag.min}) must be < max (${flag.max})`)
      }
      if (typeof flag.default === 'number') {
        if (typeof flag.min === 'number' && flag.default < flag.min) {
          throw new Error(`[fetch-manifest] ${ctx}: default ${flag.default} below min ${flag.min}`)
        }
        if (typeof flag.max === 'number' && flag.default > flag.max) {
          throw new Error(`[fetch-manifest] ${ctx}: default ${flag.default} above max ${flag.max}`)
        }
      }
    } else if (flag.type === 'text') {
      if (flag.default !== undefined && typeof flag.default !== 'string') {
        throw new Error(`[fetch-manifest] ${ctx}: text default must be a string when set`)
      }
      if (flag.placeholder !== undefined && typeof flag.placeholder !== 'string') {
        throw new Error(`[fetch-manifest] ${ctx}: text placeholder must be a string when set`)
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
      const urlInput = t.inputs.find((i) => i.type === 'url-list' || i.key === 'urls')
      const textPromptInput = t.inputs.find((i) => i.type === 'text-prompt')
      // Skill-based templates may have no assets bundle — emit empty downloadUrl;
      // the UI no longer surfaces a download button for these.
      const downloadUrl = t.assets ? `${SUPABASE_STORAGE_BASE}/${t.assets.storagePath}` : ''
      const pipelineFlags = t.options?.pipelineFlags ?? []
      const trailingFlags = t.commandTrailingFlags ?? []

      // Validate pipelineFlags
      if (pipelineFlags.length > 0) {
        validatePipelineFlags(t.id, pipelineFlags, trailingFlags)
      }

      const textPromptLiteral = textPromptInput
        ? JSON.stringify({
            key: textPromptInput.key,
            label: textPromptInput.label,
            placeholder: textPromptInput.placeholder ?? '',
            minLength: textPromptInput.minLength,
          })
        : 'undefined'

      return `  {
    id: ${JSON.stringify(t.id)},
    name: ${JSON.stringify(t.name)},
    description: ${JSON.stringify(t.description)},
    command: ${JSON.stringify(t.command)},
    commandTrailingFlags: ${JSON.stringify(trailingFlags)},
    downloadUrl: ${JSON.stringify(downloadUrl)},
    minUrls: ${urlInput?.min ?? (textPromptInput ? 0 : 1)},
    maxUrls: ${urlInput?.max ?? (textPromptInput ? 0 : 1)},
    textPrompt: ${textPromptLiteral},
    options: {
      supportsPresenter: ${t.options?.supportsPresenter ?? true},
      supportsVoice: ${t.options?.supportsVoice ?? true},
      supportsFromScript: ${t.options?.supportsFromScript ?? false},
      pipelineFlags: ${JSON.stringify(pipelineFlags)},
    },
    fileSize: ${JSON.stringify(t.fileSize ?? undefined)},
    tags: ${JSON.stringify(t.tags ?? [])},
    previewVideoUrl: ${JSON.stringify(t.assets?.previewVideoUrl ?? undefined)},
    previewImageUrl: ${JSON.stringify(t.assets?.previewImageUrl ?? undefined)},
    previewLinkUrl: ${JSON.stringify(t.previewLinkUrl ?? undefined)},
    previewLinkLabel: ${JSON.stringify(t.previewLinkLabel ?? undefined)},
    guideMarkdown: ${t.guideMarkdown ? JSON.stringify(t.guideMarkdown) : 'undefined'},
  }`
    })

  return { entries: entries.join(',\n') }
}

async function main() {
  const token = process.env.GITHUB_TOKEN
  const isCI = process.env.VERCEL === '1' || process.env.CI === '1'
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

    // Read as raw text first so we can hash the exact bytes the upstream
    // server returned (deterministic across machines/Node versions). Parsing
    // and re-stringifying would normalize whitespace and break the hash.
    const rawManifestText = await res.text()
    const manifestSha256 = createHash('sha256').update(rawManifestText).digest('hex')

    let data: unknown
    try {
      data = JSON.parse(rawManifestText)
    } catch (parseErr) {
      throw new Error(`Manifest is not valid JSON: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`)
    }

    if (!validate(data)) {
      throw new Error('Manifest validation failed — missing required fields')
    }

    // Fetch guide markdown files per template — track success/failure counts
    // so we can emit a summary and fail loudly in CI if any are missing.
    const guideBaseUrl = (id: string) =>
      `https://api.github.com/repos/S-W-Leong/a47-10x-team-plugins/contents/plugins/a47-10x-team/skills/video/references/guides/${id}.md?ref=master`

    let guidesAttempted = 0
    let guidesLoaded = 0
    const failedGuideIds: string[] = []

    for (const template of data.templates) {
      if (!template.guide) continue
      guidesAttempted += 1
      const guideId = template.guide.replace(/\.md$/, '')
      try {
        const guideRes = await fetch(guideBaseUrl(guideId), {
          headers: { ...headers, Accept: 'application/vnd.github.v3+json' },
          signal: AbortSignal.timeout(10_000),
        })
        if (guideRes.ok) {
          const guideData = await guideRes.json()
          template.guideMarkdown = Buffer.from(guideData.content, 'base64').toString('utf-8')
          guidesLoaded += 1
          console.log(`[fetch-manifest] Loaded guide for ${template.id}`)
        } else {
          failedGuideIds.push(template.id)
          console.warn(`[fetch-manifest] WARNING: no guide found for "${template.id}" (HTTP ${guideRes.status})`)
        }
      } catch (guideErr) {
        failedGuideIds.push(template.id)
        console.warn(`[fetch-manifest] WARNING: failed to fetch guide for "${template.id}": ${guideErr instanceof Error ? guideErr.message : guideErr}`)
      }
    }

    const guidesFailed = guidesAttempted - guidesLoaded
    console.log(`[fetch-manifest] guides loaded: ${guidesLoaded}/${guidesAttempted} (${guidesFailed} failed)`)
    if (isCI && guidesFailed > 0) {
      console.error(`[fetch-manifest] ${guidesFailed} guides failed in CI build — refusing silent omission. Failing build.`)
      console.error(`[fetch-manifest] Failed guide template IDs: ${failedGuideIds.join(', ')}`)
      process.exit(1)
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

    // CI loud-fallback: handbook docs are user-facing on /dashboard/handbook —
    // shipping `null` silently is worse than a build break in CI.
    if (isCI) {
      const missingDocs: string[] = []
      if (usageGuideMarkdown === null) missingDocs.push('VIDEO_SKILL_USAGE_GUIDE.md')
      if (onboardingHandbookMarkdown === null) missingDocs.push('VIDEO_EDITOR_ONBOARDING_HANDBOOK.md')
      if (missingDocs.length > 0) {
        console.error(`[fetch-manifest] handbook docs missing in CI build — refusing silent fallback. Failing build.`)
        console.error(`[fetch-manifest] Missing: ${missingDocs.join(', ')}`)
        process.exit(1)
      }
    }

    const { entries } = manifestToTypeScript(data)
    const ts = `// AUTO-GENERATED by scripts/fetch-manifest.ts — do not edit manually
// Manifest SHA-256: ${manifestSha256}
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
    console.error('[fetch-manifest] FETCH FAILED:', err instanceof Error ? err.message : String(err))
    if (isCI) {
      console.error('[fetch-manifest] In CI/Vercel build — refusing silent fallback. Failing build.')
      process.exit(1)
    }

    if (existsSync(OUTPUT_PATH)) {
      console.warn('[fetch-manifest] Keeping existing manifest-data.ts as fallback')
    } else {
      console.error('[fetch-manifest] No fallback manifest-data.ts exists — build may fail')
      process.exit(1)
    }
  }
}

main()
