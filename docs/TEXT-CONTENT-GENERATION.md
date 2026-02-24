# Text Content Generation

*Documented: February 18, 2026*

Text content generation produces publish-ready long-form and social media copy (Blog Post, LinkedIn Post, Newsletter, Tweet Thread) from a news article + House Lens combination. Unlike carousel and graphic formats, text formats **skip the storyboard step** and go directly from angle selection to final content.

---

## Supported Formats

| `spec_name` | Word / Character Limit | Max Tokens |
|---|---|---|
| `Blog Post Long` | 1000 words MAX | 8192 |
| `Blog Post Short` | 500 words MAX | 8192 |
| `LinkedIn Post` | 150 words MAX | 4096 |
| `Newsletter` | 500 words MAX | 8192 |
| `Tweet Thread 5` | 280 chars/tweet | 4096 |
| `Tweet Thread 8` | 280 chars/tweet | 4096 |
| `Tweet Thread 12` | 280 chars/tweet | 4096 |

Tweet thread count is resolved via regex in `getTextFormatPrompt()` — any `spec_name` matching `/^Tweet Thread (\d+)$/i` is valid.

---

## Wizard Flow (Text vs. Other Formats)

```
All formats:     Article → Lens → Format → Angles
Text formats:                                       → Generate Content
Other formats:                                      → Review Storyboard → Generate Content
```

The storyboard step is removed at `ContentWizard.tsx:77` using a `useMemo` that filters out `{ id: 'storyboard' }` whenever `format.format === 'text'`.

---

## API Route: `POST /api/runs/[id]/content`

**File**: `src/app/api/runs/[id]/content/route.ts`

The route handles three format families. Text formats fall into the third branch:

```
POST /api/runs/[id]/content
│
├─ isInfographicFormat  → AI image generation (Gemini)
├─ isCarouselFormat     → Two-step generation (structure → copy)
└─ else
    ├─ textPrompt found + isTextFormat  → TEXT PATH  ← this doc
    └─ no textPrompt                    → Generic GENERATE_CONTENT
```

### Step 1: Fetch angle data (storyboard substitute)

Because text formats skip the storyboard, the route fetches the **angle artifact** instead:

```ts
// src/app/api/runs/[id]/content/route.ts:85-99
const { data: angleArtifact } = await supabase
  .from('artifacts')
  .select('id, content')
  .eq('run_id', runId)
  .eq('artifact_type', 'angles')
  ...
angleData = angles[run.selected_angle_index ?? 0]
```

### Step 2: Select system prompt

`getTextFormatPrompt(format.spec_name)` from `src/lib/ai/text-prompts.ts` returns the format-specific system prompt. Returns `null` for unrecognised spec names (falls through to generic prompt).

### Step 3: Build user prompt

Assembled at `route.ts:488-509`:

```
## SOURCE ARTICLE
<news.deep_research_article or news.summary>

## SELECTED ANGLE
- Angle Type, Title, Thesis, Key Focus
- Suggested Hook, Key Quote, Emotional Arc, Supporting Evidence

## STORYBOARD (approved outline)        ← only if somehow present (backward compat)
<storyboard JSON>

## CREATOR LENS
<lens JSON converted to markdown>

## FORMAT SPECIFICATION
<format.spec_name + format.spec_details>
```

### Step 4: AI call

```ts
callOpenRouter(systemPrompt, userPrompt, { temperature: 0.7, maxTokens })
```

Response goes through `parseAIResponse()` which has a fallback regex to extract the first `{...}` from responses with surrounding text.

### Step 5: Version and save

```ts
content_outputs.insert({
  run_id: runId,
  content: parsed,          // structured JSON object
  version_number: nextVersion,
  is_current: true,
  status: 'final'
})
```

Previous `is_current` row is set to `false`. Run status updated to `'completed'`.

---

## Prompt Architecture (`src/lib/ai/text-prompts.ts`)

### Shared preambles (injected into every format prompt)

**`WRITING_QUALITY_RULES`** — AI voice suppression:
- Blocklist of AI vocabulary words: `delve`, `tapestry`, `pivotal`, `testament`, `underscore`, `garner`, `vibrant`, `nestled`, `groundbreaking`, `renowned`, `showcase`, `interplay`, `intricate`
- Banned patterns: significance inflation, copula avoidance (`serves as` → `is`), negative parallelisms (`it's not just X, it's Y`), em dash overuse, generic conclusions, vague attributions
- Requirements: vary sentence rhythm, use specific examples, write at 10th grade reading level

