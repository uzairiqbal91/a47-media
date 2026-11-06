// ENG-1829: the pure half of the ad style detector. Vocabulary, prompt, and the parsing
// and normalising of the model's answer. No I/O here, so it is unit tested without a model.

// Formats: the /ads sample slugs first (src/components/ads/ads-content.ts SAMPLE_ADS, plus
// "reveal" from the week-45 research packs), then the extra kinds the ad library shows.
// "pov" and "texture" are Fish's ENG-1842 templates of the same name (ENG-1881 matches on them).
// Fish's template library is not tagged yet; when it is, rename here so both share one list.
export const FORMATS = [
  "presenter",
  "motion",
  "versus",
  "problem",
  "reveal",
  "unboxing",
  "before-after",
  "talking-head",
  "reaction",
  "pov",
  "texture",
  "slideshow",
  "ugc-creator",
  "other",
];

export const HOOK_TYPES = [
  "question",
  "bold-claim",
  "problem",
  "pov",
  "humour-meme",
  "price-offer",
  "before-after",
  "unboxing",
  "demonstration",
  "testimonial",
  "other",
];

export const OFFERS = [
  "sale-discount",
  "giveaway",
  "free-shipping",
  "bundle-price",
  "free-trial-returns",
  "limited-edition",
  "none",
];

export const PACES = ["slow", "medium", "fast"];

// Cuts per 10 seconds. A typical TikTok edit cuts every 1.5-2 s (5-7 per 10 s).
export const PACE_BANDS = { mediumFrom: 2, fastFrom: 5 };

