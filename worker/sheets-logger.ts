import { google } from 'googleapis';
import type { RunLog } from './run-logger.js';
import { logger } from './logger.js';

const SHEET_ID = process.env.GOOGLE_SHEET_ID || '';
const SERVICE_EMAIL = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '';
const PRIVATE_KEY = (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n');

// ── Pricing (USD) ───────────────────────────────────────────────────────
const PRICE_I2V_PER_SEC_720P = 0.10;            // BytePlus OmniHuman 1.5 at 720P
const PRICE_T2I_PER_IMAGE = 0.03;               // DashScope wan2.6-image
const PRICE_TTS_DASHSCOPE_PER_10K = 0.115;      // DashScope qwen3-tts-instruct-flash
const PRICE_TTS_ELEVENLABS_PER_10K = 5.00;      // ElevenLabs eleven_turbo_v2_5 ($0.50/1K chars)

function calculateRunCost(log: RunLog): number {
  let total = 0;

  for (const scene of log.scenes) {
    // I2V cost — billed per second of output video
    if (scene.i2v?.durationSec) {
      total += scene.i2v.durationSec * PRICE_I2V_PER_SEC_720P;
    }

    // T2I cost — billed per image generated
    if (scene.broll) {
      const imageCount = scene.broll.results.length || scene.broll.totalImages || 0;
      total += imageCount * PRICE_T2I_PER_IMAGE;
    }

    // TTS cost — rate depends on provider
    if (scene.tts?.characters) {
      const ttsRate = scene.tts.model?.startsWith('eleven_')
        ? PRICE_TTS_ELEVENLABS_PER_10K
        : PRICE_TTS_DASHSCOPE_PER_10K;
      total += (scene.tts.characters / 10_000) * ttsRate;
    }
  }

  return total;
}

const RUNS_SHEET = 'Runs';
const SCENES_SHEET = 'Scenes';

const RUNS_HEADERS = [
  'Run ID',
  'Status',
  'Started At',
  'Total Time (min)',
  'News Title',
  'Target Duration (sec)',
  'Beat Count',
  'Scene Count',
  'Script Model',
  'Script Temperature',
  'TTS Model',
  'I2V Model',
  'Final Video URL',
  'Video Duration (sec)',
  'Caption Count',
  'Remotion Frames',
  'T2I Model',
  'Error',
  'Log URL',
  'Total Cost ($)',
];

const SCENES_HEADERS = [
  'Run ID',
  'Scene ID',
  'Beat Ref',
  'Presenter',
  'Dialogue',
  'TTS Voice',
  'TTS Instructions',
  'TTS Model',
  'TTS Audio URL',
  'TTS Duration (sec)',
  'TTS Characters',
  'TTS Time (ms)',
  'Video Prompt',
  'I2V Model',
  'I2V Task ID',
  'I2V Video URL',
  'I2V Time (sec)',
  'B-roll Queries',
  'B-roll Image Prompts',
  'B-roll Images',
  'B-roll Sources',
  'B-roll T2I Time (sec)',
  'B-roll Fallback',
  'Scene Duration (sec)',
  'Scene Time (sec)',
  'Final Video URL',
];

async function getAuth() {
  if (!SHEET_ID || !SERVICE_EMAIL || !PRIVATE_KEY) {
    return null;
  }

  const auth = new google.auth.JWT({
    email: SERVICE_EMAIL,
    key: PRIVATE_KEY,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  return auth;
}

async function ensureHeaders(
  sheets: ReturnType<typeof google.sheets>,
  sheetName: string,
  headers: string[],
): Promise<void> {
  // Check if first row exists
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SHEET_ID,
    range: `${sheetName}!A1:A1`,
  });

  if (!res.data.values || res.data.values.length === 0) {
    // Write headers
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID,
      range: `${sheetName}!A1`,
      valueInputOption: 'RAW',
      requestBody: { values: [headers] },
    });
  }
}

async function ensureSheetExists(
  sheets: ReturnType<typeof google.sheets>,
  sheetName: string,
): Promise<void> {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  const exists = meta.data.sheets?.some(
    (s: { properties?: { title?: string | null } }) => s.properties?.title === sheetName,
  );

  if (!exists) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: {
        requests: [
          {
            addSheet: {
              properties: { title: sheetName },
            },
          },
        ],
      },
    });
  }
}

