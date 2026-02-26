/**
 * Whisper STT Module
 *
 * Runs whisper.cpp on TTS audio to get word-level timestamps.
 * Falls back gracefully when whisper is unavailable.
 */

import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { readFile, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { logger } from '../logger.js';
import type { WordChunk } from '../types.js';

const WHISPER_BIN = process.env.WHISPER_BIN_PATH || 'whisper-cli';
const WHISPER_MODEL = process.env.WHISPER_MODEL_PATH || '/opt/whisper.cpp/models/ggml-base.en.bin';
const WHISPER_TIMEOUT_MS = Number(process.env.WHISPER_TIMEOUT_MS) || 30_000;
const WHISPER_THREADS = Number(process.env.WHISPER_THREADS) || 4;

let whisperAvailable: boolean | null = null;

// ── Availability Check (cached per process) ─────────────────────────

export async function isWhisperAvailable(): Promise<boolean> {
  if (whisperAvailable !== null) return whisperAvailable;
  try {
    await execFilePromise(WHISPER_BIN, ['--help'], 5000);
    whisperAvailable = existsSync(WHISPER_MODEL);
    if (!whisperAvailable) {
      logger.warn({ modelPath: WHISPER_MODEL }, 'Whisper model not found');
    }
  } catch {
    whisperAvailable = false;
  }
  return whisperAvailable;
}

// ── Startup Check (called from server.ts) ───────────────────────────

export function checkWhisper(): void {
  isWhisperAvailable().then((available) => {
    if (available) {
      logger.info({ model: WHISPER_MODEL }, 'whisper-cli available');
    } else {
      logger.warn('whisper-cli not found — captions will use even-spacing fallback');
    }
  });
}

// ── Pre-convert Audio to 16kHz Mono WAV ─────────────────────────────

async function convertTo16kMono(inputPath: string, outputPath: string): Promise<void> {
  await execFilePromise('ffmpeg', [
    '-i', inputPath,
    '-ar', '16000',
    '-ac', '1',
    '-f', 'wav',
    '-y', outputPath,
  ], 15_000);
}

// ── Run Whisper and Parse Word Timestamps ───────────────────────────

export async function transcribeWordTimestamps(
  audioPath: string,
  workDir: string,
  prefix: string,
): Promise<WordChunk[] | null> {
  if (!await isWhisperAvailable()) return null;

  const startTime = Date.now();

  try {
    // Step 1: Convert to 16kHz mono WAV (whisper.cpp native format)
    const wav16kPath = resolve(workDir, `${prefix}_tts_16k.wav`);
    await convertTo16kMono(audioPath, wav16kPath);

    // Step 2: Run whisper.cpp with word-level output
    const outputBase = resolve(workDir, `${prefix}_whisper`);
    await execFilePromise(WHISPER_BIN, [
      '-m', WHISPER_MODEL,
      '-f', wav16kPath,
      '-ml', '1',        // 1-word segments (word-level timestamps)
      '-sow',            // split on word boundaries
      '-oj',             // JSON output
      '-of', outputBase, // output file (writes outputBase.json)
      '-t', String(WHISPER_THREADS),
      '-np',             // no progress prints
    ], WHISPER_TIMEOUT_MS);

    // Step 3: Parse JSON output
    const jsonPath = `${outputBase}.json`;
    if (!existsSync(jsonPath)) {
      logger.warn('Whisper produced no output file');
      return null;
    }

    const raw = await readFile(jsonPath, 'utf-8');
    const parsed = JSON.parse(raw) as WhisperOutput;

    const chunks: WordChunk[] = parsed.transcription
      .map((item) => ({
        text: item.text.trim(),
        startMs: item.offsets.from,
        endMs: item.offsets.to,
      }))
      .filter((w) => w.text.length > 0);

    // Step 4: Cleanup temp files
    await unlink(wav16kPath).catch(() => {});
    await unlink(jsonPath).catch(() => {});

    const elapsedMs = Date.now() - startTime;
    logger.info({ wordCount: chunks.length, elapsedMs }, 'Whisper transcription complete');

    // Sanity check: if whisper returned very few words, something went wrong
    if (chunks.length < 3) {
      logger.warn({ wordCount: chunks.length }, 'Whisper returned too few words — falling back');
      return null;
    }

    return chunks;
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'Whisper transcription failed — using fallback');
    return null;
  }
}

// ── Types ───────────────────────────────────────────────────────────

interface WhisperTranscriptionItem {
  timestamps: { from: string; to: string };
  offsets: { from: number; to: number };
  text: string;
}

interface WhisperOutput {
  transcription: WhisperTranscriptionItem[];
}

// ── Helpers ─────────────────────────────────────────────────────────

function execFilePromise(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, {
      timeout: timeoutMs,
      maxBuffer: 10 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr || error.message));
      else resolve({ stdout, stderr });
    });
  });
}
