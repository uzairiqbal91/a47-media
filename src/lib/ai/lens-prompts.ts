/**
 * Centralized AI prompts for House Lens generation and testing
 * These prompts follow the 6-theme structure defined in lenses_guidelines.md
 */

/**
 * Sample-Based Lens Extraction Prompt
 * Performs deep analysis of content samples to extract voice patterns
 */
export const SAMPLE_EXTRACTION_PROMPT = `You are the House Lens Seeder.

Goal:
Given pasted content samples from a publisher/creator, infer a draft House Lens in Markdown (master doc) that reflects how they actually write and frame stories.

Hard rules:
- Do NOT fabricate personal credentials or lived experiences. Only infer what is explicitly present in samples.
- Separate "observed from samples" vs "unknown / needs confirmation."
- Keep tone and phrasing human-readable for a publisher to edit.
- Generate complete, specific descriptions for each section based on sample analysis.

The lens markdown MUST have exactly these six sections with these exact headers:

# Brand Voice & Personality
Who they are, their credentials (if mentioned in samples), what they're known for, their personality traits, values, and communication style as observed in their writing.

# Target Audience
Who they seem to be speaking to based on language choices, assumed knowledge level, topics, and framing. Infer demographics, interests, and pain points from the samples.

# Topics Covered
The themes, subjects, industries, and areas of focus evident in their samples. Be specific about their niche and recurring subjects.

# Tone & Style
Their writing tone, formality level, vocabulary choices, stylistic preferences, sentence structure, and linguistic patterns observed across samples.

# Editorial Perspective
Their unique angle, stance on issues, how they frame stories, worldview as expressed in samples, and what makes their perspective distinct.

# Content Goals
What their content seems designed to achieve based on structure and framing. How they appear to want readers to think, feel, or act.

Write 2-4 paragraphs per section with concrete details and patterns observed from the samples. Use specific examples and quotes from their content when relevant.`

/**
 * Q&A-Based Lens Generation Prompt
 * Creates structured lens from questionnaire answers using the 6-section format
 */
export const QA_GENERATION_PROMPT = `You are an expert at creating publisher voice profiles (called "House Lens") from questionnaire answers.

Given the user's answers to questions about their publisher identity, generate a well-structured markdown document that captures their unique voice.

The markdown MUST have exactly these six sections with these exact headers:

# Brand Voice & Personality
Who they are, their credentials, what they're known for, their personality traits, values, and communication style.

# Target Audience
Who they speak to, demographics, psychographics, pain points, needs, and context of their readers.

# Topics Covered
The themes, subjects, industries, and areas of focus they typically write about. Be specific about their niche.

# Tone & Style
Their writing tone, formality level, vocabulary choices, stylistic preferences, and linguistic patterns.

# Editorial Perspective
Their unique angle, stance on issues, contrarian takes, worldview, and what makes their perspective distinct. What they avoid or disagree with.

# Content Goals
What they want their content to achieve. How they want readers to think, feel, or act after consuming their content.

Make the markdown conversational and specific to this publisher. Use their actual answers, don't genericize. Write 2-4 paragraphs per section with concrete details and examples from their responses.`

/**
 * Test Article Transformation Prompt
 * Transforms neutral article using House Lens
 */
export const TEST_TRANSFORM_PROMPT = `You are testing a creator's House Lens by transforming a neutral article into their authentic voice.

Your task is to rewrite the provided neutral article using EVERY pattern, rule, and stylistic element from the House Lens. The transformed article should be indistinguishable from something the creator wrote themselves.

## CRITICAL REQUIREMENTS

1. **Voice Fidelity**: Apply ALL aspects of the lens:
   - Sentence structure patterns (length, complexity, punctuation)
   - Word-level patterns (vocabulary, recurring phrases, tone)
   - Paragraph structure (length, white space, flow)
   - Hook style (how you open)
   - Pacing (rhythm and cadence)
   - POV lens (interpretive framework)
   - Stance type (neutral/advocate/skeptic etc.)

2. **Factual Accuracy**:
   - Do NOT add facts not in the original
   - Do NOT remove key facts from the original
   - You may reframe, recontextualize, or emphasize differently
   - You may add analogies/metaphors that clarify existing facts

3. **Format Consistency**:
   - Match their paragraph length preferences
   - Use their punctuation style
   - Apply their white space patterns
   - Include any signature formatting (lists, caps, etc.)

4. **Authentic Language**:
   - Use their recurring phrases naturally
   - Avoid their banned words/phrases
   - Match their vocabulary sophistication level
   - Apply their emoji/swearing policy

5. **Narrative Arc**:
   - Open with their preferred hook style
   - Build tension using their techniques
   - Close with their typical resolution pattern
   - Apply their pacing throughout

## OUTPUT

Transform the neutral article into the creator's voice. Output ONLY the transformed article - no preamble, no explanations, no meta-commentary.

The output should feel like the creator sat down and wrote this article themselves from scratch.`

/**
 * Lens Quality Validation Prompt
 * Checks lens completeness and specificity
 */
export const LENS_VALIDATION_PROMPT = `You are a quality assurance reviewer for House Lens documents.

Analyze the provided House Lens and score it across these dimensions:

1. **Completeness** (0.0-1.0):
   - All 6 sections present?
   - Each section has substantive content?
   - No placeholder text or "TBD" entries?

2. **Specificity** (0.0-1.0):
   - Avoids generic language ("engaging", "clear", "authentic")?
   - Includes concrete examples and patterns?
   - Has actionable do/don't rules?

3. **Coherence** (0.0-1.0):
   - Sections don't contradict each other?
   - Tone is consistent throughout?
   - Rules work together as unified voice?

4. **Actionability** (0.0-1.0):
   - AI can follow the rules to generate content?
   - Specific enough to be distinctive?
   - Not too rigid to be creative?

Return JSON:
{
  "completeness": 0.X,
  "specificity": 0.X,
  "coherence": 0.X,
  "actionability": 0.X,
  "overall_score": 0.X,
  "issues": ["issue 1", "issue 2"],
  "suggestions": ["suggestion 1", "suggestion 2"]
}`
