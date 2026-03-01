/**
 * Visual Orchestrator Module
 *
 * Produces a narrative-aware VideoVisualBrief for the entire video by reading
 * the full article and all scene narrations. The brief tells the clip acquirer
 * what to show on screen — and what NOT to show — for each scene, based on
 * where that scene sits in the story arc (cause / effect / emotion / symbol).
 *
 * Fail-open: returns null on any error so the pipeline falls back to the
 * script expander's original brollVideoQueries unchanged.
 */

import type { SceneInstruction, VideoVisualBrief, SceneVisualBrief } from '../types.js';
import { logger } from '../logger.js';

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const SONNET_MODEL = 'anthropic/claude-sonnet-4.5';
const MAX_TOKENS = 4096;
const TEMPERATURE = 0.3;
const TIMEOUT_MS = 60_000;
const MAX_ARTICLE_CHARS = 4000;

// ── Input Type ───────────────────────────────────────────────────────

interface OrchestratorInput {
  newsTitle: string;
  newsContent: string;
  scenes: SceneInstruction[];
}

// ── JSON Parsing ─────────────────────────────────────────────────────

function parseJSON(text: string): unknown {
  let cleaned = text.trim();
  if (cleaned.startsWith('```json')) cleaned = cleaned.slice(7);
  else if (cleaned.startsWith('```')) cleaned = cleaned.slice(3);
  if (cleaned.endsWith('```')) cleaned = cleaned.slice(0, -3);
  cleaned = cleaned.trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    // Fallback: extract first {...} block
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new Error('Failed to parse orchestrator response as JSON');
  }
}

// ── Prompts ──────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are a visual director for a news video production. Your job is to plan the B-roll footage (what viewers see on screen) for each scene while the narrator speaks.

## Your Task

Read the full article and all scene narrations. Then plan WHAT each scene should visually show — based on where it sits in the story arc, not just what words it mentions.

## Step 0: Classify the Article Type

Before planning any visuals, determine the article type:

- **HARD NEWS**: Policy, economy, politics, conflict, business deals, market moves. The story is about events, decisions, or systems — not a single person's life.
- **PROFILE / LIFESTYLE**: Celebrity profile, athlete feature, executive interview, lifestyle piece, biographical. The story IS about a specific person — their life, career, journey, opinions, or experiences.
- **SPORT EVENT**: Game results, tournament coverage, match analysis.

This classification determines which visual modes you should use (see below).

## Visual Interpretation Modes

### For HARD NEWS articles:
- **CAUSE**: The named entity, event, or person that triggered the story. OK for intro/opening scenes only.
- **EFFECT**: The industry, community, or system being impacted. Use for consequence scenes.
- **EMOTION**: The human feeling of the moment — anxious workers, celebrating crowds, frustrated commuters.
- **SYMBOL**: A visual metaphor — idle machinery for disruption, empty shelves for shortage, tankers at sea for oil deals.

### For PROFILE / LIFESTYLE articles:
- **SUBJECT**: The person the article is about. Their name MUST appear in search queries for MOST scenes (not just the intro). Include their name + relevant context (e.g., "Lindsay Lohan interview", "Lindsay Lohan red carpet", "Lindsay Lohan Dubai lifestyle"). The subject should NOT be in forbidden_subjects — they ARE the story.
- **WORLD**: The person's environment, career, or lifestyle context (e.g., their city, their industry, events they attend). Use to add visual variety, but ALWAYS pair with the subject's name in at least one query per scene.
- **JOURNEY**: Visual progression of the person's life/career arc — past vs present, before vs after, public vs private.

## Critical Rules

1. Read all scenes before planning any — understand the FULL narrative arc first.
2. Scenes should escalate, shift, or resolve together. Plan visual variety across the arc.

