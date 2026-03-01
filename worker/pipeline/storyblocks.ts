/**
 * Storyblocks API Integration Module
 *
 * Provides vertical (9:16) and horizontal (16:9) video clip search
 * and download from Storyblocks stock footage library.
 *
 * API Docs: https://www.storyblocks.com/business/api/docs
 */

import { createHmac } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { logger } from '../logger.js';

// ── Constants ───────────────────────────────────────────────────────

const API_BASE_URL = 'https://api.graphicstock.com';
const API_VERSION = 'v2';
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 30_000;

// Environment variables
const STORYBLOCKS_API_KEY = process.env.STORYBLOCKS_API_KEY || '';
const STORYBLOCKS_PROJECT_ID = process.env.STORYBLOCKS_PROJECT_ID || '';
const STORYBLOCKS_USER_ID = process.env.STORYBLOCKS_USER_ID || '';

// Availability flag
export const STORYBLOCKS_AVAILABLE = Boolean(
  STORYBLOCKS_API_KEY && STORYBLOCKS_PROJECT_ID && STORYBLOCKS_USER_ID
);

// ── Zod Schemas ─────────────────────────────────────────────────────

const StoryblocksVideoFileSchema = z.object({
  download_url: z.string().url(),
  format: z.string(),
  resolution: z.string(),
  file_size_mb: z.number().optional(),
});

const StoryblocksVideoSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  duration: z.number(), // Duration in seconds
  aspect_ratio: z.string(), // "16:9" or "9:16"
  preview_url: z.string().url().optional(),
  thumb_url: z.string().url().optional(),
  file_formats: z.array(StoryblocksVideoFileSchema),
});

const StoryblocksSearchResponseSchema = z.object({
  info: z.object({
    count: z.number(),
    page: z.number(),
    num_pages: z.number(),
  }),
  results: z.array(StoryblocksVideoSchema).default([]),
});

// ── TypeScript Interfaces ───────────────────────────────────────────

export interface StoryblocksSearchOptions {
  query: string;
  aspectRatio: '16:9' | '9:16';
  minDurationSec: number;
  maxDurationSec: number;
  resultsPerPage?: number;
  page?: number;
}

export interface StoryblocksVideo {
  id: string;
  title: string;
  duration: number;
  aspectRatio: string;
  downloadUrl: string;
}

export interface StoryblocksDownloadOptions {
  videoId: string;
  downloadUrl: string;
  destPath: string;
  timeoutMs?: number;
}

type SearchResult =
  | { ok: true; videos: StoryblocksVideo[] }
  | { ok: false; error: string };

type DownloadResult =
  | { ok: true; localPath: string }
  | { ok: false; error: string };

// ── HMAC Signature Generation ───────────────────────────────────────

/**
 * Generate HMAC-SHA256 signature for Storyblocks API authentication
 * Required for all API requests per Storyblocks security policy
 */
function generateHmacSignature(params: Record<string, string | number>): string {
  // Sort parameters alphabetically by key
  const sortedKeys = Object.keys(params).sort();

  // Build query string: key1=value1&key2=value2
  const queryString = sortedKeys
    .map((key) => `${key}=${params[key]}`)
    .join('&');

  // Generate HMAC signature using API secret
  const hmac = createHmac('sha256', STORYBLOCKS_API_KEY);
  hmac.update(queryString);

  return hmac.digest('hex');
}

/**
 * Build authenticated API URL with HMAC signature
 */
function buildAuthenticatedUrl(
  endpoint: string,
  params: Record<string, string | number>
): string {
  // Add required authentication params
  const authParams = {
    ...params,
    project_id: STORYBLOCKS_PROJECT_ID,
    user_id: STORYBLOCKS_USER_ID,
  };

  // Generate HMAC signature
  const hmacCode = generateHmacSignature(authParams);

  // Build full URL with params and signature
  const queryString = Object.keys(authParams)
    .map((key) => `${key}=${encodeURIComponent(authParams[key as keyof typeof authParams])}`)
    .join('&');

  return `${API_BASE_URL}/${API_VERSION}${endpoint}?${queryString}&HMAC=${hmacCode}`;
}

// ── Search Functions ────────────────────────────────────────────────

/**
 * Search Storyblocks for vertical (9:16 portrait) video clips
 */
export async function searchStoryblocksVertical(
  query: string,
  minDurationSec: number,
  maxDurationSec: number
): Promise<SearchResult> {
  return searchStoryblocks({
    query,
    aspectRatio: '9:16',
    minDurationSec,
    maxDurationSec,
  });
}

/**
 * Search Storyblocks for horizontal (16:9 landscape) video clips
 */
export async function searchStoryblocksHorizontal(
  query: string,
  minDurationSec: number,
  maxDurationSec: number
): Promise<SearchResult> {
  return searchStoryblocks({
    query,
    aspectRatio: '16:9',
    minDurationSec,
    maxDurationSec,
  });
}

