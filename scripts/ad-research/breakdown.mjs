#!/usr/bin/env node
// ENG-1881: break a stored competitor ad down into a production recipe, on STAGING.
//
//   node scripts/ad-research/breakdown.mjs --picks                 # the 9 source ads behind the ENG-1830 picks
//   node scripts/ad-research/breakdown.mjs --ids <uuid>,<uuid>     # chosen ad_library_items rows
//   node scripts/ad-research/breakdown.mjs --top 10                # top 10 video ads per brand
//   options: --max-usd 5  --dry-run  --force (redo ads that already have a recipe)
//            --cuts-only (print the measured cuts and stop: free, no model call, no writes)
//            --brief-only (rebuild recipe.planAd from each saved recipe and save only that field:
//                          free, no model call, no ffmpeg; with --dry-run it prints and saves nothing)
//            --fix-saved (bring saved recipes up to the 10 Nov decisions with fixSavedRecipe: generated
//                         shots only, restore lines the old copy check removed, rebuild planAd and
//                         the summary. Free, no model call; with --dry-run it prints and saves nothing)
//            --frames (ENG-2019: cut one frame per shot into frames/<ad id>/<n>.jpg and save the paths,
//                      plus each beat's shots, spoken lines and on-screen text. Free: ffmpeg, no model)
//            --beats (ENG-2019: only rebuild each beat's shots, spoken lines and on-screen text. Free)
//            --all (every ad that has a saved recipe) --snapshot <file> (save the old recipes first)
//   e.g. node scripts/ad-research/breakdown.mjs --all --frames --snapshot /tmp/recipes-before.json
//
// Per ad: reads the STORED file(s) from the private `ad-library` bucket (never the original link),
// measures the cuts with ffmpeg, and asks the model on watch_video's route (detect.mjs callModel:
// Gemini through OpenRouter, video base64-inlined, pinned to Vertex) for the 8-part recipe. Shot
// timings are the measured cuts, never the model's guess. The "our version" brief may reuse the
// competitor's wording and names; invented claims become slots (claimCheck). Each model call is recorded in `workspace_cost_ledger` with no workspace, as
// store.mjs does, and the recipe is upserted into `ad_breakdowns` with its cost.
//
// Needs OPENROUTER_API_KEY and a staging service key (SUPABASE_STAGING_SERVICE_ROLE_KEY, or
// SUPABASE_SERVICE_ROLE_KEY when NEXT_PUBLIC_SUPABASE_URL is the staging project). Production only
// with --production AND SUPABASE_PRODUCTION_SERVICE_ROLE_KEY (target.mjs).

import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createClient } from "@supabase/supabase-js";

import { applyHandChecks, aspectOf, buildRecipe, findCuts, fixSavedRecipe, FRAME_WIDTH, framePath, frameTimeSec, planAdBrief, recipeUserPrompt, RECIPE_SYSTEM_PROMPT, shotsFromCuts, summariseRecipe, withBeatContext } from "./breakdown-recipe.mjs";
import { callModel, cutFrame, frameMeasures, MODEL_ID, prepare, probeSeconds, probeSize, sceneTimes, spentSoFar } from "./detect.mjs";
import { extractJson } from "./detect-labels.mjs";
import { resolveTarget, targetLine } from "./target.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const BUCKET = "ad-library";
// Whole ad up to this; longer posts (trend vlogs) are cut here and the recipe says so.
const MAX_SECONDS = 120;
// Budget guard per ad, before the call: ~90 prompt tokens per video second + ~1.5k prompt + ~5k out.
const EST_USD = (seconds, images) => 0.000002 * (1500 + 90 * seconds + 1300 * images) + 0.00001 * 5000;

