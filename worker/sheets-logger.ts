import { google } from 'googleapis';
import type { RunLog } from './run-logger.js';
import { logger } from './logger.js';

const SHEET_ID = process.env.GOOGLE_SHEET_ID || '';
const SERVICE_EMAIL = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '';
const PRIVATE_KEY = (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n');

// ── API Pricing (USD) ───────────────────────────────────────────────────
const PRICE_I2V_PER_SEC_720P = 0.12;          // OmniHuman 1.5 at 720P
const PRICE_T2I_PER_IMAGE = 0.03;             // wan2.6-image
const PRICE_TTS_PER_10K_CHARS = 0.115;        // qwen3-tts-instruct-flash
const PRICE_VISION_PER_CALL = 0.001;          // Claude Haiku 4.5 vision (approx)
// OpenRouter LLM pricing (per 1M tokens)
const PRICE_SONNET_INPUT_PER_1M = 3.0;        // claude-sonnet-4.5 input
const PRICE_SONNET_OUTPUT_PER_1M = 15.0;      // claude-sonnet-4.5 output
const PRICE_HAIKU_INPUT_PER_1M = 1.0;         // claude-haiku-4.5 input (OpenRouter)
const PRICE_HAIKU_OUTPUT_PER_1M = 5.0;        // claude-haiku-4.5 output (OpenRouter)

function calculateVisionApiCalls(log: RunLog): number {
  let totalCalls = 0;
  for (const scene of log.scenes) {
    // Use tracked vision validation data if available
    if (scene.broll?.visionValidation) {
      totalCalls += scene.broll.visionValidation.captionDetectionCalls;
      totalCalls += scene.broll.visionValidation.cropValidationCalls;
    }
  }
  return totalCalls;
}

function calculateAvgAcquisitionTime(log: RunLog): number | null {
  let totalTimeMs = 0;
  let clipCount = 0;

  for (const scene of log.scenes) {
    if (scene.broll?.clips) {
      for (const clip of scene.broll.clips) {
        if (clip.acquisitionElapsedMs) {
          totalTimeMs += clip.acquisitionElapsedMs;
          clipCount++;
        }
      }
    }
  }

  if (clipCount === 0) return null;
  return totalTimeMs / 1000 / clipCount; // Convert to seconds
}

function calculateT2iFallbackRate(log: RunLog): number | null {
  let totalScenes = 0;
  let fallbackScenes = 0;

  for (const scene of log.scenes) {
    if (scene.broll) {
      totalScenes++;
      if (scene.broll.fallbackUsed) {
        fallbackScenes++;
      }
    }
  }

  if (totalScenes === 0) return null;
  return (fallbackScenes / totalScenes) * 100;
}

interface LlmCostBreakdown {
  scriptCost: number;
  refinerCost: number;
  orchestratorCost: number;
  scoringCost: number;
  highlightFinderCost: number;
  total: number;
}

function calculateLlmCost(log: RunLog): LlmCostBreakdown {
  // Script expansion (Sonnet)
  const scriptIn = log.scriptExpansion?.inputTokens ?? 0;
  const scriptOut = log.scriptExpansion?.outputTokens ?? 0;
  const scriptCost = (scriptIn / 1_000_000) * PRICE_SONNET_INPUT_PER_1M
    + (scriptOut / 1_000_000) * PRICE_SONNET_OUTPUT_PER_1M;

  // Script refiner (Sonnet)
  const refinerIn = log.scriptRefinement?.inputTokens ?? 0;
  const refinerOut = log.scriptRefinement?.outputTokens ?? 0;
  const refinerCost = (refinerIn / 1_000_000) * PRICE_SONNET_INPUT_PER_1M
    + (refinerOut / 1_000_000) * PRICE_SONNET_OUTPUT_PER_1M;

  // Visual orchestrator (Sonnet)
  const orchIn = log.llmUsage?.orchestratorInputTokens ?? 0;
  const orchOut = log.llmUsage?.orchestratorOutputTokens ?? 0;
  const orchestratorCost = (orchIn / 1_000_000) * PRICE_SONNET_INPUT_PER_1M
    + (orchOut / 1_000_000) * PRICE_SONNET_OUTPUT_PER_1M;

  // Clip scoring (Haiku) — summed across all scenes
  let scoringIn = 0;
  let scoringOut = 0;
  for (const scene of log.scenes) {
    if (scene.broll?.scoringTokenUsage) {
      scoringIn += scene.broll.scoringTokenUsage.inputTokens;
      scoringOut += scene.broll.scoringTokenUsage.outputTokens;
    }
  }
  const scoringCost = (scoringIn / 1_000_000) * PRICE_HAIKU_INPUT_PER_1M
    + (scoringOut / 1_000_000) * PRICE_HAIKU_OUTPUT_PER_1M;

  // Highlight finder timestamp picker (Haiku)
  const hlIn = log.highlightFinder?.timestampPickerTokens?.inputTokens ?? 0;
  const hlOut = log.highlightFinder?.timestampPickerTokens?.outputTokens ?? 0;
  const highlightFinderCost = (hlIn / 1_000_000) * PRICE_HAIKU_INPUT_PER_1M
    + (hlOut / 1_000_000) * PRICE_HAIKU_OUTPUT_PER_1M;

  return {
    scriptCost,
    refinerCost,
    orchestratorCost,
    scoringCost,
    highlightFinderCost,
    total: scriptCost + refinerCost + orchestratorCost + scoringCost + highlightFinderCost,
  };
}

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

    // TTS cost — billed per 10K characters
    if (scene.tts?.characters) {
      total += (scene.tts.characters / 10_000) * PRICE_TTS_PER_10K_CHARS;
    }
  }

  // Vision API cost — billed per call
  const visionCalls = calculateVisionApiCalls(log);
  total += visionCalls * PRICE_VISION_PER_CALL;

  // OpenRouter LLM costs
  total += calculateLlmCost(log).total;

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
  'Vision API Calls',
  'Vision API Cost ($)',
  'Avg Acquisition Time (sec)',
  'T2I Fallback Rate (%)',
  'Script LLM Cost ($)',
  'Orchestrator LLM Cost ($)',
  'Scoring LLM Cost ($)',
  'Highlight Finder Cost ($)',
  'Highlight Video ID',
  'Highlight Snippets',
  'Refiner Enabled',
  'Refiner Refined',
  'Refiner Words Before',
  'Refiner Words After',
  'Refiner Drift (%)',
  'Refiner Time (ms)',
  'Refiner LLM Cost ($)',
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
  'Vision Caption Checks',
  'Vision Crop Checks',
  'Rejected by Captions',
  'Rejected by Crop',
  'Clip Orientations',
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
  // Always overwrite the full header row — ensures new columns get headers
  // even when older columns already existed from a previous deployment.
  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID,
    range: `${sheetName}!A1`,
    valueInputOption: 'RAW',
    requestBody: { values: [headers] },
  });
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

  // Calculate cost metrics
  const visionApiCalls = calculateVisionApiCalls(log);
  const visionApiCost = (visionApiCalls * PRICE_VISION_PER_CALL).toFixed(3);
  const avgAcquisitionTime = calculateAvgAcquisitionTime(log);
  const t2iFallbackRate = calculateT2iFallbackRate(log);
  const llmCost = calculateLlmCost(log);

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
    visionApiCalls,
    visionApiCost,
    avgAcquisitionTime !== null ? avgAcquisitionTime.toFixed(1) : '',
    t2iFallbackRate !== null ? t2iFallbackRate.toFixed(1) : '',
    llmCost.scriptCost.toFixed(4),
    llmCost.orchestratorCost.toFixed(4),
    llmCost.scoringCost.toFixed(4),
    llmCost.highlightFinderCost.toFixed(4),
    log.highlightFinder?.videoId || '',
    log.highlightFinder?.snippetCount ?? '',
    log.scriptRefinement ? 'yes' : 'no',
    log.scriptRefinement?.refined ? 'yes' : 'no',
    log.scriptRefinement?.totalWordsBefore ?? '',
    log.scriptRefinement?.totalWordsAfter ?? '',
    log.scriptRefinement?.wordBudgetDrift != null ? log.scriptRefinement.wordBudgetDrift.toFixed(1) : '',
    log.scriptRefinement?.elapsedMs ?? '',
    llmCost.refinerCost.toFixed(4),
  ];
}

function buildSceneRows(log: RunLog): (string | number | null)[][] {
  return log.scenes.map((scene) => {
    // Extract vision validation stats
    const visionValidation = scene.broll?.visionValidation;
    const captionChecks = visionValidation?.captionDetectionCalls ?? '';
    const cropChecks = visionValidation?.cropValidationCalls ?? '';
    const rejectedByCaptions = visionValidation?.rejectedByCaptions ?? '';
    const rejectedByCrop = visionValidation?.rejectedByCrop ?? '';

    // Extract clip orientations
    const orientations = scene.broll?.clips
      ?.map(c => c.orientation)
      .filter((o): o is 'vertical' | 'horizontal' => o === 'vertical' || o === 'horizontal')
      .join(', ') || '';

    return [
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
      captionChecks,
      cropChecks,
      rejectedByCaptions,
      rejectedByCrop,
      orientations,
    ];
  });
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
