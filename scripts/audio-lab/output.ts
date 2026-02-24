/**
 * Output module — saves experiment results to local filesystem.
 */

import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { AudioLabConfig } from './config'

export interface ExperimentOutput {
  dir: string
  files: string[]
}

/**
 * Build the output directory path.
 * Default: experiments/YYYY-MM-DD_HH-mm-ss
 */
export function resolveOutputDir(config: AudioLabConfig): string {
  if (config.output.dir) return config.output.dir

  const now = new Date()
  const timestamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-') + '_' + [
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('-')

  return join('experiments', timestamp)
}

/**
 * Save all experiment outputs to the output directory.
 */
export function saveExperiment(opts: {
  outputDir: string
  config: AudioLabConfig
  runId: string
  format: string
  rawResponse?: string
  script?: unknown
  audioBuffer?: ArrayBuffer
  meta?: Record<string, unknown>
}): ExperimentOutput {
  mkdirSync(opts.outputDir, { recursive: true })

  const files: string[] = []

  // Config snapshot (fully resolved)
  const configPath = join(opts.outputDir, 'config.json')
  writeFileSync(configPath, JSON.stringify(opts.config, null, 2))
  files.push(configPath)

  // Raw AI response (always save for debugging)
  if (opts.rawResponse) {
    const rawPath = join(opts.outputDir, 'raw-response.txt')
    writeFileSync(rawPath, opts.rawResponse)
    files.push(rawPath)
  }

  // Parsed script JSON
  if (opts.script) {
    const scriptPath = join(opts.outputDir, 'script.json')
    writeFileSync(scriptPath, JSON.stringify(opts.script, null, 2))
    files.push(scriptPath)
  }

  // Audio WAV
  if (opts.audioBuffer) {
    const audioPath = join(opts.outputDir, 'audio.wav')
    writeFileSync(audioPath, Buffer.from(new Uint8Array(opts.audioBuffer)))
    files.push(audioPath)
  }

  // Metadata
  const metaPath = join(opts.outputDir, 'meta.json')
  writeFileSync(metaPath, JSON.stringify({
    runId: opts.runId,
    format: opts.format,
    timestamp: new Date().toISOString(),
    ...opts.meta,
  }, null, 2))
  files.push(metaPath)

  return { dir: opts.outputDir, files }
}
