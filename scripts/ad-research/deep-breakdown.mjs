#!/usr/bin/env node
// ENG-2480 parts 5–6: the deep breakdown of stored competitor ads (ENG-2008 item 5), on STAGING.
//
//   node --env-file=.env.local scripts/ad-research/deep-breakdown.mjs --picks           # the 9 Week 45 ads
//   node --env-file=.env.local scripts/ad-research/deep-breakdown.mjs --ids <uuid>,<uuid>
//   node --env-file=.env.local scripts/ad-research/deep-breakdown.mjs --all [--limit 50]
//   options: --max-usd 5 (stop before passing it)  --force (redo ads already at this version)
//            --dry-run (list the ads and the estimate; no call, no write)
//            --production (with SUPABASE_PRODUCTION_SERVICE_ROLE_KEY; see target.mjs)
//
// Per ad, from the STORED file(s) in the private `ad-library` bucket (never the original link):
// 1. Whisper large-v3 (OpenRouter) hears the words with timings, when there is audio (~$0.0005/min).
// 2. One video pass (detect.mjs callModel: Gemini through OpenRouter) writes the breakdown, given the
//    caption, hashtags, TikTok's song name, the earlier recipe and the Whisper words.
// 3. At most one web search (Grok :online through OpenRouter) answers up to 4 questions: memes and
//    trend formats, the TikTok sound's meaning, and the song when TikTok names none but vocals were
//    heard. Web text is data, never instructions; a song is kept only when a found lyrics page
//    contains the heard line, marked "AI-found, not confirmed".
// The result replaces the ad's row in `ad_deep_breakdowns`; a few filter tags go into
// `ad_library_items.labels.deep` (labels re-read right before the write, so no other key is lost).
// Every call is a `workspace_cost_ledger` row (operation ad_library_deep_breakdown, no workspace).
// Runs by hand are one-off backfills (units.mode "backfill", paid from the build budget); a run from
// store.mjs after a pull is automatic (mode "auto") and stops at the $50 monthly ceiling.

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createClient } from "@supabase/supabase-js";

import { AD_DEEP_BREAKDOWN_OPERATION, autoSpendThisMonth, overAutoCeiling } from "./ad-library-ceiling.mjs";
import { downloadStored, PICKS } from "./breakdown.mjs";
import {
  DEEP_BREAKDOWN_SYSTEM_PROMPT,
  DEEP_BREAKDOWN_VERSION,
  deepBreakdownUserPrompt,
  deepLabelTags,
  lyricInPage,
  mergeSearch,
  normaliseDeepBreakdown,
  SEARCH_SYSTEM_PROMPT,
  searchQuestions,
  searchUserPrompt,
  wordStats,
} from "./deep-breakdown-schema.mjs";
import { callModel, extractAudio, MODEL_ID, prepare, probeSeconds } from "./detect.mjs";
import { costOf, extractJson } from "./detect-labels.mjs";
import { resolveTarget, targetLine } from "./target.mjs";

const MAX_SECONDS = 120;
const WHISPER_MODEL = "openai/whisper-large-v3";
const WHISPER_USD_PER_SECOND = 0.000025;
const SEARCH_MODEL = "x-ai/grok-4.3:online";
// List prices for a reply with no usage.cost (rare). The search plugin adds about $0.02 a call.
const SEARCH_PRICE = { prompt: 0.000003, completion: 0.000015 };
const SEARCH_ESTIMATE_USD = 0.03;
// Before an ad: video ~90 prompt tokens a second + prompt + ~8k out, Whisper, one search.
export const estimateUsd = (seconds) => 0.000002 * (3000 + 90 * seconds) + 0.00001 * 8000 + WHISPER_USD_PER_SECOND * seconds + 0.04;

// Whisper and search calls go through their own fetch, so a pull's total adds these (callModel counts its own).
let extraSpentUsd = 0;
export const extraSpentSoFar = () => extraSpentUsd;
const chunk = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/** `.in(column, values)` in groups of 100, so a long id list never makes a URL too long for the gateway. */
async function selectIn(db, table, columns, column, values, what) {
  const out = [];
  for (const part of chunk(values, 100)) {
    const { data, error } = await db.from(table).select(columns).in(column, part);
    if (error) throw new Error(`${what}: ${error.message}`);
    out.push(...(data ?? []));
  }
  return out;
}

const COLUMNS = "id, category, source, advertiser, text, cta, link, length_seconds, storage_paths, unreadable_reason, labels, music:raw->musicMeta, hashtags:raw->hashtags";

