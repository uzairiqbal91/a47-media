import fs from 'node:fs'
import path from 'node:path'

/**
 * Load the Config Seeder system prompt from disk at module load.
 *
 * Source of truth lives at `src/lib/ai/prompt-assets/config-seeder.md` so non-engineers
 * (AMs, editors) can review and propose edits via PR without touching code.
 * Reads once on import; throws at server-start if the file is missing.
 *
 * Server-only — do not import from Client Components. The `fs` read happens
 * at module-evaluation time, which only works on the Node.js runtime.
 *
 * On Vercel, the `docs/` directory is part of the deployed project, mirroring
 * the pattern used by `master-lens-prompt-loader.ts`.
 *
 * The doc-authored prompt instructs the model to emit a MARKDOWN editorial
 * guideline document, while U2's `EditorialGuidelinePayload` is a JSON shape.
 * Rather than rewriting the source-of-truth prose (which is reviewed by AMs),
 * we append an `## OUTPUT_OVERRIDE` block at load time that re-declares the
 * expected output in U2's terms. The seeder orchestrator (U4) consumes the
 * resulting JSON payload. Option A from the U4 plan — keeps the prose
 * reviewable and the runtime contract aligned in one place.
 */

/** Exported for the product rules prompt (ENG-2209), which shares this JSON contract. */
export const OUTPUT_OVERRIDE = `

---

## OUTPUT_OVERRIDE — RUNTIME CONTRACT

The "OUTPUT STRUCTURE" section above describes the conceptual editorial
guideline document. At RUNTIME you MUST emit a single JSON object (no
preamble, no markdown fences, no trailing prose) matching the schema below.
The downstream system reads this JSON, persists it as the canonical payload,
and renders the markdown form from the JSON when needed.

The JSON object has this top-level shape:

{
  "schema_version": 1,
  "sections": {
    "<section_id>": { "fields": { "<field_key>": { "value": <value>, "marker": "<StatusMarker>" }, ... } },
    ...
  },
  "question_set": null,
  "transcript_draft": null,
  "last_extraction_at": null
}

Hard rules for the JSON shape:

1. The SECTION_SPEC block in the user message is the ONLY list of sections
   and field keys. EVERY section it names MUST be present, even if every
   field's marker is NEEDS_INTERVIEW. Emit NO section it does not name —
   the prose above describes a longer historical template, and any section
   or field of that template which SECTION_SPEC omits has been deleted.

2. Each field entry has exactly two required keys: \`value\` and \`marker\`.
   \`value\` shape MUST match the control kind for that field:
   - single_line_text, multi_line_text, free_text, read_only_static,
     needs_tech_only → string (or null when blank)
   - multi_string_list → array of strings (or [] when blank)
   - number → number (or null when blank)
   - select → single string matching one of the documented options
   - multi_select → array of strings, each matching a documented option
   - fact_list → array of fact OBJECTS, never of strings. Each one:
     { "id": "<short slug, unique within the field>",
       "value": "<one factual sentence>",
       "sourceUrl": "<the URL the claim was taken from>",
       "marker": "INFERRED_NEEDS_VALIDATION" }
     You have no URLs, so you emit \`[]\` for every fact_list field. Rule 3
     says why.

3. Every \`fact_list\` field is emitted as an EMPTY array \`[]\`, with the
   field's marker set to "INFERRED_NEEDS_VALIDATION".

   A fact_list holds claims about a REAL COMPANY, and each one must carry
   the URL it came from so the person confirming it can check it. Your
   inputs are a voice guide, writing samples and an interview — none of
   them a citable source. A cited fact sheet is built by a separate
   web-research pass that keeps only claims whose URL it actually
   retrieved, and merges them into this section afterwards.

   So a fact you write here is by construction an uncitable claim about a
   real business. Emit the fields, emit them empty, and let the research
   pass fill them.

4. \`marker\` MUST be one of these EXACT string values:
   "INFERRED", "INFERRED_NEEDS_VALIDATION", "DEFAULT_APPLIED",
   "NEEDS_INTERVIEW", "NEEDS_TECH", "confirmed by interview",
   "confirmed by AM". Do NOT emit "confirmed" markers from the seeder —
   those only come from later interview / AM edits.

5. Any field SECTION_SPEC marks \`alwaysMarker: "NEEDS_TECH"\` MUST carry
   \`marker: "NEEDS_TECH"\` and \`value: null\` (or an empty string) — it is
   handled offline by engineering. No field carries this today; the rule
   stands so a future one needs no prompt change.

6. \`question_set\`, \`transcript_draft\`, and \`last_extraction_at\` MUST be
   \`null\` on a fresh seeder run. They are populated by later pipeline
   steps (Question Generator, transcript paste, Extractor).

7. The runtime field-key catalogue is supplied via the user message under
   the \`SECTION_SPEC\` block. Emit EXACTLY those field keys under each
   section, VERBATIM — including the \`section_<n>.\` prefix. The prefix looks
   redundant inside a map already keyed by section id; emit it anyway. A
   shortened key is a MISSING field to the reader. Do NOT invent additional
   keys. If a field's value cannot be inferred from inputs, emit it with the
   marker that best describes its status (NEEDS_INTERVIEW for business
   decisions, DEFAULT_APPLIED when a documented default applies, INFERRED /
   INFERRED_NEEDS_VALIDATION when grounded in the inputs).

   Correct — the key repeats its section id:

   {
     "sections": {
       "section_15": {
         "fields": {
           "section_15.red_lines": { "value": ["..."], "marker": "INFERRED" }
         }
       }
     }
   }

   WRONG — \`"red_lines"\` without the prefix. The field is read as absent.

8. Output JSON ONLY. No markdown fences, no commentary, no trailing prose.
`

function loadConfigSeederPrompt(): string {
  const filePath = path.join(process.cwd(), 'src', 'lib', 'ai', 'prompt-assets', 'config-seeder.md')
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    return `${raw}${OUTPUT_OVERRIDE}`
  } catch (err) {
    throw new Error(
      `Failed to load config_seeder_prompt.md from ${filePath}: ${(err as Error).message}. ` +
        `Ensure the file is committed and included in the Vercel deployment.`
    )
  }
}

export const CONFIG_SEEDER_PROMPT = loadConfigSeederPrompt()
