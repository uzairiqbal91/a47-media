#!/usr/bin/env node
// ENG-2139: copy chosen ad-library categories from STAGING to PRODUCTION, exactly as checked on staging.
//
//   node --env-file=.env.local scripts/ad-research/copy-to-production.mjs --categories cold-brew,bakery
//       dry run: reads staging only and lists what would be copied
//   ... --categories cold-brew,bakery --production
//       copies; needs SUPABASE_PRODUCTION_SERVICE_ROLE_KEY in the environment (pasted at a hidden prompt)
//
// Per category: every `ad_library_items` row (same id, labels and dates), its `ad_breakdowns` recipe, and
// every file they name in the private `ad-library` bucket (the ad's video or images, and the recipe's shot
// frames). No model or Apify call, so it costs nothing; the labels and recipes are the ones checked on
// staging. Running it again is safe: files and rows are written by their path or id.
// A production row for the same source ad under another id is left alone and named.
// Only reads staging. Only writes production when --production and the key are both given (target.mjs).

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createClient } from "@supabase/supabase-js";

import { resolveTarget, targetLine } from "./target.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUCKET = "ad-library";
const BATCH = 20;

/** The categories asked for, each one a `category` in brands.json. */
export function parseCategories(argv, known) {
  const i = argv.indexOf("--categories");
  const list = i >= 0 ? (argv[i + 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean) : [];
  if (list.length === 0) throw new Error("Pass --categories with a comma list, e.g. --categories cold-brew,bakery");
  const unknown = list.filter((c) => !known.includes(c));
  if (unknown.length) throw new Error(`Unknown category: ${unknown.join(", ")} (brands.json has ${known.join(", ")})`);
  return [...new Set(list)];
}

/** Every bucket path a recipe names (its shot and image frames), in any nested field. */
export function framePathsOf(recipe) {
  const out = new Set();
  const walk = (v) => {
    if (typeof v === "string") {
      if (/^frames\/[^/]+\/[^/]+\.jpg$/.test(v)) out.add(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(recipe);
  return [...out];
}

/** The files to copy: each row's stored files and its recipe's frames, without repeats. */
export function filesFor(items, breakdowns) {
  return [...new Set([...items.flatMap((r) => r.storage_paths ?? []), ...breakdowns.flatMap((b) => framePathsOf(b.recipe))])].sort();
}

/** Rows production already holds for the same source ad under another id: never overwritten. */
export function clashes(items, productionRows) {
  const byKey = new Map(productionRows.map((r) => [`${r.source}:${r.source_ad_id}`, r.id]));
  return items.filter((r) => {
    const id = byKey.get(`${r.source}:${r.source_ad_id}`);
    return id && id !== r.id;
  });
}

const chunk = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

async function main() {
  const args = process.argv.slice(2);
  const { brands } = JSON.parse(await readFile(path.join(HERE, "brands.json"), "utf8"));
  const categories = parseCategories(args, [...new Set(brands.map((b) => b.category))]);
  const toProduction = args.includes("--production");

  const source = resolveTarget([], process.env);
  // Resolved before any read, so a missing or wrong production key stops the run straight away.
  const target = toProduction ? resolveTarget(args, process.env) : null;
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const staging = createClient(source.url, source.key, options);

  const { data: items, error: itemsErr } = await staging.from("ad_library_items").select("*").in("category", categories).order("id");
  if (itemsErr) throw new Error(`read staging ad_library_items: ${itemsErr.message}`);
  const ids = items.map((r) => r.id);
  const breakdowns = [];
  for (const part of chunk(ids, 100)) {
    const { data, error } = await staging.from("ad_breakdowns").select("*").in("ad_item_id", part);
    if (error) throw new Error(`read staging ad_breakdowns: ${error.message}`);
    breakdowns.push(...data);
  }
  const files = filesFor(items, breakdowns);

  console.log(`Source: staging (${source.ref}), categories ${categories.join(", ")}`);
  for (const c of categories) {
    const rows = items.filter((r) => r.category === c);
    const withRecipe = rows.filter((r) => breakdowns.some((b) => b.ad_item_id === r.id)).length;
    console.log(`  ${c.padEnd(15)} ${rows.length} ads, ${withRecipe} with a recipe`);
  }
  console.log(`  ${files.length} files in ${BUCKET}`);
  if (items.length === 0) throw new Error("Nothing on staging for those categories. Stopping.");

  if (!target) {
    console.log("\nDry run: nothing was written. Add --production (with the production key pasted) to copy.");
    return;
  }

  console.log(`\n${targetLine(target)}`);
  const production = createClient(target.url, target.key, options);

  const { data: existing, error: existErr } = await production
    .from("ad_library_items")
    .select("id, source, source_ad_id")
    .in("source_ad_id", items.map((r) => r.source_ad_id));
  if (existErr) throw new Error(`read production ad_library_items: ${existErr.message}`);
  const skipped = clashes(items, existing);
  for (const r of skipped) console.log(`  ! left alone: production already has ${r.source} ${r.source_ad_id} under another id`);
  const skippedIds = new Set(skipped.map((r) => r.id));
  const copyItems = items.filter((r) => !skippedIds.has(r.id));
  const copyBreakdowns = breakdowns.filter((b) => !skippedIds.has(b.ad_item_id));
  const copyFiles = filesFor(copyItems, copyBreakdowns);

  // Files first, so no row names a file that is not there yet.
  let done = 0;
  for (const p of copyFiles) {
    const { data: blob, error: dlErr } = await staging.storage.from(BUCKET).download(p);
    if (dlErr || !blob) throw new Error(`download ${p} from staging: ${dlErr?.message ?? "empty"}`);
    const { error: upErr } = await production.storage
      .from(BUCKET)
      .upload(p, Buffer.from(await blob.arrayBuffer()), { contentType: blob.type || undefined, upsert: true });
    if (upErr) throw new Error(`upload ${p} to production: ${upErr.message}`);
    done += 1;
    if (done % 10 === 0 || done === copyFiles.length) console.log(`  files ${done}/${copyFiles.length}`);
  }
  for (const part of chunk(copyItems, BATCH)) {
    const { error } = await production.from("ad_library_items").upsert(part, { onConflict: "id" });
    if (error) throw new Error(`write production ad_library_items: ${error.message}`);
  }
  for (const part of chunk(copyBreakdowns, BATCH)) {
    const { error } = await production.from("ad_breakdowns").upsert(part, { onConflict: "ad_item_id" });
    if (error) throw new Error(`write production ad_breakdowns: ${error.message}`);
  }

  // Check: every row, recipe and file is on production.
  const { data: after, error: afterErr } = await production.from("ad_library_items").select("id, category").in("id", copyItems.map((r) => r.id));
  if (afterErr) throw new Error(`check production ad_library_items: ${afterErr.message}`);
  const { data: afterRecipes, error: recipesErr } = await production.from("ad_breakdowns").select("ad_item_id").in("ad_item_id", copyItems.map((r) => r.id));
  if (recipesErr) throw new Error(`check production ad_breakdowns: ${recipesErr.message}`);
  const missingFiles = [];
  for (const part of chunk(copyFiles, 100)) {
    const { data, error } = await production.storage.from(BUCKET).createSignedUrls(part, 60);
    if (error) throw new Error(`check production files: ${error.message}`);
    for (const s of data) if (s.error || !s.signedUrl) missingFiles.push(s.path);
  }

  console.log("\n| Category | Ads on production | With recipe |\n|---|---|---|");
  for (const c of categories) {
    const rowIds = new Set(after.filter((r) => r.category === c).map((r) => r.id));
    console.log(`| ${c} | ${rowIds.size} | ${afterRecipes.filter((b) => rowIds.has(b.ad_item_id)).length} |`);
  }
  const missingRows = copyItems.length - after.length;
  const missingRecipes = copyBreakdowns.length - afterRecipes.length;
  if (missingRows || missingRecipes || missingFiles.length) {
    console.log(`\nNOT COMPLETE: ${missingRows} ads, ${missingRecipes} recipes and ${missingFiles.length} files are missing. Run it again.`);
    for (const p of missingFiles.slice(0, 20)) console.log(`  file ${p}`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nDone: ${copyItems.length} ads, ${copyBreakdowns.length} recipes and ${copyFiles.length} files are on production. $0 spent.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}