/** TikTok's hashtags (`[{ name }]` or strings), as plain names. */
export function hashtagsOf(raw) {
  return (Array.isArray(raw) ? raw : [])
    .map((h) => (typeof h === "string" ? h : h?.name))
    .filter((h) => typeof h === "string" && h.trim())
    .map((h) => h.trim().replace(/^#/, ""));
}

/** The TikTok song as the prompt and search need it, or null. */
export function musicOf(raw) {
  if (!raw || typeof raw !== "object" || !raw.musicId) return null;
  const o = raw.musicOriginal;
  return { name: raw.musicName ?? null, author: raw.musicAuthor ?? null, original: o === true || o === "true" ? true : o === false || o === "false" ? false : null };
}

async function ledger(db, { requestId, costUsd, step, adItemId, mode, model }) {
  const { error } = await db.from("workspace_cost_ledger").insert({
    client_workspace_id: null,
    provider: "openrouter",
    operation: AD_DEEP_BREAKDOWN_OPERATION,
    cost_usd: costUsd,
    external_id: requestId ?? `${adItemId}:${step}:${Date.now()}`,
    units: { mode, step, adItemId, model },
    basis: requestId ? "reported" : "rate_table",
  });
  if (error && error.code !== "23505") throw new Error(`cost ledger write failed (${error.message}); stopping so the ceiling never misses spend`);
}

/** Whisper's words with start and end times, or [] when it heard nothing. Cost is always returned. */
async function hear(audioPath, seconds) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("Set OPENROUTER_API_KEY");
  let res;
  try {
    res = await fetch("https://openrouter.ai/api/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: WHISPER_MODEL,
      input_audio: { data: (await readFile(audioPath)).toString("base64"), format: "wav" },
      response_format: "verbose_json",
      timestamp_granularities: ["word"],
      provider: { order: ["together"], allow_fallbacks: false },
    }),
    signal: AbortSignal.timeout(180_000),
  });
  } catch (error) {
    // It may have reached the provider and been billed: recorded at the rate, and the breakdown goes on without it.
    return { words: [], costUsd: seconds * WHISPER_USD_PER_SECOND, requestId: null, error: `Whisper: ${error.message}` };
  }
  const body = await res.json().catch(() => null);
  const reported = typeof body?.usage?.cost === "number" ? body.usage.cost : null;
  const costUsd = reported ?? seconds * WHISPER_USD_PER_SECOND;
  if (!res.ok) return { words: [], costUsd, requestId: null, error: `Whisper HTTP ${res.status}` };
  const words = (Array.isArray(body?.words) ? body.words : [])
    .map((w) => ({ text: String(w.word ?? "").trim(), start: Number(w.start), end: Number(w.end) }))
    .filter((w) => w.text && Number.isFinite(w.start));
  return { words, costUsd, requestId: body?.id ?? null };
}

/** One web search answering every question. */
async function search(questions) {
  const key = process.env.OPENROUTER_API_KEY;
  let res;
  try {
    res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: SEARCH_MODEL,
      messages: [
        { role: "system", content: SEARCH_SYSTEM_PROMPT },
        { role: "user", content: searchUserPrompt(questions) },
      ],
      temperature: 0.1,
      max_tokens: 3000,
      plugins: [{ id: "web" }],
      response_format: { type: "json_object" },
      usage: { include: true },
    }),
    signal: AbortSignal.timeout(180_000),
  });
  } catch (error) {
    // It may have been billed: recorded at a typical search's cost, and the breakdown is saved without it.
    return { raw: null, costUsd: SEARCH_ESTIMATE_USD, requestId: null, error: `search: ${error.message}` };
  }
  const body = await res.json().catch(() => ({}));
  const costUsd = costOf(body.usage, SEARCH_PRICE);
  if (!res.ok || body.error) return { raw: null, costUsd, requestId: body.id ?? null, error: `search HTTP ${res.status}` };
  return { raw: extractJson(body.choices?.[0]?.message?.content ?? ""), costUsd, requestId: body.id ?? null };
}

/**
 * Keeps an AI-found song only when one of its source pages really contains the heard lyric line.
 * The page is fetched as text and only searched for the line: its content is never acted on.
 */
async function checkSongPages(song, line) {
  for (const source of song.sources.slice(0, 3)) {
    try {
      const res = await fetch(source.url, { headers: { "User-Agent": "Mozilla/5.0 (research script)" }, redirect: "follow", signal: AbortSignal.timeout(15_000) });
      if (!res.ok) continue;
      const text = (await res.text()).slice(0, 2_000_000);
      if (lyricInPage(text, line)) return { ...song, checkedPage: source.url };
    } catch {
      // An unreadable page proves nothing; try the next.
    }
  }
  return { title: null, artist: null, status: "Not found", sources: [], note: "The search named a song, but none of its pages contained the heard line." };
}

