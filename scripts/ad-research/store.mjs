#!/usr/bin/env node
// ENG-1875: store the pulled ad library on STAGING and watch every video in full.
//
//   node scripts/ad-research/store.mjs --pull                 # pull.mjs first, then store + analyse
//   node scripts/ad-research/store.mjs --date 2026-11-04      # use that day's pulled files
//   node scripts/ad-research/store.mjs --dry-run              # counts and plan, no calls
//   options: --only coffee (or coffee,bakery)  --max-usd 10  --since <ISO time>  --skip-analysis
//            --deep (ENG-2480: also break down each NEW ad in depth; automatic once DEEP_ON_PULL is on)
//
// Per ad: one `ad_library_items` row (upserted on source + source_ad_id, so a rerun never
// duplicates), its file(s) in the private `ad-library` bucket, and the ENG-1829 detector's labels
// for the WHOLE video (watch_video's model and route). Meta files come from the links the Meta
// actor returned; TikTok posts are downloaded through Apify clockworks/tiktok-scraper, never
// scraped directly. Every Apify run and model call is written to `workspace_cost_ledger` with no
// workspace (internal research, no client). A file that cannot be fetched or watched is named on
// its row (`unreadable_reason`), never guessed around.
//
// Needs APIFY_API_KEY (or APIFY_TOKEN), OPENROUTER_API_KEY and SUPABASE_STAGING_SERVICE_ROLE_KEY.
// Writes to staging. Production only with --production AND SUPABASE_PRODUCTION_SERVICE_ROLE_KEY
// (target.mjs); both addresses are fixed there.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { createClient } from "@supabase/supabase-js";

import { detectOne, MODEL_ID, spentSoFar } from "./detect.mjs";
import { extraSpentSoFar, rowsByIds, runDeepBreakdowns } from "./deep-breakdown.mjs";
import { resolveTarget, targetLine } from "./target.mjs";
import {
  dedupe,
  labelsForRow,
  metaFilesOf,
  storagePathFor,
  tiktokPostsToDownload,
  toLibraryRow,
} from "./library-rows.mjs";

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const BUCKET = "ad-library";
const MAX_FILE_BYTES = 50 * 1024 * 1024;
// Watch the whole video. A safety stop only: ads and trend posts here run well under this.
const FULL_VIDEO_MAX_SECONDS = 600;
const TIKTOK_DOWNLOAD_ACTOR = "clockworks~tiktok-scraper";
const TIKTOK_DOWNLOAD_USD_PER_POST = 0.012; // ~$0.01 a post with the video, plus margin
const APIFY_MIN_RUN_USD = 0.5; // the actor refuses a lower spending cap
// Detector estimate per video second / per call (see detect.mjs), with margin, for the budget check.
const EST_USD_PER_SECOND = 0.0002;
const EST_USD_PER_CALL = 0.006;

const args = process.argv.slice(2);
const opt = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : null);
const dryRun = args.includes("--dry-run");
const startedAt = new Date().toISOString();
const since = opt("since") ?? startedAt;
const maxUsd = Number(opt("max-usd") ?? 10);
const only = opt("only");
const day = opt("date") ?? startedAt.slice(0, 10);

const apifyToken = process.env.APIFY_TOKEN || process.env.APIFY_API_KEY;
const API = "https://api.apify.com/v2";
const apifyHeaders = { Authorization: `Bearer ${apifyToken}`, "Content-Type": "application/json" };

// Checked before any paid step, so a missing or wrong production key never costs a pull.
const target = dryRun ? null : resolveTarget(args, process.env);

if (args.includes("--pull") && !dryRun) {
  console.log("Pulling with pull.mjs…");
  await run(
    process.execPath,
    [path.join(HERE, "pull.mjs"), "--max-usd", String(Math.min(4, maxUsd)), ...(only ? ["--only", only] : [])],
    { cwd: ROOT, maxBuffer: 64 * 1024 * 1024, timeout: 30 * 60_000 },
  ).then(({ stdout }) => console.log(stdout.trim()));
}

