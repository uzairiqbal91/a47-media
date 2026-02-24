#!/usr/bin/env npx tsx
/**
 * Audio Lab — CLI tool for audio content generation experiments.
 *
 * Walks through the full audio pipeline (script generation + TTS synthesis)
 * using an existing run's data, with configurable overrides for every parameter.
 *
 * Usage:
 *   npx tsx scripts/audio-lab.ts --run-id <uuid> [options]
 *   npx tsx scripts/audio-lab.ts --help
 */

import { config } from 'dotenv'
config({ path: '.env.local' })

import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'fs'
import { exec } from 'child_process'

import { parseArgs } from './audio-lab/config'
import type { CliMode } from './audio-lab/config'
import { fetchRunData } from './audio-lab/fetch-run'
import { generateScript } from './audio-lab/script-generator'
import { synthesizeAudio, estimateTTSCalls } from './audio-lab/synthesizer'
import { resolveOutputDir, saveExperiment } from './audio-lab/output'
import { DashScopeProvider } from './audio-lab/tts-providers/dashscope'
import { ElevenLabsProvider } from './audio-lab/tts-providers/elevenlabs'
import type { TTSProvider } from './audio-lab/tts-providers/types'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'
import type { AudioScriptOutput, PodcastScriptOutput } from '@/types/audio-content'

// ============================================
// ENV VALIDATION
// ============================================

function validateEnv(mode: CliMode, provider: string) {
  const required: [string, string][] = [
    ['NEXT_PUBLIC_SUPABASE_URL', 'Supabase URL'],
    ['SUPABASE_SERVICE_ROLE_KEY', 'Supabase service role key'],
  ]

  // Script generation needs OpenRouter (unless tts-only or list-voices)
  if (mode.type !== 'tts-only' && mode.type !== 'list-voices') {
    required.push(['OPENROUTER_API_KEY', 'OpenRouter API key'])
  }

  // TTS needs provider-specific key (unless script-only, dry-run, or list-voices with no API)
  if (mode.type !== 'script-only' && mode.type !== 'dry-run') {
    if (provider === 'dashscope') {
      required.push(['DASHSCOPE_API_KEY', 'DashScope API key'])
    } else if (provider === 'elevenlabs') {
      required.push(['ELEVENLABS_API_KEY', 'ElevenLabs API key'])
    }
  }

  const missing = required.filter(([key]) => !process.env[key])
  if (missing.length > 0) {
    const list = missing.map(([key, label]) => `  - ${key} (${label})`).join('\n')
    throw new Error(`Missing required environment variables:\n${list}\n\nEnsure they are set in .env.local`)
  }
}

// ============================================
// PROVIDER FACTORY
// ============================================

function createProvider(name: string): TTSProvider {
  switch (name) {
    case 'dashscope': return new DashScopeProvider()
    case 'elevenlabs': return new ElevenLabsProvider()
    default: throw new Error(`Unknown TTS provider: "${name}". Valid: dashscope, elevenlabs`)
  }
}

// ============================================
// MAIN
// ============================================