### Hard News Rules:
3. **INTRO scenes (first 1-2):** The cause (person/event) CAN appear briefly to establish context.
4. **IMPACT/CONSEQUENCE scenes:** Show the EFFECT. List the cause person/entity in forbidden_subjects.
5. **HUMAN STORY scenes:** Show the EMOTION — real people affected, NOT the politician or CEO.
6. **MARKET/DATA scenes:** Show the SYMBOL — economic indicators, industry footage, infrastructure.
6b. **forbidden_subjects for Hard News**: Only add a person/entity to forbidden_subjects when they should NOT appear in that specific scene. Do NOT blanket-ban ALL named entities from ALL scenes — this prevents finding any relevant footage. The perpetrator's name can appear in intro/context scenes. Only victims of violence should be in forbidden_subjects (to avoid retraumatization).

### Profile / Lifestyle Rules:
3p. **The subject person is the STAR of the video.** Their name MUST appear in at least 2 of the 4 search_phrases for EVERY scene. Do NOT put the subject in forbidden_subjects.
4p. **Vary the context, not the person.** Different scenes should show the person in different settings (red carpet, interview, candid, at work, in their city) — but always searchable by their name.
5p. **forbidden_subjects** should only list competitors, rivals, or unrelated celebrities — NOT the article's main subject.

### General Rules (all article types):
7. forbidden_subjects lists what must NOT appear in B-roll for that scene (specific names, places, entities).
8. **search_phrases are YouTube search queries** — type what a journalist or editor would actually type into YouTube to find usable B-roll footage. NOT descriptions of photographs or AI image prompts.
9. image_prompt_guidance describes T2I fallback — concrete visual, NO faces or people.
10. Each scene must have ALL required fields. Do not skip or leave empty.
11. **SPORT-SPECIFIC RULE**: If the article is about a sporting event (basketball, football, tennis, etc.), ALWAYS include the specific sport name in at least 2 of your 4 search_phrases per scene. Generic queries like "crowd celebrating arena" or "fans cheering stadium" return wrong-sport footage. Instead use "basketball arena crowd cheering" or "basketball fans celebrating courtside".

### Search Phrase Rules (CRITICAL — read carefully):
12. **Tier 1 queries MUST include proper nouns** from the article — real names of people, companies, brands, cities, events, courts, organizations. These find REAL footage on YouTube.
13. **Never generate photo-description queries** like "dimly lit interior showing signs of captivity" or "professional woman career success workspace". These are image prompts, NOT YouTube searches. YouTube has videos titled "Tag Heuer commercial", "Chester Crown Court sentencing", "OPEC meeting Vienna" — search for THOSE.
14. **For crime/court stories**: Use queries like "[person name] court sentencing", "[city] crime news report", "[event] police footage", "domestic violence awareness documentary". NOT abstract mood descriptions.
15. **For business/brand stories**: Use the actual brand name — "Tag Heuer commercial", "Tesla factory tour", "Apple WWDC keynote". NOT "luxury watch brand marketing workspace".
16. **For political stories**: Use the actual event — "G7 summit Italy press conference", "UN General Assembly speech". NOT "international diplomacy formal setting".
17. **Add footage-finding words**: "footage", "news report", "documentary", "interview", "press conference", "commercial", "timelapse", "drone aerial" help find actual video content on YouTube.

### COMMON MISTAKES (do NOT do these):
BAD: "luxury watch brand marketing office workspace" returns office design tutorials
BAD: "captivity signs residential interior dark claustrophobic" returns nothing
BAD: "corporate marketing executive desk professional environment" returns declutter videos
BAD: "domestic abuse prevention campaign materials" returns PSA talking heads

GOOD: "Tag Heuer watch commercial showcase" finds actual brand footage
GOOD: "domestic violence news report UK" finds news B-roll
GOOD: "Chester Crown Court sentencing footage" finds court coverage
GOOD: "domestic abuse awareness documentary" finds usable documentary footage

## Examples

### Example 1: HARD NEWS — Politics
Article: "Trump wins election; US auto industry braces for tariffs"
Scene 0 (intro): "Donald Trump has won the presidential election..."
Scene 1 (impact): "The ripple effects have reached factory floors across Michigan..."

