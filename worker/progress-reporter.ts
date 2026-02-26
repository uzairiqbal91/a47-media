import type { ProgressUpdate, CompletionUpdate, ErrorUpdate } from './types.js';
import { logger } from './logger.js';

const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

/**
 * Update content_outputs row directly via Supabase REST API.
 * This bypasses the Next.js callback endpoint (which may not be deployed yet).
 */
async function updateContentOutput(
  contentOutputId: string,
  data: Record<string, unknown>,
): Promise<void> {
  const url = `${SUPABASE_URL}/rest/v1/content_outputs?id=eq.${contentOutputId}`;

  try {
    const response = await fetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_SERVICE_KEY,
        'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
        'Prefer': 'return=minimal',
      },
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      const text = await response.text();
      logger.warn({ status: response.status, text, contentOutputId }, 'Supabase update failed');
    }
  } catch (err) {
    logger.error({ err, contentOutputId }, 'Supabase update error (non-blocking)');
  }
}

async function updateRun(
  runId: string,
  data: Record<string, unknown>,
): Promise<void> {
  const url = `${SUPABASE_URL}/rest/v1/runs?id=eq.${runId}`;

  try {
    const response = await fetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_SERVICE_KEY,
        'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
        'Prefer': 'return=minimal',
      },
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      const text = await response.text();
      logger.warn({ status: response.status, text, runId }, 'Supabase run update failed');
    }
  } catch (err) {
    logger.error({ err, runId }, 'Supabase run update error (non-blocking)');
  }
}

export async function reportProgress(update: ProgressUpdate): Promise<void> {
  logger.info(
    { runId: update.runId, progress: update.progress, stage: update.stage },
    'Progress update',
  );

  await updateContentOutput(update.contentOutputId, {
    video_progress: update.progress,
    video_stage: update.stage || `Processing (${update.progress}%)`,
  });
}

export async function reportCompletion(update: CompletionUpdate): Promise<void> {
  logger.info(
    { runId: update.runId, videoUrl: update.videoUrl.slice(0, 80) },
    'Job complete',
  );

  await updateContentOutput(update.contentOutputId, {
    video_url: update.videoUrl,
    video_status: 'completed',
    video_progress: 100,
    video_stage: 'Complete',
    status: 'completed',
  });

  await updateRun(update.runId, {
    status: 'completed',
  });
}

export async function reportError(update: ErrorUpdate): Promise<void> {
  logger.error(
    { runId: update.runId, error: update.error },
    'Job failed',
  );

  await updateContentOutput(update.contentOutputId, {
    video_status: 'failed',
    video_stage: update.error,
    status: 'failed',
  });

  await updateRun(update.runId, {
    status: 'failed',
  });
}
