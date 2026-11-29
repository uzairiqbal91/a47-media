// ENG-2008 part 1: the pure half of angle-tone.mjs. What kind of ad each ad-library row is (its
// angle: how-to, testimonial, skit…) and how it feels (its tone), each with a confidence and a
// one-line why, saved in `ad_library_items.labels.angle` / `.tone`. No I/O, so it is unit tested in
// __tests__/angle-tone-labels.test.ts. The app reads the same lists from src/lib/ads/ad-angle-tone.ts;
// the same test file fails if the two drift.

/** Bump when the prompt, the lists or the saved shape change, so a rerun relabels every row. */
export const ANGLE_TONE_VERSION = 1;

/** Ken's ENG-2008 angle list, in his order. */
export const ANGLES = [
  "how-to",
  "testimonial",
  "funny",
  "storytime",
  "aesthetic",
  "pov",
  "problem-solution",
  "comparison",
  "unboxing",
  "promo",
];

/** Ken's ENG-2008 tone list, in his order. */
export const TONES = ["funny", "emotional", "calm", "hype", "informative"];

const ANGLE_GUIDE = {
  "how-to": "how-to or tutorial: teaches the viewer to do something, step by step (a recipe, a hack, a routine they can copy)",
  testimonial: "testimonial or review: a person says what they think of a product they used",
  funny: "funny or skit: a joke, sketch, meme or comedic scene is the point",
  storytime: "storytime: someone tells a story that happened, with a beginning, middle and end",
  aesthetic: "aesthetic or satisfying: pleasing visuals, textures or calm process footage, little to no explanation",
  pov: "POV: a 'pov:' moment the viewer steps into, usually captioned that way",
  "problem-solution": "problem and solution: opens on a pain point, then a product or step fixes it",
  comparison: "comparison: two or more things side by side (ours against theirs, before against after methods)",
  unboxing: "unboxing: a parcel or pack is opened and the product comes out",
  promo: "promo or offer: mainly announces a sale, price, launch, giveaway or offer",
};

export const ANGLE_TONE_SYSTEM_PROMPT = `You label items in a creative research library of short videos and images (ads and social posts).
Answer with ONE JSON object and nothing else:
{
  "angle": one of ${JSON.stringify(ANGLES)},
  "angleConfidence": 0 to 1,
  "angleWhy": "one plain sentence, under 20 words, naming what you saw that makes it this angle",
  "tone": one of ${JSON.stringify(TONES)},
  "toneConfidence": 0 to 1,
  "toneWhy": "one plain sentence, under 20 words, naming what you saw or heard that sets the tone"
}
Angle is what kind of ad or post it is. Pick the ONE that best describes the whole item:
${ANGLES.map((a) => `- ${a} = ${ANGLE_GUIDE[a]}`).join("\n")}
Tone is how it feels: funny (jokes, comic timing), emotional (moving, heartfelt, nostalgic), calm (slow, soft, relaxing), hype (loud, fast, excited, urgent), informative (explains, matter of fact).
Judge from what is shown, said, written on screen and in the caption. A step-by-step demonstration with step captions is how-to even when it ends on a nice result. Lower the confidence when two angles fit almost equally, and name the runner-up in the why.`;

/** The user message: the row's facts and what earlier passes already saw. */
export function angleTonePrompt(row, { analysedFrom = "video" } = {}) {
  const labels = row.labels ?? {};
  const raw = row.raw ?? {};
  const facts = {
    source: row.source ?? null,
    account: row.advertiser ?? null,
    caption: row.text ? String(row.text).slice(0, 1500) : null,
    callToActionButton: row.cta ?? null,
    hashtagSearched: row.searched_for ?? null,
    mediaType: row.media_type ?? null,
    sound: raw.musicMeta?.musicName ? `${raw.musicMeta.musicName}${raw.musicMeta.musicAuthor ? ` by ${raw.musicMeta.musicAuthor}` : ""}` : null,
    earlierLabels: {
      hook: labels.hook?.description ?? null,
      format: labels.format ?? null,
      trend: labels.trend ?? null,
      offer: labels.offer ?? null,
    },
  };
  const what =
    analysedFrom === "video"
      ? "You see the video and hear its sound."
      : analysedFrom === "image"
        ? "You see the image(s)."
        : "There is no file, only these facts.";
  return `Item facts:\n${JSON.stringify(facts, null, 2)}\n\n${what} Label this item.`;
}