const outDir = path.join(ROOT, "scripts/test-output/ad-research", day);
const filesDir = path.join(outDir, "files");
const { brands } = JSON.parse(await readFile(path.join(HERE, "brands.json"), "utf8"));
const pulled = [];
for (const b of brands.filter((x) => !only || only.split(",").includes(x.slug))) {
  const f = path.join(outDir, `${b.slug}.json`);
  if (existsSync(f)) pulled.push(...JSON.parse(await readFile(f, "utf8")));
}
if (pulled.length === 0) throw new Error(`No pulled files in ${path.relative(ROOT, outDir)} (run with --pull)`);

const rows = dedupe(pulled.map(toLibraryRow));
const pulledByKey = new Map(pulled.map((p) => [`${p.source}:${toLibraryRow(p)?.source_ad_id}`, p]));
const keyOf = (r) => `${r.source}:${r.source_ad_id}`;
console.log(`${pulled.length} pulled rows -> ${rows.length} ads after removing repeats`);
if (dryRun) {
  const tiktok = tiktokPostsToDownload(rows).length;
  console.log(`TikTok posts to download through Apify: ${tiktok} (about $${Math.max(APIFY_MIN_RUN_USD, tiktok * TIKTOK_DOWNLOAD_USD_PER_POST).toFixed(2)} cap)`);
  process.exit(0);
}

if (!apifyToken) throw new Error("Set APIFY_API_KEY or APIFY_TOKEN");
console.log(targetLine(target));
const db = createClient(target.url, target.key, { auth: { persistSession: false } });

/* ── spending ── */

let apifyUsd = 0;
const apifyRunsSeen = new Set();
async function refreshApifySpend() {
  const res = await fetch(`${API}/actor-runs?desc=1&limit=100`, { headers: apifyHeaders });
  if (!res.ok) throw new Error(`Apify run list failed: ${res.status}`);
  const runs = (await res.json()).data.items.filter((r) => r.startedAt >= since);
  apifyUsd = runs.reduce((n, r) => n + (r.usageTotalUsd ?? 0), 0);
  return runs;
}
const totalUsd = () => apifyUsd + spentSoFar() + extraSpentSoFar();

async function ledger(provider, operation, externalId, costUsd, units = null) {
  if (costUsd == null) {
    console.log(`  ! ${provider} ${externalId}: cost unknown, not in the ledger`);
    return;
  }
  const { error } = await db.from("workspace_cost_ledger").insert({
    client_workspace_id: null,
    provider,
    operation,
    cost_usd: costUsd,
    external_id: externalId,
    units,
    basis: "reported",
  });
  if (error && error.code !== "23505") console.log(`  ! ledger write failed: ${error.message}`);
}

async function recordApifyRuns() {
  for (const r of await refreshApifySpend()) {
    if (apifyRunsSeen.has(r.id) || !["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"].includes(r.status)) continue;
    apifyRunsSeen.add(r.id);
    await ledger("apify", "ad_library_ingest", r.id, r.usageTotalUsd ?? null, { actorId: r.actId, status: r.status });
  }
}

/* ── files ── */

async function download(url, file, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`download ${res.status}`);
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > MAX_FILE_BYTES) throw new Error("file over 50 MB");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_FILE_BYTES) throw new Error("file over 50 MB");
  if (buf.length < 1000) throw new Error("empty file");
  await writeFile(file, buf);
  return { contentType: res.headers.get("content-type")?.split(";")[0] ?? null };
}

const extFor = (contentType, isVideo) =>
  isVideo ? "mp4" : contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
const mimeFor = (ext) => ({ mp4: "video/mp4", png: "image/png", webp: "image/webp", jpg: "image/jpeg" })[ext];

async function storeFile(row, url, isVideo, n = null, headers = {}) {
  await mkdir(filesDir, { recursive: true });
  const tmp = path.join(filesDir, `${row.source}-${row.source_ad_id}${n == null ? "" : `-${n}`}.part`);
  const { contentType } = await download(url, tmp, headers);
  const ext = extFor(contentType, isVideo);
  const storagePath = storagePathFor(row, ext, n);
  const local = path.join(filesDir, storagePath.replaceAll("/", "__"));
  await writeFile(local, await readFile(tmp));
  const { error } = await db.storage.from(BUCKET).upload(storagePath, await readFile(local), {
    contentType: mimeFor(ext),
    upsert: true,
  });
  if (error) throw new Error(`upload: ${error.message}`);
  return { storagePath, local };
}

