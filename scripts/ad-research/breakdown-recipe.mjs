// ENG-1881: the pure half of the ad breakdown. Turns one stored competitor ad (ENG-1875
// `ad_library_items`) plus what ffmpeg measured into a production recipe: shots with timings,
// transcript, on-screen text, sound, structure, template match, how to make each shot, and an
// "our version" brief that keeps the structure only. No I/O here, so it is unit tested without
// a model, Supabase or ffmpeg.

import { angleTemplateOf } from "./angle-tone-labels.mjs";
import { extractJson } from "./detect-labels.mjs";

// Fish's ENG-1842 templates (src/lib/ads/ad-templates.ts on fish/eng-1842-ad-template-style-library),
// reduced to what matching needs. Copied, not imported: that branch is not merged yet. When it is,
// build this from AD_TEMPLATES (cast, basedOn, beats[].job) and delete the copy.
export const TEMPLATES = [
  { id: "talking-head", name: "Talking head", cast: "one person", basedOn: "ugc_ad", jobs: ["hook", "problem", "demo", "offer", "cta"], bestFor: "One person tells the camera why they use it, product in hand from the first second." },
  { id: "unboxing", name: "Unboxing", cast: "hands only", basedOn: "ugc_ad", jobs: ["hook", "demo", "proof", "offer", "cta"], bestFor: "The parcel opens and the product comes out." },
  { id: "reaction", name: "Reaction", cast: "one person", basedOn: "ugc_ad", jobs: ["hook", "demo", "proof", "offer", "cta"], bestFor: "A first try caught on camera. The face sells the result." },
  { id: "before-and-after", name: "Before and after", cast: "one person", basedOn: "ugc_ad", jobs: ["hook", "problem", "demo", "proof", "cta"], bestFor: "A visible change. The result shows in the hook, then how." },
  { id: "presenter", name: "Presenter", cast: "one person", basedOn: "ugc_ad", jobs: ["hook", "demo", "demo", "offer", "cta"], bestFor: "A host gives three quick reasons." },
  { id: "motion", name: "Motion", cast: "none", basedOn: "product_hero", jobs: ["hook", "demo", "proof", "offer", "cta"], bestFor: "Product only: moving product shots and animated text, no presenter." },
  { id: "versus", name: "Versus", cast: "one person", basedOn: "ugc_ad", jobs: ["hook", "problem", "demo", "proof", "cta"], bestFor: "Side by side: the usual way against ours." },
  { id: "problem", name: "Problem and fix", cast: "one person", basedOn: "ugc_ad", jobs: ["hook", "problem", "demo", "proof", "cta"], bestFor: "Opens on a relatable problem, then the product fixes it." },
  { id: "reveal", name: "Reveal", cast: "none", basedOn: "product_hero", jobs: ["hook", "demo", "proof", "offer", "cta"], bestFor: "Builds up to the product reveal." },
  { id: "pov", name: "POV", cast: "one person", basedOn: "ugc_ad", jobs: ["hook", "demo", "proof", "offer", "cta"], bestFor: "First-person 'POV:' moment the viewer steps into." },
  { id: "texture", name: "Texture", cast: "hands only", basedOn: "product_hero", jobs: ["hook", "demo", "proof", "offer", "cta"], bestFor: "Macro texture and sensory close-ups of the product." },
  // ENG-2008: step-by-step how-tos had no template, so recipes forced them into before-and-after.
  { id: "tutorial", name: "Tutorial", cast: "hands only", basedOn: null, jobs: ["hook", "demo", "demo", "proof", "cta"], bestFor: "Teaches one thing step by step: the finished result first, then each step shown and captioned so the viewer can copy it." },
];
export const TEMPLATE_IDS = TEMPLATES.map((t) => t.id);

// The rest of Fish's ENG-1842 vocabulary that plan_ad accepts (ad-styles.ts, ad-hooks.ts,
// ad-templates.ts, plan-ad.ts on the same branch). Copied for the same reason as TEMPLATES: when
// that branch merges, import AD_STYLES, AD_HOOK_PATTERNS, AD_GOALS and the duration limits instead.
export const TEMPLATE_STYLES = {
  "talking-head": ["phone-ugc", "golden-hour", "green-screen"],
  unboxing: ["desk-flatlay", "phone-ugc"],
  reaction: ["phone-ugc", "lo-fi-meme"],
  "before-and-after": ["matched-cut", "phone-ugc"],
  presenter: ["clean-studio", "green-screen", "golden-hour"],
  motion: ["bold-motion", "clean-studio"],
  versus: ["matched-cut", "phone-ugc"],
  problem: ["phone-ugc", "lo-fi-meme"],
  reveal: ["bold-motion", "clean-studio"],
  pov: ["phone-ugc", "lo-fi-meme"],
  texture: ["clean-studio", "desk-flatlay"],
  tutorial: ["desk-flatlay", "phone-ugc", "clean-studio"],
};
export const STYLES = [
  { id: "phone-ugc", bestFor: "Looks like a real customer filmed it on their phone." },
  { id: "lo-fi-meme", bestFor: "Deadpan, a bit silly, built to be shared; pov or meme caption." },
  { id: "green-screen", bestFor: "A creator in front of a page, review or screenshot they talk about." },
  { id: "golden-hour", bestFor: "Lifestyle and outdoor. Warm, aspirational, still handheld." },
  { id: "desk-flatlay", bestFor: "Unboxings and texture shots where only hands show." },
  { id: "matched-cut", bestFor: "Before and after, and versus: both sides share one framing." },
  { id: "clean-studio", bestFor: "Premium products, presenters and texture macros. Calm, polished." },
  { id: "bold-motion", bestFor: "Product-only ads with energy: drops, spins, colour floods." },
];
export const STYLE_IDS = STYLES.map((s) => s.id);
export const GOALS = ["awareness", "sales", "leads"];
export const HOOK_PATTERNS = [
  { id: "H1", name: "POV moment", opening: "A moment they know, captioned \"pov: ...\". Product by second 2.", pairsWith: ["pov", "reaction", "problem"], goals: ["awareness"] },
  { id: "H2", name: "Offer first", opening: "The offer as a headline from frame 0. Product in hand by 2.5 s.", pairsWith: ["talking-head", "presenter", "motion"], goals: ["sales"] },
  { id: "H3", name: "Result first", opening: "The result the product promises, with a benefit headline.", pairsWith: ["before-and-after", "texture"], goals: ["sales", "awareness"] },
  { id: "H4", name: "Product in hand, mid-sentence", opening: "Someone already talking, product held to camera, word-by-word captions.", pairsWith: ["talking-head", "problem", "reaction"], goals: ["sales", "leads"], needsPerson: true },
  { id: "H5", name: "Bold claim", opening: "One short claim as a headline over the product.", pairsWith: ["motion", "reveal", "presenter"], goals: ["sales"] },
  { id: "H6", name: "Texture open", opening: "Slow macro of the product's texture. No words, one short caption.", pairsWith: ["texture", "unboxing"], goals: ["awareness"] },
  { id: "H7", name: "Brand tease", opening: "Brand art out of black, then the pack on a bold colour.", pairsWith: ["reveal"], goals: ["awareness"] },
  { id: "H8", name: "Mid-action", opening: "Opens in the middle of using the product.", pairsWith: ["presenter", "unboxing", "versus"], goals: ["awareness", "sales"] },
  { id: "H9", name: "Problem callout", opening: "Opens on the pain, with the product in reach.", pairsWith: ["problem", "versus", "before-and-after"], goals: ["leads", "sales"] },
];
export const HOOK_PATTERN_IDS = HOOK_PATTERNS.map((h) => h.id);
// plan_ad's lengths (src/lib/ads/ad-templates.ts AD_DURATION_MIN / AD_DURATION_MAX /
// AD_TEMPLATE_MAX_DEFAULT): a template with a 30 s `long` beat list (ENG-1951: talking head and
// presenter) goes to `max`, every other one to `templateMax`. Copied because this script runs under
// plain Node, which cannot load the app's TypeScript; breakdown-plan-ad-sync.test.ts fails if they drift.
export const PLAN_AD_DURATION = { min: 6, max: 30, templateMax: 20 };
export const PLAN_AD_LONG_TEMPLATES = ["talking-head", "presenter"];
export const planAdMaxSec = (templateId) => (PLAN_AD_LONG_TEMPLATES.includes(templateId) ? PLAN_AD_DURATION.max : PLAN_AD_DURATION.templateMax);
// plan_ad's brief field limits (adBriefSchema in src/app/api/mcp/route.ts on Fish's branch).
const PLAN_AD_MAX = { product: 120, hook: 200, problem: 200, cta: 120, person: 300 };

