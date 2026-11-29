#!/usr/bin/env node
// ENG-2008 part 1: label every ad-library row with its angle (how-to, testimonial, skit…) and its
// tone (funny, emotional, calm, hype, informative), each with a confidence and a one-line why, and
// save them in `ad_library_items.labels` (angle, tone, angleToneVersion). Nothing else is written
// to the library: only the `labels` column of the rows labelled.
//
//   node --env-file=.env.local scripts/ad-research/angle-tone.mjs --dry-run       # rows to do and the estimate, no calls
//   node --env-file=.env.local scripts/ad-research/angle-tone.mjs --ids <uuid>,<uuid>
//   node --env-file=.env.local scripts/ad-research/angle-tone.mjs --limit 10
//   node --env-file=.env.local scripts/ad-research/angle-tone.mjs                 # every row not yet labelled
//   options: --target staging|production (default staging)  --max-usd 3 (total for this pass and
//            target, across runs)  --max-seconds 60  --force (relabel rows that already have this version)
//
// Run it after each pull (store.mjs) so new ads get labels too: rows already labelled are skipped,
// so a rerun pays only for new rows.
//
// One call per row on the ENG-1829 detector's model and route (detect.mjs callModel: Gemini through
// OpenRouter, video pinned to Vertex) over the file stored in the private `ad-library` bucket: the
// first `--max-seconds` of a video, or up to 3 images. Every call is written to the STAGING
// `workspace_cost_ledger` (operation `ad_library_angle_tone`, the target in `units`), never to
// production's, and the cap counts what earlier runs on the same target already spent.
//
// Needs OPENROUTER_API_KEY and SUPABASE_STAGING_SERVICE_ROLE_KEY. `--target production` also needs
// SUPABASE_PROD_SERVICE_ROLE_KEY (production's service key, pasted by Andre: it is not kept on this
// machine). Both addresses are pinned here, so no other environment variable can redirect a run.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { callModel, MODEL_ID, prepare } from "./detect.mjs";
import { extractJson } from "./detect-labels.mjs";
import {
  ANGLE_TONE_SYSTEM_PROMPT,
  angleTonePrompt,
  estimateAngleToneUsd,
  hasAngleTone,
  mergeAngleTone,
  normaliseAngleTone,
} from "./angle-tone-labels.mjs";

const REFS = { staging: "tizwxetsanhgrwuzldim", production: "cfsktcwxalknmohpuocg" };
const BUCKET = "ad-library";
const OPERATION = "ad_library_angle_tone";
const MAX_IMAGES = 3;
// Same estimate as classify.mjs (one call of the same size): ~90 video tokens a second at $2/M,
// plus ~1.5k prompt and ~200 reply tokens, with margin so the cap stops early rather than late.
const EST = { usdPerSecond: 0.00025, usdPerCall: 0.006 };

const args = process.argv.slice(2);
const opt = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : null);
const dryRun = args.includes("--dry-run");
const force = args.includes("--force");
const target = opt("target") ?? "staging";
const maxUsd = Number(opt("max-usd") ?? 3);
const maxSeconds = Number(opt("max-seconds") ?? 60);
const limit = opt("limit") ? Number(opt("limit")) : Infinity;
const ids = opt("ids")?.split(",").map((s) => s.trim()).filter(Boolean) ?? null;

if (!REFS[target]) throw new Error(`--target is staging or production, not "${target}".`);
const stagingKey = process.env.SUPABASE_STAGING_SERVICE_ROLE_KEY;
if (!stagingKey) throw new Error("Set SUPABASE_STAGING_SERVICE_ROLE_KEY (the staging project's service key).");
const targetKey = target === "production" ? process.env.SUPABASE_PROD_SERVICE_ROLE_KEY : stagingKey;
if (!targetKey) {
  throw new Error("--target production needs SUPABASE_PROD_SERVICE_ROLE_KEY (production's service key). It is not on this machine: Andre pastes it.");
}
const client = (ref, key) => createClient(`https://${ref}.supabase.co`, key, { auth: { persistSession: false } });
const db = client(REFS[target], targetKey);
const ledgerDb = client(REFS.staging, stagingKey);