// The 9 source ads behind the ENG-1830 picks (ad_library_items ids on staging, 4 Nov).
// `note` says where the closest match stood in for an ad that is not in the library.
export const PICKS = [
  { id: "e35a93ff-d874-4610-9c45-ae8784134828", pick: "coffee 1", note: "Closest match: no @missy_flores or 'my coffee order' post is in the library; this is the most-played coffee trend video (@mo.farns, 404k plays)." },
  { id: "53630625-c5fe-4283-865f-ebf34ad60109", pick: "coffee 2", note: "Death Wish chai 'This isn't your basic PSL' (Meta image ad, 73 days running)." },
  { id: "3af55a8a-09f6-4dae-9539-a876b2f40fa0", pick: "coffee 3", note: "Top @dunkin joke photo slideshow (215k plays)." },
  { id: "88cd0bac-07ec-4bb4-8aa9-c7a804e31669", pick: "sneakers 1", note: "Allbirds Meta ad 'Autumn means rain' (image)." },
  { id: "4440a870-3191-4587-a47f-6ab29854b56c", pick: "sneakers 2", note: "Allbirds Meta video with '30 days to return'." },
  { id: "58e2973b-531f-46f8-b9c6-283b720f6ac1", pick: "sneakers 3", note: "Top #sneaker #unboxing trend video (346k plays)." },
  { id: "a9fb7f06-26f3-492d-8948-9faa57a22729", pick: "skincare 1", note: "Top pimple-patch trend video (466k plays)." },
  { id: "94b50c1e-b7ba-4d92-8fe2-cc32bf3f1a5e", pick: "skincare 2", note: "La Roche-Posay Meta video, '48-hour hydration' + barrier repair (15 s cut)." },
  { id: "9eafee8c-1490-438d-afb0-8a65aeb7613d", pick: "skincare 3", note: "Closest match: no medicube ad is in the library; this is the top Korean-skincare testimonial in Creative Center (Anua, 22k likes)." },
];

const args = process.argv.slice(2);
const opt = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : null);
const dryRun = args.includes("--dry-run");
const force = args.includes("--force");
const cutsOnly = args.includes("--cuts-only");
const briefOnly = args.includes("--brief-only");
const fixSaved = args.includes("--fix-saved");
const framesOnly = args.includes("--frames");
const beatsOnly = args.includes("--beats");
const maxUsd = Number(opt("max-usd") ?? 5);

function targetClient() {
  const target = resolveTarget(args, process.env);
  console.log(targetLine(target));
  return createClient(target.url, target.key, { auth: { persistSession: false } });
}

async function ledger(db, externalId, costUsd, units) {
  const { error } = await db.from("workspace_cost_ledger").insert({
    client_workspace_id: null,
    provider: "openrouter",
    operation: "ad_breakdown",
    cost_usd: costUsd,
    external_id: externalId,
    units,
    basis: "reported",
  });
  if (error && error.code !== "23505") console.log(`  ! ledger write failed: ${error.message}`);
}

async function rowsToRun(db) {
  const cols = "id, category, source, advertiser, link, media_type, text, cta, days_running, plays, likes, engagement_rate, length_seconds, storage_paths, labels, unreadable_reason";
  if (args.includes("--all")) {
    const { data: saved, error: savedError } = await db.from("ad_breakdowns").select("ad_item_id");
    if (savedError) throw new Error(`read ad_breakdowns: ${savedError.message}`);
    const ids = (saved ?? []).map((s) => s.ad_item_id);
    const { data, error } = await db.from("ad_library_items").select(cols).in("id", ids);
    if (error) throw new Error(`read ad_library_items: ${error.message}`);
    return data ?? [];
  }
  if (args.includes("--picks") && args.includes("--production")) {
    throw new Error("--picks holds staging ids; on production pass --ids instead.");
  }
  if (args.includes("--picks") || opt("ids")) {
    const ids = opt("ids") ? opt("ids").split(",") : PICKS.map((p) => p.id);
    const { data, error } = await db.from("ad_library_items").select(cols).in("id", ids);
    if (error) throw new Error(`read ad_library_items: ${error.message}`);
    return ids.map((id) => data.find((r) => r.id === id)).filter(Boolean);
  }
  const top = Number(opt("top") ?? 0);
  if (!top) throw new Error("Pass --picks, --ids or --top N");
  const out = [];
  const { brands } = JSON.parse(await readFile(path.join(HERE, "brands.json"), "utf8"));
  for (const category of [...new Set(brands.map((b) => b.category))]) {
    const { data, error } = await db.from("ad_library_items").select(cols).eq("category", category).eq("media_type", "VIDEO").is("unreadable_reason", null).not("labels", "is", null);
    if (error) throw new Error(`read ad_library_items: ${error.message}`);
    // Engagement for posts (plays), days running for Meta ads (no plays): rank each on its own scale.
    const score = (r) => (r.plays != null ? Number(r.plays) : Number(r.days_running ?? 0) * 10_000);
    out.push(...data.filter((r) => r.storage_paths?.length).sort((a, b) => score(b) - score(a)).slice(0, top));
  }
  return out;
}

