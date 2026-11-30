#!/usr/bin/env node
// ENG-1829: label ads with hook, format, length and pace, offer, and trend or style.
//
//   node scripts/ad-research/detect.mjs --date 2026-11-03            # every row, all brands
//   node scripts/ad-research/detect.mjs --date 2026-11-03 --only coffee --limit 10
//   node scripts/ad-research/detect.mjs --dry-run --date 2026-11-03  # rows and estimate, no calls
//   node scripts/ad-research/detect.mjs --url https://…/ad.mp4 --text "caption"   # one ad
//   node scripts/ad-research/detect.mjs --file ./ad.mp4 --text "caption"          # one ad
//
// Reads scripts/test-output/ad-research/<date>/<brand>.json (from pull.mjs) and writes
// <brand>.labels.json next to it. Rows already labelled there are skipped, so a rerun never
// pays twice. Needs OPENROUTER_API_KEY and ffmpeg/ffprobe on PATH (or ffmpeg-static).
//
// Same model and transport as the agent's watch_video (src/lib/agent/watch-video.ts):
// Gemini 4 Argon through OpenRouter, the video base64-inlined and pinned to Vertex. Copied
// here rather than imported because that path meters credits and writes ai_call_usage rows,
// and a research script must not touch the database. Pace is measured locally with ffmpeg
// scene detection, which is free. Output holds other brands' ads: internal, never committed.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  SYSTEM_PROMPT,
  costOf,
  coverUrlOf,
  cutsPer10s,
  extractJson,
  mediaTypeOf,
  normaliseLabels,
  parseSceneTimes,
  subtitleUrlOf,
  userPrompt,
  videoUrlOf,
  vttSnippet,
} from "./detect-labels.mjs";
import { changedArea, parseSceneScores } from "./breakdown-recipe.mjs";

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");

const MODEL = "google/gemini-4-argon";
// OpenRouter list price, 3 Nov 2026, USD per token. Used only when a reply has no usage.cost.
const PRICE = { prompt: 0.000002, completion: 0.00001 };
// The hook is in the first seconds and format/offer show early; 60 s bounds the token bill.
const MAX_ANALYSED_SECONDS = 60;
// Gemini ingests ~90 tokens per second of video (watch-video.ts notes) + ~1k prompt + ~400 out.
const EST_USD_PER_VIDEO_SECOND = 90 * PRICE.prompt;
const EST_USD_FIXED = 1000 * PRICE.prompt + 400 * PRICE.completion;
const SCENE_THRESHOLD = 0.3;

const args = process.argv.slice(2);
const opt = (name) =>
  args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : null;
const dryRun = args.includes("--dry-run");
const maxUsd = Number(opt("max-usd") ?? 3);
const limit = opt("limit") ? Number(opt("limit")) : Infinity;
let spentUsd = 0;

async function ffmpegBin() {
  if (existsSync("/usr/bin/ffmpeg")) return "ffmpeg";
  const mod = await import("ffmpeg-static").catch(() => null);
  return mod?.default ?? "ffmpeg";
}
const FFMPEG = await ffmpegBin();
const FFPROBE = FFMPEG === "ffmpeg" ? "ffprobe" : FFMPEG.replace(/ffmpeg$/, "ffprobe");

export async function probeSeconds(input) {
  try {
    const { stdout } = await run(
      FFPROBE,
      ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", input],
      { timeout: 60_000 },
    );
    const s = Number(stdout.trim());
    return Number.isFinite(s) && s > 0 ? Math.round(s * 10) / 10 : null;
  } catch {
    return null;
  }
}

// One pass over the source: shrink to 480p / 2 fps / mono (as prepare-video.ts does) for
// the model, capped at MAX_ANALYSED_SECONDS. A second, video-only pass finds the cuts.
export async function prepare(input, dir, maxSeconds = MAX_ANALYSED_SECONDS) {
  const out = path.join(dir, "ad.mp4");
  await run(
    FFMPEG,
    [
      "-hide_banner", "-nostdin", "-y", "-i", input,
      "-t", String(maxSeconds),
      "-vf", "fps=2,scale='min(iw,854)':'min(ih,854)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-ac", "1", "-b:a", "48k", "-movflags", "+faststart", out,
    ],
    { timeout: 180_000, maxBuffer: 16 * 1024 * 1024 },
  );
  return out;
}

