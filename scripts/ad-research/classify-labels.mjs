// ENG-1892: pure helpers for classify.mjs. What each ad-library row is (paid ad, brand post or
// trend post), whether it is an ad at all, and whether it shows famous people or known characters.
// No I/O, so they are unit tested in __tests__/classify-labels.test.ts.

/** Bump when the prompt or the saved shape changes, so a rerun relabels every row. */
export const CLASSIFY_VERSION = 1;

/** The row's type comes from where it was found. No model call. */
export const TYPE_BY_SOURCE = {
  meta_ad_library: "paid_ad",
  tiktok_creative_center: "paid_ad",
  tiktok_competitor_profile: "brand_post",
  tiktok_trending_post: "trend_post",
};

export function typeOf(source) {
  return TYPE_BY_SOURCE[source] ?? null;
}

const SOURCE_WORDS = {
  paid_ad: "a paid ad from an ad library",
  brand_post: "an organic post from a brand's own TikTok account",
  trend_post: "a popular TikTok post found under a trend hashtag, posted by anyone",
};

export const CLASSIFY_SYSTEM_PROMPT = `You check items in a creative research library of short videos and images.
Answer with ONE JSON object and nothing else:
{
  "isAd": true or false,
  "isAdReason": "one plain sentence, under 20 words, naming the product, brand, offer or call to action you saw, or saying none appears",
  "famousPeople": true or false,
  "famousNames": ["each famous person or known character, by name"],
  "confidence": 0 to 1
}
isAd: true when the item promotes something: it shows or names a product, brand or service, states an offer or price, or asks the viewer to buy, shop, visit, sign up or download. A brand counts only when it appears or is named in the video, image, on-screen text or caption; the account name alone does not count. false when there is no product, no brand, no offer and no call to action: a meme, joke loop, skit, vlog or trend clip that sells nothing.
famousPeople: true when the item shows a real famous person (celebrity, athlete, musician, well-known creator, public figure) or a known fictional character (cartoon, film, TV, book, game or meme character, or another company's mascot), real or AI-made, look-alike or voiced. Ordinary models, actors and creators you cannot name do not count. If you recognise a known character but are unsure of the name, give your best name and lower confidence. famousNames is [] when famousPeople is false.`;

/** The user message: the row's facts and what the detector already saw. */
export function classifyPrompt(row, { analysedFrom = "video" } = {}) {
  const labels = row.labels ?? {};
  const facts = {
    foundAs: SOURCE_WORDS[typeOf(row.source)] ?? row.source ?? null,
    account: row.advertiser ?? null,
    caption: row.text ? String(row.text).slice(0, 1500) : null,
    callToActionButton: row.cta ?? null,
    hashtagSearched: row.searched_for ?? null,
    mediaType: row.media_type ?? null,
    detectorSaw: {
      hook: labels.hook?.description ?? null,
      offer: labels.offer ?? null,
      trend: labels.trend ?? null,
    },
  };
  const what =
    analysedFrom === "video"
      ? "You see the video."
      : analysedFrom === "image"
        ? "You see the image(s)."
        : "There is no file, only these facts.";
  return `Item facts:\n${JSON.stringify(facts, null, 2)}\n\n${what} Check this item.`;
}

const bool = (v) => (v === true || v === "true" ? true : v === false || v === "false" ? false : null);

/**
 * The model's reply as the labels we save. An answer without a clear yes or no is an error, never
 * a guess: the row is retried on the next run instead.
 */
export function normaliseClassification(raw) {
  if (!raw || typeof raw !== "object") throw new Error("no JSON in the reply");
  const isAd = bool(raw.isAd);
  const famousPeople = bool(raw.famousPeople);
  if (isAd == null) throw new Error("reply has no isAd yes/no");
  if (famousPeople == null) throw new Error("reply has no famousPeople yes/no");
  const names = Array.isArray(raw.famousNames)
    ? [...new Set(raw.famousNames.map((n) => String(n ?? "").trim()).filter(Boolean))].slice(0, 6)
    : [];
  const reason = String(raw.isAdReason ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const confidence = Number(raw.confidence);
  return {
    isAd,
    isAdReason: reason || (isAd ? "Promotes a product or brand." : "No product, brand, offer or call to action."),
    famousPeople,
    famousNames: famousPeople ? names : [],
    classifyConfidence: Number.isFinite(confidence) ? Math.round(Math.max(0, Math.min(1, confidence)) * 100) / 100 : null,
  };
}

/** True when the row already has this version's labels, so a rerun skips it and pays nothing. */
export function isClassified(labels) {
  return (
    Boolean(labels) &&
    typeof labels.type === "string" &&
    typeof labels.isAd === "boolean" &&
    typeof labels.famousPeople === "boolean" &&
    labels.classifyVersion === CLASSIFY_VERSION
  );
}

/** The row's labels with the classification merged in. Keeps every detector label. */
export function mergeClassification(labels, source, result, meta) {
  return {
    ...(labels ?? {}),
    type: typeOf(source),
    isAd: result.isAd,
    isAdReason: result.isAdReason,
    famousPeople: result.famousPeople,
    famousNames: result.famousNames,
    classifyConfidence: result.classifyConfidence,
    classifiedFrom: meta.analysedFrom,
    classifyModel: meta.model,
    classifyVersion: CLASSIFY_VERSION,
    classifiedAt: meta.at,
  };
}

/** Rough USD for one row before the call: fixed prompt/reply plus video seconds watched. */
export function estimateUsd(row, { maxSeconds, usdPerSecond, usdPerCall, analysedFrom }) {
  const seconds = analysedFrom === "video" ? Math.min(row.length_seconds || maxSeconds, maxSeconds) : 0;
  return usdPerCall + seconds * usdPerSecond;
}
