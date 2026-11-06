#!/usr/bin/env node
// ENG-1892: say what every STAGING ad-library row is, and save it in `ad_library_items.labels`.
//
//   node scripts/ad-research/classify.mjs --dry-run             # rows to do and estimate, no calls
//   node scripts/ad-research/classify.mjs --limit 10            # a small batch first
//   node scripts/ad-research/classify.mjs --ids <uuid>,<uuid>   # just these rows
//   node scripts/ad-research/classify.mjs                       # every row not yet done
//   options: --max-usd 3 (total for this pass, across runs)  --max-seconds 60  --force
//
// Type comes from the row's source (no model call). Whether it is an ad, and any famous people or
// known characters, come from one call per row on the ENG-1829 detector's model and route
// (Gemini 4 Argon through OpenRouter, video pinned to Vertex) over the file stored in the private
// `ad-library` bucket: the first `--max-seconds` of a video, or up to 3 images. Every call is
// written to `workspace_cost_ledger` (operation `ad_library_classify`), and the cap counts what
// earlier runs already spent there. Rows that already have these labels are skipped.
//
// Needs OPENROUTER_API_KEY and SUPABASE_STAGING_SERVICE_ROLE_KEY. Always writes to staging.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { callModel, MODEL_ID, prepare } from "./detect.mjs";
import { extractJson } from "./detect-labels.mjs";
import {
  CLASSIFY_SYSTEM_PROMPT,
  classifyPrompt,
  estimateUsd,
  isClassified,
  mergeClassification,
  normaliseClassification,
} from "./classify-labels.mjs";

const STAGING_REF = "tizwxetsanhgrwuzldim";
const BUCKET = "ad-library";
const OPERATION = "ad_library_classify";
const MAX_IMAGES = 3;
// Gemini reads ~90 tokens a second of video at $2/M, plus ~1.5k prompt and ~150 reply tokens.
// Margin on both, so the cap check stops early rather than late.
const EST = { usdPerSecond: 0.00025, usdPerCall: 0.006 };

const args = process.argv.slice(2);
const opt = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : null);
const dryRun = args.includes("--dry-run");
const force = args.includes("--force");
const maxUsd = Number(opt("max-usd") ?? 3);
const maxSeconds = Number(opt("max-seconds") ?? 60);
const limit = opt("limit") ? Number(opt("limit")) : Infinity;
const ids = opt("ids")?.split(",").map((s) => s.trim()).filter(Boolean) ?? null;

const serviceKey = process.env.SUPABASE_STAGING_SERVICE_ROLE_KEY;
if (!serviceKey) throw new Error("Set SUPABASE_STAGING_SERVICE_ROLE_KEY (the staging project's service key).");
// Pinned to staging's API address: no environment variable can point this at production.
const db = createClient(`https://${STAGING_REF}.supabase.co`, serviceKey, { auth: { persistSession: false } });

const { data: all, error: readErr } = await db
  .from("ad_library_items")
  .select("id, source, category, advertiser, searched_for, link, media_type, text, cta, length_seconds, storage_paths, labels")
  .order("pulled_at", { ascending: false });
if (readErr) throw new Error(`read ad_library_items: ${readErr.message}`);

const { data: spentRows, error: ledgerErr } = await db
  .from("workspace_cost_ledger")
  .select("cost_usd")
  .eq("operation", OPERATION);
if (ledgerErr) throw new Error(`read workspace_cost_ledger: ${ledgerErr.message}`);
const spentBefore = spentRows.reduce((n, r) => n + Number(r.cost_usd ?? 0), 0);

const analysedFromOf = (row) =>
  !row.storage_paths?.length ? "text" : row.storage_paths[0].endsWith(".mp4") ? "video" : "image";

const todo = all
  .filter((r) => !ids || ids.includes(r.id))
  .filter((r) => force || !isClassified(r.labels))
  .slice(0, limit);
const estimate = todo.reduce(
  (n, r) => n + estimateUsd(r, { maxSeconds, ...EST, analysedFrom: analysedFromOf(r) }),
  0,
);
console.log(
  `${all.length} rows, ${all.filter((r) => isClassified(r.labels)).length} already classified, ${todo.length} to do` +
    ` (${todo.filter((r) => analysedFromOf(r) === "video").length} videos, first ${maxSeconds} s).` +
    ` About $${estimate.toFixed(2)}. Already spent on this pass: $${spentBefore.toFixed(3)} of $${maxUsd}.`,
);
if (dryRun) process.exit(0);

let spent = 0;
async function ledger(externalId, costUsd, units) {
  const { error } = await db.from("workspace_cost_ledger").insert({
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

async function classifyRow(row) {
  const analysedFrom = analysedFromOf(row);
  const dir = await mkdtemp(path.join(tmpdir(), "a47-classify-"));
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
    content.push({ type: "text", text: classifyPrompt(row, { analysedFrom }) });
    const { text, cost, requestId } = await callModel(content, CLASSIFY_SYSTEM_PROMPT);
    spent += cost;
    await ledger(requestId ?? `${row.id}:${Date.now()}`, cost, { model: MODEL_ID, adId: row.id, analysedFrom });
    return { result: normaliseClassification(extractJson(text)), analysedFrom, cost };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const failed = [];
let done = 0;
let stopped = false;
let next = 0;
await Promise.all(
  Array.from({ length: Math.min(4, todo.length) }, async () => {
    while (!stopped && next < todo.length) {
      const row = todo[next++];
      const est = estimateUsd(row, { maxSeconds, ...EST, analysedFrom: analysedFromOf(row) });
      if (spentBefore + spent + est > maxUsd) {
        stopped = true;
        console.log(`  Stopped: $${(spentBefore + spent).toFixed(3)} spent, the next row would pass the $${maxUsd} cap.`);
        return;
      }
      try {
        const { result, analysedFrom, cost } = await classifyRow(row);
        const labels = mergeClassification(row.labels, row.source, result, {
          analysedFrom,
          model: MODEL_ID,
          at: new Date().toISOString(),
        });
        const { error } = await db.from("ad_library_items").update({ labels }).eq("id", row.id);
        if (error) throw new Error(`save labels: ${error.message}`);
        done += 1;
        const famous = result.famousPeople ? `famous: ${result.famousNames.join(", ") || "yes"}` : "";
        console.log(
          `  ${labels.type.padEnd(10)} ${(result.isAd ? "ad" : "NOT AD").padEnd(6)} ${analysedFrom.padEnd(5)} $${cost.toFixed(4)} ${row.link ?? row.id} ${famous}`,
        );
      } catch (e) {
        failed.push({ id: row.id, link: row.link, reason: e.message.slice(0, 200) });
        console.log(`  ! ${row.link ?? row.id}: ${e.message.slice(0, 160)}`);
      }
    }
  }),
);

console.log(
  `Classified ${done} rows, ${failed.length} failed. This run: $${spent.toFixed(3)}. Pass total: $${(spentBefore + spent).toFixed(3)} of $${maxUsd}.`,
);
if (failed.length) console.log(JSON.stringify(failed, null, 2));