function buildRunRow(log: RunLog, logUrl: string | null): (string | number | null)[] {
  const totalMin = log.totalElapsedMs
    ? (log.totalElapsedMs / 60000).toFixed(1)
    : '';

  return [
    log.runId,
    log.status,
    log.startedAt,
    totalMin,
    log.input.newsTitle,
    log.input.durationSec,
    log.input.beatCount,
    log.scenes.length,
    log.scriptExpansion?.model || '',
    log.scriptExpansion?.temperature ?? '',
    log.scenes[0]?.tts?.model || '',
    log.scenes[0]?.i2v?.model || '',
    log.assembly.finalVideoUrl || '',
    log.assembly.totalDurationSec ?? '',
    log.assembly.captionCount ?? '',
    log.assembly.remotionFrames ?? '',
    log.scenes[0]?.broll?.results[0]?.t2iModel || '',
    log.error || '',
    logUrl || '',
    calculateRunCost(log).toFixed(2),
  ];
}

function buildSceneRows(log: RunLog): (string | number | null)[][] {
  return log.scenes.map((scene) => [
    log.runId,
    scene.sceneId,
    scene.beatRef,
    scene.presenter,
    scene.dialogue,
    scene.ttsVoice,
    scene.ttsInstructions,
    scene.tts?.model || '',
    scene.tts?.audioUrl || '',
    scene.tts?.fullAudioDurationSec ?? '',
    scene.tts?.characters ?? '',
    scene.tts?.elapsedMs ?? '',
    scene.videoPrompt,
    scene.i2v?.model || '',
    scene.i2v?.taskId || '',
    scene.i2v?.videoUrl || '',
    scene.i2v ? (scene.i2v.elapsedMs / 1000).toFixed(1) : '',
    scene.broll?.queries.join(', ') || '',
    scene.broll?.imagePrompts?.join(' | ') || '',
    scene.broll?.totalImages ?? '',
    scene.broll?.results.map((r) => r.source).join(', ') || '',
    scene.broll?.results.reduce((sum, r) => sum + (r.t2iElapsedMs || 0), 0)
      ? ((scene.broll?.results.reduce((sum, r) => sum + (r.t2iElapsedMs || 0), 0) ?? 0) / 1000).toFixed(1)
      : '',
    scene.broll?.fallbackUsed ? 'yes' : 'no',
    scene.composedDurationSec ?? '',
    scene.totalElapsedMs ? (scene.totalElapsedMs / 1000).toFixed(1) : '',
    log.assembly.finalVideoUrl || '',
  ]);
}

export async function logToSheets(log: RunLog, logUrl: string | null): Promise<void> {
  try {
    const auth = await getAuth();
    if (!auth) {
      logger.warn('Google Sheets not configured, skipping');
      return;
    }

    const sheets = google.sheets({ version: 'v4', auth });

    // Ensure both sheets exist
    await ensureSheetExists(sheets, RUNS_SHEET);
    await ensureSheetExists(sheets, SCENES_SHEET);

    // Ensure headers
    await ensureHeaders(sheets, RUNS_SHEET, RUNS_HEADERS);
    await ensureHeaders(sheets, SCENES_SHEET, SCENES_HEADERS);

    // Append run row
    const runRow = buildRunRow(log, logUrl);
    await sheets.spreadsheets.values.append({
      spreadsheetId: SHEET_ID,
      range: `${RUNS_SHEET}!A:A`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [runRow] },
    });

    // Append scene rows
    const sceneRows = buildSceneRows(log);
    if (sceneRows.length > 0) {
      await sheets.spreadsheets.values.append({
        spreadsheetId: SHEET_ID,
        range: `${SCENES_SHEET}!A:A`,
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: sceneRows },
      });
    }

    logger.info(
      { runId: log.runId, runRows: 1, sceneRows: sceneRows.length },
      'Google Sheets updated',
    );
  } catch (err) {
    // Non-blocking — don't crash the pipeline for a logging failure
    logger.warn({ error: (err as Error).message }, 'Failed to log to Google Sheets');
  }
}