/**
 * ENG-2480: the first `maxSeconds` of a video's audio as 16 kHz mono WAV (what Whisper wants), or null
 * when the file has no audio stream or ffmpeg can't read it. Free, local ffmpeg.
 */
export async function extractAudio(input, dir, maxSeconds) {
  const out = path.join(dir, "audio.wav");
  try {
    await run(
      FFMPEG,
      ["-hide_banner", "-nostdin", "-y", "-i", input, "-t", String(maxSeconds), "-vn", "-ac", "1", "-ar", "16000", "-f", "wav", out],
      { timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
    );
    return existsSync(out) ? out : null;
  } catch {
    return null;
  }
}

/** Every scene-change time (seconds) ffmpeg finds in the first `seconds`, or null when unreadable. */
export async function sceneTimes(input, seconds) {
  try {
    const { stderr } = await run(
      FFMPEG,
      [
        "-hide_banner", "-nostdin", "-i", input, "-t", String(seconds), "-an",
        "-vf", `scale=320:-2,select='gt(scene,${SCENE_THRESHOLD})',showinfo`,
        "-f", "null", "-",
      ],
      { timeout: 180_000, maxBuffer: 32 * 1024 * 1024 },
    );
    return parseSceneTimes(stderr);
  } catch {
    return null;
  }
}

/**
 * Per-frame measures for ENG-1881 cut detection: ffmpeg's scene score for every frame, and the
 * share of the picture that changed from the frame before (a 72x128 grey copy, see
 * breakdown-recipe.mjs changedArea). Null when the file cannot be read.
 */
export async function frameMeasures(input, seconds, dir) {
  const W = 72;
  const H = 128;
  const scoresFile = path.join(dir, "scene-scores.txt");
  try {
    await run(
      FFMPEG,
      [
        "-hide_banner", "-nostdin", "-i", input, "-t", String(seconds), "-an",
        "-vf", `scale=320:-2,select='gte(scene,0)',metadata=print:key=lavfi.scene_score:file=${scoresFile}`,
        "-f", "null", "-",
      ],
      { timeout: 180_000, maxBuffer: 32 * 1024 * 1024 },
    );
    const { stdout } = await run(
      FFMPEG,
      ["-hide_banner", "-nostdin", "-v", "error", "-i", input, "-t", String(seconds), "-an", "-vf", `scale=${W}:${H},format=gray`, "-f", "rawvideo", "-"],
      { timeout: 180_000, maxBuffer: 1024 * 1024 * 1024, encoding: "buffer" },
    );
    const scores = parseSceneScores(await readFile(scoresFile, "utf8"));
    const size = W * H;
    const count = Math.min(scores.length, Math.floor(stdout.length / size));
    const frame = (i) => stdout.subarray(i * size, (i + 1) * size);
    return scores.slice(0, count).map((s, i) => ({ ...s, area: i === 0 ? 0 : changedArea(frame(i - 1), frame(i), W, H) }));
  } catch {
    return null;
  }
}

/** Width and height of the first video stream, or null. */
export async function probeSize(input) {
  try {
    const { stdout } = await run(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", input], { timeout: 60_000 });
    const [width, height] = stdout.trim().split(",").map(Number);
    return width && height ? { width, height } : null;
  } catch {
    return null;
  }
}

/**
 * ENG-2019: one JPEG frame, `width` px wide, at `atSec` of a video (or from a still image when
 * `atSec` is null). Free, local ffmpeg. Returns the output path, or null when ffmpeg can't read it.
 */
export async function cutFrame(input, atSec, out, width = 240) {
  const seek = atSec == null ? [] : ["-ss", String(Math.max(0, atSec))];
  try {
    await run(
      FFMPEG,
      ["-hide_banner", "-nostdin", "-y", ...seek, "-i", input, "-frames:v", "1", "-vf", `scale=${width}:-2`, "-q:v", "4", out],
      { timeout: 60_000 },
    );
    return existsSync(out) ? out : null;
  } catch {
    return null;
  }
}

async function sceneCuts(input, seconds) {
  const times = await sceneTimes(input, seconds);
  return times == null ? null : cutsPer10s(times, seconds);
}

/**
 * One call on watch_video's route. `opts` is the system prompt (ENG-1892 classify) or
 * `{ system, maxTokens }` (ENG-1881 breakdown: its own prompt and a larger answer budget).
 */
export async function callModel(content, opts = {}) {
  const { system = SYSTEM_PROMPT, maxTokens = 2048 } = typeof opts === "string" ? { system: opts } : opts;
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("Set OPENROUTER_API_KEY");
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: "system", content: system },
        { role: "user", content },
      ],
      temperature: 0.2,
      max_tokens: maxTokens,
      reasoning: { effort: "low" },
      response_format: { type: "json_object" },
      usage: { include: true },
      // Base64 video is pinned to Vertex: AI Studio caps the request body at 20 MB.
      ...(content.some((p) => p.type === "video_url") && {
        provider: { only: ["google-vertex"], allow_fallbacks: false },
      }),
    }),
    signal: AbortSignal.timeout(240_000),
  });
  const body = await res.json().catch(() => ({}));
  const cost = costOf(body.usage, PRICE);
  spentUsd += cost;
  if (!res.ok || body.error) {
    throw new Error(`OpenRouter ${res.status}: ${String(body.error?.message ?? "").slice(0, 200)}`);
  }
  return { text: body.choices?.[0]?.message?.content ?? "", cost, requestId: body.id ?? null };
}

