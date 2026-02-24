/**
 * Audio Lab config — Zod schema, CLI arg parsing, and config resolution.
 *
 * Resolution order: hardcoded defaults < config file < CLI flags
 */

import { z } from 'zod'
import { readFileSync, existsSync } from 'fs'
import { getAudioFormatMaxTokens } from '@/lib/ai'

// ============================================
// CONFIG SCHEMA
// ============================================

const ScriptConfigSchema = z.object({
  model: z.string().default('anthropic/claude-sonnet-4.5'),
  temperature: z.number().min(0).max(2).default(0.7),
  maxTokens: z.number().positive().nullable().default(null),
  systemPromptOverride: z.string().nullable().default(null),
})

const TTSConfigSchema = z.object({
  provider: z.enum(['dashscope', 'elevenlabs']).default('dashscope'),
  voice: z.string().default('Neil'),
  guestVoice: z.string().default('Elias'),
  silenceGapSeconds: z.number().positive().nullable().default(null),
  chunkSize: z.number().positive().nullable().default(null),
})

const OutputConfigSchema = z.object({
  dir: z.string().nullable().default(null),
  play: z.boolean().default(false),
})

const ConfigSchema = z.object({
  format: z.string().nullable().default(null),
  script: ScriptConfigSchema.default({
    model: 'anthropic/claude-sonnet-4.5',
    temperature: 0.7,
    maxTokens: null,
    systemPromptOverride: null,
  }),
  tts: TTSConfigSchema.default({
    provider: 'dashscope' as const,
    voice: 'Neil',
    guestVoice: 'Elias',
    silenceGapSeconds: null,
    chunkSize: null,
  }),
  output: OutputConfigSchema.default({
    dir: null,
    play: false,
  }),
})

export type AudioLabConfig = z.infer<typeof ConfigSchema>

// ============================================
// CLI MODE
// ============================================

export type CliMode =
  | { type: 'full' }
  | { type: 'script-only' }
  | { type: 'tts-only'; scriptPath: string }
  | { type: 'dry-run' }
  | { type: 'list-voices'; provider: string }

export interface CliArgs {
  runId: string
  mode: CliMode
  config: AudioLabConfig
}

// ============================================
// ARG PARSING
// ============================================

export function parseArgs(argv: string[]): CliArgs {
  const args = argv.slice(2)
  let runId = ''
  let configPath: string | null = null
  let mode: CliMode = { type: 'full' }

  // CLI flag overrides (applied after config file)
  const overrides: Record<string, string> = {}

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    const next = args[i + 1]

    switch (arg) {
      case '--run-id':
        runId = next || ''
        i++
        break
      case '--config':
        configPath = next || ''
        i++
        break
      case '--format':
        overrides.format = next || ''
        i++
        break
      case '--voice':
        overrides.voice = next || ''
        i++
        break
      case '--guest-voice':
        overrides.guestVoice = next || ''
        i++
        break
      case '--temperature':
        overrides.temperature = next || ''
        i++
        break
      case '--max-tokens':
        overrides.maxTokens = next || ''
        i++
        break
      case '--provider':
        overrides.provider = next || ''
        i++
        break
      case '--silence-gap':
        overrides.silenceGap = next || ''
        i++
        break
      case '--chunk-size':
        overrides.chunkSize = next || ''
        i++
        break
      case '--prompt':
        overrides.prompt = next || ''
        i++
        break
      case '--output-dir':
        overrides.outputDir = next || ''
        i++
        break
      case '--script-only':
        mode = { type: 'script-only' }
        break
      case '--tts-only':
        mode = { type: 'tts-only', scriptPath: next || '' }
        i++
        break
      case '--play':
        overrides.play = 'true'
        break
      case '--dry-run':
        mode = { type: 'dry-run' }
        break
      case '--list-voices':
        mode = { type: 'list-voices', provider: next || 'dashscope' }
        i++
        break
      case '--help':
        printUsage()
        process.exit(0)
      default:
        if (arg.startsWith('--')) {
          console.warn(`[Config] Warning: unrecognized flag "${arg}"`)
        }
    }
  }

  // Validate run-id for modes that need it
  if (mode.type !== 'list-voices' && !runId) {
    console.error('Error: --run-id is required.')
    printUsage()
    process.exit(1)
  }

  // Load config file
  let fileConfig: Record<string, unknown> = {}
  if (configPath) {
    if (!existsSync(configPath)) {
      console.error(`Error: config file not found: ${configPath}`)
      process.exit(1)
    }
    try {
      fileConfig = JSON.parse(readFileSync(configPath, 'utf-8'))
    } catch (e) {
      console.error(`Error: invalid JSON in config file: ${e instanceof Error ? e.message : e}`)
      process.exit(1)
    }
    warnUnrecognizedKeys(fileConfig)
  }

  // Apply CLI overrides on top of file config
  const merged = applyOverrides(fileConfig, overrides)

  // Validate with Zod
  const result = ConfigSchema.safeParse(merged)
  if (!result.success) {
    console.error('Config validation error:', result.error.format())
    process.exit(1)
  }

  const config = result.data

  // Warn if maxTokens is below format default
  if (config.format && config.script.maxTokens) {
    const defaultMax = getAudioFormatMaxTokens(config.format)
    if (config.script.maxTokens < defaultMax) {
      console.warn(`[Config] Warning: maxTokens (${config.script.maxTokens}) is below default for "${config.format}" (${defaultMax}). Script may be truncated.`)
    }
  }

  return { runId, mode, config }
}

