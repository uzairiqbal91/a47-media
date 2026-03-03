import express from 'express';
import { execFile } from 'node:child_process';
import { createReadStream, statSync, unlinkSync, existsSync, readFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';

// --- Config ---
const PORT = parseInt(process.env.PORT || '3200');
const SECRET = process.env.YT_PROXY_SECRET || '';
const MAX_CONCURRENT = 3;
const YTDLP_TIMEOUT_MS = 60_000; // 60s per download
const MAX_DURATION_SEC = 30;      // Max clip duration
const MIN_FILE_BYTES = 10_000;    // 10KB minimum (reject empty/corrupt)
const MAX_FILE_BYTES = 100_000_000; // 100MB maximum

// --- State ---
let activeDownloads = 0;

// --- Custom Error ---
class ProxyError extends Error {
  constructor(message, code, retryable) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

// --- Validation ---
const DownloadRequestSchema = z.object({
  videoId: z.string().regex(/^[a-zA-Z0-9_-]{11}$/, 'Invalid YouTube video ID'),
  durationSec: z.number().min(1).max(MAX_DURATION_SEC),
  startSec: z.number().min(0).default(0),
});

const SearchDownloadRequestSchema = z.object({
  query: z.string().min(1).max(200).regex(
    /^[\p{L}\p{N}\s\-.,!?'"]+$/u,
    'Query contains invalid characters',
  ),
  durationSec: z.number().min(1).max(MAX_DURATION_SEC),
  startSec: z.number().min(0).default(0),
});

const SearchRequestSchema = z.object({
  query: z.string().min(1).max(200).regex(
    /^[\p{L}\p{N}\s\-.,!?'"]+$/u,
    'Query contains invalid characters',
  ),
  maxResults: z.number().min(1).max(5).default(3),
});

const CaptionsRequestSchema = z.object({
  videoId: z.string().regex(/^[a-zA-Z0-9_-]{11}$/, 'Invalid YouTube video ID'),
  lang: z.string().min(2).max(5).default('en'),
});

// --- Startup checks ---
if (!SECRET) {
  console.error('FATAL: YT_PROXY_SECRET not set');
  process.exit(1);
}

const ytdlpCheck = spawnSync('yt-dlp', ['--version'], { encoding: 'utf-8' });
if (ytdlpCheck.status !== 0) {
  console.error('FATAL: yt-dlp not found');
  process.exit(1);
}
console.log('yt-dlp version:', ytdlpCheck.stdout.trim());

// --- Helpers ---
function cleanup(filePath) {
  try { unlinkSync(filePath); } catch { /* already cleaned */ }
}

function getDiskFreeMB() {
  try {
    const result = spawnSync('df', ['-BM', '--output=avail', '/'], { encoding: 'utf-8' });
    return parseInt(result.stdout.split('\n')[1].trim().replace('M', ''));
  } catch {
    return 9999; // Assume OK if check fails
  }
}

// Shared pre-flight checks for download endpoints
function preflightCheck(req, res) {
  if (activeDownloads >= MAX_CONCURRENT) {
    res.status(429).json({
      error: 'Too many concurrent downloads',
      retryable: true,
    });
    return false;
  }
  if (getDiskFreeMB() < 500) {
    res.status(507).json({
      error: 'Insufficient disk space',
      retryable: true,
    });
    return false;
  }
  return true;
}

// Run yt-dlp and return the output file path
function runYtDlp(args, outPath, requestId) {
  return new Promise((resolve, reject) => {
    execFile('yt-dlp', args, {
      timeout: YTDLP_TIMEOUT_MS,
      maxBuffer: 5 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) {
        const stderrStr = stderr || '';
        if (/sign in to confirm|bot detection|captcha/i.test(stderrStr)) {
          reject(new ProxyError('Bot detection triggered', 'BOT_BLOCKED', false));
        } else if (/video unavailable|private video|removed/i.test(stderrStr)) {
          reject(new ProxyError('Video unavailable', 'VIDEO_UNAVAILABLE', false));
        } else if (/age-restricted|login required/i.test(stderrStr)) {
          reject(new ProxyError('Age-restricted content', 'AGE_RESTRICTED', false));
        } else if (/no video results|no search results|Unable to extract/i.test(stderrStr)) {
          reject(new ProxyError('No search results', 'NO_RESULTS', false));
        } else if (error.killed) {
          reject(new ProxyError('Download timed out', 'TIMEOUT', true));
        } else {
          reject(new ProxyError(
            `yt-dlp error: ${stderrStr.slice(0, 200)}`,
            'YTDLP_ERROR',
            true,
          ));
        }
      } else {
        resolve(stdout || '');
      }
    });
  });
}

// Validate downloaded file
function validateFile(outPath) {
  if (!existsSync(outPath)) {
    throw new ProxyError('No output file produced', 'NO_OUTPUT', true);
  }
  const fileStat = statSync(outPath);
  if (fileStat.size < MIN_FILE_BYTES) {
    throw new ProxyError(`File too small: ${fileStat.size} bytes`, 'FILE_TOO_SMALL', false);
  }
  if (fileStat.size > MAX_FILE_BYTES) {
    throw new ProxyError(`File too large: ${fileStat.size} bytes`, 'FILE_TOO_LARGE', false);
  }
  return fileStat;
}

// --- App ---
const app = express();
app.use(express.json({ limit: '1kb' }));

// Auth middleware
function auth(req, res, next) {
  if (req.headers.authorization !== `Bearer ${SECRET}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

// Health check (no auth - for monitoring)
app.get('/health', (_req, res) => {
  const ytdlpVer = spawnSync('yt-dlp', ['--version'], { encoding: 'utf-8' });
  res.json({
    status: 'ok',
    activeDownloads,
    maxConcurrent: MAX_CONCURRENT,
    diskFreeMB: getDiskFreeMB(),
    ytdlpVersion: ytdlpVer.stdout?.trim() || 'unknown',
    cookiesAvailable: existsSync('/opt/yt-proxy/cookies.txt'),
  });
});

// DEPRECATED: Prefer /search-download. Kept for manual debugging and backward compatibility.
// ── Download by video ID (existing endpoint) ────────────────────────

app.post('/download', auth, async (req, res) => {
  const parsed = DownloadRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid request',
      details: parsed.error.issues,
      retryable: false,
    });
  }

  if (!preflightCheck(req, res)) return;

  const { videoId, durationSec, startSec } = parsed.data;
  const endSec = startSec + durationSec;
  const requestId = req.headers['x-request-id'] || randomUUID();
  const outPath = `/tmp/yt-dlp-${videoId}-${Date.now()}.mp4`;

  activeDownloads++;
  console.log(
    `[${requestId}] Starting download: ${videoId} `
    + `(${startSec}-${endSec}s) [${activeDownloads}/${MAX_CONCURRENT}]`
  );

  try {
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    const args = [
      url,
      '-f', 'bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]',
      '--download-sections', `*${startSec}-${endSec}`,
      '-o', outPath,
      '--no-playlist',
      '--no-warnings',
      '--js-runtimes', 'node',
      '--socket-timeout', '15',
    ];

    const cookiesPath = '/opt/yt-proxy/cookies.txt';
    if (existsSync(cookiesPath)) {
      args.push('--cookies', cookiesPath);
    }

    await runYtDlp(args, outPath, requestId);
    const fileStat = validateFile(outPath);

    console.log(`[${requestId}] Download complete: ${videoId} (${fileStat.size} bytes)`);

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', fileStat.size);
    res.setHeader('X-Video-Id', videoId);

    const stream = createReadStream(outPath);
    stream.pipe(res);
    stream.on('end', () => cleanup(outPath));
    stream.on('error', () => cleanup(outPath));

  } catch (err) {
    cleanup(outPath);
    if (err instanceof ProxyError) {
      console.error(`[${requestId}] ${err.code}: ${err.message}`);
      return res.status(err.retryable ? 502 : 422).json({
        error: err.message,
        code: err.code,
        retryable: err.retryable,
      });
    }
    console.error(`[${requestId}] Unexpected error:`, err);
    return res.status(500).json({
      error: 'Internal server error',
      code: 'INTERNAL',
      retryable: true,
    });
  } finally {
    activeDownloads--;
  }
});

// ── Search + Download (new endpoint) ────────────────────────────────
// Searches YouTube using yt-dlp ytsearch and downloads top result in one call

app.post('/search-download', auth, async (req, res) => {
  const parsed = SearchDownloadRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid request',
      details: parsed.error.issues,
      retryable: false,
    });
  }

  if (!preflightCheck(req, res)) return;

  const { query, durationSec, startSec } = parsed.data;
  const endSec = startSec + durationSec;
  const requestId = req.headers['x-request-id'] || randomUUID();
  const uid = randomUUID().slice(0, 8);
  const outPath = `/tmp/yt-dlp-search-${uid}-${Date.now()}.mp4`;
  const searchUrl = `ytsearch1:${query}`;

  activeDownloads++;
  console.log(
    `[${requestId}] Starting search-download: "${query}" `
    + `(${startSec}-${endSec}s) [${activeDownloads}/${MAX_CONCURRENT}]`
  );

  try {
    const args = [
      searchUrl,
      '--print', 'id',
      '--print', 'title',
      '--no-simulate',
      '-f', 'bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]',
      '--download-sections', `*${startSec}-${endSec}`,
      '-o', outPath,
      '--no-playlist',
      '--no-warnings',
      '--js-runtimes', 'node',
      '--socket-timeout', '15',
    ];

    const cookiesPath = '/opt/yt-proxy/cookies.txt';
    if (existsSync(cookiesPath)) {
      args.push('--cookies', cookiesPath);
    }

    const stdout = await runYtDlp(args, outPath, requestId);
    const fileStat = validateFile(outPath);

    // Parse video metadata from --print output (first two lines of stdout)
    const printLines = (stdout || '').trim().split('\n');
    const videoId = printLines[0] || '';
    const videoTitle = printLines[1] || '';

    console.log(
      `[${requestId}] Search-download complete: "${query}" → ${videoId} (${fileStat.size} bytes)`
    );

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', fileStat.size);
    res.setHeader('X-Video-Id', videoId);
    res.setHeader('X-Video-Title', encodeURIComponent(videoTitle));

    const stream = createReadStream(outPath);
    stream.pipe(res);
    stream.on('end', () => cleanup(outPath));
    stream.on('error', () => cleanup(outPath));

  } catch (err) {
    cleanup(outPath);
    if (err instanceof ProxyError) {
      console.error(`[${requestId}] ${err.code}: ${err.message}`);
      return res.status(err.retryable ? 502 : 422).json({
        error: err.message,
        code: err.code,
        retryable: err.retryable,
      });
    }
    console.error(`[${requestId}] Unexpected error:`, err);
    return res.status(500).json({
      error: 'Internal server error',
      code: 'INTERNAL',
      retryable: true,
    });
  } finally {
    activeDownloads--;
  }
});

// ── Search only (metadata, no download) ──────────────────────────────
// Returns video IDs + titles for top N results without downloading any files.

app.post('/search', auth, async (req, res) => {
  const parsed = SearchRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid request',
      details: parsed.error.issues,
      retryable: false,
    });
  }

  const { query, maxResults } = parsed.data;
  const requestId = req.headers['x-request-id'] || randomUUID();
  const searchUrl = `ytsearch${maxResults}:${query}`;

  console.log(`[${requestId}] Search: "${query}" (max ${maxResults})`);

  try {
    const args = [
      searchUrl,
      '--print', 'id',
      '--print', 'title',
      '--skip-download',
      '--no-playlist',
      '--no-warnings',
      '--js-runtimes', 'node',
      '--socket-timeout', '15',
    ];

    const cookiesPath = '/opt/yt-proxy/cookies.txt';
    if (existsSync(cookiesPath)) {
      args.push('--cookies', cookiesPath);
    }

    // yt-dlp may exit non-zero when some results are live streams or unavailable,
    // but still print valid results to stdout. Use raw execFile to capture partial output.
    const { stdout } = await new Promise((resolve, reject) => {
      execFile('yt-dlp', args, {
        timeout: YTDLP_TIMEOUT_MS,
        maxBuffer: 5 * 1024 * 1024,
      }, (error, stdout, stderr) => {
        if (error && (!stdout || !stdout.trim())) {
          // Total failure — no output at all
          const stderrStr = stderr || '';
          if (/sign in to confirm|bot detection|captcha/i.test(stderrStr)) {
            reject(new ProxyError('Bot detection triggered', 'BOT_BLOCKED', false));
          } else if (/no video results|no search results/i.test(stderrStr)) {
            reject(new ProxyError('No search results', 'NO_RESULTS', false));
          } else {
            reject(new ProxyError(`yt-dlp error: ${stderrStr.slice(0, 200)}`, 'YTDLP_ERROR', true));
          }
        } else {
          // Either success or partial success (some results + error on others)
          if (error) {
            console.log(`[${requestId}] Search partial error (continuing with stdout): ${(stderr || '').slice(0, 100)}`);
          }
          resolve({ stdout: stdout || '' });
        }
      });
    });

    const lines = stdout.trim().split('\n').filter(l => l.trim());
    const results = [];
    for (let i = 0; i + 1 < lines.length; i += 2) {
      results.push({ videoId: lines[i].trim(), title: lines[i + 1].trim() });
    }

    console.log(`[${requestId}] Search complete: "${query}" → ${results.length} results`);
    res.json({ results });
  } catch (err) {
    if (err instanceof ProxyError) {
      console.error(`[${requestId}] Search ${err.code}: ${err.message}`);
      return res.status(err.retryable ? 502 : 422).json({
        error: err.message,
        code: err.code,
        retryable: err.retryable,
      });
    }
    console.error(`[${requestId}] Search unexpected error:`, err);
    return res.status(500).json({
      error: 'Internal server error',
      code: 'INTERNAL',
      retryable: true,
    });
  }
});

// ── Captions only (auto-subs, no video download) ─────────────────────
// Fetches YouTube auto-generated captions in json3 format.

app.post('/captions', auth, async (req, res) => {
  const parsed = CaptionsRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid request',
      details: parsed.error.issues,
      retryable: false,
    });
  }

  const { videoId, lang } = parsed.data;
  const requestId = req.headers['x-request-id'] || randomUUID();
  const uid = randomUUID().slice(0, 8);
  const outDir = `/tmp/yt-captions-${uid}`;

  console.log(`[${requestId}] Captions: ${videoId} (lang: ${lang})`);

  try {
    mkdirSync(outDir, { recursive: true });

    const url = `https://www.youtube.com/watch?v=${videoId}`;
    const args = [
      url,
      '--write-auto-subs',
      '--sub-lang', lang,
      '--sub-format', 'json3',
      '--skip-download',
      '-o', `${outDir}/%(id)s`,
      '--no-playlist',
      '--no-warnings',
      '--js-runtimes', 'node',
      '--socket-timeout', '15',
    ];

    const cookiesPath = '/opt/yt-proxy/cookies.txt';
    if (existsSync(cookiesPath)) {
      args.push('--cookies', cookiesPath);
    }

    await runYtDlp(args, '/dev/null', requestId);

    // Find the generated subtitle file (e.g., <videoId>.en.json3)
    const files = readdirSync(outDir).filter(f => f.endsWith('.json3'));
    if (files.length === 0) {
      console.log(`[${requestId}] No captions available for ${videoId}`);
      rmSync(outDir, { recursive: true, force: true });
      return res.status(404).json({ error: 'No captions available', code: 'NO_CAPTIONS' });
    }

    const captionsRaw = readFileSync(`${outDir}/${files[0]}`, 'utf-8');
    rmSync(outDir, { recursive: true, force: true });

    let captions;
    try {
      captions = JSON.parse(captionsRaw);
    } catch {
      return res.status(422).json({ error: 'Failed to parse captions JSON', code: 'PARSE_ERROR' });
    }

    console.log(`[${requestId}] Captions fetched for ${videoId}`);
    res.json({ videoId, captions });
  } catch (err) {
    rmSync(outDir, { recursive: true, force: true });
    if (err instanceof ProxyError) {
      console.error(`[${requestId}] Captions ${err.code}: ${err.message}`);
      return res.status(err.retryable ? 502 : 422).json({
        error: err.message,
        code: err.code,
        retryable: err.retryable,
      });
    }
    console.error(`[${requestId}] Captions unexpected error:`, err);
    return res.status(500).json({
      error: 'Internal server error',
      code: 'INTERNAL',
      retryable: true,
    });
  }
});

// --- Graceful Shutdown ---
function gracefulShutdown(signal) {
  console.log(`${signal} received. Draining ${activeDownloads} active downloads...`);
  server.close(() => {
    console.log('All connections closed. Exiting.');
    process.exit(0);
  });
  // Force exit after 30s
  setTimeout(() => {
    console.error('Forced exit after 30s drain timeout');
    process.exit(1);
  }, 30_000);
}

const server = app.listen(PORT, () => {
  console.log(`YouTube download proxy ready on port ${PORT}`);
  console.log(`Max concurrent downloads: ${MAX_CONCURRENT}`);
  console.log(`Endpoints: /download (by ID), /search-download (by query)`);
  console.log(`Cookies available: ${existsSync('/opt/yt-proxy/cookies.txt')}`);
});

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
