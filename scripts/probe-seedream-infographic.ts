/**
 * Live Seedream 5.0 infographic probe (#346 / batch plan U4).
 *
 * Settles the two empirical unknowns BEFORE the build commits to an architecture:
 *
 *   1. TEXT LEGIBILITY — can `seedream-5-0-260128` render a text-dense infographic whose
 *      words are actually readable? (The repo's carousel path categorically refused to let
 *      Seedream draw words; this probe decides Arm A "model draws text" vs Arm B "text-free
 *      field + sharp overlay".)
 *   2. SIZE/RATIO CONTRACT — which size/ratio parameters the model accepts for the wizard's
 *      five ratios (9:16, 1:1, 3:4, 4:3, 16:9), per the repo contract: `size: '2K'` keyword
 *      + separate `ratio` field (never `aspect_ratio`, never pixel strings without proof).
 *
 * ══ LEGIBILITY PASS/FAIL BAR — WRITTEN BEFORE ANY RESULT WAS VIEWED ══
 *
 *   A sample PASSES only if ALL of:
 *     (a) every section headline reads correctly at 100% zoom — no invented glyphs, no
 *         dropped/doubled letters, no pseudo-text;
 *     (b) body/stat text is legible at mobile size (the 2K image downscaled to ~420px wide)
 *         for at least ~90% of words — occasional mangling of a long word is tolerable only
 *         if the section's meaning survives;
 *     (c) numbers/stats are EXACT — a wrong digit is an automatic FAIL for stat-heavy
 *         content (an infographic that misquotes a number is worse than none).
 *   ARM DECISION RULE: if ANY of the three densities clearly fails the bar, Arm A fails and
 *   the build pivots to Arm B (operator pre-authorized). Three samples, one per density —
 *   a single lucky render must not commit the build against the codebase's contrary prior.
 *
 *   3. REFERENCE CONSUMPTION A/B — BytePlus silently ignores unknown body fields (HTTP 200),
 *      so only a visual A/B (same prompt, with vs without `image: [urls]`) proves the refs
 *      are consumed.
 *
 * Run:  npx tsx --env-file=/path/to/.env.local scripts/probe-seedream-infographic.ts
 * Outputs: images + a JSON notes file under .probe-seedream/ (gitignored path is fine —
 * results are pasted into the PR, the script itself is the committed record).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { GENERATE_INFOGRAPHIC_PROMPT } from '../src/lib/ai/infographic-prompts'
import type { GraphicStructure } from '../src/types/database'

const ENDPOINT = 'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations'
const MODEL = 'seedream-5-0-260128'
const KEY =
  process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
if (!KEY) throw new Error('No BytePlus key in env — pass --env-file=.env.local')

const OUT = join(process.cwd(), '.probe-seedream')
mkdirSync(OUT, { recursive: true })

interface CallResult {
  label: string
  status: number
  error?: string
  url?: string
  width?: number
  height?: number
  file?: string
}
const results: CallResult[] = []

async function post(body: Record<string, unknown>): Promise<Response> {
  let lastErr: unknown
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await fetch(ENDPOINT, {
        method: 'POST',
        signal: AbortSignal.timeout(120_000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
        body: JSON.stringify({ model: MODEL, response_format: 'url', watermark: false, ...body }),
      })
    } catch (e) {
      lastErr = e
      console.warn(`  transient network error, retry ${attempt + 1}…`)
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)))
    }
  }
  throw lastErr
}

async function call(
  label: string,
  body: Record<string, unknown>,
  save = true,
): Promise<CallResult> {
  const res = await post(body)
  const r: CallResult = { label, status: res.status }
  if (!res.ok) {
    r.error = (await res.text().catch(() => '?')).slice(0, 300)
  } else {
    const data = (await res.json()) as { data?: Array<{ url?: string }>; error?: unknown }
    if (data.error) r.error = JSON.stringify(data.error).slice(0, 300)
    r.url = data.data?.[0]?.url
    if (r.url && save) {
      const img = Buffer.from(await (await fetch(r.url)).arrayBuffer())
      const meta = await sharp(img).metadata()
      r.width = meta.width
      r.height = meta.height
      r.file = join(OUT, `${label}.png`)
      writeFileSync(r.file, img)
    }
  }
  results.push(r)
  console.log(`[${label}] status=${r.status} ${r.width ?? '?'}x${r.height ?? '?'} ${r.error ?? ''}`)
  return r
}

/* ── the three legibility structures, one per text density ─────────────────────────────── */

const sparse: GraphicStructure = {
  visual_hierarchy: {
    entry_point: 'Bold title band at top',
    primary_focal_point: 'Central rising-arrow motif',
    flow_direction: 'top to bottom',
  },
  slides_or_sections: [
    { section_name: 'Title', headline: 'GCC Fintech Rising', visual_description: 'Abstract skyline with upward arrow' },
    { section_name: 'Stat', headline: '$3.5B invested in 2025', visual_description: 'Large numeral treatment' },
    { section_name: 'Takeaway', headline: 'Regulation is the unlock', visual_description: 'Key icon' },
  ],
  design_specs: {
    color_palette: ['#0E2A47', '#D96C2C', '#F5F1E8'],
    typography: 'Editorial serif headlines, clean sans body',
    icon_style: 'flat line',
  },
} as GraphicStructure

