/**
 * Benchmark script for OmniHuman 1.5 integration.
 * Run on VPS to answer two open questions before production deploy:
 *   1. Latency: How long does a 3s clip take?
 *   2. Audio: Does OmniHuman embed usable audio or do we need replaceAudio()?
 *
 * Usage: npx tsx worker/scripts/test-omnihuman.ts
 *
 * Requires env vars: BYTEPLUS_AK, BYTEPLUS_SK
 * Plus: TEST_IMAGE_URL, TEST_AUDIO_URL (public URLs)
 */

import { generateOmniHuman } from '../pipeline/omnihuman.js';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// ── Config ──────────────────────────────────────────────────────────

const TEST_IMAGE_URL = process.env.TEST_IMAGE_URL || '';
const TEST_AUDIO_URL = process.env.TEST_AUDIO_URL || '';
const WORK_DIR = resolve('/tmp/omnihuman-test');

async function main() {
  if (!TEST_IMAGE_URL || !TEST_AUDIO_URL) {
    console.error('Set TEST_IMAGE_URL and TEST_AUDIO_URL env vars');
    console.error('  TEST_IMAGE_URL = public URL of a presenter composite image');
    console.error('  TEST_AUDIO_URL = public URL of a 3s TTS WAV file');
    process.exit(1);
  }

  if (!process.env.BYTEPLUS_AK || !process.env.BYTEPLUS_SK) {
    console.error('Set BYTEPLUS_AK and BYTEPLUS_SK env vars');
    process.exit(1);
  }

  if (!existsSync(WORK_DIR)) mkdirSync(WORK_DIR, { recursive: true });

  console.log('=== OmniHuman 1.5 Benchmark ===');
  console.log(`Image: ${TEST_IMAGE_URL}`);
  console.log(`Audio: ${TEST_AUDIO_URL}`);
  console.log('');

  // 1. Call OmniHuman
  console.log('[1/3] Calling generateOmniHuman()...');
  const start = Date.now();

  const result = await generateOmniHuman({
    imageUrl: TEST_IMAGE_URL,
    audioUrl: TEST_AUDIO_URL,
    resolution: 720,
  });

  const elapsed = Date.now() - start;
  console.log(`  Task ID:    ${result.taskId}`);
  console.log(`  Video URL:  ${result.videoUrl}`);
  console.log(`  Elapsed:    ${(elapsed / 1000).toFixed(1)}s`);
  console.log('');

  // 2. Download video
  console.log('[2/3] Downloading video...');
  const videoPath = resolve(WORK_DIR, 'omnihuman_test.mp4');
  const downloadRes = await fetch(result.videoUrl);
  if (!downloadRes.ok) {
    throw new Error(`Download failed: ${downloadRes.status}`);
  }
  const buffer = Buffer.from(await downloadRes.arrayBuffer());
  writeFileSync(videoPath, buffer);
  console.log(`  Saved to: ${videoPath}`);
  console.log('');

  // 3. Probe video with ffprobe
  console.log('[3/3] Probing video...');
  try {
    const probeOutput = execFileSync('ffprobe', [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_streams',
      '-show_format',
      videoPath,
    ], { encoding: 'utf-8' });

    const probe = JSON.parse(probeOutput);

    const videoStream = probe.streams?.find((s: any) => s.codec_type === 'video');
    const audioStream = probe.streams?.find((s: any) => s.codec_type === 'audio');

    console.log('  Video stream:');
    console.log(`    Codec:      ${videoStream?.codec_name || 'N/A'}`);
    console.log(`    Resolution: ${videoStream?.width}x${videoStream?.height}`);
    console.log(`    FPS:        ${videoStream?.r_frame_rate || 'N/A'}`);
    console.log(`    Duration:   ${videoStream?.duration || probe.format?.duration || 'N/A'}s`);
    console.log('');

    if (audioStream) {
      console.log('  Audio stream: PRESENT');
      console.log(`    Codec:       ${audioStream.codec_name}`);
      console.log(`    Sample rate: ${audioStream.sample_rate}`);
      console.log(`    Channels:    ${audioStream.channels}`);
      console.log(`    Duration:    ${audioStream.duration || 'N/A'}s`);
      console.log('');
      console.log('  >> DECISION: OmniHuman embeds audio. Compare quality to TTS.');
      console.log('     If clean, can skip replaceAudio(). If synth, keep replaceAudio().');
    } else {
      console.log('  Audio stream: NONE');
      console.log('  >> DECISION: No embedded audio. Must keep replaceAudio() step.');
    }
  } catch (err) {
    console.error('  ffprobe failed (is ffmpeg installed?):', (err as Error).message);
  }

  console.log('');
  console.log('=== Summary ===');
  console.log(`  Latency:      ${(elapsed / 1000).toFixed(1)}s for 3s clip`);
  console.log(`  Cost:         $${(3 * 0.12).toFixed(2)} (3s @ $0.12/sec)`);
  console.log(`  Video saved:  ${videoPath}`);
  console.log('');
  console.log('Play the video to visually assess lip sync quality.');
}

main().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