/** Every row of a query, a page at a time: PostgREST stops at 1,000 rows a request. */
async function readAll(what, query) {
  const PAGE = 1000;
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query().range(from, from + PAGE - 1);
    if (error) throw new Error(`read ${what}: ${error.message}`);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

const all = await readAll("ad_library_items", () =>
  db
    .from("ad_library_items")
    .select("id, source, category, advertiser, searched_for, link, media_type, text, cta, length_seconds, storage_paths, labels, musicMeta:raw->musicMeta")
    .order("pulled_at", { ascending: false })
    .order("id"),
);

const spentRows = await readAll("workspace_cost_ledger", () =>
  ledgerDb.from("workspace_cost_ledger").select("cost_usd, units").eq("operation", OPERATION).order("id"),
);
const spentBefore = spentRows
  .filter((r) => (r.units?.target ?? "staging") === target)
  .reduce((n, r) => n + Number(r.cost_usd ?? 0), 0);

const analysedFromOf = (row) =>
  !row.storage_paths?.length ? "text" : row.storage_paths[0].endsWith(".mp4") ? "video" : "image";
const estimateOf = (row) => estimateAngleToneUsd(row, { maxSeconds, ...EST, analysedFrom: analysedFromOf(row) });

const todo = all
  .filter((r) => !ids || ids.includes(r.id))
  .filter((r) => force || !hasAngleTone(r.labels))
  .slice(0, limit);
const estimate = todo.reduce((n, r) => n + estimateOf(r), 0);
console.log(
  `${target}: ${all.length} rows, ${all.filter((r) => hasAngleTone(r.labels)).length} already labelled, ${todo.length} to do` +
    ` (${todo.filter((r) => analysedFromOf(r) === "video").length} videos, first ${maxSeconds} s).` +
    ` About $${estimate.toFixed(2)}. Already spent on this pass: $${spentBefore.toFixed(3)} of $${maxUsd}.`,
);
if (dryRun) process.exit(0);

let spent = 0;
// Estimates of the calls still running, so four workers can't all start on the last dollar.
let inFlight = 0;
async function ledger(externalId, costUsd, units) {
  const { error } = await ledgerDb.from("workspace_cost_ledger").insert({
    client_workspace_id: null,
    provider: "openrouter",
    operation: OPERATION,
    cost_usd: costUsd,
    external_id: externalId,
    units,
    basis: "reported",
  });
  if (error && error.code !== "23505") console.log(`  ! ledger write failed: ${error.message}`);
}

async function download(storagePath, dir) {
  const { data, error } = await db.storage.from(BUCKET).download(storagePath);
  if (error) throw new Error(`stored file could not be read (${error.message})`);
  const file = path.join(dir, storagePath.replaceAll("/", "__"));
  await writeFile(file, Buffer.from(await data.arrayBuffer()));
  return file;
}

const mimeOf = (p) => (p.endsWith(".png") ? "image/png" : p.endsWith(".webp") ? "image/webp" : "image/jpeg");

async function labelRow(row) {
  const analysedFrom = analysedFromOf(row);
  const dir = await mkdtemp(path.join(tmpdir(), "a47-angle-"));
  try {
    const content = [];
    if (analysedFrom === "video") {
      const prepared = await prepare(await download(row.storage_paths[0], dir), dir, maxSeconds);
      const b64 = (await readFile(prepared)).toString("base64");
      content.push({ type: "video_url", video_url: { url: `data:video/mp4;base64,${b64}` } });
    } else if (analysedFrom === "image") {
      for (const p of row.storage_paths.filter((x) => !x.endsWith(".mp4")).slice(0, MAX_IMAGES)) {
        const b64 = (await readFile(await download(p, dir))).toString("base64");
        content.push({ type: "image_url", image_url: { url: `data:${mimeOf(p)};base64,${b64}` } });
      }
    }
    content.push({ type: "text", text: angleTonePrompt({ ...row, raw: { musicMeta: row.musicMeta } }, { analysedFrom }) });
    const { text, cost, requestId } = await callModel(content, ANGLE_TONE_SYSTEM_PROMPT);
    spent += cost;
    await ledger(requestId ?? `${row.id}:${Date.now()}`, cost, { model: MODEL_ID, adId: row.id, analysedFrom, target });
    return { result: normaliseAngleTone(extractJson(text)), analysedFrom, cost };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Writes only `labels`, merged onto the row's labels as they are now (another pass may have run). */
async function saveLabels(rowId, result, meta) {
  const { data: fresh, error: freshErr } = await db.from("ad_library_items").select("labels").eq("id", rowId).single();
  if (freshErr) throw new Error(`re-read labels: ${freshErr.message}`);
  const labels = mergeAngleTone(fresh.labels, result, meta);
  const { error } = await db.from("ad_library_items").update({ labels }).eq("id", rowId);
  if (error) throw new Error(`save labels: ${error.message}`);
}

const failed = [];
let done = 0;
let stopped = false;
let next = 0;
await Promise.all(
  Array.from({ length: Math.min(4, todo.length) }, async () => {
    while (!stopped && next < todo.length) {
      const row = todo[next++];
      const est = estimateOf(row);
      if (spentBefore + spent + inFlight + est > maxUsd) {
        stopped = true;
        console.log(`  Stopped: $${(spentBefore + spent).toFixed(3)} spent, the next row would pass the $${maxUsd} cap.`);
        return;
      }
      inFlight += est;
      try {
        const { result, analysedFrom, cost } = await labelRow(row).finally(() => {
          inFlight -= est;
        });
        await saveLabels(row.id, result, { analysedFrom, model: MODEL_ID, at: new Date().toISOString() });
        done += 1;
        console.log(
          `  ${result.angle.value} (${result.angle.confidence}) · ${result.tone.value} (${result.tone.confidence}) · $${cost.toFixed(4)} · ${row.advertiser ?? "?"} ${row.id}` +
            `\n      angle: ${result.angle.why}\n      tone:  ${result.tone.why}`,
        );
      } catch (e) {
        failed.push({ id: row.id, link: row.link, reason: e.message.slice(0, 200) });
        console.log(`  ! ${row.link ?? row.id}: ${e.message.slice(0, 160)}`);
      }
    }
  }),
);

console.log(
  `${target}: labelled ${done} rows, ${failed.length} failed. This run: $${spent.toFixed(3)}. Pass total: $${(spentBefore + spent).toFixed(3)} of $${maxUsd}.`,
);
if (failed.length) console.log(JSON.stringify(failed, null, 2));