const mid: GraphicStructure = {
  visual_hierarchy: {
    entry_point: 'Kicker + headline block',
    primary_focal_point: 'Three stacked stat cards',
    flow_direction: 'top to bottom',
  },
  slides_or_sections: [
    { section_name: 'Header', headline: 'Where Gulf Capital Went in 2025', body_text: 'Sovereign funds shifted from real estate to technology.', visual_description: 'Map silhouette of the Gulf' },
    { section_name: 'Tech', headline: 'Technology: 42%', body_text: 'AI infrastructure and data centres led allocations.', visual_description: 'Server icon' },
    { section_name: 'Energy', headline: 'Energy transition: 27%', body_text: 'Solar and hydrogen projects across three states.', visual_description: 'Sun icon' },
    { section_name: 'Health', headline: 'Healthcare: 18%', body_text: 'Hospital groups and biotech ventures.', visual_description: 'Cross icon' },
    { section_name: 'Footer', headline: 'Source: A47 Media analysis', visual_description: 'Small credit line' },
  ],
  design_specs: {
    color_palette: ['#1A1A1A', '#B8451E', '#F9FAFB'],
    typography: 'Modern editorial',
    icon_style: 'flat',
  },
} as GraphicStructure

const statHeavy: GraphicStructure = {
  visual_hierarchy: {
    entry_point: 'Dense header with kicker, headline, standfirst',
    primary_focal_point: 'Numbered five-row breakdown',
    flow_direction: 'top to bottom, left to right within rows',
  },
  slides_or_sections: [
    { section_name: 'Header', headline: 'Pakistan Remittances: The 2025 Breakdown', body_text: 'Workers abroad sent home a record $38.2 billion in fiscal 2025, up 11.4% year on year.', visual_description: 'Currency-flow motif' },
    { section_name: 'Row1', headline: 'Saudi Arabia — $9.1B (23.8%)', body_text: 'Largest corridor; construction wages rose 6% after Vision 2030 deadlines tightened labour demand.', visual_description: 'Bar 1' },
    { section_name: 'Row2', headline: 'UAE — $7.4B (19.4%)', body_text: 'Dirham corridor stayed flat; fintech apps now carry 31% of transfers, up from 22% in 2024.', visual_description: 'Bar 2' },
    { section_name: 'Row3', headline: 'United Kingdom — $4.9B (12.8%)', body_text: 'Sterling strength added roughly $310 million versus the prior year.', visual_description: 'Bar 3' },
    { section_name: 'Row4', headline: 'United States — $3.7B (9.7%)', body_text: 'Growth slowed to 2.1% as visa issuance tightened.', visual_description: 'Bar 4' },
    { section_name: 'Row5', headline: 'Gulf others — $6.2B (16.2%)', body_text: 'Qatar, Kuwait, Oman and Bahrain combined; Qatar grew fastest at 14%.', visual_description: 'Bar 5' },
    { section_name: 'Footnote', headline: 'Remaining corridors: $6.9B', body_text: 'Source: State Bank of Pakistan, July 2025 bulletin.', visual_description: 'Small print' },
  ],
  design_specs: {
    color_palette: ['#0B3D2E', '#C9A227', '#FFFFFF'],
    typography: 'Dense editorial data-viz',
    icon_style: 'minimal',
  },
} as GraphicStructure

async function main() {
  /* 1 ── legibility at 9:16 across densities */
  for (const [name, gs, title, summary] of [
    ['legibility-sparse', sparse, 'GCC Fintech Rising', 'Gulf fintech investment hit records in 2025.'],
    ['legibility-mid', mid, 'Where Gulf Capital Went in 2025', 'Sovereign wealth allocation shifted decisively toward technology.'],
    ['legibility-statheavy', statHeavy, 'Pakistan Remittances: The 2025 Breakdown', 'A record $38.2B flowed home in fiscal 2025.'],
  ] as const) {
    const prompt = GENERATE_INFOGRAPHIC_PROMPT(gs, title, summary, { width: 2160, height: 3840, label: '9:16' })
    await call(name, { prompt, size: '2K', ratio: '9:16' })
  }

  /* 2 ── size/ratio contract for the five wizard ratios */
  const ratioPrompt = 'Minimal geometric editorial poster, deep navy background, single rust-orange circle, no text.'
  for (const ratio of ['9:16', '1:1', '3:4', '4:3', '16:9']) {
    await call(`ratio-${ratio.replace(':', 'x')}`, { prompt: ratioPrompt, size: '2K', ratio })
  }
  // negative evidence: the two contract-breaking shapes (expected to fail or be ignored)
  await call('size-pixel-string', { prompt: ratioPrompt, size: '2160x3840' })
  await call('aspect-ratio-param', { prompt: ratioPrompt, size: '2K', aspect_ratio: '9:16' })

  /* 3 ── with/without-refs A/B (only visual difference proves `image: [urls]` is consumed) */
  const ref = await call('ref-source', {
    prompt:
      'Brand style reference: warm cream background #F5F1E8, rust orange #B8451E accents, thin hairline rules, elegant serif display type specimen sheet, editorial print aesthetic.',
    size: '2K',
    ratio: '1:1',
  })
  const abPrompt = GENERATE_INFOGRAPHIC_PROMPT(mid, 'Where Gulf Capital Went in 2025',
    'Sovereign wealth allocation shifted decisively toward technology.',
    { width: 2160, height: 3840, label: '9:16' })
  await call('ab-without-refs', { prompt: abPrompt, size: '2K', ratio: '9:16' })
  if (ref.url) {
    await call('ab-with-refs', { prompt: abPrompt, size: '2K', ratio: '9:16', image: [ref.url] })
  }

  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2))
  console.log(`\nDone — ${results.length} calls. Images + results.json in ${OUT}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