async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

/* ── 1. rows ── */

const { data: existing, error: readErr } = await db
  .from("ad_library_items")
  .select("source, source_ad_id, storage_paths, labels")
  .in("source", [...new Set(rows.map((r) => r.source))]);
if (readErr) throw new Error(`read ad_library_items: ${readErr.message}`);
const before = new Map(existing.map((e) => [keyOf(e), e]));

for (let i = 0; i < rows.length; i += 100) {
  const { error } = await db.from("ad_library_items").upsert(rows.slice(i, i + 100), { onConflict: "source,source_ad_id" });
  if (error) throw new Error(`upsert: ${error.message}`);
}
console.log(`Upserted ${rows.length} rows (${rows.filter((r) => !before.has(keyOf(r))).length} new).`);

/* ── 2. files ── */

const stored = new Map(); // key -> { paths, local[] }
const unreadable = new Map(); // key -> reason
for (const [k, e] of before) if (e.storage_paths?.length) stored.set(k, { paths: e.storage_paths, local: [] });

const direct = rows.filter((r) => !stored.has(keyOf(r)) && (r.source === "meta_ad_library" || r.source === "tiktok_creative_center"));
await pool(direct, 6, async (row) => {
  try {
    if (row.source === "meta_ad_library") {
      const { video, images } = metaFilesOf(row.raw);
      if (video) {
        const f = await storeFile(row, video, true);
        stored.set(keyOf(row), { paths: [f.storagePath], local: [f.local] });
      } else if (images.length) {
        const out = [];
        for (const [n, url] of images.entries()) out.push(await storeFile(row, url, false, images.length > 1 ? n + 1 : null));
        stored.set(keyOf(row), { paths: out.map((f) => f.storagePath), local: out.map((f) => f.local) });
      } else unreadable.set(keyOf(row), "Meta returned no video or image file for this ad");
    } else {
      if (!row.raw?.videoUrl) unreadable.set(keyOf(row), "Creative Center returned no video file");
      else {
        const f = await storeFile(row, row.raw.videoUrl, true);
        stored.set(keyOf(row), { paths: [f.storagePath], local: [f.local] });
      }
    }
  } catch (e) {
    unreadable.set(keyOf(row), `could not be downloaded (${e.message})`);
  }
});
console.log(`Meta and Creative Center: ${direct.length - [...unreadable.keys()].length} of ${direct.length} stored`);

// TikTok posts: one Apify run for all of them (the actor's $0.50 minimum applies once).
const postLinks = tiktokPostsToDownload(rows, new Set(stored.keys()));
if (postLinks.length) {
  const cap = Math.max(APIFY_MIN_RUN_USD, postLinks.length * TIKTOK_DOWNLOAD_USD_PER_POST);
  await refreshApifySpend();
  if (totalUsd() + cap > maxUsd) throw new Error(`TikTok downloads could cost $${cap.toFixed(2)}; that would pass the $${maxUsd} limit`);
  console.log(`Downloading ${postLinks.length} TikTok posts through Apify (cap $${cap.toFixed(2)})…`);
  const res = await fetch(`${API}/acts/${TIKTOK_DOWNLOAD_ACTOR}/runs?timeout=1800&maxTotalChargeUsd=${cap.toFixed(2)}`, {
    method: "POST",
    headers: apifyHeaders,
    body: JSON.stringify({
      postURLs: postLinks,
      shouldDownloadVideos: true,
      shouldDownloadSlideshowImages: true,
      shouldDownloadCovers: false,
      shouldDownloadSubtitles: false,
    }),
  });
  if (!res.ok) throw new Error(`Apify download run failed to start: ${res.status}`);
  let runInfo = (await res.json()).data;
  while (!["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"].includes(runInfo.status)) {
    const r = await fetch(`${API}/actor-runs/${runInfo.id}?waitForFinish=60`, { headers: apifyHeaders });
    if (r.ok) runInfo = (await r.json()).data;
  }
  console.log(`  Apify run ${runInfo.id} ${runInfo.status}, $${(runInfo.usageTotalUsd ?? 0).toFixed(3)}`);
  const items = await fetch(`${API}/datasets/${runInfo.defaultDatasetId}/items?clean=true`, { headers: apifyHeaders }).then((r) => r.json());
  const byId = new Map(items.filter((it) => it.id).map((it) => [String(it.id), it]));
  const posts = rows.filter((r) => postLinks.includes(r.link));
  await pool(posts, 6, async (row) => {
    const it = byId.get(row.source_ad_id);
    if (!it) return unreadable.set(keyOf(row), "Apify returned nothing for this post (private, removed or blocked)");
    const authed = (u) => (u.startsWith(API) ? apifyHeaders : {});
    try {
      const slides = (it.slideshowImageLinks ?? []).map((l) => l.downloadLink ?? l.tiktokLink ?? l).filter((u) => typeof u === "string");
      if (row.media_type === "PHOTO SLIDESHOW" && slides.length) {
        const out = [];
        for (const [n, url] of slides.slice(0, 10).entries()) out.push(await storeFile(row, url, false, n + 1, authed(url)));
        stored.set(keyOf(row), { paths: out.map((f) => f.storagePath), local: out.map((f) => f.local) });
        return;
      }
      const url = [...(it.mediaUrls ?? []), it.videoMeta?.downloadAddr].find((u) => typeof u === "string" && u.startsWith("https://"));
      if (!url) return unreadable.set(keyOf(row), "Apify did not download this video");
      const f = await storeFile(row, url, true, null, authed(url));
      stored.set(keyOf(row), { paths: [f.storagePath], local: [f.local] });
    } catch (e) {
      unreadable.set(keyOf(row), `could not be downloaded (${e.message})`);
    }
  });
}
await recordApifyRuns();