/**
 * ENG-1842's no-invented-claims rule, as the same word list Fish's plan-ad test uses. Our version
 * is written for a made-up test brand with no brief, so any number, price, rating or proof word in
 * it was made up by the model. Each word starts at a word boundary, so "hydrated" is not "rated"
 * (ENG-1944's `SHOT_CLAIM` is the same list).
 */
export const INVENTED_CLAIM = /\d|%|\$|£|€|\bstars?\b|\breview|\brated\b|\bratings?\b|\bclinically\b|\bproven\b|\bguarantee|#1|\bbest\b|\bpercent|\bdoctor|\bdermatologist/i;

export const OFFER_SLOT = "[offer from brief]";
export const CLAIM_SLOT = "[claim from brief]";
const AUTHORITY = String.raw`(?:dermatologists?|derms?|doctors?|dentists?|pharmacists?|experts?|scientists?|esthetician?s?|nutritionists?|baristas?)`;
// Order matters: the longest, most specific phrase is replaced first.
const CLAIM_PATTERNS = [
  { slot: OFFER_SLOT, kind: "offer", re: /(?:up to\s+)?\d+(?:[.,]\d+)?\s?%\s*(?:off|discount|savings?)\b/gi },
  { slot: OFFER_SLOT, kind: "offer", re: /(?:[$£€]\s?\d[\d.,]*|\d[\d.,]*\s?(?:dollars|usd|eur|gbp|aed)\b)(?:\s*off\b)?/gi },
  { slot: OFFER_SLOT, kind: "offer", re: /\b(?:half[- ]price|bogo|buy one,? get one(?: free)?|free shipping|free gift)\b/gi },
  { slot: CLAIM_SLOT, kind: "authority", re: new RegExp(String.raw`\b(?:(?:most|many|top|all)\s+)?${AUTHORITY}(?:\s+\w+){0,2}?\s+(?:recommend\w*|approved?|swear by|trust\w*|love|prefer\w*|choose|use)\b`, "gi") },
  { slot: CLAIM_SLOT, kind: "authority", re: new RegExp(String.raw`\b${AUTHORITY}[- ](?:recommended|approved|tested|formulated|developed)\b`, "gi") },
  { slot: CLAIM_SLOT, kind: "authority", re: /\b(?:clinically|dermatologically|scientifically)(?:\s+(?:proven|tested|shown))?\b|\b(?:proven|guaranteed|award[- ]winning|number one)\b|(?<![\w#])#\s?1\b/gi },
  { slot: CLAIM_SLOT, kind: "strength", re: /\b\d+(?:[.,]\d+)?\s?%\s*(?:pure\s+)?[a-z][\w-]*/gi },
  { slot: CLAIM_SLOT, kind: "duration", re: /\b\d+(?:[.,]\d+)?\s?[- ]?\s?(?:hours?|hrs?|h|days?|weeks?|wks?|months?|minutes?|mins?|seconds?|secs?|years?|yrs?)\b/gi },
  { slot: CLAIM_SLOT, kind: "rating", re: /\b\d(?:[.,]\d)?\s?(?:\/\s?5\s?)?stars?\b|\b\d[\d,.]*\s?[kKmM]?\+?\s+(?:reviews?|customers?|users?|sold|people)\b/gi },
  // "Step 2" is a sequence label, not a claim.
  { slot: CLAIM_SLOT, kind: "number", re: /\d+(?:[.,]\d+)?\s?%|(?<!\bstep\s?)\d[\d,.]*\+?/gi },
];

/**
 * The no-invented-claims rule for "our version" (ENG-1842 AD_CLAIM_RULE). Any number,
 * percentage, price, ingredient strength, duration ("24-hour") or authority ("dermatologists
 * recommend") that is not in the brand's brief is replaced with [offer from brief] or
 * [claim from brief], so a person fills it from the client's brief. Test brands have no brief.
 */
export function replaceClaims(text, { brief = "" } = {}) {
  if (text == null) return { text, replaced: [] };
  const inBrief = (s) => brief && words(brief).join(" ").includes(words(s).join(" "));
  const replaced = [];
  let out = String(text);
  for (const { slot, kind, re } of CLAIM_PATTERNS) {
    out = out.replace(re, (found) => {
      if (found.includes("[") || inBrief(found)) return found;
      replaced.push({ found: found.trim(), kind, as: slot });
      return slot;
    });
  }
  // One slot per run: "[offer from brief] [offer from brief]" -> one.
  out = out.replace(/(\[(?:offer|claim) from brief\])(?:\s*[,+&]?\s*\1)+/g, "$1");
  return { text: out, replaced };
}

/**
 * replaceClaims over every "our version" line that a viewer sees or hears. `person` is a casting
 * note ("a woman in her 20s"), never shown, so it is not checked.
 */
export function claimCheck(ourVersion, { brief = "" } = {}) {
  const replaced = [];
  const fix = (field, value) => {
    const r = replaceClaims(value, { brief });
    for (const x of r.replaced) replaced.push({ field, ...x });
    return r.text;
  };
  const ov = { ...ourVersion };
  for (const k of ["oneLiner", "hook", "problem", "cta"]) if (ov[k]) ov[k] = fix(k, ov[k]);
  ov.script = (ov.script ?? []).map((l) => ({ ...l, line: fix("script", l.line) }));
  ov.onScreen = (ov.onScreen ?? []).map((l) => ({ ...l, text: fix("onScreen", l.text) }));
  ov.shots = (ov.shots ?? []).map((l) => ({ ...l, shows: fix("shots", l.shows) }));
  return { ourVersion: ov, claimCheck: { replaced: replaced.length, lines: replaced, passed: replaced.length === 0 } };
}

export const CASTS = ["one person", "two people", "hands only", "none"];
export const BEAT_JOBS = ["hook", "problem", "demo", "proof", "offer", "cta"];
export const CAMERAS = ["close-up", "macro", "medium", "wide", "top-down", "handheld", "selfie", "tracking", "static", "screen-recording", "graphic"];
export const TRANSITIONS = ["hard cut", "jump cut", "match cut", "whip pan", "zoom", "dissolve", "swipe", "none"];
export const SOUND_SOURCES = ["original sound", "voiceover", "licensed music", "trending sound", "none"];
export const ENERGIES = ["low", "medium", "high"];

// What the app can make a shot with. Visible video models in src/lib/ai/ai-video-models.ts and
// the Power Studio templates in src/lib/power-studio/templates (4 Nov 2026). Every shot is generated:
// nobody films anything and no stock footage is bought (Ken, 10 Nov, ENG-2016 9b/9c).
export const MAKE_WITH = [
  "Power Studio: UGC Ad",
  "Power Studio: Product Hero",
  "Power Studio: Extend +5",
  "Seedance 2.5",
  "Kling 3.0",
  "Kling 3.0 Omni",
  "Gemini Omni Flash",
  "MiniMax H3 Reference",
  "Motion transfer",
  "Object swap",
  "AI image + motion",
  "Text card (edit only)",
];
// What a shot is made with when the model's answer is not one of MAKE_WITH (or is an old
// "Filmed" / "Stock footage"): the one model every ad is made with today (ENG-2016 9d).
export const MAKE_WITH_FALLBACK = "Seedance 2.5";

// Our made-up test brands (ENG-1828 brands.json has no names yet). The product is generic on purpose.
export const TEST_PRODUCTS = {
  coffee: "our test brand's bag of bold ground coffee",
  sneakers: "our test brand's everyday knit sneaker",
  skincare: "our test brand's barrier-repair moisturiser",
};

const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const str = (v, max = 240) => {
  const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
  return s ? s.slice(0, max) : null;
};
const slug = (v) => String(v ?? "").toLowerCase().trim().replace(/[^a-z0-9+ ]+/g, " ").replace(/\s+/g, " ").trim();
const oneOf = (v, allowed, fallback) => {
  const s = slug(v);
  return allowed.find((a) => slug(a) === s) ?? allowed.find((a) => s && slug(a).includes(s)) ?? allowed.find((a) => s.includes(slug(a))) ?? fallback;
};
const num = (v) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) ? n : null;
};

/**
 * Shots from ffmpeg's scene-change times: each cut starts a new shot. Cuts closer than `minShot`
 * are merged (flash frames, fades). More than `maxShots` keeps the longest-spaced cuts in order.
 */
export function shotsFromCuts(cutTimes, lengthSeconds, { minShot = 0.4, maxShots = 40 } = {}) {
  const length = num(lengthSeconds);
  if (!length || length <= 0) return [];
  let cuts = [...new Set((cutTimes ?? []).map(Number).filter((t) => Number.isFinite(t) && t > 0 && t < length))].sort((a, b) => a - b);
  const kept = [];
  for (const t of cuts) {
    const prev = kept.at(-1) ?? 0;
    if (t - prev >= minShot - 1e-6 && length - t >= minShot - 1e-6) kept.push(t);
  }
  cuts = kept;
  while (cuts.length + 1 > maxShots) {
    // Drop the cut that makes the shortest shot.
    let worst = 0;
    let worstLen = Infinity;
    for (let i = 0; i < cuts.length; i++) {
      const len = Math.min(cuts[i] - (cuts[i - 1] ?? 0), (cuts[i + 1] ?? length) - cuts[i]);
      if (len < worstLen) [worst, worstLen] = [i, len];
    }
    cuts.splice(worst, 1);
  }
  const edges = [0, ...cuts, length];
  return edges.slice(0, -1).map((start, i) => ({ n: i + 1, startSec: round(start, 2), endSec: round(edges[i + 1], 2) }));
}

/**
 * Cut detection in three tiers over ffmpeg's per-frame scene score (0-1) and a frame-difference
 * pass (ENG-1881 check 1). Phone ads cut between similar shots, so 0.3 alone missed most cuts.
 *   - score >= 0.3: a cut.
 *   - 0.2 to 0.3: a cut when the frames either side really differ (`softArea` of the picture
 *     changed), or when on-screen text starts or ends there.
 *   - 0.1 to 0.2: a jump cut on the same framing (same person, same background, a small jump)
 *     when `jumpArea` of the picture changed AND that is `jumpRatio` times more than any frame
 *     change near it. Ordinary motion (a pour, a hand) changes the frames around it too.
 * `area` is the share of the picture that changed (changedArea). Only local peaks count, so a
 * two-frame transition is one cut. Of two cuts closer than `minGapSec`, the stronger one stays.
 */
export const CUT_RULES = { hard: 0.3, soft: 0.2, jump: 0.1, softArea: 0.5, jumpArea: 0.35, jumpRatio: 3, peakFrames: 2, window: 6, textToleranceSec: 0.3, minGapSec: 0.4 };

/** Share (0-1) of `block`x`block` tiles whose mean brightness changed by more than `level` (0-255). */
export function changedArea(a, b, width, height, { block = 8, level = 12 } = {}) {
  const cols = Math.floor(width / block);
  const rows = Math.floor(height / block);
  if (!cols || !rows || a.length < width * height || b.length < width * height) return 0;
  let changed = 0;
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      let sum = 0;
      for (let y = by * block; y < (by + 1) * block; y++) {
        const row = y * width;
        for (let x = bx * block; x < (bx + 1) * block; x++) sum += Math.abs(a[row + x] - b[row + x]);
      }
      if (sum / (block * block) > level) changed++;
    }
  }
  return changed / (cols * rows);
}