const slug = (v) =>
  String(v ?? "")
    .toLowerCase()
    .trim()
    .replace(/[→>]/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// Names the model (or a human) tends to use for the same thing.
const FORMAT_ALIASES = {
  "presenter-testimonial": "presenter",
  "product-motion": "motion",
  "motion-graphics": "motion",
  "us-vs-them": "versus",
  vs: "versus",
  comparison: "versus",
  "problem-solution": "problem",
  "before-and-after": "before-after",
  "talking-heads": "talking-head",
  ugc: "ugc-creator",
  creator: "ugc-creator",
  "ugc-creator-style": "ugc-creator",
  "photo-slideshow": "slideshow",
  "product-reveal": "reveal",
  "point-of-view": "pov",
  "pov-moment": "pov",
  "first-person": "pov",
  "texture-macro": "texture",
  "macro-texture": "texture",
  "texture-asmr": "texture",
  asmr: "texture",
};

const HOOK_ALIASES = {
  "bold-statement": "bold-claim",
  claim: "bold-claim",
  humour: "humour-meme",
  humor: "humour-meme",
  "humor-meme": "humour-meme",
  meme: "humour-meme",
  price: "price-offer",
  offer: "price-offer",
  "before-and-after": "before-after",
  demo: "demonstration",
  review: "testimonial",
};

const OFFER_ALIASES = {
  sale: "sale-discount",
  discount: "sale-discount",
  bundle: "bundle-price",
  price: "bundle-price",
  "free-trial": "free-trial-returns",
  "free-returns": "free-trial-returns",
  returns: "free-trial-returns",
  "limited-drop": "limited-edition",
  limited: "limited-edition",
  "no-offer": "none",
  "": "none",
};

export function pick(value, allowed, aliases = {}, fallback = "other") {
  const s = slug(value);
  if (allowed.includes(s)) return s;
  const aliased = aliases[s];
  if (aliased && allowed.includes(aliased)) return aliased;
  return fallback;
}

export function paceFromCuts(cutsPer10s) {
  if (cutsPer10s == null || !Number.isFinite(cutsPer10s)) return null;
  if (cutsPer10s >= PACE_BANDS.fastFrom) return "fast";
  if (cutsPer10s >= PACE_BANDS.mediumFrom) return "medium";
  return "slow";
}

/** Cuts per 10 s from the scene-change timestamps ffmpeg found in the first `seconds`. */
export function cutsPer10s(cutTimes, seconds) {
  if (!seconds || seconds <= 0 || !Array.isArray(cutTimes)) return null;
  const cuts = cutTimes.filter((t) => t > 0.2 && t <= seconds).length;
  return Math.round((cuts / seconds) * 10 * 10) / 10;
}

/** Scene-change timestamps from ffmpeg `showinfo` stderr. */
export function parseSceneTimes(stderr) {
  return [...String(stderr).matchAll(/pts_time:([\d.]+)/g)].map((m) =>
    Number(m[1]),
  );
}

/** The model's JSON, tolerating code fences and prose around it. Null when there is none. */
export function extractJson(text) {
  if (!text) return null;
  const s = String(text);
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : s;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

const clamp01 = (n) => Math.max(0, Math.min(1, n));

/**
 * Turn the model's answer plus what we measured into one label row.
 * `measured`: { lengthSeconds, cutsPer10s } from ffprobe/ffmpeg (null when not measured).
 * `analysedFrom`: "video", "image" (a still: image ad or cover) or "text" (caption only).
 * @param {string|null} [mediaType]
 */
export function normaliseLabels(raw, measured = {}, analysedFrom = "video", mediaType = null) {
  const r = raw && typeof raw === "object" ? raw : {};
  const hook = r.hook && typeof r.hook === "object" ? r.hook : {};
  const trendRaw = typeof r.trend === "string" ? r.trend.trim() : "";
  const trend =
    !trendRaw || /^(null|none|n\/a|no trend)\.?$/i.test(trendRaw)
      ? null
      : trendRaw.slice(0, 120);

  const seconds = (v) => {
    const n = Number(v);
    return v != null && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  };
  const lengthSeconds =
    mediaType === "IMAGE" ? null : (seconds(measured.lengthSeconds) ?? seconds(r.lengthSeconds));

  // A cover frame or a caption cannot show how fast a video cuts, so only a watched
  // video may fall back to the model's own pace call.
  const measuredPace = paceFromCuts(measured.cutsPer10s);
  const guessedPace =
    analysedFrom === "video" && PACES.includes(slug(r.pace)) ? slug(r.pace) : null;
  // Images and slideshows have no cuts to measure: pace is n/a (null).
  const pace = mediaType === "IMAGE" || mediaType === "PHOTO SLIDESHOW" ? null : (measuredPace ?? guessedPace);

  let confidence = Number(r.confidence);
  confidence = Number.isFinite(confidence)
    ? clamp01(confidence > 1 ? confidence / 100 : confidence)
    : 0.5;
  // Without the video, hook and pace are partly guesses: an image caps at 0.6, text at 0.4.
  if (analysedFrom === "image") confidence = Math.min(confidence, 0.6);
  if (analysedFrom === "text") confidence = Math.min(confidence, 0.4);

  return {
    hook: {
      description: String(hook.description ?? "").trim().slice(0, 240) || null,
      type: pick(hook.type, HOOK_TYPES, HOOK_ALIASES),
    },
    mediaType,
    format: pick(r.format, FORMATS, FORMAT_ALIASES),
    lengthSeconds,
    pace,
    paceMeasured: pace != null && measuredPace != null,
    cutsPer10s: measured.cutsPer10s ?? null,
    offer: pick(r.offer, OFFERS, OFFER_ALIASES, "none"),
    trend,
    confidence: Math.round(confidence * 100) / 100,
    analysedFrom,
  };
}

/** USD for one OpenRouter completion: its reported cost, else tokens x list price. */
export function costOf(usage, price) {
  if (!usage) return 0;
  if (typeof usage.cost === "number") return usage.cost;
  const p = price ?? { prompt: 0, completion: 0 };
  return (
    (usage.prompt_tokens ?? 0) * p.prompt +
    (usage.completion_tokens ?? 0) * p.completion
  );
}

export const SYSTEM_PROMPT = `You label short-form video ads for a creative research library.
Answer with ONE JSON object and nothing else:
{
  "hook": { "description": "what happens and is said or shown in the first 2-3 seconds, under 25 words", "type": one of ${JSON.stringify(HOOK_TYPES)} },
  "format": one of ${JSON.stringify(FORMATS)},
  "pace": one of ${JSON.stringify(PACES)},
  "offer": one of ${JSON.stringify(OFFERS)},
  "trend": "the named trend or style it rides, e.g. \\"my coffee order\\", lowercase meme caption, collab drop, athlete moment, aesthetic routine, don't skip this step" or null,
  "confidence": 0 to 1
}
Format guide: presenter = a person presents or recommends the product to camera, scripted ad; talking-head = a person talks to camera, not product-led; ugc-creator = a creator's own-style post, phone-shot; motion = product shots, motion graphics or text animation with no presenter; versus = side-by-side or us-vs-them comparison; problem = opens on a problem, then the product solves it; before-after = shows a result change; reveal = builds to a product or result reveal; unboxing = opening packaging; reaction = reacting to something; pov = a first-person "pov: ..." moment the viewer steps into, usually captioned "pov:", with the product saving it; texture = macro or ASMR close-ups of the product's texture (a drop, a swatch, a pour, a squish) carry the ad, usually hands only; slideshow = still images or a photo carousel.
Offer means a concrete reason to buy now stated in the ad or caption. A clinical claim alone is "none". "Back for a limited time" is limited-edition.
Use the caption and metadata too. If a field is unclear, choose the closest value and lower confidence.`;

/** Timestamped speech lines from a WebVTT file, trimmed to `maxChars`. */
export function vttSnippet(vtt, maxChars = 1200) {
  if (!vtt) return null;
  const lines = [];
  let stamp = null;
  for (const line of String(vtt).split(/\r?\n/)) {
    const t = line.match(/^(\d{2}):(\d{2}):(\d{2})[.,]\d+\s+-->/);
    if (t) stamp = Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3]);
    else if (line.trim() && stamp != null && !/^(WEBVTT|NOTE)/.test(line)) {
      lines.push(`[${stamp}s] ${line.trim()}`);
      stamp = null;
    }
  }
  const text = lines.join("\n");
  return text ? text.slice(0, maxChars) : null;
}