/**
 * Core search function with retry logic and error handling
 */
async function searchStoryblocks(
  options: StoryblocksSearchOptions
): Promise<SearchResult> {
  if (!STORYBLOCKS_AVAILABLE) {
    return {
      ok: false,
      error: 'Storyblocks API credentials not configured',
    };
  }

  const {
    query,
    aspectRatio,
    minDurationSec,
    maxDurationSec,
    resultsPerPage = 10,
    page = 1,
  } = options;

  const searchParams = {
    keywords: query,
    aspect_ratio: aspectRatio,
    min_duration: minDurationSec,
    max_duration: maxDurationSec,
    results_per_page: resultsPerPage,
    page,
  };

  const url = buildAuthenticatedUrl('/video/search', searchParams);

  let lastError = '';

  // Retry loop with exponential backoff
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      logger.debug(
        {
          query,
          aspectRatio,
          minDuration: minDurationSec,
          maxDuration: maxDurationSec,
          attempt,
        },
        'Searching Storyblocks'
      );

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'Accept': 'application/json',
        },
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        lastError = `HTTP ${response.status}: ${response.statusText}`;
        logger.warn(
          { status: response.status, attempt },
          'Storyblocks search failed'
        );

        // Don't retry on client errors (4xx)
        if (response.status >= 400 && response.status < 500) {
          break;
        }

        // Retry on server errors (5xx)
        if (attempt < MAX_RETRIES) {
          await new Promise((resolve) =>
            setTimeout(resolve, RETRY_DELAY_MS * attempt)
          );
          continue;
        }

        break;
      }

      const data = await response.json();
      const parsed = StoryblocksSearchResponseSchema.safeParse(data);

      if (!parsed.success) {
        lastError = `Invalid API response: ${parsed.error.message}`;
        logger.error({ error: parsed.error }, 'Storyblocks response validation failed');
        break;
      }

      // Transform API response to our interface
      const videos: StoryblocksVideo[] = parsed.data.results.map((video) => {
        // Find best quality download URL (prefer HD, then SD)
        const downloadFile =
          video.file_formats.find((f) => f.format.includes('HD')) ||
          video.file_formats[0];

        return {
          id: video.id,
          title: video.title,
          duration: video.duration,
          aspectRatio: video.aspect_ratio,
          downloadUrl: downloadFile.download_url,
        };
      });

      logger.info(
        { query, aspectRatio, count: videos.length },
        'Storyblocks search successful'
      );

      return { ok: true, videos };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);

      logger.warn(
        { error: lastError, attempt },
        'Storyblocks search error (retrying)'
      );

      if (attempt < MAX_RETRIES) {
        await new Promise((resolve) =>
          setTimeout(resolve, RETRY_DELAY_MS * attempt)
        );
      }
    }
  }

  logger.error(
    { query, aspectRatio, error: lastError },
    'Storyblocks search failed after retries'
  );

  return { ok: false, error: lastError };
}

// ── Download Function ───────────────────────────────────────────────

/**
 * Download Storyblocks video clip to local file with retry logic
 */
export async function downloadStoryblocks(
  options: StoryblocksDownloadOptions
): Promise<DownloadResult> {
  const {
    videoId,
    downloadUrl,
    destPath,
    timeoutMs = REQUEST_TIMEOUT_MS,
  } = options;

  let lastError = '';

  // Retry loop
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      logger.debug(
        { videoId, destPath, attempt },
        'Downloading Storyblocks video'
      );

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      const response = await fetch(downloadUrl, {
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        lastError = `HTTP ${response.status}: ${response.statusText}`;
        logger.warn(
          { videoId, status: response.status, attempt },
          'Storyblocks download failed'
        );

        // Don't retry on client errors
        if (response.status >= 400 && response.status < 500) {
          break;
        }

        // Retry on server errors
        if (attempt < MAX_RETRIES) {
          await new Promise((resolve) =>
            setTimeout(resolve, RETRY_DELAY_MS * attempt)
          );
          continue;
        }

        break;
      }

      if (!response.body) {
        lastError = 'No response body';
        break;
      }

      // Stream to disk
      await pipeline(
        Readable.fromWeb(response.body as any),
        createWriteStream(destPath)
      );

      logger.info({ videoId, destPath }, 'Storyblocks download successful');

      return { ok: true, localPath: destPath };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);

      logger.warn(
        { videoId, error: lastError, attempt },
        'Storyblocks download error (retrying)'
      );

      if (attempt < MAX_RETRIES) {
        await new Promise((resolve) =>
          setTimeout(resolve, RETRY_DELAY_MS * attempt)
        );
      }
    }
  }

  logger.error(
    { videoId, error: lastError },
    'Storyblocks download failed after retries'
  );

  return { ok: false, error: lastError };
}