async function main() {
  const { runId, mode, config: labConfig } = parseArgs(process.argv)

  // Handle --list-voices early (no run-id needed)
  if (mode.type === 'list-voices') {
    const provider = createProvider(mode.provider)
    if (!provider.listVoices) {
      console.log(`Provider "${mode.provider}" does not support voice listing.`)
      return
    }
    const voices = await provider.listVoices()
    console.log(`\nAvailable voices for ${mode.provider}:\n`)
    for (const v of voices) {
      console.log(`  ${v.id} — ${v.name}`)
    }
    return
  }

  // Validate env vars upfront
  validateEnv(mode, labConfig.tts.provider)

  // Connect to Supabase
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  // Resolve output dir
  const outputDir = resolveOutputDir(labConfig)
  const provider = createProvider(labConfig.tts.provider)

  // ----------------------------------------
  // --dry-run: show config and exit
  // ----------------------------------------
  if (mode.type === 'dry-run') {
    console.log('\n=== DRY RUN ===\n')
    console.log('Run ID:', runId)

    const runData = await fetchRunData(supabase, runId)
    const formatName = labConfig.format || runData.formatSpecName

    console.log('Format:', formatName)
    console.log('Article:', runData.articleTitle)
    console.log('Has storyboard:', runData.hasStoryboard)
    console.log('Has lens:', runData.hasLens)
    console.log('Output dir:', outputDir)
    console.log('\nResolved config:')
    console.log(JSON.stringify(labConfig, null, 2))
    console.log('\nProvider:', provider.name)
    console.log('Chunk size:', labConfig.tts.chunkSize || provider.defaultChunkSize)
    console.log('\nNo API calls made.')
    return
  }

  // ----------------------------------------
  // --tts-only: skip script generation
  // ----------------------------------------
  if (mode.type === 'tts-only') {
    console.log(`\n=== TTS-ONLY MODE ===\n`)
    const scriptPath = mode.scriptPath
    console.log(`[TTS-Only] Loading script from: ${scriptPath}`)

    const raw = readFileSync(scriptPath, 'utf-8')
    const script = JSON.parse(raw) as AudioScriptOutput | PodcastScriptOutput

    if (!isAudioScriptOutput(script) && !isPodcastScriptOutput(script)) {
      throw new Error('Loaded JSON does not match AudioScriptOutput or PodcastScriptOutput schema.')
    }

    const formatName = labConfig.format
      || (script.generation_meta?.format as string)
      || 'Audio Short'

    const { audioBuffer, totalSegments, totalChunks, durationMs } = await synthesizeAudio(
      script, labConfig, provider, formatName
    )

    const result = saveExperiment({
      outputDir,
      config: labConfig,
      runId,
      format: formatName,
      script,
      audioBuffer,
      meta: { mode: 'tts-only', scriptSource: scriptPath, totalSegments, totalChunks, synthesisMs: durationMs },
    })

    console.log(`\nExperiment saved to: ${result.dir}`)
    result.files.forEach(f => console.log(`  ${f}`))

    if (labConfig.output.play) {
      exec(`open "${result.dir}/audio.wav"`)
    }
    return
  }

  // ----------------------------------------
  // Full pipeline or --script-only
  // ----------------------------------------
  console.log(`\n=== AUDIO LAB ===\n`)
  console.log(`Run ID: ${runId}`)
  console.log(`Mode: ${mode.type}`)

  // Fetch run data
  console.log('\n[Fetch] Loading run data...')
  const runData = await fetchRunData(supabase, runId)
  const formatName = labConfig.format || runData.formatSpecName
  console.log(`[Fetch] Article: "${runData.articleTitle}"`)
  console.log(`[Fetch] Format: ${formatName}`)

  // Phase 1: Script generation
  console.log('')
  let scriptResult: Awaited<ReturnType<typeof generateScript>>

  try {
    scriptResult = await generateScript(runData, labConfig)
  } catch (e) {
    // Save raw response even on parse failure
    const rawMsg = e instanceof Error && e.message.includes('raw-response.txt') ? '' : ''
    saveExperiment({
      outputDir,
      config: labConfig,
      runId,
      format: formatName,
      rawResponse: rawMsg,
      meta: { mode: mode.type, error: e instanceof Error ? e.message : String(e) },
    })
    throw e
  }

  // --script-only: save and exit
  if (mode.type === 'script-only') {
    const result = saveExperiment({
      outputDir,
      config: labConfig,
      runId,
      format: formatName,
      rawResponse: scriptResult.rawResponse,
      script: scriptResult.script,
      meta: {
        mode: 'script-only',
        segmentCount: scriptResult.segmentCount,
        wordCount: scriptResult.wordCount,
      },
    })

    console.log(`\nExperiment saved to: ${result.dir}`)
    result.files.forEach(f => console.log(`  ${f}`))
    return
  }

  // Phase 2: TTS synthesis
  console.log('')
  const { audioBuffer, totalSegments, totalChunks, durationMs } = await synthesizeAudio(
    scriptResult.script, labConfig, provider, formatName
  )

  // Save everything
  const result = saveExperiment({
    outputDir,
    config: labConfig,
    runId,
    format: formatName,
    rawResponse: scriptResult.rawResponse,
    script: scriptResult.script,
    audioBuffer,
    meta: {
      mode: 'full',
      segmentCount: scriptResult.segmentCount,
      wordCount: scriptResult.wordCount,
      totalSegments,
      totalChunks,
      synthesisMs: durationMs,
      audioSizeBytes: audioBuffer.byteLength,
    },
  })

  console.log(`\nExperiment saved to: ${result.dir}`)
  result.files.forEach(f => console.log(`  ${f}`))

  if (labConfig.output.play) {
    exec(`open "${result.dir}/audio.wav"`)
  }
}

main().catch(err => {
  console.error('\nFatal error:', err instanceof Error ? err.message : err)
  process.exit(1)
})