export function userPrompt(row, measured = {}, extra = {}) {
  const meta = {
    source: row.source ?? null,
    advertiser: row.advertiser ?? null,
    caption: row.text ? String(row.text).slice(0, 1500) : null,
    callToAction: row.callToAction ?? null,
    lengthSeconds: measured.lengthSeconds ?? row.lengthSeconds ?? null,
    sound: row.sound ?? null,
    plays: row.plays ?? null,
    likes: row.likes ?? null,
    mediaType: mediaTypeOf(row),
    hashtags: row.raw?.hashtags?.map((h) => h.name).filter(Boolean).slice(0, 15) ?? null,
    speechTranscript: extra.transcript ?? null,
  };
  if (extra.stillOnly) {
    if (meta.mediaType === "IMAGE" || meta.mediaType === "PHOTO SLIDESHOW") {
      return `Ad metadata:\n${JSON.stringify(meta, null, 2)}\n\nThis ad is ${
        meta.mediaType === "IMAGE" ? "a still image" : "a photo slideshow; you see its first image"
      }, not a video. The hook is its headline or first image. Label this ad.`;
    }
    return `Ad metadata:\n${JSON.stringify(meta, null, 2)}\n\nYou see only the cover frame${
      extra.transcript ? " plus the speech transcript" : ""
    }, not the video. Infer the hook from the caption, cover text and the transcript's first seconds. Label this ad.`;
  }
  return `Ad metadata:\n${JSON.stringify(meta, null, 2)}\n\nLabel this ad.`;
}

/**
 * IMAGE, VIDEO or PHOTO SLIDESHOW. Rows pulled after ENG-1828 cffac5e carry `mediaType`;
 * older files are classified from the raw item the same way pull.mjs does.
 */
export function mediaTypeOf(row) {
  if (row.mediaType) return row.mediaType;
  if (row.raw?.isSlideshow || row.raw?.slideshowImageLinks?.length) return "PHOTO SLIDESHOW";
  if (row.videoUrl) return "VIDEO";
  const s = row.raw?.snapshot;
  if (s) {
    return s.images?.length || s.cards?.some((c) => c.originalImageUrl || c.resizedImageUrl)
      ? "IMAGE"
      : null;
  }
  return row.source?.startsWith("tiktok_") ? "VIDEO" : null;
}

/** The fetchable video file for a pulled row, or null (TikTok posts carry only a page link). */
export function videoUrlOf(row) {
  const candidates = [
    row.videoUrl,
    row.raw?.videoMeta?.downloadAddr,
    row.raw?.mediaUrls?.[0],
  ];
  return candidates.find((u) => typeof u === "string" && /^https:\/\//.test(u)) ?? null;
}

/** The automatic speech transcript TikTok attaches to a post, when there is one. */
export function subtitleUrlOf(row) {
  const links = row.raw?.videoMeta?.subtitleLinks ?? [];
  const best = links.find((l) => /^en/i.test(l.language ?? "")) ?? links[0];
  const url = best?.downloadLink;
  return typeof url === "string" && /^https:\/\/[^/]*tiktokcdn[^/]*\//.test(url) ? url : null;
}

/** A still image to fall back on when there is no video file (TikTok cover, ad thumbnail). */
export function coverUrlOf(row) {
  const s = row.raw?.snapshot ?? {};
  const candidates = [
    row.raw?.videoMeta?.coverUrl,
    row.raw?.videoMeta?.originalCoverUrl,
    row.raw?.coverUrl,
    row.raw?.coverImageUrl,
    ...(s.videos ?? []).map((v) => v.videoPreviewImageUrl),
    ...(s.images ?? []).map((i) => i.originalImageUrl ?? i.resizedImageUrl),
    ...(s.cards ?? []).map((c) => c.videoPreviewImageUrl ?? c.originalImageUrl),
  ];
  return candidates.find((u) => typeof u === "string" && /^https:\/\//.test(u)) ?? null;
}
