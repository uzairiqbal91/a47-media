// ENG-1875: the pure half of the ad library ingest. Turns a pulled row (pull.mjs) into an
// `ad_library_items` row, maps detector formats to the ENG-1842 template ids, and plans the
// TikTok downloads. No I/O here, so it is unit tested without Apify, Supabase or a model.

import { mediaTypeOf } from "./detect-labels.mjs";

// The ad template ids in src/lib/ads/ad-templates.ts (AD_FORMAT_IDS) on
// fish/eng-1842-ad-template-style-library. Copied, not imported: that branch is not merged yet.
// When it is, import AD_FORMAT_IDS and delete this list.
export const AD_TEMPLATE_IDS = [
  "talking-head",
  "unboxing",
  "reaction",
  "before-and-after",
  "presenter",
  "motion",
  "versus",
  "problem",
  "reveal",
  "pov",
  "texture",
  "tutorial", // ENG-2008
];

// Detector format -> template id where the two name the same thing differently.
const DETECTOR_TO_TEMPLATE = { "before-after": "before-and-after" };

/**
 * The format to store: the template id where the detector's format has one, else the detector's
 * own name (slideshow, ugc-creator, other have no template yet). `templateId` is null then.
 */
export function templateFormat(detectorFormat) {
  const f = DETECTOR_TO_TEMPLATE[detectorFormat] ?? detectorFormat ?? "other";
  return { format: f, templateId: AD_TEMPLATE_IDS.includes(f) ? f : null };
}

export const SOURCES = [
  "meta_ad_library",
  "tiktok_creative_center",
  "tiktok_competitor_profile",
  "tiktok_trending_post",
];

/** The ad or post id the source itself uses. Null when there is none (the row is skipped). */
export function sourceAdIdOf(row) {
  const r = row.raw ?? {};
  const id =
    row.source === "meta_ad_library"
      ? (r.adArchiveID ?? r.adArchiveId)
      : row.source === "tiktok_creative_center"
        ? (r.adId ?? r.id ?? r.materialId)
        : (r.id ?? row.link?.match(/\/(?:video|photo)\/(\d+)/)?.[1]);
  return id == null || id === "" ? null : String(id);
}

const toDate = (v) => {
  if (v == null || v === "") return null;
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** When the ad started running (Meta) or the post was published (TikTok). */
export function startedAtOf(row) {
  const r = row.raw ?? {};
  return toDate(r.startDate ?? row.runningSince ?? row.postedAt ?? r.createTimeISO);
}

/** Whole days between the start and the pull. Null when either is unknown or the start is later. */
export function daysRunning(startedAt, pulledAt) {
  const s = toDate(startedAt);
  const p = toDate(pulledAt);
  if (!s || !p || p < s) return null;
  return Math.floor((p - s) / 86_400_000);
}

const num = (v) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/**
 * (likes + comments + shares + saves) / plays, to 4 decimals. Null without plays: Meta reports no
 * plays, and Creative Center reports likes only, so a rate there would be invented.
 * Missing counts count as zero. A partial object is valid.
 * @param {{ plays?: number|null, likes?: number|null, comments?: number|null, shares?: number|null, saves?: number|null }} stats
 */
export function engagementRate({ plays, likes, comments, shares, saves }) {
  if (!plays) return null;
  const engaged = [likes, comments, shares, saves].reduce((n, v) => n + (v ?? 0), 0);
  return Math.round((engaged / plays) * 10000) / 10000;
}

/** The engagement numbers a row carries, from TikTok's post fields or the pulled summary. */
export function statsOf(row) {
  const r = row.raw ?? {};
  const stats = {
    plays: num(r.playCount ?? row.plays),
    likes: num(r.diggCount ?? row.likes ?? r.likes),
    comments: num(r.commentCount),
    shares: num(r.shareCount),
    saves: num(r.collectCount),
  };
  return { ...stats, engagement_rate: engagementRate(stats) };
}

/** Number of versions of a Meta ad (Ad Library groups near-identical ads). TikTok has none. */
export function versionsOf(row) {
  if (row.source !== "meta_ad_library") return null;
  const n = num(row.raw?.collationCount);
  return n && n >= 1 ? n : 1;
}

/** One `ad_library_items` row (without storage paths and labels, which come later). */
export function toLibraryRow(row) {
  const source_ad_id = sourceAdIdOf(row);
  if (!source_ad_id || !SOURCES.includes(row.source)) return null;
  const started = startedAtOf(row);
  const platforms = row.raw?.publisherPlatform ?? row.platforms;
  return {
    category: row.category,
    advertiser: row.advertiser ?? null,
    source: row.source,
    source_ad_id,
    searched_for: row.searchedFor ?? null,
    link: row.link ?? null,
    media_type: mediaTypeOf(row),
    text: row.text ?? null,
    cta: row.callToAction ?? null,
    started_at: started ? started.toISOString() : null,
    days_running: daysRunning(started, row.pulledAt),
    versions: versionsOf(row),
    platforms: Array.isArray(platforms) ? platforms.map(String) : null,
    length_seconds: num(row.lengthSeconds),
    ...statsOf(row),
    pulled_at: row.pulledAt,
    raw: row.raw ?? null,
  };
}

/** Rows keyed by (source, source_ad_id), the last pull of the same ad winning. */
export function dedupe(rows) {
  const byKey = new Map();
  for (const r of rows) if (r) byKey.set(`${r.source}:${r.source_ad_id}`, r);
  return [...byKey.values()];
}

/**
 * Where a file goes in the `ad-library` bucket. `n` numbers a slideshow's images.
 * @param {number|null} [n]
 */
export function storagePathFor(row, ext, n = null) {
  const id = row.source_ad_id.replace(/[^A-Za-z0-9_-]/g, "_");
  return `${row.category}/${row.source}/${id}${n == null ? "" : `-${n}`}.${ext}`;
}

/** TikTok post links to download through Apify: posts with no stored file yet. */
export function tiktokPostsToDownload(rows, stored = new Set()) {
  return rows
    .filter(
      (r) =>
        (r.source === "tiktok_competitor_profile" || r.source === "tiktok_trending_post") &&
        r.link &&
        !stored.has(`${r.source}:${r.source_ad_id}`),
    )
    .map((r) => r.link);
}

/** The direct files of a Meta ad: its video, else its images (DCO cards included). */
export function metaFilesOf(raw) {
  const s = raw?.snapshot ?? {};
  const all = [...(s.videos ?? []), ...(s.cards ?? [])];
  const video = all.map((v) => v.videoHdUrl ?? v.videoSdUrl).find(Boolean);
  if (video) return { video, images: [] };
  const images = [
    ...(s.images ?? []).map((i) => i.originalImageUrl ?? i.resizedImageUrl),
    ...(s.cards ?? []).map((c) => c.originalImageUrl ?? c.resizedImageUrl),
  ].filter((u) => typeof u === "string" && /^https:\/\//.test(u));
  return { video: null, images: [...new Set(images)].slice(0, 10) };
}

/** Detector output -> what is stored on the row. Format mapped to the template ids. */
export function labelsForRow(label) {
  const { costUsd, ...rest } = label;
  const { format, templateId } = templateFormat(label.format);
  return { ...rest, format, detectorFormat: label.format, templateId };
}