/** ffmpeg `metadata=print:key=lavfi.scene_score` output -> [{ t, score }] in frame order. */
export function parseSceneScores(text) {
  const out = [];
  let t = null;
  for (const line of String(text ?? "").split("\n")) {
    const time = line.match(/pts_time:([\d.]+)/);
    if (time) t = Number(time[1]);
    const score = line.match(/lavfi\.scene_score=([\d.]+)/);
    if (score && t != null) out.push({ t, score: Number(score[1]) });
  }
  return out;
}

/**
 * frames: [{ t, score, area }] one per decoded frame, in order (`area` = changedArea with the
 * frame before). textTimes: seconds where on-screen text starts or ends, when known.
 * Returns the kept cut times and why each candidate was kept or dropped.
 * @param {Array<{ t: number, score: number, area?: number }>} frames
 * @param {{ textTimes?: number[], rules?: typeof CUT_RULES }} [options]
 * @returns {{ cuts: number[], kept: Array<{ t: number, why: string }>, dropped: Array<{ t: number, why: string }> }}
 */
export function findCuts(frames, { textTimes = [], rules = CUT_RULES } = {}) {
  const kept = [];
  const dropped = [];
  for (let i = 1; i < frames.length; i++) {
    const { t, score, area = 0 } = frames[i];
    if (!(score >= rules.jump)) continue;
    let peak = true;
    for (let j = Math.max(1, i - rules.peakFrames); j <= Math.min(frames.length - 1, i + rules.peakFrames); j++) {
      if (j !== i && (frames[j].score > score || (frames[j].score === score && j < i))) peak = false;
    }
    if (!peak) continue;
    let around = 0;
    for (let j = Math.max(1, i - rules.window); j <= Math.min(frames.length - 1, i + rules.window); j++) {
      if (Math.abs(j - i) > 1) around = Math.max(around, frames[j].area ?? 0);
    }
    const c = { t: round(t, 2), score: round(score, 2), area: round(area, 2), around: round(around, 2) };
    if (score >= rules.hard) kept.push({ ...c, why: "scene score 0.3" });
    else if (score >= rules.soft && area >= rules.softArea) kept.push({ ...c, why: "scene score 0.2, frames differ" });
    else if (score >= rules.soft && textTimes.some((x) => Math.abs(x - t) <= rules.textToleranceSec)) kept.push({ ...c, why: "scene score 0.2, on-screen text changes" });
    else if (area >= rules.jumpArea && area >= rules.jumpRatio * around) kept.push({ ...c, why: "jump cut, same framing" });
    else dropped.push({ ...c, why: area >= rules.jumpArea ? "motion: the frames around it change as much" : "too little of the picture changed" });
  }
  const spaced = [];
  for (const c of kept) {
    const last = spaced.at(-1);
    if (!last || c.t - last.t >= rules.minGapSec - 1e-6) spaced.push(c);
    else {
      const [stay, go] = c.score > last.score ? [c, last] : [last, c];
      spaced[spaced.length - 1] = stay;
      dropped.push({ ...go, why: `within ${rules.minGapSec}s of a stronger cut at ${stay.t}s` });
    }
  }
  dropped.sort((a, b) => a.t - b.t);
  return { cuts: spaced.map((c) => c.t), kept: spaced, dropped };
}

