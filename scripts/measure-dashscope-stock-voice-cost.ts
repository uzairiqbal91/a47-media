import { pathToFileURL } from 'node:url'

import { wavDurationSec } from '../src/lib/ai/audio-utils'
import { synthesizeSpeech } from '../src/lib/ai/dashscope-tts'

export const DASHSCOPE_FLASH_MODEL = 'qwen3-tts-flash'
export const EXPECTED_ENGLISH_TEXT = 'Welcome to A47 News. Here is your daily briefing on the stories that matter most, delivered with clarity and insight.'

export const BENCHMARK_DEADLINE_MS = 240_000
export const MIN_REMAINING_BEFORE_RUN_MS = 30_000

export interface MeasurementRun {
  voice: string
  model: string
  text: string
}

export interface MeasurementRecord {
  model: string
  voice: string
  requestId: string
  timestampUtc: string
  inputCharacters: number
  billableWords: number
  wavDurationSeconds: number
  byteSize: number
}

export function buildMeasurementRuns(): MeasurementRun[] {
  return ['Neil', 'Cherry', 'Aiden'].map((voice) => ({
    voice,
    model: DASHSCOPE_FLASH_MODEL,
    text: EXPECTED_ENGLISH_TEXT,
  }))
}

function countBillableWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

export async function runBenchmark(now = Date.now()): Promise<MeasurementRecord[]> {
  const deadlineMs = now + BENCHMARK_DEADLINE_MS
  const records: MeasurementRecord[] = []
  const providerError = console.error
  // The shared client classifies provider failures with console.error. This standalone
  // benchmark has a strict output contract, so suppress only those diagnostics for this
  // bounded invocation and restore the process logger even when synthesis throws.
  console.error = () => {}

  try {
    for (const run of buildMeasurementRuns()) {
      if (deadlineMs - Date.now() < MIN_REMAINING_BEFORE_RUN_MS) {
        throw new Error('DashScope benchmark deadline is too close to start another run')
      }

      const result = await synthesizeSpeech({
        voice: run.voice as Parameters<typeof synthesizeSpeech>[0]['voice'],
        model: run.model,
        text: run.text,
        deadlineMs,
      })
      records.push({
        model: run.model,
        voice: run.voice,
        requestId: result.requestId,
        timestampUtc: new Date().toISOString(),
        inputCharacters: run.text.length,
        billableWords: countBillableWords(run.text),
        wavDurationSeconds: wavDurationSec(result.audioBuffer),
        byteSize: result.audioBuffer.byteLength,
      })
    }
  } finally {
    console.error = providerError
  }

  return records
}

function printRecord(record: MeasurementRecord): void {
  console.log(JSON.stringify(record))
}

const invokedPath = process.argv[1]
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  runBenchmark()
    .then((records) => records.forEach(printRecord))
    .catch(() => {
      console.error('DashScope benchmark did not complete. No provider error details were recorded.')
      process.exitCode = 1
    })
}