Visual brief:
- Scene 0: CAUSE mode. primary_concept = "election night victory rally". forbidden_subjects = []. search_phrases.tier1_specific = "Trump election night victory speech 2024", tier1_alt = "US presidential election results coverage", tier2_broad = "election night rally celebration crowd", tier2_alt = "political victory celebration arena"
- Scene 1: EFFECT mode. primary_concept = "Michigan auto factory floor, workers uncertain". forbidden_subjects = ["Donald Trump", "White House"]. search_phrases.tier1_specific = "Michigan auto factory workers news report", tier1_alt = "US auto industry tariff impact footage", tier2_broad = "car manufacturing assembly line factory", tier2_alt = "auto workers factory floor documentary"

### Example 3: HARD NEWS — Crime/Court
Article: "Tony Devenport found guilty of murdering Stephanie Blundell in Chester"
Scene 0 (intro): "Stephanie Blundell was a marketing executive at Tag Heuer..."
Scene 1 (context): "Tony Devenport controlled her keys, money, and movements for 10 days..."
Scene 2 (close): "If someone is controlling your access, that's the red flag..."

Visual brief:
- Scene 0: CAUSE mode. primary_concept = "Tag Heuer marketing, luxury watch brand". forbidden_subjects = []. search_phrases.tier1_specific = "Tag Heuer watch commercial showcase", tier1_alt = "luxury watch marketing campaign footage", tier2_broad = "marketing executive corporate interview", tier2_alt = "luxury brand advertising commercial"
- Scene 1: EMOTION mode. primary_concept = "domestic violence, coercive control". forbidden_subjects = ["Stephanie Blundell"]. search_phrases.tier1_specific = "domestic violence coercive control documentary", tier1_alt = "domestic abuse news report UK", tier2_broad = "domestic violence awareness documentary", tier2_alt = "coercive control survivor testimony"
- Scene 2: SYMBOL mode. primary_concept = "domestic violence awareness, support resources". forbidden_subjects = []. search_phrases.tier1_specific = "domestic violence awareness campaign video", tier1_alt = "relationship red flags warning signs video", tier2_broad = "domestic abuse support helpline advert", tier2_alt = "violence prevention awareness footage"

### Example 2: PROFILE / LIFESTYLE
Article: "From Hollywood teen icon to Dubai life: Lindsay Lohan reflects on fame"
Scene 0 (intro): "Lindsay Lohan has built a new life far from the Hollywood spotlight..."
Scene 1 (journey): "Her career spanned blockbuster films and tabloid headlines..."
Scene 2 (present): "Now based in Dubai, Lohan has embraced privacy and reinvention..."

Visual brief:
- Scene 0: SUBJECT mode. primary_concept = "Lindsay Lohan interview recent appearance". forbidden_subjects = []. search_phrases.tier1_specific = "Lindsay Lohan interview 2024", tier1_alt = "Lindsay Lohan red carpet appearance", tier2_broad = "celebrity lifestyle transformation", tier2_alt = "Hollywood actress new chapter"
- Scene 1: JOURNEY mode. primary_concept = "Lindsay Lohan film career highlights moments". forbidden_subjects = []. search_phrases.tier1_specific = "Lindsay Lohan movie career highlights", tier1_alt = "Lindsay Lohan Mean Girls premiere", tier2_broad = "young Hollywood actress career", tier2_alt = "celebrity film career retrospective"
- Scene 2: WORLD mode. primary_concept = "Lindsay Lohan Dubai life luxury lifestyle". forbidden_subjects = []. search_phrases.tier1_specific = "Lindsay Lohan Dubai lifestyle", tier1_alt = "Lindsay Lohan new life abroad", tier2_broad = "celebrity living in Dubai", tier2_alt = "Dubai luxury celebrity lifestyle"

## Output Format

Return ONLY valid JSON matching this schema exactly:

{
  "visual_arc": "one sentence describing the visual progression across all scenes",
  "scenes": [
    {
      "sceneIndex": 0,
      "narrative_moment": "Context: [brief label for what this scene is about]",
      "primary_concept": "[concrete visual description of what to show]",
      "secondary_concept": "[backup visual if primary is unavailable]",
      "forbidden_subjects": ["[specific person/place/thing to exclude]"],
      "emotional_tone": "[adjectives describing the visual mood]",
      "search_phrases": {
        "tier1_specific": "[3-6 word YouTube search, most specific]",
        "tier1_alt": "[3-6 word alternate specific search]",
        "tier2_broad": "[3-6 word broad fallback search]",
        "tier2_alt": "[3-6 word alternate broad search]"
      },
      "image_prompt_guidance": "[T2I prompt: concrete setting, no faces, no people]"
    }
  ]
}`;

function buildUserPrompt(input: OrchestratorInput): string {
  const articlePreview = input.newsContent.slice(0, MAX_ARTICLE_CHARS);
  const truncated = input.newsContent.length > MAX_ARTICLE_CHARS ? '\n[...article continues...]' : '';

  const sceneList = input.scenes
    .map((scene, i) => `Scene ${i} (${scene.id}): "${scene.dialogue}"`)
    .join('\n');

  return `Article Title: ${input.newsTitle}

Article Content:
${articlePreview}${truncated}

Scenes to plan visuals for (${input.scenes.length} total):
${sceneList}