export const RECIPE_SYSTEM_PROMPT = `You break a competitor's short-form ad down into a production recipe, so a producer can make a NEW ad for our brand and product with the same structure.
Answer with ONE JSON object and nothing else. Times are seconds from the start of the ad.
{
  "cast": one of ${JSON.stringify(CASTS)},
  "shots": [ { "n": shot number as given, "shows": "what is in the shot, under 20 words", "camera": one of ${JSON.stringify(CAMERAS)}, "transition": how it leaves this shot, one of ${JSON.stringify(TRANSITIONS)} } ],
  "frames": [ { "n": image number, "layout": "where image, text and product sit, under 25 words", "text": "words on this image" } ],
  "transcript": [ { "startSec": n, "endSec": n, "speaker": "voiceover" | "to-camera" | "other", "text": "exact words spoken" } ],
  "onScreenText": [ { "startSec": n, "endSec": n, "text": "exact words shown", "style": "caption | headline | sticker | price | logo" } ],
  "props": [ "words printed on packaging, boxes, cups or other things in the shot (not overlays)" ],
  "sound": { "source": one of ${JSON.stringify(SOUND_SOURCES)}, "music": "style in a few words, or null", "effects": ["whoosh", ...], "energy": one of ${JSON.stringify(ENERGIES)} },
  "structure": {
    "hook": { "startSec": n, "endSec": n, "what": "what grabs attention, under 20 words" },
    "beats": [ { "job": one of ${JSON.stringify(BEAT_JOBS)}, "startSec": n, "endSec": n } ],
    "productMomentsSec": [n, ...],
    "offer": { "atSec": n or null, "what": "the reason to buy now, or null" },
    "cta": { "atSec": n or null, "what": "the call to action, or null" }
  },
  "template": { "id": one of ${JSON.stringify(TEMPLATE_IDS)} or null, "confidence": 0 to 1, "why": "under 20 words" },
  "howToMake": [ { "n": shot or image number, "with": one of ${JSON.stringify(MAKE_WITH)} (every shot is generated: nothing is filmed and no stock footage is used), "note": "under 15 words, how to generate it" } ],
  "ourVersion": {
    "oneLiner": "the new ad in one sentence",
    "goal": one of ${JSON.stringify(GOALS)} (what the competitor ad is trying to do),
    "hookPattern": one of ${JSON.stringify(HOOK_PATTERN_IDS)} (the opening closest to the competitor's hook) or null,
    "style": one of ${JSON.stringify(STYLE_IDS)} (the footage look closest to the competitor's),
    "hook": "our opening line or caption, under 15 words",
    "problem": "the problem our product solves, under 12 words, or null",
    "person": "who is on camera in our version, a generic description (age, look, clothes), or null",
    "script": [ { "startSec": n, "endSec": n, "line": "new words to say" } ],
    "onScreen": [ { "startSec": n, "endSec": n, "text": "new on-screen words" } ],
    "shots": [ { "n": n, "startSec": n, "endSec": n, "shows": "our shot" } ],
    "cta": "our call to action"
  }
}
Rules:
- Shots: describe exactly the shots you are given, one entry per shot number, in order. Their timings were measured from real cuts; do not change them.
- For a still image or slideshow there are no shots: fill "frames" (one per image) and leave "shots" and "transcript" empty.
- Transcript and onScreenText copy the competitor's words exactly; that is the record of what they did. onScreenText is only text added in the edit (captions, stickers, end cards). Words printed on a product, box or cup go in "props".
- An end card counts: list every line of text on it.
- "ourVersion" is for OUR brand and product (given below): "our product" is the product being advertised. Keep the structure, timing and shot types. It may reuse the competitor's lines and brand or product names where they fit. No real people, no reuse of their footage. Leave ourVersion.shots empty for a still.
- "ourVersion" states no fact about our product: no numbers, prices, discounts, ratings, reviews, stats or proof words ("clinically", "proven", "best", "#1", "guarantee"). Our offer and any claim come from the client's brief later: where the structure needs one, write "[offer from brief]" or "[claim from brief]". Never a number, percentage, price, ingredient strength, duration ("24-hour") or authority ("dermatologists recommend").
- Template guide: ${TEMPLATES.map((t) => `${t.id} = ${t.bestFor}`).join(" ")}
- Hook guide: ${HOOK_PATTERNS.map((h) => `${h.id} ${h.name} = ${h.opening}`).join(" ")}
- Style guide: ${STYLES.map((s) => `${s.id} = ${s.bestFor}`).join(" ")}
- If something is not in the ad, use null or an empty list. Do not invent speech.`;

/**
 * @param {{ category?: string, source?: string, advertiser?: string | null, media_type?: string, text?: string | null, cta?: string | null, days_running?: number | null, plays?: number | null }} row
 * @param {{ shots?: Array<{ n?: number, startSec: number, endSec: number }>, lengthSeconds?: number | null, frameCount?: number, labels?: { hook?: unknown, format?: unknown, pace?: unknown, offer?: unknown, trend?: unknown } | null }} [measured]
 */
export function recipeUserPrompt(row, { shots = [], lengthSeconds = null, frameCount = 0, labels = null } = {}) {
  const meta = {
    category: row.category,
    source: row.source,
    advertiser: row.advertiser,
    mediaType: row.media_type,
    caption: row.text ? String(row.text).slice(0, 1500) : null,
    callToActionButton: row.cta ?? null,
    lengthSeconds,
    daysRunning: row.days_running ?? null,
    plays: row.plays ?? null,
    detectorLabels: labels ? { hook: labels.hook, format: labels.format, pace: labels.pace, offer: labels.offer, trend: labels.trend, angle: labels.angle?.value } : null,
  };
  const ours = TEST_PRODUCTS[row.category] ?? "our test brand's product";
  const body = shots.length
    ? `Measured shots (from ffmpeg cut detection):\n${shots.map((s) => `${s.n}: ${s.startSec}-${s.endSec}s`).join("\n")}`
    : `This ad is ${frameCount > 1 ? `a slideshow of ${frameCount} images, shown in order` : "a single still image"}. Fill "frames".`;
  return `Ad metadata:\n${JSON.stringify(meta, null, 2)}\n\n${body}\n\nOur brand: a made-up ${row.category} test brand. Our product: ${ours}.\nBreak this ad down.`;
}

const timed = (items, length, textKey, max = 300, extra = () => ({})) =>
  (Array.isArray(items) ? items : [])
    .map((x) => {
      const startSec = num(x?.startSec);
      const endSec = num(x?.endSec);
      const text = str(x?.[textKey], max);
      if (!text) return null;
      const clamp = (t) => (t == null ? null : round(Math.max(0, length ? Math.min(length, t) : t), 1));
      return { startSec: clamp(startSec), endSec: clamp(endSec), [textKey]: text, ...extra(x) };
    })
    .filter(Boolean);

/**
 * @typedef {{ n?: number, startSec: number, endSec: number, shows?: string, camera?: string, transition?: string }} MeasuredShot
 * @typedef {{ startSec: number | null, endSec: number | null, speaker?: string, text?: string, line?: string, shows?: string, n?: number | null }} TimedLine
 * @typedef {{ n: number | null, with: string, note: string | null }} HowToMake
 * @typedef {{
 *   kind: string,
 *   lengthSeconds: number | null,
 *   cast: string | null,
 *   shots: MeasuredShot[],
 *   frames: Array<{ n: number, layout: string, text: string | null }>,
 *   transcript: TimedLine[],
 *   howToMake: HowToMake[],
 *   ourVersion: {
 *     hook: string | null,
 *     oneLiner: string | null,
 *     hookPattern: string | null,
 *     style: string | null,
 *     goal: string | null,
 *     cta: string | null,
 *     product?: string | null,
 *     script: TimedLine[],
 *     onScreen: TimedLine[],
 *   },
 *   structure: { hook: { what: string | null }, beats: Array<{ job: string | null, endSec: number | null }> },
 *   sound: { source: string, energy: string | null, music: string | null },
 *   modelTemplate: { id: string | null, confidence: number },
 * }} NormalRecipe
 * @typedef {{ startSec: number, endSec: number, action: string, camera: string, onScreen?: string, image?: string }} PlanShot
 * @typedef {{
 *   template: string,
 *   style?: string,
 *   durationSec?: number,
 *   goal?: string,
 *   hook?: string,
 *   hookPattern?: string,
 *   person?: string,
 *   product?: string,
 *   shots?: PlanShot[],
 *   keep?: string[],
 * }} PlanBrief
 * @typedef {{
 *   brief: PlanBrief | null,
 *   fillFromBrief: string[],
 *   removed: Array<{ field: string, line: string, reason: string }>,
 *   notes: string[],
 *   notCarried: string[],
 * }} PlanAdResult
 */

/**
 * The model's answer + what we measured -> the stored recipe. Shot timings always come from
 * `shots` (measured), never from the model. `kind` is "video" or "still".
 * @param {unknown} raw
 * @param {{ shots?: MeasuredShot[], lengthSeconds?: number | null, kind?: string, frameCount?: number }} [measured]
 * @returns {NormalRecipe}
 */
