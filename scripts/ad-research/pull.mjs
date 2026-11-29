#!/usr/bin/env node
// ENG-1828: pull the ad library for the week-45 test brands through Apify.
//
//   node scripts/ad-research/pull.mjs --dry-run              # plan and cost, no calls
//   node scripts/ad-research/pull.mjs [--only coffee,bakery] # needs APIFY_TOKEN or APIFY_API_KEY
//
// Per brand, from brands.json:
//   - Meta Ad Library: active ads from each competitor's (and own) Facebook page.
//   - TikTok Creative Center: top ads in the brand's TikTok industry, last `periodDays`.
//   - Trends: the most-played recent TikTok posts for the brand's hashtags, and the
//     sounds they use. Dated, because trends go stale.
//
// Output goes to scripts/test-output/ad-research/<date>/ (gitignored). It holds other
// brands' ads: internal use only, never shown to clients, never committed.
// Video links from TikTok and Facebook are signed and expire within days.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const ACTOR = {
  meta: "apify~facebook-ads-scraper",
  tiktokAds: "datapeak~tiktok-creative-center",
  tiktokPosts: "clockworks~tiktok-scraper",
};
// Apify free-tier list prices per item, 3 Nov 2026. Used only for the estimate.
const PRICE = { metaAd: 0.0058, tiktokAd: 0.0015, tiktokPost: 0.0063 }; // post incl. 2 search filters
// The Creative Center actor logs in with a headless browser; each run costs about this much.
const TIKTOK_ADS_RUN_OVERHEAD = 0.05;

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
// --only takes one slug or a comma list (coffee,bakery).
const only = args.includes("--only")
  ? (args[args.indexOf("--only") + 1] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : null;
if (only && only.length === 0)
  throw new Error("--only needs a slug or a comma list, e.g. --only coffee,bakery");
// --sources profiles,trends reruns only those sources and keeps the other rows from
// today's saved file for the brand. Names: meta, tiktokAds, profiles, trends.
const SOURCE_ROWS = {
  meta: "meta_ad_library",
  tiktokAds: "tiktok_creative_center",
  profiles: "tiktok_competitor_profile",
  trends: "tiktok_trending_post",
};
const sources = args.includes("--sources")
  ? args[args.indexOf("--sources") + 1].split(",")
  : Object.keys(SOURCE_ROWS);
for (const s of sources) {
  if (!SOURCE_ROWS[s])
    throw new Error(
      `Unknown source "${s}" (use ${Object.keys(SOURCE_ROWS).join(", ")})`,
    );
}
const want = (s) => sources.includes(s);
const pulledAt = new Date().toISOString();
const day = pulledAt.slice(0, 10);

const config = JSON.parse(
  await readFile(path.join(HERE, "brands.json"), "utf8"),
);
const brands = config.brands.filter((b) => !only || only.includes(b.slug));
const unknown = (only ?? []).filter((s) => !config.brands.some((b) => b.slug === s));
if (unknown.length) throw new Error(`No brand with slug "${unknown.join(", ")}"`);
const limit = config.perSourceLimit;

const pagesFor = (brand) => [...brand.ownAccounts, ...brand.competitors];

// Pull by Facebook page URL: active ads from that page, any country and format. An Ad
// Library URL filtered to US (and/or video) by view_all_page_id returned 0-1 ads for
// pages with live ads when tested on 3 Nov, so the country is recorded per ad instead.
// For a US-only view, point facebookPage at the brand's US page (e.g. "Nespresso USA").
const metaStartUrl = (page) => page.facebookPage;
const pageCount = brands.reduce((n, b) => n + pagesFor(b).length, 0);
const estimate =
  pageCount * limit * PRICE.metaAd +
  brands.length *
    ((config.tiktokAdPool ?? limit) * PRICE.tiktokAd +
      TIKTOK_ADS_RUN_OVERHEAD) +
  brands.length * 2 * limit * PRICE.tiktokPost +
  brands.reduce((n, b) => n + (b.tiktokProfiles?.length ?? 0), 0) *
    limit *
    0.0037;

console.log(`Brands: ${brands.map((b) => b.slug).join(", ")}`);
console.log(`Meta Ad Library: ${pageCount} pages x ${limit} ads`);
console.log(
  `TikTok Creative Center: ${brands.filter((b) => b.tiktokIndustry).length} industries x ${config.tiktokAdPool ?? limit} top ads (filtered to ${limit})`,
);
console.log(
  `TikTok trends: ${brands.length} brands x 2 hashtags x ${limit} posts`,
);
console.log(`Estimated cost: about $${estimate.toFixed(2)}`);
if (dryRun) process.exit(0);

const token = process.env.APIFY_TOKEN || process.env.APIFY_API_KEY;
if (!token)
  throw new Error("Set APIFY_TOKEN or APIFY_API_KEY (see .env.example)");

const API = "https://api.apify.com/v2";
const headers = {
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
};

// Reads are safe to retry; Apify's gateway sometimes answers 502 on a long wait.
async function getJson(url, tries = 4) {
  for (let i = 1; ; i++) {
    const res = await fetch(url, { headers }).catch((e) => ({
      ok: false,
      status: e.message,
    }));
    if (res.ok) return res.json();
    if (i >= tries) throw new Error(`GET ${url} failed: ${res.status}`);
    await new Promise((r) => setTimeout(r, 2000 * i));
  }
}

// Start a run once (never re-sent, so a dropped connection can't pay twice), then poll it.
async function runActor(actor, input, maxUsd) {
  const res = await fetch(
    `${API}/acts/${actor}/runs?timeout=300&maxTotalChargeUsd=${maxUsd.toFixed(2)}`,
    { method: "POST", headers, body: JSON.stringify(input) },
  );
  if (!res.ok) {
    throw new Error(
      `${actor} failed to start: ${res.status} ${(await res.text()).slice(0, 300)}`,
    );
  }
  let run = (await res.json()).data;
  while (
    !["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"].includes(run.status)
  ) {
    run = (await getJson(`${API}/actor-runs/${run.id}?waitForFinish=60`)).data;
  }
  if (run.status !== "SUCCEEDED")
    console.log(`  ! ${actor} run ${run.id} ended ${run.status}`);
  spentUsd += run.usageTotalUsd ?? 0;
  const items = await getJson(
    `${API}/datasets/${run.defaultDatasetId}/items?clean=true`,
  );
  if (spentUsd > maxTotalUsd) {
    throw new Error(
      `Stopped: spent $${spentUsd.toFixed(2)}, over the $${maxTotalUsd} limit (--max-usd). Files for brands already finished are saved.`,
    );
  }
  return items;
}

// Whole-run spending stop, checked after every Apify run. Override with --max-usd 5.
const maxTotalUsd = args.includes("--max-usd")
  ? Number(args[args.indexOf("--max-usd") + 1])
  : 3;
let spentUsd = 0;

const base = (brand, source, searchedFor) => ({
  brand: brand.slug,
  category: brand.category,
  source,
  searchedFor,
  pulledAt,
  internalOnly: true,
});

function fromMeta(item, brand, page) {
  const s = item.snapshot ?? {};
  // Single-video ads keep the file on snapshot.videos; carousel/dynamic (DCO, DPA) ads on cards.
  const video =
    [...(s.videos ?? []), ...(s.cards ?? [])].find(
      (v) => v.videoHdUrl || v.videoSdUrl,
    ) ?? {};
  return {
    ...base(brand, "meta_ad_library", page.name),
    advertiser: item.pageName ?? s.pageName ?? null,
    link: item.adArchiveID
      ? `https://www.facebook.com/ads/library/?id=${item.adArchiveID}`
      : null,
    format: s.displayFormat ?? null,
    // What a viewer sees. DCO/DPA ads hold several cards: video if any card has one.
    mediaType:
      video.videoHdUrl || video.videoSdUrl
        ? "VIDEO"
        : s.images?.length ||
            s.cards?.some((c) => c.originalImageUrl || c.resizedImageUrl)
          ? "IMAGE"
          : null,
    videoUrl: video.videoHdUrl ?? video.videoSdUrl ?? null,
    text: s.body?.text ?? s.title ?? null,
    callToAction: s.ctaText ?? null,
    runningSince: item.startDateFormatted ?? null,
    platforms: item.publisherPlatform ?? null,
    countries: (item.targetedOrReachedCountries ?? []).join(" ") || null,
    raw: item,
  };
}

function fromTikTokAd(item, brand) {
  return {
    ...base(
      brand,
      "tiktok_creative_center",
      `industry ${brand.tiktokIndustry}`,
    ),
    advertiser: item.brandName ?? null,
    link: item.detailsUrl ?? null,
    format: item.objective ?? null,
    mediaType: "VIDEO",
    videoUrl: item.videoUrl ?? null,
    text: item.adTitle ?? null,
    lengthSeconds: item.videoDurationSeconds
      ? Math.round(Number(item.videoDurationSeconds))
      : null,
    ctr: item.ctr ?? null,
    likes: item.likes ?? null,
    raw: item,
  };
}

function fromTikTokPost(
  item,
  brand,
  searchedFor,
  source = "tiktok_trending_post",
) {
  const music = item.musicMeta ?? {};
  return {
    ...base(brand, source, searchedFor),
    advertiser: item.authorMeta?.name ?? null,
    link: item.webVideoUrl ?? null,
    text: item.text ?? null,
    // TikTok links say /video/ even for photo posts; isSlideshow tells them apart.
    mediaType:
      item.isSlideshow || item.slideshowImageLinks?.length
        ? "PHOTO SLIDESHOW"
        : "VIDEO",
    postedAt: item.createTimeISO ?? null,
    plays: item.playCount ?? null,
    lengthSeconds: item.videoMeta?.duration ?? null,
    sound: music.musicName
      ? `${music.musicName} · ${music.musicAuthor ?? ""}`.trim()
      : null,
    originalSound: music.musicOriginal ?? null,
    raw: item,
  };
}

// The sounds used most often across a brand's trending posts.
function topSounds(posts) {
  const counts = new Map();
  for (const p of posts) {
    if (!p.sound || p.originalSound) continue;
    const entry = counts.get(p.sound) ?? {
      sound: p.sound,
      posts: 0,
      plays: 0,
      example: p.link,
    };
    entry.posts += 1;
    entry.plays += p.plays ?? 0;
    counts.set(p.sound, entry);
  }
  return [...counts.values()].sort(
    (a, b) => b.posts - a.posts || b.plays - a.plays,
  );
}

const CSV_COLUMNS = [
  "brand",
  "category",
  "source",
  "searchedFor",
  "advertiser",
  "mediaType",
  "link",
  "text",
  "callToAction",
  "lengthSeconds",
  "ctr",
  "likes",
  "plays",
  "sound",
  "countries",
  "runningSince",
  "postedAt",
  "pulledAt",
];
const csvCell = (v) =>
  `"${String(v ?? "")
    .replace(/"/g, '""')
    .replace(/\s+/g, " ")}"`;
const toCsv = (rows) =>
  [
    CSV_COLUMNS.join(","),
    ...rows.map((r) => CSV_COLUMNS.map((c) => csvCell(r[c])).join(",")),
  ].join("\n");

const outDir = path.join(ROOT, "scripts/test-output/ad-research", day);
await mkdir(outDir, { recursive: true });

for (const brand of brands) {
  const rows = [];
  if (sources.length < Object.keys(SOURCE_ROWS).length) {
    const keepSources = Object.entries(SOURCE_ROWS)
      .filter(([name]) => !want(name))
      .map(([, row]) => row);
    const saved = await readFile(
      path.join(outDir, `${brand.slug}.json`),
      "utf8",
    )
      .then(JSON.parse)
      .catch(() => []);
    rows.push(
      ...saved.filter(
        (r) =>
          keepSources.includes(r.source) && !/\{\{[^}]*\}\}/.test(r.text ?? ""),
      ),
    );
    console.log(
      `  ${brand.slug}: kept ${rows.length} saved rows, rerunning ${sources.join(", ")}`,
    );
  }

  const warnings = [];

  // Run one at a time: the free Apify plan refuses parallel runs (HTTP 402).
  for (const page of want("meta") ? pagesFor(brand) : []) {
    const items = await runActor(
      ACTOR.meta,
      {
        startUrls: [{ url: metaStartUrl(page) }],
        resultsLimit: limit,
        activeStatus: "active",
      },
      limit * PRICE.metaAd + 0.05,
    );
    // Skip ads whose text still holds an unfilled template placeholder like
    // "{{product.brand}}": a broken ad on the advertiser's side.
    const all = items.filter(
      (i) =>
        i.adArchiveID &&
        !/\{\{[^}]*\}\}/.test(
          JSON.stringify(i.snapshot?.body ?? "") + (i.snapshot?.title ?? ""),
        ),
    );
    // Drop ads Meta says ran only outside the region. An empty country list is kept:
    // US brands' pages often report none.
    const found = all
      .filter((i) => {
        const c = i.targetedOrReachedCountries ?? [];
        return c.length === 0 || c.includes(config.region);
      })
      .map((i) => fromMeta(i, brand, page));
    if (found.length === 0)
      warnings.push(`Meta: no active ${config.region} ads for ${page.name}`);
    else if (found.length < all.length)
      warnings.push(
        `Meta: dropped ${all.length - found.length} non-${config.region} ads for ${page.name}`,
      );
    rows.push(...found);
  }

  // TikTok's industries are broad ("food and drink" for coffee), so pull a bigger pool
  // and keep English-looking ads whose title mentions the category. TikTok blocks this
  // actor's session now and then and it returns nothing, so try twice.
  // A brand with "tiktokIndustry": null skips this source. Coffee does: on 3 Nov it
  // cost about $2 in residential proxy for 0 on-topic ads.
  const pool = config.tiktokAdPool ?? limit;
  let ads = [];
  for (
    let attempt = 1;
    want("tiktokAds") &&
    brand.tiktokIndustry &&
    attempt <= 2 &&
    ads.length === 0;
    attempt++
  ) {
    ads = await runActor(
      ACTOR.tiktokAds,
      {
        mode: "topAds",
        region: config.region,
        period: config.periodDays,
        industry: brand.tiktokIndustry,
        maxItems: pool,
        fetchAdDetails: false,
      },
      pool * PRICE.tiktokAd + TIKTOK_ADS_RUN_OVERHEAD + 0.15,
    );
  }
  if (want("tiktokAds") && brand.tiktokIndustry && ads.length === 0)
    warnings.push("TikTok Creative Center: blocked twice, no top ads");
  const keywords = brand.adKeywords ?? [];
  const onTopic = (title) => {
    const t = (title ?? "").toLowerCase();
    const latin = t.replace(/[^\p{L}]/gu, "");
    const mostlyLatin =
      latin.length > 0 &&
      latin.replace(/[^a-z]/g, "").length / latin.length > 0.8;
    return (
      mostlyLatin &&
      (keywords.length === 0 || keywords.some((k) => t.includes(k)))
    );
  };
  const kept = ads.filter((i) => onTopic(i.adTitle)).slice(0, limit);
  if (ads.length > 0)
    console.log(
      `  TikTok top ads: kept ${kept.length} of ${ads.length} (English, mentions ${brand.category})`,
    );
  if (ads.length > 0 && kept.length < limit)
    warnings.push(
      `TikTok Creative Center: only ${kept.length} on-topic ads in the top ${ads.length}`,
    );
  rows.push(...kept.map((i) => fromTikTokAd(i, brand)));

  // Competitors' own TikTok accounts: their latest videos. Creative Center can't be
  // searched by keyword and its industries are broad, so this is the reliable view of
  // what peers push on TikTok. One run for all profiles (actor minimum cap $0.50).
  if (want("profiles") && brand.tiktokProfiles?.length) {
    const profileItems = await runActor(
      ACTOR.tiktokPosts,
      {
        profiles: brand.tiktokProfiles,
        profileSorting: "latest",
        resultsPerPage: limit,
        shouldDownloadVideos: false,
        shouldDownloadCovers: false,
      },
      Math.max(0.5, brand.tiktokProfiles.length * limit * PRICE.tiktokPost),
    );
    const peerPosts = profileItems
      .filter((i) => i.webVideoUrl)
      .map((i) =>
        fromTikTokPost(
          i,
          brand,
          `@${i.authorMeta?.name ?? "?"}`,
          "tiktok_competitor_profile",
        ),
      );
    const missing = brand.tiktokProfiles.filter(
      (h) =>
        !peerPosts.some(
          (p) => p.searchedFor.toLowerCase() === `@${h}`.toLowerCase(),
        ),
    );
    if (missing.length)
      warnings.push(`TikTok profiles with no videos: ${missing.join(", ")}`);
    rows.push(...peerPosts);
  }

  // Most-liked TikTok videos from the past month for each hashtag. One run for all of
  // them; this actor refuses a spending cap under $0.50, but the real cost is per post.
  const postItems = !want("trends")
    ? []
    : await runActor(
        ACTOR.tiktokPosts,
        {
          searchQueries: brand.trendHashtags.map((h) => `#${h}`),
          searchSection: "/video",
          videoSearchDateFilter: "PAST_MONTH",
          videoSearchSorting: "MOST_LIKED",
          resultsPerPage: limit,
          shouldDownloadVideos: false,
          shouldDownloadCovers: false,
        },
        Math.max(
          0.5,
          brand.trendHashtags.length * limit * PRICE.tiktokPost * 2,
        ),
      );
  const posts = postItems
    .filter((i) => i.webVideoUrl)
    .map((i) =>
      fromTikTokPost(i, brand, i.searchQuery ?? brand.trendHashtags.join(" ")),
    );
  if (want("trends") && posts.length === 0)
    warnings.push("TikTok trends: no posts from the past month");
  posts.sort((a, b) => (b.plays ?? 0) - (a.plays ?? 0));
  rows.push(...posts);

  const trends = {
    brand: brand.slug,
    pulledAt,
    sounds: topSounds(posts).map((s) => ({ ...s, whyRelevant: "" })),
    topPosts: posts
      .slice(0, 10)
      .map(({ raw, ...p }) => ({ ...p, whyRelevant: "" })),
  };

  await writeFile(
    path.join(outDir, `${brand.slug}.json`),
    JSON.stringify(rows, null, 2),
  );
  await writeFile(path.join(outDir, `${brand.slug}.csv`), toCsv(rows));
  if (want("trends")) {
    await writeFile(
      path.join(outDir, `${brand.slug}-trends.json`),
      JSON.stringify(trends, null, 2),
    );
  }

  const bySource = rows.reduce(
    (m, r) => ({ ...m, [r.source]: (m[r.source] ?? 0) + 1 }),
    {},
  );
  const advertisers = [
    ...new Set(
      rows
        .filter((r) => r.source === "meta_ad_library")
        .map((r) => r.advertiser),
    ),
  ];
  console.log(
    `${brand.slug}:`,
    bySource,
    `| Meta advertisers: ${advertisers.join(", ") || "none"}`,
    `| sounds: ${trends.sounds.length}`,
  );
  for (const w of warnings) console.log(`  ! ${w}`);
}

console.log(
  `\nSaved to ${path.relative(ROOT, outDir)}/ (internal use only, not committed)`,
);