/** On-screen text start and end times from the ad's saved recipe, if it has one (for findCuts). */
async function savedTextTimes(db, adItemId) {
  const { data } = await db.from("ad_breakdowns").select("recipe").eq("ad_item_id", adItemId).maybeSingle();
  return (data?.recipe?.onScreenText ?? []).flatMap((t) => [t.startSec, t.endSec]).filter((t) => typeof t === "number" && t > 0);
}

/**
 * ENG-2019: cut one frame from the middle of each shot (video) or a small copy of each image
 * (still), upload it to `frames/<ad id>/<n>.jpg` in the private bucket, and return the recipe with
 * `shots[].frame` / `frames[].frame` set to that path. `local` are the ad's downloaded files, in
 * order. A frame that can't be cut or uploaded is left out (no `frame`), never a broken path.
 * Free: ffmpeg and storage only, no model call.
 */
export async function addFrames(db, adItemId, recipe, local, dir, { dryRun: dry = false } = {}) {
  const items = recipe.kind === "video" ? recipe.shots ?? [] : recipe.frames ?? [];
  const out = [];
  let made = 0;
  for (const item of items) {
    const { frame: _old, ...rest } = item;
    const file = path.join(dir, `frame-${item.n}.jpg`);
    let cut = null;
    if (recipe.kind === "video") {
      const mid = frameTimeSec(item);
      // A seek past the last decodable frame gives no picture: step back toward the shot's start.
      for (const t of [mid, Math.max(item.startSec ?? 0, mid - 0.3), item.startSec ?? 0]) {
        cut = await cutFrame(local[0], t, file, FRAME_WIDTH);
        if (cut) break;
      }
    } else if (local[item.n - 1]) {
      cut = await cutFrame(local[item.n - 1], null, file, FRAME_WIDTH);
    }
    if (!cut) {
      out.push(rest);
      continue;
    }
    const key = framePath(adItemId, item.n);
    if (!dry) {
      const { error } = await db.storage.from(BUCKET).upload(key, await readFile(cut), { contentType: "image/jpeg", upsert: true });
      if (error) {
        console.log(`  ! frame ${item.n} upload failed: ${error.message}`);
        out.push(rest);
        continue;
      }
    }
    made += 1;
    out.push({ ...rest, frame: key });
  }
  const next = recipe.kind === "video" ? { ...recipe, shots: out } : { ...recipe, frames: out };
  return { recipe: next, made, of: items.length };
}

/** Downloads an ad's stored files (at most 10) into `dir`, in order. */
export async function downloadStored(db, paths, dir) {
  const local = [];
  for (const [i, p] of paths.slice(0, 10).entries()) {
    const { data, error } = await db.storage.from(BUCKET).download(p);
    if (error) throw new Error(`stored file could not be read (${error.message})`);
    const f = path.join(dir, `${i}${path.extname(p)}`);
    await writeFile(f, Buffer.from(await data.arrayBuffer()));
    local.push(f);
  }
  return local;
}