for (const row of rows) {
  const k = keyOf(row);
  const s = stored.get(k);
  const update = s ? { storage_paths: s.paths, unreadable_reason: null } : { unreadable_reason: unreadable.get(k) ?? null };
  if (!s && !update.unreadable_reason) continue;
  const { error } = await db.from("ad_library_items").update(update).eq("source", row.source).eq("source_ad_id", row.source_ad_id);
  if (error) console.log(`  ! update ${k}: ${error.message}`);
}
console.log(`Files stored for ${stored.size} of ${rows.length} ads; ${unreadable.size} could not be fetched (named on their rows).`);

/* ── 3. analysis ── */

const analysed = { video: 0, image: 0, failed: [] };
if (!args.includes("--skip-analysis")) {
  const todo = rows.filter((r) => stored.has(keyOf(r)) && !before.get(keyOf(r))?.labels);
  console.log(`Analysing ${todo.length} ads with ${MODEL_ID}…`);
  let stopped = false;
  await pool(todo, 4, async (row) => {
    if (stopped) return;
    const k = keyOf(row);
    const s = stored.get(k);
    let local = s.local[0];
    if (!local || !existsSync(local)) {
      const { data, error } = await db.storage.from(BUCKET).download(s.paths[0]);
      if (error) return analysed.failed.push({ k, reason: `stored file could not be read back (${error.message})` });
      local = path.join(filesDir, s.paths[0].replaceAll("/", "__"));
      await mkdir(filesDir, { recursive: true });
      await writeFile(local, Buffer.from(await data.arrayBuffer()));
    }
    const isVideo = local.endsWith(".mp4");
    const estimate = EST_USD_PER_CALL + (isVideo ? Math.min(row.length_seconds ?? 60, FULL_VIDEO_MAX_SECONDS) * EST_USD_PER_SECOND : 0);
    if (totalUsd() + estimate > maxUsd) {
      stopped = true;
      console.log(`  Stopped: $${totalUsd().toFixed(2)} spent, next ad would pass the $${maxUsd} limit.`);
      return;
    }
    const pulledRow = pulledByKey.get(k) ?? {};
    try {
      const label = isVideo
        ? await detectOne({ file: local, row: pulledRow, maxSeconds: FULL_VIDEO_MAX_SECONDS })
        : await detectOne({
            imageUrl: `data:${mimeFor(path.extname(local).slice(1))};base64,${(await readFile(local)).toString("base64")}`,
            row: pulledRow,
          });
      await ledger("openrouter", "ad_library_analysis", label.requestId ?? `${k}:${Date.now()}`, label.costUsd, { model: MODEL_ID, adKey: k });
      const { error } = await db
        .from("ad_library_items")
        .update({
          labels: { ...labelsForRow(label), model: MODEL_ID },
          analysis_cost_usd: label.costUsd,
          analysed_at: new Date().toISOString(),
          length_seconds: label.lengthSeconds ?? row.length_seconds,
        })
        .eq("source", row.source)
        .eq("source_ad_id", row.source_ad_id);
      if (error) throw new Error(`save labels: ${error.message}`);
      analysed[isVideo ? "video" : "image"] += 1;
      const size = (await stat(local)).size;
      console.log(`  ${label.format.padEnd(12)} ${label.hook.type.padEnd(13)} ${(label.pace ?? "-").padEnd(6)} $${label.costUsd.toFixed(4)} ${(size / 1e6).toFixed(1)}MB ${row.link}`);
    } catch (e) {
      const reason = `could not be watched (${e.message.slice(0, 160)})`;
      analysed.failed.push({ k, reason });
      await db.from("ad_library_items").update({ unreadable_reason: reason }).eq("source", row.source).eq("source_ad_id", row.source_ad_id);
      console.log(`  ! ${row.link}: ${reason}`);
    }
  });
}