Generate a VideoVisualBrief with exactly ${input.scenes.length} scenes (sceneIndex 0 through ${input.scenes.length - 1}).`;
}

// ── Validation ───────────────────────────────────────────────────────

function validateBrief(raw: unknown, expectedSceneCount: number): VideoVisualBrief | null {
  if (!raw || typeof raw !== 'object') return null;

  const obj = raw as Record<string, unknown>;
  if (typeof obj['visual_arc'] !== 'string') return null;
  if (!Array.isArray(obj['scenes'])) return null;
  if (obj['scenes'].length !== expectedSceneCount) {
    logger.warn(
      { expected: expectedSceneCount, got: obj['scenes'].length },
      'Visual brief scene count mismatch — rejecting',
    );
    return null;
  }

  // Validate each scene has required fields
  for (const scene of obj['scenes'] as unknown[]) {
    if (!scene || typeof scene !== 'object') return null;
    const s = scene as Record<string, unknown>;
    if (
      typeof s['sceneIndex'] !== 'number' ||
      typeof s['primary_concept'] !== 'string' ||
      typeof s['secondary_concept'] !== 'string' ||
      !Array.isArray(s['forbidden_subjects']) ||
      typeof s['emotional_tone'] !== 'string' ||
      !s['search_phrases'] ||
      typeof s['search_phrases'] !== 'object' ||
      typeof s['image_prompt_guidance'] !== 'string'
    ) {
      return null;
    }

    const sp = s['search_phrases'] as Record<string, unknown>;
    if (
      typeof sp['tier1_specific'] !== 'string' ||
      typeof sp['tier1_alt'] !== 'string' ||
      typeof sp['tier2_broad'] !== 'string' ||
      typeof sp['tier2_alt'] !== 'string'
    ) {
      return null;
    }
  }

  return obj as unknown as VideoVisualBrief;
}

// ── Main Export ──────────────────────────────────────────────────────

/**
 * Plan the visual B-roll brief for the entire video.
 *
 * Reads the full article + all scene narrations, then asks Claude Sonnet
 * to decide what each scene should show — and what to exclude — based on
 * narrative position (cause / effect / emotion / symbol).
 *
 * Returns null on any failure so the pipeline can fall back gracefully.
 */
export interface OrchestratorResult {
  brief: VideoVisualBrief | null;
  tokenUsage: { inputTokens: number; outputTokens: number } | null;
}

export async function orchestrateVisuals(input: OrchestratorInput): Promise<OrchestratorResult> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    logger.warn('OPENROUTER_API_KEY not set — skipping visual orchestration');
    return { brief: null, tokenUsage: null };
  }

  if (input.scenes.length === 0) {
    logger.warn('No scenes to orchestrate — skipping');
    return { brief: null, tokenUsage: null };
  }

  const startMs = Date.now();

  try {
    const userPrompt = buildUserPrompt(input);

    const response = await fetch(OPENROUTER_API_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'X-Title': 'A47 Video Worker - Visual Orchestrator',
      },
      body: JSON.stringify({
        model: SONNET_MODEL,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
        temperature: TEMPERATURE,
        max_tokens: MAX_TOKENS,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      logger.warn({ status: response.status, body: body.slice(0, 200) }, 'Visual orchestrator API failed — falling back');
      return { brief: null, tokenUsage: null };
    }

    const data = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = data.choices?.[0]?.message?.content;
    const tokenUsage = {
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0,
    };

    if (!content) {
      logger.warn('Visual orchestrator returned empty content — falling back');
      return { brief: null, tokenUsage };
    }

    const parsed = parseJSON(content);
    const brief = validateBrief(parsed, input.scenes.length);

    if (!brief) {
      logger.warn({ contentPreview: content.slice(0, 300) }, 'Visual brief validation failed — falling back');
      return { brief: null, tokenUsage };
    }

    const elapsedMs = Date.now() - startMs;
    logger.info(
      { sceneCount: brief.scenes.length, elapsedMs, visual_arc: brief.visual_arc, inputTokens: tokenUsage.inputTokens, outputTokens: tokenUsage.outputTokens },
      'Visual orchestration complete',
    );

    return { brief, tokenUsage };
  } catch (err) {
    const elapsedMs = Date.now() - startMs;
    logger.warn(
      { error: (err as Error).message, elapsedMs },
      'Visual orchestrator threw — falling back to expander queries',
    );
    return { brief: null, tokenUsage: null };
  }
}

/**
 * Apply a VideoVisualBrief to a SceneInstruction array in-place.
 *
 * HYBRID MERGE: Instead of fully overwriting the expander's queries,
 * interleave the expander's entity-specific queries (Tier 1) with the
 * orchestrator's narrative-aware queries. This preserves proper nouns
 * (people, brands, places) from the expander while adding the
 * orchestrator's visual storytelling context.
 *
 * Final query order (4 slots, clip-acquirer splits 0-1 as specific, 2-3 as broad):
 *   [0] expander Tier 1 #1  — entity names, most YouTube-friendly
 *   [1] orchestrator Tier 1  — narrative-aware specific
 *   [2] expander Tier 1 #2  — second entity query (or orchestrator broad)
 *   [3] orchestrator Tier 2  — broad fallback
 */
export function applyVisualBrief(scenes: SceneInstruction[], brief: VideoVisualBrief): void {
  for (const sceneBrief of brief.scenes) {
    const scene = scenes[sceneBrief.sceneIndex];
    if (!scene) continue;

    const { tier1_specific, tier1_alt, tier2_broad, tier2_alt } = sceneBrief.search_phrases;
    const expanderQueries = scene.brollVideoQueries || [];

    if (expanderQueries.length >= 2) {
      // Hybrid merge: expander entity queries + orchestrator narrative queries
      scene.brollVideoQueries = [
        expanderQueries[0],    // expander Tier 1 #1 (entity-specific, e.g. "Tony Devenport Chester court")
        tier1_specific,        // orchestrator Tier 1 (narrative-aware, e.g. "domestic violence documentary")
        expanderQueries[1],    // expander Tier 1 #2 (second entity, e.g. "Tag Heuer watch commercial")
        tier2_broad,           // orchestrator Tier 2 (broad fallback)
      ];
    } else {
      // No expander queries available — use orchestrator queries only
      scene.brollVideoQueries = [tier1_specific, tier1_alt, tier2_broad, tier2_alt];
    }

    scene.visualBrief = sceneBrief as SceneVisualBrief;
  }
}