const clamp01 = (v) => {
  // null, "" and booleans would become 0 or 1: a missing confidence is refused, not guessed.
  if (v == null || typeof v === "boolean" || (typeof v === "string" && !v.trim())) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(Math.max(0, Math.min(1, n)) * 100) / 100 : null;
};
const why = (v) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
const pick = (v, list) => {
  const s = String(v ?? "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  return list.includes(s) ? s : null;
};

/**
 * The model's reply as the labels we save. An angle or tone outside the lists, or a missing
 * confidence or why, is an error, never a guess: the row is retried on the next run.
 */
export function normaliseAngleTone(raw) {
  if (!raw || typeof raw !== "object") throw new Error("no JSON in the reply");
  const angle = pick(raw.angle, ANGLES);
  const tone = pick(raw.tone, TONES);
  if (!angle) throw new Error(`angle "${String(raw.angle).slice(0, 40)}" is not one of the list`);
  if (!tone) throw new Error(`tone "${String(raw.tone).slice(0, 40)}" is not one of the list`);
  const angleConfidence = clamp01(raw.angleConfidence);
  const toneConfidence = clamp01(raw.toneConfidence);
  if (angleConfidence == null || toneConfidence == null) throw new Error("reply has no confidence");
  const angleWhy = why(raw.angleWhy);
  const toneWhy = why(raw.toneWhy);
  if (!angleWhy || !toneWhy) throw new Error("reply has no why");
  return {
    angle: { value: angle, confidence: angleConfidence, why: angleWhy },
    tone: { value: tone, confidence: toneConfidence, why: toneWhy },
  };
}

/** True when the row already has this version's angle and tone, so a rerun skips it and pays nothing. */
export function hasAngleTone(labels) {
  return (
    Boolean(labels) &&
    labels.angleToneVersion === ANGLE_TONE_VERSION &&
    ANGLES.includes(labels.angle?.value) &&
    TONES.includes(labels.tone?.value)
  );
}

/** The row's labels with the angle and tone merged in. Keeps every other label. */
export function mergeAngleTone(labels, result, meta) {
  return {
    ...(labels ?? {}),
    angle: result.angle,
    tone: result.tone,
    angleToneFrom: meta.analysedFrom,
    angleToneModel: meta.model,
    angleToneVersion: ANGLE_TONE_VERSION,
    angleToneAt: meta.at,
  };
}

/** Rough USD for one row before the call: fixed prompt/reply plus video seconds watched. */
export function estimateAngleToneUsd(row, { maxSeconds, usdPerSecond, usdPerCall, analysedFrom }) {
  const seconds = analysedFrom === "video" ? Math.min(row.length_seconds || maxSeconds, maxSeconds) : 0;
  return usdPerCall + seconds * usdPerSecond;
}

/**
 * The ENG-1842 template an angle points at, used as one signal in the recipe's template match
 * (breakdown-recipe.mjs matchTemplate). Only angles that name one format; the rest (testimonial,
 * funny, aesthetic, promo, storytime) fit several templates and give no signal.
 */
export const ANGLE_TEMPLATE = {
  "how-to": "tutorial",
  unboxing: "unboxing",
  pov: "pov",
  comparison: "versus",
  "problem-solution": "problem",
};

/** The angle's template, when the label is sure enough (0.6 or more) to count. */
export function angleTemplateOf(labels) {
  const angle = labels?.angle;
  if (!angle || typeof angle !== "object" || !(Number(angle.confidence) >= 0.6)) return null;
  return ANGLE_TEMPLATE[angle.value] ?? null;
}