**`LENS_ALIGNMENT_RULES`** — brand voice enforcement:
- Match creator's voice, tone, and language style exactly
- Respect red lines and boundary rules
- Apply signature phrases and hook patterns where natural

### Per-format prompt details

**Blog Post Long** — Chooses one of three structural frameworks:
1. Narrative-first (human interest, case studies)
2. Data-driven with story anchors (statistics, trends)
3. Contrarian essay (opinion, "everyone's wrong" takes)

**Blog Post Short** — Atomic essay format: single idea, 2-3 paragraphs, punchy close.

**LinkedIn Post** — Justin Welsh 3-step formula: Scroll-Stopper hook → Flip the Script → Gasoline + Teaser. Single-sentence paragraphs, no hashtags, no links (algorithm penalties).

**Newsletter** — Standard email structure: subject line (8 words max) → preview text → greeting → lead → 2-3 sections → single CTA → sign-off.

**Tweet Thread** — `GENERATE_TWEET_THREAD(n)` is a function parameterised by count, so structure descriptions (e.g. "Body tweets 3 to N-1", "CTA tweet N") are dynamically generated. Hook tweet → Context tweet → Body tweets (one idea each, screenshot-safe) → CTA tweet (genuine question, not "follow me"). 280 chars HARD MAX per tweet.

### Prompt → type mapping

All prompts output structured JSON that matches the types in `src/types/text-content.ts`. Each output includes:
- `generation_meta` — format name, word/character counts, reading time, structural framework chosen
- `content` — format-specific fields (see types below)
- `quality_checks` — pass/fail self-assessment by the AI (word count, reading level, humanizer, lens alignment, storyboard fidelity)

---

## TypeScript Types (`src/types/text-content.ts`)

```ts
type TextFormatOutput =
  | BlogPostOutput        // title, introduction, sections[], conclusion, meta_description, tags
  | LinkedInPostOutput    // hook, body, closing, full_text
  | NewsletterOutput      // subject_line, preview_text, greeting, introduction, sections[], cta, sign_off
  | TweetThreadOutput     // thread_hook, tweets[{ position, text, character_count, tweet_type, has_media_hook }]
```

Type guards (`isBlogPostOutput`, `isLinkedInPostOutput`, etc.) use field presence checks (not `instanceof`) since data arrives as parsed JSON. `isStructuredTextContent()` is the union check used by display routing.

---

## Content Display (`src/components/content-display/`)

`FormatContentDisplay.tsx` acts as a router — runs type guards in order and renders the matching component:

| Type guard passes | Component rendered |
|---|---|
| `isBlogPostOutput` | `BlogPostDisplay` |
| `isLinkedInPostOutput` | `LinkedInPostDisplay` |
| `isNewsletterOutput` | `NewsletterDisplay` |
| `isTweetThreadOutput` | `TweetThreadDisplay` |

Each display component renders the structured JSON fields in a platform-native layout (e.g. `TweetThreadDisplay` renders individual tweet cards with character counts; `NewsletterDisplay` renders subject line, preview text, sections as a mock email).

---

## Refinement (`POST /api/runs/[id]/content/refine`)

**File**: `src/app/api/runs/[id]/content/refine/route.ts`

Takes the current `content_outputs` row and applies a free-text instruction. `getFormatConstraints(specName)` appends format-specific limits to the system prompt to prevent refinements from violating word/character caps:

| Format | Constraint injected |
|---|---|
| Blog Post Long | 1000 words MAX, preserve section structure |
| Blog Post Short | 500 words MAX |
| LinkedIn Post | 150 words MAX, keep hook/body/closing/full_text |
| Newsletter | 500 words MAX, subject line max 8 words |
| Tweet Thread* | 280 chars HARD MAX per tweet, recount after any change |

The refined output is saved as `version_number + 1`; old version marked `is_current = false`.

---

## Key Design Decision

Text formats skip the storyboard step because the **angle already provides the full creative brief** — thesis, hook, emotional arc, key quote, and supporting evidence. The storyboard step exists for carousel/graphic formats where a slide-by-slide structure needs human review before copy is written. For text, the AI has enough context to go directly from angle to final publishable copy.