/* ── 3b. deep breakdown (ENG-2480) ── */

// Andre, 30 Nov: new ads get the deep breakdown automatically, once he has skimmed the 9-ad check.
// Until DEEP_ON_PULL is switched on, it runs only with --deep. Mode "auto": it stops at the library's
// $50 monthly ceiling, and within this run's --max-usd.
const DEEP_ON_PULL = false;
if ((DEEP_ON_PULL || args.includes("--deep")) && !args.includes("--skip-analysis") && !dryRun) {
  // A failure here never stops the pull: the summary and the Apify run records still get written.
  try {
    const fresh = rows.filter((r) => !before.has(keyOf(r)) && stored.has(keyOf(r)));
    const ids = [];
    for (const source of new Set(fresh.map((r) => r.source))) {
      const sourceIds = fresh.filter((r) => r.source === source).map((r) => r.source_ad_id);
      for (let i = 0; i < sourceIds.length; i += 100) {
        const { data, error } = await db.from("ad_library_items").select("id").eq("source", source).in("source_ad_id", sourceIds.slice(i, i + 100));
        if (error) throw new Error(`read new ads: ${error.message}`);
        ids.push(...(data ?? []).map((d) => d.id));
      }
    }
    if (ids.length) {
      console.log(`Deep breakdown of ${ids.length} new ads…`);
      const deep = await runDeepBreakdowns(db, await rowsByIds(db, ids), { mode: "auto", maxUsd: Math.max(0, maxUsd - totalUsd()) });
      console.log(`Deep breakdown: ${deep.done} done, ${deep.failed.length} failed, $${deep.spentUsd}${deep.stopped ? ` (stopped: ${deep.stopped})` : ""}.`);
    }
  } catch (e) {
    console.log(`  ! deep breakdown skipped: ${e.message}`);
  }
}

/* ── summary ── */

await recordApifyRuns();
const { data: all } = await db.from("ad_library_items").select("category, source, media_type, storage_paths, labels, unreadable_reason, analysis_cost_usd");
const table = {};
for (const r of all ?? []) {
  const t = (table[`${r.category} / ${r.source}`] ??= { rows: 0, files: 0, videosWatched: 0, unreadable: 0 });
  t.rows += 1;
  t.files += r.storage_paths?.length ?? 0;
  if (r.labels?.analysedFrom === "video") t.videosWatched += 1;
  if (r.unreadable_reason) t.unreadable += 1;
}
const summary = {
  startedAt,
  finishedAt: new Date().toISOString(),
  apifyUsd: Math.round(apifyUsd * 1000) / 1000,
  modelUsd: Math.round(spentSoFar() * 1000) / 1000,
  totalUsd: Math.round(totalUsd() * 1000) / 1000,
  analysedThisRun: { videos: analysed.video, images: analysed.image, failed: analysed.failed },
  table,
};
await writeFile(path.join(outDir, "store-summary.json"), JSON.stringify(summary, null, 2));
console.table(table);
console.log(`Spent $${summary.totalUsd} (Apify $${summary.apifyUsd}, model $${summary.modelUsd}). Summary: ${path.relative(ROOT, outDir)}/store-summary.json`);