// ============================================
// HELPERS
// ============================================

function applyOverrides(base: Record<string, unknown>, overrides: Record<string, string>): Record<string, unknown> {
  const result = structuredClone(base)

  if (overrides.format) result.format = overrides.format

  // Script overrides
  const script = (result.script || {}) as Record<string, unknown>
  if (overrides.temperature) script.temperature = parseFloat(overrides.temperature)
  if (overrides.maxTokens) script.maxTokens = parseInt(overrides.maxTokens, 10)
  if (overrides.prompt) script.systemPromptOverride = overrides.prompt
  result.script = script

  // TTS overrides
  const tts = (result.tts || {}) as Record<string, unknown>
  if (overrides.provider) tts.provider = overrides.provider
  if (overrides.voice) tts.voice = overrides.voice
  if (overrides.guestVoice) tts.guestVoice = overrides.guestVoice
  if (overrides.silenceGap) tts.silenceGapSeconds = parseFloat(overrides.silenceGap)
  if (overrides.chunkSize) tts.chunkSize = parseInt(overrides.chunkSize, 10)
  result.tts = tts

  // Output overrides
  const output = (result.output || {}) as Record<string, unknown>
  if (overrides.outputDir) output.dir = overrides.outputDir
  if (overrides.play) output.play = true
  result.output = output

  return result
}

function warnUnrecognizedKeys(obj: Record<string, unknown>, path = '') {
  const known: Record<string, string[]> = {
    '': ['format', 'script', 'tts', 'output'],
    'script': ['model', 'temperature', 'maxTokens', 'systemPromptOverride'],
    'tts': ['provider', 'voice', 'guestVoice', 'silenceGapSeconds', 'chunkSize'],
    'output': ['dir', 'play'],
  }

  const validKeys = known[path] || []
  for (const key of Object.keys(obj)) {
    if (!validKeys.includes(key)) {
      const fullPath = path ? `${path}.${key}` : key
      console.warn(`[Config] Warning: unrecognized config key "${fullPath}"`)
    }
    if (typeof obj[key] === 'object' && obj[key] !== null && !Array.isArray(obj[key])) {
      warnUnrecognizedKeys(obj[key] as Record<string, unknown>, path ? `${path}.${key}` : key)
    }
  }
}

/**
 * Load system prompt from file path or return inline string.
 * If the value looks like a file path (starts with ./ or / and ends with .txt/.md), read it.
 */
export function resolvePromptOverride(value: string | null): string | null {
  if (!value) return null
  if ((value.startsWith('./') || value.startsWith('/')) && /\.(txt|md)$/.test(value)) {
    if (!existsSync(value)) {
      throw new Error(`Prompt file not found: ${value}`)
    }
    return readFileSync(value, 'utf-8')
  }
  return value
}

function printUsage() {
  console.log(`
Audio Lab — CLI tool for audio content generation experiments

Usage:
  npx tsx scripts/audio-lab.ts --run-id <uuid> [options]

Options:
  --run-id <uuid>          Required. Existing run with article + storyboard.
  --config <path>          JSON config file (merged with defaults).
  --format <name>          Override audio format ("Audio Short", "Audio Essay", "Podcast").
  --voice <name>           TTS voice (stock name or "clone:<dashscope_voice_id>").
  --guest-voice <name>     Guest voice for Podcast format.
  --temperature <float>    AI temperature (0.0-2.0).
  --max-tokens <int>       AI max tokens.
  --provider <name>        TTS provider ("dashscope" or "elevenlabs").
  --silence-gap <float>    Seconds of silence between segments.
  --chunk-size <int>       Max characters per TTS chunk.
  --prompt <path|string>   System prompt override (file path or inline).
  --output-dir <path>      Custom output directory.
  --script-only            Skip TTS synthesis, save script JSON only.
  --tts-only <path>        Skip AI generation, use existing script.json.
  --play                   Auto-open the WAV file after generation (macOS).
  --dry-run                Show resolved config without making API calls.
  --list-voices <provider> List available voices for a provider.
  --help                   Show this help message.

Examples:
  npx tsx scripts/audio-lab.ts --run-id abc123
  npx tsx scripts/audio-lab.ts --run-id abc123 --config experiments/test.json --voice Cherry
  npx tsx scripts/audio-lab.ts --run-id abc123 --script-only --temperature 0.9
  npx tsx scripts/audio-lab.ts --run-id abc123 --tts-only experiments/2026-02-24_14-30-00/script.json
  npx tsx scripts/audio-lab.ts --list-voices dashscope
  npx tsx scripts/audio-lab.ts --run-id abc123 --dry-run
`.trim())
}