export function normaliseRecipe(raw, { shots = [], lengthSeconds = null, kind = "video", frameCount = 0 } = {}) {
  const r = raw && typeof raw === "object" ? raw : {};
  const length = kind === "still" ? null : num(lengthSeconds);
  const byN = new Map((Array.isArray(r.shots) ? r.shots : []).map((s, i) => [num(s?.n) ?? i + 1, s]));
  const recipeShots =
    kind === "video"
      ? shots.map((s) => {
          const m = byN.get(s.n) ?? {};
          return {
            ...s,
            shows: str(m.shows, 200) ?? "not described",
            camera: oneOf(m.camera, CAMERAS, "static"),
            transition: s.n === shots.length ? "none" : oneOf(m.transition, TRANSITIONS, "hard cut"),
          };
        })
      : [];
  const frames =
    kind === "still"
      ? Array.from({ length: Math.max(1, frameCount) }, (_, i) => {
          const f = (Array.isArray(r.frames) ? r.frames : []).find((x) => num(x?.n) === i + 1) ?? r.frames?.[i] ?? {};
          return { n: i + 1, layout: str(f.layout, 240) ?? "not described", text: str(f.text, 400) };
        })
      : [];

  const s = r.structure && typeof r.structure === "object" ? r.structure : {};
  const at = (v) => {
    const t = num(v);
    return t == null ? null : round(Math.max(0, length ? Math.min(length, t) : t), 1);
  };
  const beats = (Array.isArray(s.beats) ? s.beats : [])
    .map((b) => ({ job: oneOf(b?.job, BEAT_JOBS, null), startSec: at(b?.startSec), endSec: at(b?.endSec) }))
    .filter((b) => b.job);
  const sound = r.sound && typeof r.sound === "object" ? r.sound : {};
  const tpl = r.template && typeof r.template === "object" ? r.template : {};
  let modelConfidence = num(tpl.confidence) ?? 0.5;
  if (modelConfidence > 1) modelConfidence /= 100;
  const ov = r.ourVersion && typeof r.ourVersion === "object" ? r.ourVersion : {};

  return {
    kind,
    lengthSeconds: length == null ? null : round(length, 1),
    cast: oneOf(r.cast, CASTS, null),
    shots: recipeShots,
    frames,
    transcript: kind === "video" ? timed(r.transcript, length, "text", 300, (x) => ({ speaker: ["voiceover", "to-camera"].includes(x?.speaker) ? x.speaker : "other" })) : [],
    onScreenText: timed(r.onScreenText, length, "text"),
    props: (Array.isArray(r.props) ? r.props : []).map((p) => str(p, 120)).filter(Boolean).slice(0, 20),
    sound: {
      source: kind === "still" ? "none" : oneOf(sound.source, SOUND_SOURCES, "none"),
      music: str(sound.music, 120),
      effects: (Array.isArray(sound.effects) ? sound.effects : []).map((e) => str(e, 40)).filter(Boolean).slice(0, 10),
      energy: kind === "still" ? null : oneOf(sound.energy, ENERGIES, "medium"),
    },
    structure: {
      hook: { startSec: at(s.hook?.startSec) ?? 0, endSec: at(s.hook?.endSec), what: str(s.hook?.what, 200) },
      beats,
      productMomentsSec: (Array.isArray(s.productMomentsSec) ? s.productMomentsSec : []).map(at).filter((t) => t != null),
      offer: { atSec: at(s.offer?.atSec), what: str(s.offer?.what, 200) },
      cta: { atSec: at(s.cta?.atSec), what: str(s.cta?.what, 200) },
      lengthSeconds: length == null ? null : round(length, 1),
    },
    modelTemplate: { id: TEMPLATE_IDS.includes(tpl.id) ? tpl.id : null, confidence: round(Math.max(0, Math.min(1, modelConfidence)), 2), why: str(tpl.why, 200) },
    howToMake: (Array.isArray(r.howToMake) ? r.howToMake : [])
      .map((h) => ({ n: num(h?.n), with: oneOf(h?.with, MAKE_WITH, MAKE_WITH_FALLBACK), note: str(h?.note, 120) }))
      .filter((h) => h.n != null),
    ourVersion: {
      oneLiner: str(ov.oneLiner, 300),
      goal: GOALS.includes(slug(ov.goal)) ? slug(ov.goal) : null,
      hookPattern: HOOK_PATTERN_IDS.find((id) => id === String(ov.hookPattern ?? "").trim().toUpperCase()) ?? null,
      style: STYLE_IDS.includes(String(ov.style ?? "").trim().toLowerCase()) ? String(ov.style).trim().toLowerCase() : null,
      hook: str(ov.hook, PLAN_AD_MAX.hook),
      problem: str(ov.problem, PLAN_AD_MAX.problem),
      person: str(ov.person, PLAN_AD_MAX.person),
      script: timed(ov.script, length, "line"),
      onScreen: timed(ov.onScreen, length, "text"),
      shots: kind === "video" ? timed(ov.shots, length, "shows", 300, (x) => ({ n: num(x?.n) })) : [],
      cta: str(ov.cta, 120),
    },
  };
}

export const parseRecipe = (text, measured) => normaliseRecipe(extractJson(text), measured);

/** Longest common subsequence length, for comparing beat orders. */
function lcs(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[a.length][b.length];
}

/**
 * The closest ENG-1842 template. Combines the model's pick (55%), the labels' template (20%: the
 * ENG-1829 detector's template id, or the ENG-2008 angle's template when the angle is at least 0.6
 * sure, see angle-tone-labels.mjs ANGLE_TEMPLATE), who is on screen (15%) and the order of beats
 * (10%). Stills score at 70%: every template is a video. Below 0.25 nothing is close enough and `id` is null.
 * @param {NormalRecipe} recipe
 * @param {string | null} [detectorTemplateId]
 * @param {string | null} [angleTemplateId]
 * @returns {{ id: string | null, name: string | null, confidence: number, why: string | null, runnerUp: { id: string | null } | null }}
 */
export function matchTemplate(recipe, detectorTemplateId = null, angleTemplateId = null) {
  const jobs = [...new Set(recipe.structure?.beats?.map((b) => b.job) ?? [])];
  const scored = TEMPLATES.map((t) => {
    const model = recipe.modelTemplate?.id === t.id ? recipe.modelTemplate.confidence : 0;
    const detector = detectorTemplateId === t.id || angleTemplateId === t.id ? 1 : 0;
    const cast = recipe.cast && recipe.cast === t.cast ? 1 : 0;
    const order = jobs.length ? lcs(jobs, [...new Set(t.jobs)]) / Math.max(jobs.length, new Set(t.jobs).size) : 0;
    let score = 0.55 * model + 0.2 * detector + 0.15 * cast + 0.1 * order;
    if (recipe.kind === "still") score *= 0.7;
    return { id: t.id, name: t.name, score: round(score, 2), parts: { model, detector, cast, order: round(order, 2) } };
  }).sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  return {
    id: best.score >= 0.25 ? best.id : null,
    name: best.score >= 0.25 ? best.name : null,
    confidence: best.score,
    runnerUp: next ? { id: next.id, confidence: next.score } : null,
    why: recipe.modelTemplate?.why ?? null,
    parts: best.parts,
  };
}