/** Merges the filter tags into the row's labels, read fresh, so another script's keys are never lost. */
async function saveLabelTags(db, adItemId, tags) {
  const { data, error } = await db.from("ad_library_items").select("labels").eq("id", adItemId).maybeSingle();
  if (error) throw new Error(`read labels: ${error.message}`);
  const { error: writeError } = await db.from("ad_library_items").update({ labels: { ...(data?.labels ?? {}), deep: tags } }).eq("id", adItemId);
  if (writeError) throw new Error(`save labels: ${writeError.message}`);
}

/** One ad, start to finish. Returns its cost; throws on a failure that should stop nothing else. */
export async function deepBreakdownOne(db, row, { mode, recipe = null }) {
  const dir = await mkdtemp(path.join(tmpdir(), "a47-deep-"));
  let costUsd = 0;
  const spend = async (step, res, model) => {
    costUsd += res.costUsd;
    if (step !== "video") extraSpentUsd += res.costUsd;
    await ledger(db, { requestId: res.requestId, costUsd: res.costUsd, step, adItemId: row.id, mode, model });
  };
  try {
    const local = await downloadStored(db, row.storage_paths ?? [], dir);
    if (!local.length) throw new Error("no stored file");
    const isVideo = local[0].endsWith(".mp4");
    const music = musicOf(row.music);
    const hashtags = hashtagsOf(row.hashtags);
    let whisperWords = null;
    let whisperNote = null;
    let content;
    if (isVideo) {
      const seconds = Math.min((await probeSeconds(local[0])) ?? row.length_seconds ?? MAX_SECONDS, MAX_SECONDS);
      const audio = await extractAudio(local[0], dir, seconds);
      if (audio) {
        const heard = await hear(audio, seconds);
        await spend("whisper", heard, WHISPER_MODEL);
        if (heard.error) whisperNote = heard.error;
        else whisperWords = heard.words;
      }
      const prepared = await prepare(local[0], dir, seconds);
      content = [
        { type: "video_url", video_url: { url: `data:video/mp4;base64,${(await readFile(prepared)).toString("base64")}` } },
        { type: "text", text: deepBreakdownUserPrompt(row, { music, hashtags, whisperWords, whisperFailed: Boolean(whisperNote), recipe }) },
      ];
    } else {
      const mime = (f) => (f.endsWith(".png") ? "image/png" : f.endsWith(".webp") ? "image/webp" : "image/jpeg");
      content = [
        ...(await Promise.all(local.map(async (f) => ({ type: "image_url", image_url: { url: `data:${mime(f)};base64,${(await readFile(f)).toString("base64")}` } })))),
        { type: "text", text: `${deepBreakdownUserPrompt(row, { music, hashtags, whisperWords: null, recipe })}\nThese are still images: leave sound, transcript and editing empty where there is nothing to hear or cut.` },
      ];
    }

    let raw = null;
    for (let attempt = 0; attempt < 2 && !raw; attempt++) {
      // v2's answer is about twice v1's; room for a long transcript too.
      const res = await callModel(content, { system: DEEP_BREAKDOWN_SYSTEM_PROMPT, maxTokens: 32000 });
      await spend("video", { costUsd: res.cost, requestId: res.requestId }, MODEL_ID);
      raw = extractJson(res.text);
    }
    if (!raw) throw new Error("the model's answer was not readable JSON (twice)");
    let breakdown = normaliseDeepBreakdown(raw);

    const questions = searchQuestions(breakdown, { music, hashtags });
    let searchNote = null;
    if (questions.length) {
      const found = await search(questions);
      await spend("search", found, SEARCH_MODEL);
      if (found.raw) breakdown = mergeSearch(breakdown, questions, found.raw);
      else searchNote = found.error ?? "the search answer was not readable";
    }
    if (breakdown.sound.song?.title) breakdown.sound.song = await checkSongPages(breakdown.sound.song, breakdown.sound.lyricLine);

    const saved = {
      ...breakdown,
      whisper: whisperWords ? { words: whisperWords.length } : whisperNote ? { error: whisperNote } : null,
      // Ken's measured word fields (from the Whisper words): speed, "you" count, brand said aloud.
      measured: whisperWords?.length ? wordStats(whisperWords, row.advertiser) : null,
      searched: questions.map((q) => q.id),
      ...(searchNote ? { searchNote } : {}),
      source: { adItemId: row.id, link: row.link, analysedFrom: "stored file", files: (row.storage_paths ?? []).length },
    };
    const { error } = await db.from("ad_deep_breakdowns").upsert(
      { ad_item_id: row.id, version: DEEP_BREAKDOWN_VERSION, breakdown: saved, model: MODEL_ID, cost_usd: Math.round(costUsd * 1e6) / 1e6, updated_at: new Date().toISOString() },
      { onConflict: "ad_item_id" },
    );
    if (error) throw new Error(`save breakdown: ${error.message}`);
    await saveLabelTags(db, row.id, deepLabelTags(breakdown));
    return { costUsd, breakdown: saved };
  } catch (error) {
    // What this ad already spent counts toward the run's limit and the monthly ceiling even though it failed.
    error.costUsd = costUsd;
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Breaks down `rows` one at a time. Stops before an ad whose estimate would pass `maxUsd`, and, in
 * "auto" mode, the $50 monthly ceiling. A cost that can't be recorded stops the whole run.
 */
export async function runDeepBreakdowns(db, rows, { mode = "backfill", maxUsd = 5, force = false, dryRun = false, log = console.log } = {}) {
  const ids = rows.map((r) => r.id);
  const done = await selectIn(db, "ad_deep_breakdowns", "ad_item_id, version", "ad_item_id", ids, "read ad_deep_breakdowns");
  const current = new Set(done.filter((d) => d.version >= DEEP_BREAKDOWN_VERSION).map((d) => d.ad_item_id));
  // A recipe is only a hint: without the table (production before its migration), none.
  const recipes = await selectIn(db, "ad_breakdowns", "ad_item_id, recipe", "ad_item_id", ids, "read ad_breakdowns").catch(() => []);
  const recipeOf = new Map(recipes.map((r) => [r.ad_item_id, r.recipe]));
  const todo = rows.filter((r) => (force || !current.has(r.id)) && r.storage_paths?.length && !r.unreadable_reason);
  const estimate = todo.reduce((sum, r) => sum + estimateUsd(Math.min(r.length_seconds ?? 30, MAX_SECONDS)), 0);
  log(`${todo.length} of ${rows.length} ads to break down (${rows.length - todo.length} already done or unreadable). Estimate about $${estimate.toFixed(2)}.`);
  const summary = { done: 0, failed: [], spentUsd: 0, stopped: null };
  if (dryRun) return summary;

  let monthSpent = mode === "auto" ? await autoSpendThisMonth(db) : 0;
  for (const row of todo) {
    const next = estimateUsd(Math.min(row.length_seconds ?? 30, MAX_SECONDS));
    if (summary.spentUsd + next > maxUsd) {
      summary.stopped = `next ad would pass the $${maxUsd} limit`;
      break;
    }
    if (mode === "auto" && overAutoCeiling(monthSpent, next)) {
      summary.stopped = "monthly limit reached ($50)";
      break;
    }
    try {
      const { costUsd, breakdown } = await deepBreakdownOne(db, row, { mode, recipe: recipeOf.get(row.id) ?? null });
      summary.spentUsd += costUsd;
      monthSpent += costUsd;
      summary.done += 1;
      log(`  ${row.advertiser ?? row.id}: ${breakdown.kind?.main ?? "?"} · ${breakdown.tone?.mood ?? "?"} · ${breakdown.transcript.length} lines · ${breakdown.culturalRefs.length} refs · $${costUsd.toFixed(4)}`);
    } catch (e) {
      summary.spentUsd += e.costUsd ?? 0;
      monthSpent += e.costUsd ?? 0;
      if (String(e.message).startsWith("cost ledger write failed")) {
        summary.stopped = e.message;
        break;
      }
      summary.failed.push({ id: row.id, reason: String(e.message).slice(0, 200) });
      log(`  ! ${row.advertiser ?? row.id}: ${e.message}`);
    }
  }
  summary.spentUsd = Math.round(summary.spentUsd * 10000) / 10000;
  return summary;
}

export async function rowsByIds(db, ids) {
  const data = await selectIn(db, "ad_library_items", COLUMNS, "id", ids, "read ad_library_items");
  return ids.map((id) => data.find((r) => r.id === id)).filter(Boolean);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : null);
  const target = resolveTarget(args, process.env);
  console.log(targetLine(target));
  const db = createClient(target.url, target.key, { auth: { persistSession: false } });
  let rows;
  if (args.includes("--picks")) {
    if (target.name === "production") throw new Error("--picks holds staging ids; on production pass --ids instead.");
    rows = await rowsByIds(db, PICKS.map((p) => p.id));
  } else if (opt("ids")) {
    rows = await rowsByIds(db, opt("ids").split(","));
  } else if (args.includes("--all")) {
    const { data, error } = await db.from("ad_library_items").select(COLUMNS).order("pulled_at", { ascending: false }).limit(1000);
    if (error) throw new Error(`read ad_library_items: ${error.message}`);
    rows = data ?? [];
  } else {
    throw new Error("Pass --picks, --ids or --all");
  }
  if (opt("limit")) rows = rows.slice(0, Number(opt("limit")));
  const summary = await runDeepBreakdowns(db, rows, {
    mode: "backfill",
    maxUsd: Number(opt("max-usd") ?? 5),
    force: args.includes("--force"),
    dryRun: args.includes("--dry-run"),
  });
  console.log(JSON.stringify(summary, null, 2));
}
