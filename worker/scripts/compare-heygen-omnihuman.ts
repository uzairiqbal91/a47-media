/**
 * HeyGen vs OmniHuman Comparison Script
 *
 * Sends the same photo + audio to both HeyGen Photo Avatar and OmniHuman,
 * producing side-by-side video outputs with structured timing metrics.
 *
 * Usage:
 *   npx tsx worker/scripts/compare-heygen-omnihuman.ts
 *
 * Required env vars:
 *   HEYGEN_API_KEY      - HeyGen API key
 *   BYTEPLUS_AK         - BytePlus access key (for OmniHuman)
 *   BYTEPLUS_SK         - BytePlus secret key (for OmniHuman)
 *   TEST_IMAGE_URL      - Public URL of presenter photo
 *   TEST_AUDIO_URL      - Public URL of TTS audio (WAV/MP3, 30-60s)
 *
 * Optional:
 *   HEYGEN_PHOTO_ID     - Reuse existing talking_photo_id (skip upload)
 *   SKIP_OMNIHUMAN      - Set to "true" to skip OmniHuman runs
 *   SKIP_HEYGEN         - Set to "true" to skip HeyGen runs
 *   RUNS_PER_CONFIG     - Number of runs per config (default: 3)
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import {
  verifyApiKey,
  listTalkingPhotos,
  generateVideo,
  pollVideoStatus,
  downloadVideo,
} from './heygen-client.js';

import { generateOmniHuman } from '../pipeline/omnihuman.js';

// ── Types ───────────────────────────────────────────────────────────

interface RunResult {
  runId: string;
  provider: 'heygen' | 'omnihuman';
  engine?: 'III' | 'IV';
  style?: 'expressive' | 'stable';
  submitMs: number;
  pollMs: number;
  downloadMs: number;
  totalMs: number;
  success: boolean;
  errorMessage?: string;
  videoPath?: string;
  videoSizeBytes?: number;
  resolution?: string;
  duration?: number;
  fps?: number;
}

interface TestConfig {
  provider: 'heygen' | 'omnihuman';
  engine?: 'III' | 'IV';
  style?: 'expressive' | 'stable';
  label: string;
}

// ── Config ──────────────────────────────────────────────────────────

const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY || '';
const TEST_IMAGE_URL = process.env.TEST_IMAGE_URL || '';
const TEST_AUDIO_URL = process.env.TEST_AUDIO_URL || '';
const SKIP_OMNIHUMAN = process.env.SKIP_OMNIHUMAN === 'true';
const SKIP_HEYGEN = process.env.SKIP_HEYGEN === 'true';
const RUNS_PER_CONFIG = parseInt(process.env.RUNS_PER_CONFIG || '3', 10);
const DELAY_BETWEEN_RUNS_MS = 10_000; // 10s delay between HeyGen submissions

const OUTPUT_DIR = resolve(process.cwd(), 'comparison-results');

// ── Test Matrix ─────────────────────────────────────────────────────

function buildTestConfigs(): TestConfig[] {
  const configs: TestConfig[] = [];

  if (!SKIP_HEYGEN) {
    configs.push(
      { provider: 'heygen', engine: 'III', style: 'expressive', label: 'HeyGen Engine III' },
      { provider: 'heygen', engine: 'IV', style: 'expressive', label: 'HeyGen Engine IV' },
    );
  }

  if (!SKIP_OMNIHUMAN) {
    configs.push(
      { provider: 'omnihuman', label: 'OmniHuman' },
    );
  }

  return configs;
}

// ── Preflight ───────────────────────────────────────────────────────

async function preflight(): Promise<void> {
  console.log('=== Preflight Checks ===\n');

  // Check required env vars
  const missing: string[] = [];
  if (!TEST_IMAGE_URL) missing.push('TEST_IMAGE_URL');
  if (!TEST_AUDIO_URL) missing.push('TEST_AUDIO_URL');
  if (!SKIP_HEYGEN && !HEYGEN_API_KEY) missing.push('HEYGEN_API_KEY');
  if (!SKIP_OMNIHUMAN && !process.env.BYTEPLUS_AK) missing.push('BYTEPLUS_AK');
  if (!SKIP_OMNIHUMAN && !process.env.BYTEPLUS_SK) missing.push('BYTEPLUS_SK');

  if (missing.length > 0) {
    console.error(`Missing env vars: ${missing.join(', ')}`);
    process.exit(1);
  }

  // Verify HeyGen API key
  if (!SKIP_HEYGEN) {
    process.stdout.write('  HeyGen API key... ');
    const valid = await verifyApiKey(HEYGEN_API_KEY);
    if (!valid) {
      console.error('INVALID');
      console.error('  Check your HEYGEN_API_KEY env var.');
      process.exit(1);
    }
    console.log('OK');
  }

  // Verify OmniHuman VPS (basic connectivity check)
  if (!SKIP_OMNIHUMAN) {
    process.stdout.write('  OmniHuman VPS (BytePlus AK/SK)... ');
    if (process.env.BYTEPLUS_AK && process.env.BYTEPLUS_SK) {
      console.log('OK (credentials set)');
    }
  }

  // Check test assets are reachable
  process.stdout.write('  Test image URL... ');
  try {
    const res = await fetch(TEST_IMAGE_URL, { method: 'HEAD' });
    if (!res.ok) throw new Error(`${res.status}`);
    console.log('OK');
  } catch (err) {
    console.error(`UNREACHABLE (${(err as Error).message})`);
    console.error(`  URL: ${TEST_IMAGE_URL}`);
    process.exit(1);
  }

  process.stdout.write('  Test audio URL... ');
  try {
    const res = await fetch(TEST_AUDIO_URL, { method: 'HEAD' });
    if (!res.ok) throw new Error(`${res.status}`);
    console.log('OK');
  } catch (err) {
    console.error(`UNREACHABLE (${(err as Error).message})`);
    console.error(`  URL: ${TEST_AUDIO_URL}`);
    process.exit(1);
  }

  // Create output directory
  if (!existsSync(OUTPUT_DIR)) {
    mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  console.log(`\n  Output dir: ${OUTPUT_DIR}`);
  console.log(`  Runs per config: ${RUNS_PER_CONFIG}`);
  console.log('');
}

// ── FFprobe ─────────────────────────────────────────────────────────

function probeVideo(videoPath: string): { resolution: string; duration: number; fps: number } {
  try {
    const output = execFileSync('ffprobe', [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_streams',
      '-show_format',
      videoPath,
    ], { encoding: 'utf-8' });

    const probe = JSON.parse(output);
    const videoStream = probe.streams?.find((s: any) => s.codec_type === 'video');

    return {
      resolution: videoStream ? `${videoStream.width}x${videoStream.height}` : 'unknown',
      duration: parseFloat(videoStream?.duration || probe.format?.duration || '0'),
      fps: videoStream?.r_frame_rate
        ? (() => { const [n, d] = videoStream.r_frame_rate.split('/').map(Number); return d ? n / d : n; })()
        : 0,
    };
  } catch {
    return { resolution: 'unknown', duration: 0, fps: 0 };
  }
}

// ── Run Executors ───────────────────────────────────────────────────

async function runHeyGen(
  config: TestConfig,
  runIndex: number,
  talkingPhotoId: string,
): Promise<RunResult> {
  const runId = `heygen-engine${config.engine === 'IV' ? '4' : '3'}-run${runIndex}`;
  const videoPath = resolve(OUTPUT_DIR, `${runId}.mp4`);
  const totalStart = Date.now();

  console.log(`\n  [${runId}] Submitting to HeyGen (${config.label})...`);

  try {
    // Submit
    const submitStart = Date.now();
    const videoId = await generateVideo(HEYGEN_API_KEY, {
      talkingPhotoId,
      audioUrl: TEST_AUDIO_URL,
      useAvatarIvModel: config.engine === 'IV',
      talkingStyle: config.style || 'expressive',
      superResolution: config.engine === 'IV',
    });
    const submitMs = Date.now() - submitStart;
    console.log(`    Submitted: video_id=${videoId} (${(submitMs / 1000).toFixed(1)}s)`);

    // Poll
    const pollStart = Date.now();
    const result = await pollVideoStatus(HEYGEN_API_KEY, videoId);
    const pollMs = Date.now() - pollStart;

    // Download
    const downloadStart = Date.now();
    const sizeBytes = await downloadVideo(result.videoUrl, videoPath);
    const downloadMs = Date.now() - downloadStart;
    console.log(`    Downloaded: ${(sizeBytes / 1024 / 1024).toFixed(1)}MB (${(downloadMs / 1000).toFixed(1)}s)`);

    // Probe
    const probe = probeVideo(videoPath);

    return {
      runId,
      provider: 'heygen',
      engine: config.engine,
      style: config.style,
      submitMs,
      pollMs,
      downloadMs,
      totalMs: Date.now() - totalStart,
      success: true,
      videoPath,
      videoSizeBytes: sizeBytes,
      resolution: probe.resolution,
      duration: probe.duration,
      fps: probe.fps,
    };
  } catch (err) {
    const errorMessage = (err as Error).message;
    console.error(`    FAILED: ${errorMessage}`);
    return {
      runId,
      provider: 'heygen',
      engine: config.engine,
      style: config.style,
      submitMs: 0,
      pollMs: 0,
      downloadMs: 0,
      totalMs: Date.now() - totalStart,
      success: false,
      errorMessage,
    };
  }
}

async function runOmniHuman(runIndex: number): Promise<RunResult> {
  const runId = `omnihuman-run${runIndex}`;
  const videoPath = resolve(OUTPUT_DIR, `${runId}.mp4`);
  const totalStart = Date.now();

  console.log(`\n  [${runId}] Submitting to OmniHuman...`);

  try {
    // Submit + poll (generateOmniHuman handles both)
    const submitStart = Date.now();
    const result = await generateOmniHuman({
      imageUrl: TEST_IMAGE_URL,
      audioUrl: TEST_AUDIO_URL,
      resolution: 720,
    });
    const submitPollMs = Date.now() - submitStart;
    console.log(`    Completed: task_id=${result.taskId} (${(submitPollMs / 1000).toFixed(1)}s)`);

    // Download
    const downloadStart = Date.now();
    const res = await fetch(result.videoUrl);
    if (!res.ok) throw new Error(`Download failed: ${res.status}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    writeFileSync(videoPath, buffer);
    const downloadMs = Date.now() - downloadStart;
    console.log(`    Downloaded: ${(buffer.byteLength / 1024 / 1024).toFixed(1)}MB (${(downloadMs / 1000).toFixed(1)}s)`);

    // Probe
    const probe = probeVideo(videoPath);

    return {
      runId,
      provider: 'omnihuman',
      submitMs: submitPollMs, // OmniHuman combines submit+poll
      pollMs: 0,             // included in submitMs
      downloadMs,
      totalMs: Date.now() - totalStart,
      success: true,
      videoPath,
      videoSizeBytes: buffer.byteLength,
      resolution: probe.resolution,
      duration: probe.duration,
      fps: probe.fps,
    };
  } catch (err) {
    const errorMessage = (err as Error).message;
    console.error(`    FAILED: ${errorMessage}`);
    return {
      runId,
      provider: 'omnihuman',
      submitMs: 0,
      pollMs: 0,
      downloadMs: 0,
      totalMs: Date.now() - totalStart,
      success: false,
      errorMessage,
    };
  }
}

// ── Reporting ───────────────────────────────────────────────────────

function printSummary(results: RunResult[]): void {
  console.log('\n\n=== Comparison Summary ===\n');

  const groups = new Map<string, RunResult[]>();
  for (const r of results) {
    const key = r.provider === 'heygen' ? `HeyGen Engine ${r.engine}` : 'OmniHuman';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }

  for (const [label, runs] of groups) {
    const successful = runs.filter((r) => r.success);
    const avgTotal = successful.length > 0
      ? successful.reduce((sum, r) => sum + r.totalMs, 0) / successful.length / 1000
      : 0;
    const avgPoll = successful.length > 0
      ? successful.reduce((sum, r) => sum + r.pollMs + r.submitMs, 0) / successful.length / 1000
      : 0;

    let costPerMin = 'N/A';
    if (label.includes('Engine III')) costPerMin = '$1.00';
    if (label.includes('Engine IV')) costPerMin = '$6.00';
    if (label === 'OmniHuman') costPerMin = '$7.20 ($0.12/sec)';

    console.log(`${label} (${runs.length} runs):`);
    console.log(`  Avg total:    ${avgTotal.toFixed(1)}s`);
    console.log(`  Avg generate: ${avgPoll.toFixed(1)}s`);
    console.log(`  Success:      ${successful.length}/${runs.length}`);
    console.log(`  Cost/min:     ${costPerMin}`);

    if (successful.length > 0) {
      const r = successful[0];
      console.log(`  Resolution:   ${r.resolution}`);
      console.log(`  Duration:     ${r.duration?.toFixed(1)}s`);
      console.log(`  FPS:          ${r.fps?.toFixed(0)}`);
    }

    // Per-run breakdown
    for (const r of runs) {
      if (r.success) {
        console.log(`  - ${r.runId}: ${(r.totalMs / 1000).toFixed(1)}s total, ${(r.videoSizeBytes! / 1024 / 1024).toFixed(1)}MB`);
      } else {
        console.log(`  - ${r.runId}: FAILED — ${r.errorMessage}`);
      }
    }
    console.log('');
  }

  console.log(`Videos saved to: ${OUTPUT_DIR}/`);
  console.log('Review videos side-by-side to evaluate lip sync and realism.');
}

// ── Main ────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  await preflight();

  const configs = buildTestConfigs();
  const results: RunResult[] = [];

  const totalRuns = configs.length * RUNS_PER_CONFIG;
  console.log(`=== Starting ${totalRuns} Runs ===`);
  console.log(`  Configs: ${configs.map((c) => c.label).join(', ')}`);
  console.log(`  Runs per config: ${RUNS_PER_CONFIG}`);

  // Resolve HeyGen talking photo ID
  let talkingPhotoId = process.env.HEYGEN_PHOTO_ID || '';
  if (!SKIP_HEYGEN && !talkingPhotoId) {
    console.log('\n  Looking for existing talking photos...');
    const photos = await listTalkingPhotos(HEYGEN_API_KEY);
    if (photos.length > 0) {
      talkingPhotoId = photos[0].talking_photo_id || photos[0].id;
      console.log(`  Using existing talking photo: ${talkingPhotoId}`);
      console.log(`  (Set HEYGEN_PHOTO_ID=${talkingPhotoId} to reuse in future runs)`);
    } else {
      console.error('  No talking photos found. Create one at https://app.heygen.com first,');
      console.error('  or set HEYGEN_PHOTO_ID env var.');
      process.exit(1);
    }
  }

  // Execute test matrix
  for (const config of configs) {
    console.log(`\n--- ${config.label} ---`);

    for (let run = 1; run <= RUNS_PER_CONFIG; run++) {
      if (config.provider === 'heygen') {
        const result = await runHeyGen(config, run, talkingPhotoId);
        results.push(result);

        // Delay between HeyGen runs to avoid rate limits
        if (run < RUNS_PER_CONFIG) {
          console.log(`    Waiting ${DELAY_BETWEEN_RUNS_MS / 1000}s before next run...`);
          await new Promise((r) => setTimeout(r, DELAY_BETWEEN_RUNS_MS));
        }
      } else {
        const result = await runOmniHuman(run);
        results.push(result);
      }
    }
  }

  // Write results JSON
  const summaryPath = resolve(OUTPUT_DIR, 'timing-summary.json');
  writeFileSync(summaryPath, JSON.stringify(results, null, 2));
  console.log(`\nTiming data saved to: ${summaryPath}`);

  // Print summary
  printSummary(results);
}

main().catch((err) => {
  console.error('\nScript failed:', err);
  process.exit(1);
});