/**
 * Label one ad. `ad`: { videoUrl?, file?, imageUrl?, row, maxSeconds? } where row is the pulled
 * row. `maxSeconds` raises the 60 s cap: the ENG-1875 library watches each video whole.
 */
export const MODEL_ID = MODEL;
export const spentSoFar = () => spentUsd;

export async function detectOne({ videoUrl, file, imageUrl, row = {}, maxSeconds = MAX_ANALYSED_SECONDS }) {
  const input = file ?? videoUrl;
  const dir = await mkdtemp(path.join(tmpdir(), "a47-detect-"));
  try {
    if (input) {
      const lengthSeconds = (await probeSeconds(input)) ?? row.lengthSeconds ?? null;
      const prepared = await prepare(input, dir, maxSeconds);
      const analysed = Math.min(lengthSeconds ?? maxSeconds, maxSeconds);
      const cuts = await sceneCuts(prepared, analysed);
      const measured = {
        lengthSeconds: lengthSeconds != null ? Math.round(lengthSeconds) : null,
        cutsPer10s: cuts,
      };
      const b64 = (await readFile(prepared)).toString("base64");
      const { text, cost, requestId } = await callModel([
        { type: "video_url", video_url: { url: `data:video/mp4;base64,${b64}` } },
        { type: "text", text: userPrompt(row, measured) },
      ]);
      return {
        ...normaliseLabels(extractJson(text), measured, "video", row.mediaType ? mediaTypeOf(row) : "VIDEO"),
        analysedSeconds: Math.round(analysed),
        costUsd: round(cost),
        requestId,
      };
    }
    const subtitles = subtitleUrlOf(row);
    const transcript = subtitles
      ? await fetch(subtitles, { signal: AbortSignal.timeout(20_000) })
          .then((r) => (r.ok ? r.text() : null))
          .then((t) => vttSnippet(t))
          .catch(() => null)
      : null;
    const content = [
      { type: "text", text: userPrompt(row, {}, { transcript, stillOnly: Boolean(imageUrl) }) },
    ];
    if (imageUrl) content.unshift({ type: "image_url", image_url: { url: imageUrl } });
    const { text, cost, requestId } = await callModel(content);
    return {
      ...normaliseLabels(
        extractJson(text),
        { lengthSeconds: row.lengthSeconds ?? null },
        imageUrl ? "image" : "text",
        mediaTypeOf(row),
      ),
      costUsd: round(cost),
      requestId,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const round = (n) => Math.round(n * 100000) / 100000;
const rowKey = (r) => r.link ?? r.videoUrl ?? `${r.source}:${r.advertiser}:${(r.text ?? "").slice(0, 60)}`;

async function labelFile(file) {
  const rows = JSON.parse(await readFile(file, "utf8"));
  const outFile = file.replace(/\.json$/, ".labels.json");
  const saved = await readFile(outFile, "utf8").then(JSON.parse).catch(() => []);
  const done = new Set(saved.filter((l) => !l.error).map((l) => l.key));
  const labels = saved.filter((l) => !l.error);
  const todo = rows.filter((r) => !done.has(rowKey(r))).slice(0, Math.max(0, limit - labels.length));

  const seconds = todo.reduce(
    (n, r) => n + (videoUrlOf(r) ? Math.min(r.lengthSeconds ?? 30, MAX_ANALYSED_SECONDS) : 0),
    0,
  );
  const estimate = todo.length * EST_USD_FIXED + seconds * EST_USD_PER_VIDEO_SECOND;
  console.log(
    `${path.basename(file)}: ${rows.length} rows, ${labels.length} already labelled, ${todo.length} to do` +
      ` (${todo.filter(videoUrlOf).length} with video), about $${estimate.toFixed(2)}`,
  );
  if (dryRun) return { estimate, rows: rows.length };

  for (const row of todo) {
    if (spentUsd >= maxUsd) {
      console.log(`  Stopped: spent $${spentUsd.toFixed(3)} of the $${maxUsd} limit (--max-usd).`);
      break;
    }
    const base = {
      key: rowKey(row),
      brand: row.brand,
      source: row.source,
      advertiser: row.advertiser ?? null,
      link: row.link ?? null,
      model: MODEL,
      labelledAt: new Date().toISOString(),
    };
    try {
      const videoUrl = videoUrlOf(row);
      const label = await detectOne({
        videoUrl,
        imageUrl: videoUrl ? null : coverUrlOf(row),
        row,
      }).catch(async (e) => {
        // A signed video link that has expired or refuses us: fall back to the still/caption.
        if (!videoUrl) throw e;
        console.log(`  ! video failed for ${base.link}: ${e.message.slice(0, 120)}; using cover/caption`);
        return detectOne({ imageUrl: coverUrlOf(row), row });
      });
      labels.push({ ...base, ...label });
      console.log(
        `  ${label.format.padEnd(12)} ${label.hook.type.padEnd(13)} ${label.offer.padEnd(18)} ${label.analysedFrom.padEnd(5)} $${label.costUsd.toFixed(4)}  ${base.link}`,
      );
    } catch (e) {
      labels.push({ ...base, error: e.message.slice(0, 300) });
      console.log(`  ! ${base.link}: ${e.message.slice(0, 160)}`);
    }
    await writeFile(outFile, JSON.stringify(labels, null, 2));
  }
  return { rows: rows.length };
}

if (opt("url") || opt("file")) {
  const label = await detectOne({
    videoUrl: opt("url"),
    file: opt("file"),
    row: { text: opt("text"), source: "manual" },
  });
  console.log(JSON.stringify(label, null, 2));
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const day = opt("date") ?? new Date().toISOString().slice(0, 10);
  const dir = path.join(ROOT, "scripts/test-output/ad-research", day);
  const only = opt("only");
  const { brands } = JSON.parse(await readFile(path.join(HERE, "brands.json"), "utf8"));
  const files = brands
    .map((b) => b.slug)
    .filter((b) => !only || b === only)
    .map((b) => path.join(dir, `${b}.json`))
    .filter(existsSync);
  if (files.length === 0) throw new Error(`No pulled files in ${path.relative(ROOT, dir)}`);
  let estimate = 0;
  for (const f of files) estimate += (await labelFile(f)).estimate ?? 0;
  if (dryRun) console.log(`Estimated total: about $${estimate.toFixed(2)}`);
  else console.log(`Spent $${spentUsd.toFixed(3)} on ${MODEL}. Labels saved next to each <brand>.json.`);
}