async function breakdownOne(db, row, dir) {
  const paths = row.storage_paths ?? [];
  const local = await downloadStored(db, paths, dir);
  const isVideo = local[0]?.endsWith(".mp4");
  let measured;
  let content;
  if (isVideo) {
    const full = (await probeSeconds(local[0])) ?? row.length_seconds;
    const seconds = Math.min(full ?? MAX_SECONDS, MAX_SECONDS);
    // 0.3 / 0.2 / jump-cut tiers (findCuts). Falls back to the plain 0.3 pass if frames can't be read.
    const frames = await frameMeasures(local[0], seconds, dir);
    const found = frames ? findCuts(frames, { textTimes: await savedTextTimes(db, row.id) }) : null;
    const cuts = found?.cuts ?? (await sceneTimes(local[0], seconds)) ?? [];
    const shots = shotsFromCuts(cuts, seconds);
    const size = await probeSize(local[0]);
    const prepared = await prepare(local[0], dir, seconds);
    measured = {
      kind: "video", shots, lengthSeconds: seconds, fullLengthSeconds: full, cutsFound: cuts.length,
      aspect: size ? aspectOf(size.width, size.height) : null,
      cutDetection: found ? { method: "scene 0.3 + 0.2 with frame check + jump-cut pass", kept: found.kept, dropped: found.dropped } : { method: "scene 0.3 only" },
    };
    if (cutsOnly) return { measured };
    content = [
      { type: "video_url", video_url: { url: `data:video/mp4;base64,${(await readFile(prepared)).toString("base64")}` } },
      { type: "text", text: recipeUserPrompt(row, { shots, lengthSeconds: seconds, labels: row.labels }) },
    ];
  } else {
    measured = { kind: "still", frameCount: local.length };
    const mime = (f) => (f.endsWith(".png") ? "image/png" : f.endsWith(".webp") ? "image/webp" : "image/jpeg");
    content = [
      ...await Promise.all(local.map(async (f) => ({ type: "image_url", image_url: { url: `data:${mime(f)};base64,${(await readFile(f)).toString("base64")}` } }))),
      { type: "text", text: recipeUserPrompt(row, { frameCount: local.length, labels: row.labels }) },
    ];
  }
  let costUsd = 0;
  let raw = null;
  let requestId = null;
  for (let attempt = 0; attempt < 2 && !raw; attempt++) {
    const res = await callModel(content, { system: RECIPE_SYSTEM_PROMPT, maxTokens: 12000 });
    costUsd += res.cost;
    requestId = res.requestId;
    await ledger(db, res.requestId ?? `${row.id}:${Date.now()}`, res.cost, { model: MODEL_ID, adItemId: row.id });
    raw = extractJson(res.text);
  }
  if (!raw) throw new Error("the model's answer was not readable JSON (twice)");
  const built = { ...applyHandChecks(buildRecipe(raw, row, measured), row.id), measured: { ...measured, shots: undefined }, source: { adItemId: row.id, link: row.link, advertiser: row.advertiser, analysedFrom: "stored file", storagePaths: paths } };
  // ENG-2019: one frame per shot, from the stored file already on disk. Free.
  const { recipe } = await addFrames(db, row.id, built, local, dir);
  if (measured.fullLengthSeconds && measured.fullLengthSeconds > MAX_SECONDS) recipe.note = `Only the first ${MAX_SECONDS}s of ${measured.fullLengthSeconds}s were broken down.`;
  return { recipe, costUsd: Math.round(costUsd * 100000) / 100000, requestId };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = targetClient();
  const rows = await rowsToRun(db);
  if (framesOnly || beatsOnly) {
    // ENG-2019 backfill. Free: ffmpeg + storage, no model call. Only `shots[].frame` /
    // `frames[].frame` (--frames) and `structure.beats` context change; `updated_at` is not touched,
    // so a recipe review stays current.
    const { data: saved, error } = await db.from("ad_breakdowns").select("ad_item_id, recipe").in("ad_item_id", rows.map((r) => r.id));
    if (error) throw new Error(`read recipes: ${error.message}`);
    const snapshot = opt("snapshot");
    if (snapshot && !dryRun) {
      await writeFile(snapshot, JSON.stringify(saved, null, 2));
      console.log(`Saved the old recipes of ${saved.length} rows to ${snapshot}.`);
    }
    let frames = 0;
    for (const row of rows) {
      const old = saved?.find((s) => s.ad_item_id === row.id)?.recipe;
      if (!old) continue;
      let recipe = withBeatContext(old);
      let note = "";
      if (framesOnly) {
        const dir = await mkdtemp(path.join(tmpdir(), "a47-frames-"));
        try {
          const local = await downloadStored(db, row.storage_paths ?? [], dir);
          const res = await addFrames(db, row.id, recipe, local, dir, { dryRun });
          recipe = res.recipe;
          frames += res.made;
          note = ` ${res.made}/${res.of} frames.`;
        } catch (e) {
          console.log(`${row.id}: ! ${e.message.slice(0, 160)}`);
          continue;
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      }
      console.log(`${row.id} ${row.advertiser ?? ""}:${note} ${recipe.structure?.beats?.length ?? 0} beats.`);
      if (dryRun) continue;
      const { error: saveError } = await db.from("ad_breakdowns").update({ recipe }).eq("ad_item_id", row.id);
      if (saveError) throw new Error(`save ${row.id}: ${saveError.message}`);
    }
    console.log(`${dryRun ? "Dry run: nothing saved." : "Saved."}${framesOnly ? ` ${frames} frames.` : ""} No model calls, $0.`);
    process.exit(0);
  }
  if (briefOnly || fixSaved) {
    const { data: saved, error } = await db.from("ad_breakdowns").select("ad_item_id, recipe").in("ad_item_id", rows.map((r) => r.id));
    if (error) throw new Error(`read recipes: ${error.message}`);
    for (const row of rows) {
      const name = PICKS.find((p) => p.id === row.id)?.pick ?? row.id;
      const recipe = saved?.find((s) => s.ad_item_id === row.id)?.recipe;
      if (!recipe) {
        console.log(`${name}: no saved recipe`);
        continue;
      }
      if (fixSaved) {
        const { recipe: fixed, changes } = fixSavedRecipe(recipe);
        const shots = fixed.planAd.brief?.shots?.length ?? 0;
        console.log(`${name}: ${changes.length ? changes.join(" ") : "nothing to fix."} plan_ad: ${shots ? `${shots} shots` : "no shots"}.`);
        if (dryRun) continue;
        // The copy check is gone (ca9e1a9e), so no line is removed any more: copy_check_passed is true.
        const update = { recipe: fixed, summary: summariseRecipe(fixed, row), copy_check_passed: true };
        const { error: saveError } = await db.from("ad_breakdowns").update(update).eq("ad_item_id", row.id);
        if (saveError) throw new Error(`save ${name}: ${saveError.message}`);
        continue;
      }
      const planAd = planAdBrief(recipe);
      const shots = planAd.brief?.shots?.length ?? 0;
      console.log(`${name}: ${shots ? `${shots} shots` : "no shots"}. ${[...planAd.notes].join(" ")}`);
      if (dryRun) continue;
      // Only recipe.planAd changes; every other field is written back as it was read.
      const { error: saveError } = await db.from("ad_breakdowns").update({ recipe: { ...recipe, planAd } }).eq("ad_item_id", row.id);
      if (saveError) throw new Error(`save ${name}: ${saveError.message}`);
    }
    console.log(dryRun ? "Dry run: nothing saved." : fixSaved ? "Saved the fixed recipes. No model calls, $0." : "Saved recipe.planAd only. No model calls, $0.");
    process.exit(0);
  }
  const { data: done } = await db.from("ad_breakdowns").select("ad_item_id").in("ad_item_id", rows.map((r) => r.id));
  const doneIds = new Set((done ?? []).map((d) => d.ad_item_id));
  const todo = rows.filter((r) => force || cutsOnly || !doneIds.has(r.id));
  const estimate = todo.reduce((n, r) => n + EST_USD(r.media_type === "VIDEO" ? Math.min(r.length_seconds ?? 30, MAX_SECONDS) : 0, r.media_type === "VIDEO" ? 0 : (r.storage_paths?.length ?? 1)), 0);
  console.log(`${rows.length} ads, ${rows.length - todo.length} already broken down, ${todo.length} to do, about $${estimate.toFixed(2)} (cap $${maxUsd}).`);
  if (dryRun) process.exit(0);
  if (cutsOnly) {
    for (const row of todo.filter((r) => r.media_type === "VIDEO" && r.storage_paths?.length)) {
      const dir = await mkdtemp(path.join(tmpdir(), "a47-cuts-"));
      try {
        const { measured } = await breakdownOne(db, row, dir);
        console.log(`\n${row.id} ${row.advertiser ?? ""}: ${measured.shots.length} shots, ${measured.lengthSeconds}s, ${measured.aspect ?? "?"}`);
        console.log(`  shots start at ${measured.shots.map((x) => x.startSec).join(", ")}`);
        for (const c of measured.cutDetection.kept ?? []) console.log(`  + ${c.t}s ${c.why} (score ${c.score}, area ${c.area}, around ${c.around})`);
        for (const c of measured.cutDetection.dropped ?? []) console.log(`  - ${c.t}s ${c.why} (score ${c.score}, area ${c.area}, around ${c.around})`);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
    process.exit(0);
  }

  const day = new Date().toISOString().slice(0, 10);
  const outDir = path.join(ROOT, "scripts/test-output/ad-research/breakdowns", day);
  await mkdir(outDir, { recursive: true });
  const results = [];
  for (const row of todo) {
    const est = EST_USD(row.media_type === "VIDEO" ? Math.min(row.length_seconds ?? 30, MAX_SECONDS) : 0, row.media_type === "VIDEO" ? 0 : (row.storage_paths?.length ?? 1));
    if (spentSoFar() + est > maxUsd) {
      console.log(`Stopped: $${spentSoFar().toFixed(3)} spent; the next ad would pass the $${maxUsd} cap.`);
      break;
    }
    if (row.unreadable_reason || !row.storage_paths?.length) {
      console.log(`  ! ${row.link}: no stored file (${row.unreadable_reason ?? "none"})`);
      continue;
    }
    const dir = await mkdtemp(path.join(tmpdir(), "a47-breakdown-"));
    try {
      const { recipe, costUsd } = await breakdownOne(db, row, dir);
      const pick = PICKS.find((p) => p.id === row.id);
      if (pick) recipe.pick = pick;
      const summary = summariseRecipe(recipe, row);
      const { error } = await db.from("ad_breakdowns").upsert(
        {
          ad_item_id: row.id,
          recipe,
          summary,
          template_id: recipe.template.id,
          template_confidence: recipe.template.confidence,
          // The copy check was removed (10 Nov): nothing is taken out of "our version" any more. The
          // NOT NULL column stays for the staff Ads page, so new rows record that no line was removed.
          copy_check_passed: true,
          model: MODEL_ID,
          cost_usd: costUsd,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "ad_item_id" },
      );
      if (error) throw new Error(`save recipe: ${error.message}`);
      await writeFile(path.join(outDir, `${row.id}.json`), JSON.stringify({ recipe, summary, costUsd }, null, 2));
      results.push({ id: row.id, link: row.link, pick: pick?.pick ?? null, template: recipe.template.id, confidence: recipe.template.confidence, length: recipe.lengthSeconds, shots: recipe.shots.length || recipe.frames.length, hook: recipe.structure.hook, cta: recipe.structure.cta, oneLiner: recipe.ourVersion.oneLiner, costUsd });
      console.log(`\n${summary}\n  cost $${costUsd.toFixed(4)}`);
    } catch (e) {
      console.log(`  ! ${row.link}: ${e.message.slice(0, 200)}`);
      results.push({ id: row.id, link: row.link, error: e.message.slice(0, 200) });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  await writeFile(path.join(outDir, `run-${Date.now()}.json`), JSON.stringify({ spentUsd: spentSoFar(), results }, null, 2));
  console.log(`\nSpent $${spentSoFar().toFixed(4)} on ${MODEL_ID} for ${results.filter((r) => !r.error).length} recipes. Saved in ad_breakdowns (${args.includes("--production") ? "PRODUCTION" : "staging"}) and ${path.relative(ROOT, outDir)}.`);
}