/** Words for comparing text: lowercase, apostrophes dropped, everything else a space. */
export function words(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[’‘`']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

// plan_ad's `shots` input (ENG-1944, `AdShot` and its rules in src/lib/ads/plan-ad.ts). Copied, not
// imported: this script runs under plain Node, which cannot load the app's TypeScript `@/` imports.
// breakdown-plan-ad-sync.test.ts fails if these drift from AD_SHOT_MIN_SEC / AD_SHOTS_MAX.
export const PLAN_AD_SHOT = { minSec: 0.4, max: 40, action: 300, camera: 120, onScreen: 120 };
// Timed lines and product moments are rounded to 0.1 s; measured cuts to 0.01 s. A time belongs to
// the shot it falls in after this nudge, so a line at 3.2 s goes with the shot that starts at 3.17 s.
const NUDGE = 0.05;
const shotAt = (shots, t) => shots.find((s, i) => t + NUDGE >= s.startSec && (t + NUDGE < s.endSec || i === shots.length - 1));
const hasSlot = (text) => text.includes(OFFER_SLOT) || text.includes(CLAIM_SLOT);

/**
 * The recipe's measured shots -> plan_ad's `shots`, or why they cannot go in. Each shot keeps its
 * measured start and end and camera; the action is "our version" of that shot (claim-checked),
 * never the competitor's description. On-screen text is "our version"'s line that
 * starts in the shot; a line with an offer or claim slot stays out. A shot shows the product when a
 * product moment falls in it or our version names "our" product. The checks are plan_ad's, run on
 * the shots as plan_ad will fit them to `durationSec`, so plan_ad never falls back on a brief from here.
 */
export function planAdShots(recipe, brief) {
  const measured = recipe.shots ?? [];
  if (measured.length < 2) return { why: "the ad is one continuous shot, so the template's beats give plan_ad more to work with" };
  if (measured.length > PLAN_AD_SHOT.max) return { why: `${measured.length} shots is more than plan_ad's ${PLAN_AD_SHOT.max}` };
  const ov = recipe.ourVersion ?? {};
  const briefWords = [brief.product, brief.hook, brief.problem, brief.cta, brief.person].filter(Boolean).map((w) => w.toLowerCase()).sort((a, b) => b.length - a.length);
  // The claim word plan_ad would find, after it takes out the brief's own words and "Step 2".
  const claims = (text) => briefWords.reduce((rest, w) => rest.split(w).join(" "), text.toLowerCase()).replace(/\bstep \d+\b/g, " ").match(INVENTED_CLAIM)?.[0];
  const notes = [];

  const shots = [];
  for (const s of measured) {
    const own = (ov.shots ?? []).find((x) => x.n === s.n);
    if (!own?.shows) return { why: `our version has no shot ${s.n}` };
    if (hasSlot(own.shows)) return { why: `our version of shot ${s.n} needs an offer or claim from the client's brief` };
    const word = claims(own.shows);
    if (word) return { why: `plan_ad's claim check finds "${word}" in our version of shot ${s.n} ("${own.shows}")` };
    const line = (ov.onScreen ?? []).find((l) => l.startSec != null && shotAt(measured, l.startSec) === s && !hasSlot(l.text) && !claims(l.text));
    const product = (recipe.structure?.productMomentsSec ?? []).some((t) => shotAt(measured, t) === s) || /\bour\b/i.test(own.shows);
    shots.push({
      startSec: s.startSec,
      endSec: s.endSec,
      action: own.shows.slice(0, PLAN_AD_SHOT.action),
      camera: String(s.camera ?? "static").slice(0, PLAN_AD_SHOT.camera),
      ...(line ? { onScreen: line.text.slice(0, PLAN_AD_SHOT.onScreen) } : {}),
      ...(product ? { image: "product" } : {}),
    });
  }

  // H3 Result first opens on the result. plan_ad counts a shot as the result when it says so.
  if (brief.hookPattern === "H3" && !/\bresult\b/i.test(shots[0].action)) {
    shots[0].action = `The result: ${shots[0].action}`.slice(0, PLAN_AD_SHOT.action);
  }
  // The hook caption: our line, else the brief's hook line. plan_ad captions the hook from frame 0
  // with that line anyway, so shot 1 always opens on it.
  if (!shots[0].onScreen && brief.hook) {
    shots[0].onScreen = "{hook}";
    const competitorText = (recipe.onScreenText ?? []).some((t) => shotAt(measured, t.startSec ?? 0) === measured[0]);
    if (!competitorText) notes.push("Shot 1 had no on-screen text, so it carries the hook line: plan_ad captions the hook from frame 0.");
  }
  // plan_ad closes on the product. When the last shot does not show it but the ad has a call to
  // action, the product joins the closing shot for it. With no call to action there is nothing to close on.
  const last = shots[shots.length - 1];
  if (last.image !== "product") {
    if (!brief.cta) return { why: "the last shot does not show the product, and there is no call to action to close on it" };
    last.action = `${last.action.replace(/[.\s]+$/, "")}, with {product} in frame for the call to action.`.slice(0, PLAN_AD_SHOT.action);
    last.image = "product";
    notes.push(`Shot ${shots.length} gets the product in frame: plan_ad ends on the product, and the competitor's last shot did not show it.`);
  }

  // plan_ad's own checks, on the shots as it will fit them to the plan's length.
  const duration = brief.durationSec ?? 15;
  const scale = duration / shots[shots.length - 1].endSec;
  const fitted = shots.map((s, i) => ({ start: i === 0 ? 0 : round(s.startSec * scale), end: i === shots.length - 1 ? duration : round(shots[i + 1].startSec * scale) }));
  const quick = fitted.findIndex((f) => f.end - f.start < PLAN_AD_SHOT.minSec);
  if (quick >= 0) return { why: `shot ${quick + 1} would last under ${PLAN_AD_SHOT.minSec}s at ${duration}s` };
  if (!shots.some((s, i) => fitted[i].start < 3 && (s.image === "product" || /\bresult\b/i.test(s.action)))) {
    return { why: "no shot in the first 3 seconds shows the product or the result" };
  }
  if (!shots[0].onScreen) {
    return { why: "shot 1 has no on-screen text: none of our lines without an offer or claim slot starts there, and there is no hook line to stand in, so the hook has no caption" };
  }
  return { shots, notes };
}

const hasPersonCast = (cast) => cast === "one person" || cast === "two people";

/**
 * ENG-2484: a timing or a count in a "keep if we remake it" line, taken out before the claim check.
 * The same pattern as src/lib/ads/plan-ad.ts AD_KEEP_TIMING (a test checks they match).
 */
export const KEEP_TIMING = /\s*\b(?:at|by|around|within|in|from|after|for)?\s*\d+(?:\.\d+)?\s*(?:s|secs?|seconds?)?\s*(?:[-–—]|to)\s*\d+(?:\.\d+)?\s*-?\s*(?:s|secs?|seconds?|words?|slides?)\b|\s*\b(?:at|by|around|within|in|from|after|for)?\s*\d+(?:\.\d+)?\s*-?\s*(?:s|secs?|seconds?|words?|slides?)\b|\s*\b(?:at|by|around|from|after)?\s*\d{1,2}:\d{2}\b|\b(?:slide|shot|step)\s+\d+\b/gi;

/**
 * The recipe -> plan_ad's input (ENG-1842 `adBriefSchema`), ready to pass as is. Offer and claim
 * are never filled: they come from the client's brief (AD_CLAIM_RULE). Any brief line with a
 * number, price, rating or proof word is dropped and listed in `removed`. The measured shots go in
 * as `shots` (ENG-1944) when they keep plan_ad's rules; otherwise `notes` says why and plan_ad uses
 * the template's beats. `notCarried` lists what the recipe knows that plan_ad has no field for.
 * @param {{
 *   kind?: string,
 *   template?: { id?: string | null } | null,
 *   lengthSeconds?: number | null,
 *   cast?: string | null,
 *   shots?: Array<{ n?: number, startSec?: number, endSec?: number, camera?: string, transition?: string }>,
 *   sound?: { source?: string | null, music?: string | null, energy?: string | null } | null,
 *   howToMake?: Array<{ n?: number, with?: string }>,
 *   structure?: { productMomentsSec?: Array<number | null> },
 *   onScreenText?: TimedLine[],
 *   ourVersion?: {
 *     product?: string | null,
 *     goal?: string | null,
 *     hookPattern?: string | null,
 *     style?: string | null,
 *     hook?: string | null,
 *     problem?: string | null,
 *     cta?: string | null,
 *     person?: string | null,
 *     shots?: TimedLine[],
 *     onScreen?: TimedLine[],
 *   },
 * }} recipe
 * @param {{ whatToKeep?: string[] }} [extras] ENG-2484: the ad's deep-breakdown "what to keep" lines
 * @returns {PlanAdResult}
 */
export function planAdBrief(recipe, extras = {}) {
  const notes = [];
  const removed = [];
  const notCarried = [];
  const empty = (why) => ({ brief: null, fillFromBrief: [], removed, notes: [why], notCarried });
  if (recipe.kind !== "video") return empty("A still or slideshow: plan_ad only plans video.");
  const tpl = TEMPLATES.find((t) => t.id === recipe.template?.id);
  if (!tpl) return empty("No template is close enough, so there is nothing to plan from.");

  const ov = recipe.ourVersion ?? {};
  const keep = (field, value, max) => {
    if (!value) return undefined;
    if (value.includes(OFFER_SLOT) || value.includes(CLAIM_SLOT)) {
      removed.push({ field, line: value, reason: "needs an offer or claim from the client's brief" });
      return undefined;
    }
    if (INVENTED_CLAIM.test(value)) {
      removed.push({ field, line: value, reason: "states a number, price, rating or proof word" });
      return undefined;
    }
    return String(value).slice(0, max);
  };

  const goal = ov.goal ?? "sales";
  if (!ov.goal) notes.push("The breakdown gave no goal, so it is sales (plan_ad's default).");

  let hookPattern = ov.hookPattern ?? undefined;
  const pattern = HOOK_PATTERNS.find((h) => h.id === hookPattern);
  if (pattern?.needsPerson && !hasPersonCast(tpl.cast)) {
    notes.push(`${pattern.id} ${pattern.name} needs someone on camera and ${tpl.name} has no one, so the template's own opening is used.`);
    hookPattern = undefined;
  } else if (pattern && !pattern.goals.includes(goal)) {
    notes.push(`${pattern.id} ${pattern.name} suits ${pattern.goals.join(" and ")} ads; this one is for ${goal}.`);
  }

  const styles = TEMPLATE_STYLES[tpl.id];
  const style = styles.includes(ov.style) ? ov.style : styles[0];
  if (ov.style && style !== ov.style) notes.push(`${ov.style} is not one of ${tpl.name}'s styles, so it uses ${style}.`);

  let durationSec;
  if (recipe.lengthSeconds != null) {
    const maxSec = planAdMaxSec(tpl.id);
    durationSec = Math.min(maxSec, Math.max(PLAN_AD_DURATION.min, Math.round(recipe.lengthSeconds)));
    if (durationSec !== Math.round(recipe.lengthSeconds)) {
      notes.push(`The competitor ad runs ${recipe.lengthSeconds}s; plan_ad takes ${PLAN_AD_DURATION.min}-${maxSec}s for ${tpl.name}, so this plans ${durationSec}s.`);
    }
  }

  const brief = {
    template: tpl.id,
    style,
    product: String(ov.product ?? "our test brand's product").slice(0, PLAN_AD_MAX.product),
    goal,
    hookPattern,
    durationSec,
    hook: keep("hook", ov.hook, PLAN_AD_MAX.hook),
    problem: keep("problem", ov.problem, PLAN_AD_MAX.problem),
    cta: keep("cta", ov.cta, PLAN_AD_MAX.cta),
    person: hasPersonCast(tpl.cast) ? keep("person", ov.person, PLAN_AD_MAX.person) : undefined,
    productImage: true,
  };
  // ENG-2484: what a remake must keep, through the same claim filter once its timings are out. A line that
  // names the competitor (its advertiser) is the competitor's ad, not a format to keep: it is left out.
  const competitor = String(recipe.source?.advertiser ?? "").replace(/^@/, "").trim().toLowerCase();
  const keepLines = [];
  for (const [i, raw] of (extras.whatToKeep ?? []).entries()) {
    const line = String(raw ?? "").replace(KEEP_TIMING, "").replace(/\s+/g, " ").replace(/\s+([.,;:!?–—])/g, "$1").trim();
    if (!line) continue;
    if (competitor.length >= 3 && line.toLowerCase().includes(competitor)) {
      removed.push({ field: `keep ${i + 1}`, line, reason: "names the competitor" });
      continue;
    }
    const kept = keep(`keep ${i + 1}`, line, 200);
    if (kept && keepLines.length < 5) keepLines.push(kept);
  }
  if (keepLines.length) brief.keep = keepLines;
  for (const k of Object.keys(brief)) if (brief[k] === undefined) delete brief[k];

  const fillFromBrief = ["offer", "claim"];
  if (hookPattern === "H2") notes.push("H2 Offer first needs the offer from the client's brief, or the hook line stands in.");
  if (hookPattern === "H5") notes.push("H5 Bold claim needs a claim copied word for word from the client's brief.");

  const shotPlan = planAdShots(recipe, brief);
  if (shotPlan.shots) {
    brief.shots = shotPlan.shots;
    notes.push(...shotPlan.notes);
  } else {
    notes.push(`No shots for plan_ad, so it uses the template's own beat timings: ${shotPlan.why}.`);
  }
  const transitions = [...new Set(recipe.shots.map((s) => s.transition).filter((t) => t !== "hard cut" && t !== "none"))];
  if (transitions.length) notCarried.push(`Transitions: ${transitions.join(", ")}. Add them in the edit.`);
  if (["licensed music", "trending sound"].includes(recipe.sound?.source) || recipe.sound?.music) {
    notCarried.push(`Sound: ${[recipe.sound.source, recipe.sound.music].filter(Boolean).join(", ")}, ${recipe.sound.energy} energy. plan_ad adds no music; add it after the render.`);
  }
  const otherTools = recipe.howToMake.filter((h) => h.with !== "Seedance 2.5");
  if (otherTools.length) {
    const tools = [...new Set(otherTools.map((h) => h.with))].join(", ");
    notCarried.push(`Shot${otherTools.length > 1 ? "s" : ""} ${otherTools.map((h) => h.n).join(", ")}: ${tools}. plan_ad writes for Seedance 2.5 only.`);
  }
  if (recipe.cast === "two people") notCarried.push("Two people on camera. Every ENG-1842 template has one person at most.");

  return { brief, fillFromBrief, removed, notes, notCarried };
}

/**
 * The full recipe: model answer + measurement + template match + claim check + plan_ad brief.
 * @param {unknown} raw
 * @param {{ category?: string, labels?: { templateId?: string | null } | null, brief?: string }} row
 * @param {{ shots?: MeasuredShot[], lengthSeconds?: number | null, kind?: string, frameCount?: number, aspect?: string }} [measured]
 * @returns {NormalRecipe & { aspect?: string, template: { id: string | null, confidence: number, runnerUp: { id: string | null } | null }, planAd: PlanAdResult, claimCheck: { passed: boolean } }}
 */
export function buildRecipe(raw, row, measured) {
  const recipe = normaliseRecipe(raw, measured);
  const template = matchTemplate(recipe, row.labels?.templateId ?? null, angleTemplateOf(row.labels));
  // Test brands have no brief, so every claim and offer becomes a slot to fill from one.
  const claims = claimCheck(recipe.ourVersion, { brief: row.brief ?? "" });
  const { modelTemplate, ...rest } = recipe;
  const built = withBeatContext({ ...rest, ...(measured?.aspect ? { aspect: measured.aspect } : {}), template, ourVersion: { brand: `${row.category} test brand`, product: TEST_PRODUCTS[row.category] ?? null, ...claims.ourVersion }, claimCheck: claims.claimCheck });
  return { ...built, planAd: planAdBrief(built) };
}

/** "9:16", "1:1", "4:5" or "16:9" from the stored file's size; null when unknown. */
export function aspectOf(width, height) {
  const w = num(width);
  const h = num(height);
  if (!w || !h) return null;
  const r = w / h;
  const known = [["9:16", 9 / 16], ["4:5", 4 / 5], ["1:1", 1], ["16:9", 16 / 9]];
  const [name, value] = known.reduce((best, k) => (Math.abs(k[1] - r) < Math.abs(best[1] - r) ? k : best));
  return Math.abs(value - r) / value < 0.06 ? name : `${round(w / h, 2)}:1`;
}

/**
 * Fixes from the ENG-1881 check 1 (5 Nov) that the model cannot be relied on to get, applied
 * after each run. Keyed by ad_library_items id. Each fix says what it changed in `handChecked`.
 */
export const HAND_CHECKS = {
  // Sneakers 3, @monakatharina unboxing: no overlays at all. Box and coaster print are props.
  "58e2973b-531f-46f8-b9c6-283b720f6ac1": (r) => {
    const moved = r.onScreenText.map((t) => t.text);
    const notes = [];
    if (moved.length) notes.push(`Moved ${moved.map((t) => `"${t}"`).join(", ")} from on-screen text to props: printed on the box or coaster, not an overlay.`);
    r.props = [...new Set([...(r.props ?? []), ...moved])];
    r.onScreenText = [];
    if (r.structure.productMomentsSec[0] !== 9) {
      r.structure.productMomentsSec = [9, ...r.structure.productMomentsSec.filter((t) => t !== 9)].sort((a, b) => a - b);
      notes.push("Product reveal at 9.0s.");
    }
    return notes;
  },
  // Skincare 2, La Roche-Posay 48h (Meta, square): end-card lines, the Meta button, the dropper.
  "94b50c1e-b7ba-4d92-8fe2-cc32bf3f1a5e": (r) => {
    const notes = [];
    const end = r.lengthSeconds ?? 15.1;
    for (const text of ["NIACINAMIDE + GLYCERIN", "LA ROCHE-POSAY PREBIOTIC THERMAL WATER"]) {
      if (!r.onScreenText.some((t) => words(t.text).join(" ") === words(text).join(" "))) {
        r.onScreenText.push({ startSec: 12.3, endSec: end, text, style: "headline" });
        notes.push(`Added end-card text "${text}" (12.3-${end}s).`);
      }
    }
    r.onScreenText.sort((a, b) => (a.startSec ?? 0) - (b.startSec ?? 0));
    r.structure.cta = { atSec: null, what: "Learn more (Meta button)" };
    notes.push("CTA: no CTA in the video; the Meta button says Learn more.");
    if (r.aspect !== "1:1") notes.push(`Format set to 1:1 (was ${r.aspect ?? "not measured"}).`);
    r.aspect = "1:1";
    const shot3 = r.shots.find((s) => s.n === 3);
    if (shot3) {
      shot3.shows = "Dropper tip by the eye, a dot of product on the cheek";
      notes.push("Shot 3: a dropper tip by the eye, not a metal applicator.");
    }
    return notes;
  },
};

/** Applies HAND_CHECKS for this ad, re-plans the plan_ad brief, and records what changed. */
export function applyHandChecks(recipe, adItemId) {
  const fix = HAND_CHECKS[adItemId];
  if (!fix) return recipe;
  const r = structuredClone(recipe);
  const notes = fix(r);
  r.handChecked = { by: "ENG-1881 check 1 (5 Nov)", notes };
  r.planAd = planAdBrief(r);
  return r;
}

/** The competitor line (on-screen text or transcript) that shares the most words with `line`, for its timing. */
function closestTimed(line, competitorLines, key) {
  const ours = new Set(words(line));
  let best = null;
  let bestShared = 0;
  for (const c of competitorLines ?? []) {
    const shared = words(c?.[key]).filter((w) => ours.has(w)).length;
    if (shared > bestShared && c.startSec != null) [best, bestShared] = [c, shared];
  }
  return best;
}

/**
 * Brings a SAVED recipe up to Ken's 10 Nov decisions (ENG-2016), with no model call:
 * 1. "How to make": every shot is generated. "Filmed", "Stock footage" or anything not in
 *    MAKE_WITH becomes MAKE_WITH_FALLBACK, and its note (written for a film shoot) is dropped.
 * 2. Lines the old copy check removed (`copyCheck.flagged`) go back into "our version"
 *    (question 8), timed like the competitor line they came from, then through the claim rule.
 *    `copyCheck` is dropped, as new recipes have none.
 * Then the plan_ad brief is rebuilt. Returns the new recipe and what changed, in plain words.
 */
export function fixSavedRecipe(recipe) {
  const r = structuredClone(recipe);
  const changes = [];

  const remapped = [];
  r.howToMake = (r.howToMake ?? []).map((h) => {
    if (MAKE_WITH.includes(h.with)) return h;
    remapped.push(`${h.n} (${h.with})`);
    return { ...h, with: MAKE_WITH_FALLBACK, note: null };
  });
  if (remapped.length) changes.push(`How to make: shot${remapped.length > 1 ? "s" : ""} ${remapped.join(", ")} now ${MAKE_WITH_FALLBACK}.`);

  const flagged = r.copyCheck?.flagged ?? [];
  if (flagged.length) {
    const ov = { ...r.ourVersion };
    for (const f of flagged) {
      const line = replaceClaims(f.line).text;
      if (["hook", "oneLiner", "problem", "cta"].includes(f.field)) {
        if (ov[f.field]) continue;
        ov[f.field] = line;
      } else if (f.field === "onScreen" || f.field === "script") {
        const key = f.field === "onScreen" ? "text" : "line";
        const list = ov[f.field] ?? [];
        if (list.some((l) => l[key] === line)) continue;
        const from = f.field === "onScreen" ? closestTimed(f.line, r.onScreenText, "text") : closestTimed(f.line, r.transcript, "text");
        if (!from) {
          changes.push(`Not restored (no timing found): ${f.field} "${f.line}".`);
          continue;
        }
        ov[f.field] = [...list, { startSec: from.startSec, endSec: from.endSec, [key]: line }].sort((a, b) => a.startSec - b.startSec);
      } else {
        continue;
      }
      changes.push(`Restored ${f.field}: "${line}".`);
    }
    r.ourVersion = ov;
  }
  if ("copyCheck" in r) delete r.copyCheck;

  r.planAd = planAdBrief(r);
  return { recipe: r, changes };
}

const sec = (t) => (t == null ? "?" : `${t}s`);

/** A readable summary for people (and the Linear comment). */
export function summariseRecipe(recipe, row) {
  const s = recipe.structure;
  const lines = [
    `${row.advertiser ?? "Unknown"} (${row.source}, ${row.media_type ?? "?"})${row.link ? ` ${row.link}` : ""}`,
    `Template: ${recipe.template.name ?? "no close match"} (${recipe.template.confidence})${recipe.template.why ? `: ${recipe.template.why}` : ""}`,
  ];
  if (recipe.kind === "video") {
    lines.push(`Length ${sec(recipe.lengthSeconds)}, ${recipe.shots.length} shots. Hook ${sec(s.hook.startSec)}-${sec(s.hook.endSec)}: ${s.hook.what ?? "?"}`);
    lines.push(`Offer: ${s.offer.what ?? "none"}${s.offer.atSec != null ? ` at ${sec(s.offer.atSec)}` : ""}. CTA: ${s.cta.what ?? "none"}${s.cta.atSec != null ? ` at ${sec(s.cta.atSec)}` : ""}.`);
    lines.push(`Sound: ${recipe.sound.source}${recipe.sound.music ? `, ${recipe.sound.music}` : ""}, ${recipe.sound.energy} energy.`);
    lines.push("Shots:");
    for (const sh of recipe.shots) {
      const make = recipe.howToMake.find((h) => h.n === sh.n);
      lines.push(`  ${sh.startSec}-${sh.endSec}s ${sh.camera}: ${sh.shows} [${sh.transition}]${make ? ` -> ${make.with}` : ""}`);
    }
  } else {
    lines.push(`${recipe.frames.length} image(s). CTA: ${s.cta.what ?? "none"}.`);
    for (const f of recipe.frames) {
      const make = recipe.howToMake.find((h) => h.n === f.n);
      lines.push(`  Image ${f.n}: ${f.layout}${make ? ` -> ${make.with}` : ""}`);
    }
  }
  lines.push(`Our version: ${recipe.ourVersion.oneLiner ?? "-"}`);
  if (recipe.claimCheck) lines.push(`Claim check: ${recipe.claimCheck.passed ? "no claims" : recipe.claimCheck.lines.map((l) => `"${l.found}" -> ${l.as}`).join(", ")}.`);
  if (recipe.handChecked) for (const n of recipe.handChecked.notes) lines.push(`Hand check: ${n}`);
  const plan = recipe.planAd;
  if (plan?.brief) {
    const b = plan.brief;
    lines.push(`plan_ad: ${b.template} · ${b.style} · ${b.hookPattern ?? "template hook"} · ${b.goal} · ${b.durationSec ?? 15}s. From the client's brief: ${plan.fillFromBrief.join(", ")}.`);
    for (const n of [...plan.notes, ...plan.notCarried]) lines.push(`  ${n}`);
  } else if (plan) {
    lines.push(`plan_ad: none. ${plan.notes.join(" ")}`);
  }
  return lines.join("\n");
}

// ENG-2019: one frame per shot, and story beats with what was shown, said and written in them.

/** Frames are small JPEGs in the private `ad-library` bucket, one per shot (video) or image (still). */
export const FRAME_WIDTH = 240;
export const framePath = (adItemId, n) => `frames/${adItemId}/${n}.jpg`;

/** The middle of a shot, in seconds, where its frame is cut. */
export function frameTimeSec(shot) {
  const start = typeof shot?.startSec === "number" ? shot.startSec : 0;
  const end = typeof shot?.endSec === "number" && shot.endSec > start ? shot.endSec : start;
  return round((start + end) / 2, 2);
}

const inBeat = (t, beat, isLast) => typeof t === "number" && t >= beat.startSec && (t < beat.endSec || (isLast && t <= beat.endSec));

/**
 * Each story beat with the shots (numbers), spoken lines and on-screen text inside it, so the
 * staff Ads page can show them per beat without working it out again. A shot belongs to the beat
 * its middle falls in; a spoken line to the beat it starts in; on-screen text to every beat it is
 * shown during. A beat with no timings (stills) gets empty lists. Free: no model call.
 * @param {object} recipe
 * @returns {Array<Record<string, unknown>>}
 */
export function beatContext(recipe) {
  const beats = recipe?.structure?.beats ?? [];
  return beats.map((b, i) => {
    const { shots: _s, said: _w, onScreen: _o, ...beat } = b;
    if (typeof beat.startSec !== "number" || typeof beat.endSec !== "number") return { ...beat, shots: [], said: [], onScreen: [] };
    const isLast = i === beats.length - 1;
    const shots = (recipe.shots ?? []).filter((s) => inBeat(frameTimeSec(s), beat, isLast)).map((s) => s.n);
    const said = (recipe.transcript ?? []).filter((t) => inBeat(t.startSec, beat, isLast)).map((t) => t.text);
    const shown = (recipe.onScreenText ?? []).filter((t) => {
      if (typeof t.startSec !== "number") return false;
      const end = typeof t.endSec === "number" ? t.endSec : t.startSec;
      return t.startSec < beat.endSec ? end > beat.startSec || t.startSec === beat.startSec : isLast && t.startSec === beat.endSec;
    });
    return { ...beat, shots, said, onScreen: [...new Set(shown.map((t) => t.text))] };
  });
}

/** The recipe with `structure.beats` rebuilt by beatContext. Every other field is kept as it was. */
export function withBeatContext(recipe) {
  if (!recipe?.structure) return recipe;
  return { ...recipe, structure: { ...recipe.structure, beats: beatContext(recipe) } };
}
