import { EXPECTED_AGENT_TOOLS } from '@/lib/agent/tool-registry-types'

/**
 * ENG-477 — what screen 7 says it is doing while the first article is written.
 *
 * ─── The defect this answers ───
 *
 * Andre, fourth run-through: *"the box says 'Writing'... I'm not sure if the article here is being
 * written at all... there's no output, and it's just waiting, waiting, waiting. I didn't know: what
 * am I waiting for?"*
 *
 * The screen showed one word for the whole two-to-three minutes, so a run that was working and a
 * run that had died looked identical — in front of the client.
 *
 * ─── Every stage here is OBSERVED, never timed ───
 *
 * The stage advances only when the turn's own stream says a tool started. There is no timer
 * pretending to be progress: a run that stalls in research keeps saying "researching" for as long
 * as it is actually stuck there, which is the true and useful thing to show.
 *
 * That constraint is also why there is no "checking sources" stage, which is the wording Andre
 * used. Source selection and the claim check happen INSIDE `research_topic` — one tool call, no
 * separate signal on the wire. A stage the stream cannot evidence would be decoration, and this
 * screen's whole problem was a label that did not track reality.
 *
 * ─── Forward only ───
 *
 * The agent may call `research_topic` again after starting to write. Letting the label rewind would
 * read as the run going backwards, which is worse than showing the furthest point reached — so
 * {@link advanceStage} never moves left.
 */

export const FIRST_ARTICLE_STAGES = [
  'opening',
  'researching',
  'writing',
  'finding',
] as const

export type FirstArticleStage = (typeof FIRST_ARTICLE_STAGES)[number]

/** What each stage says, in the client's language rather than the tool's. */
export const FIRST_ARTICLE_STAGE_LABELS: Record<FirstArticleStage, string> = {
  opening: 'Opening their workspace',
  researching: 'Researching the story and checking the sources',
  writing: 'Writing the article in their voice',
  finding: 'Finishing up',
}

const STAGE_ORDER: Record<FirstArticleStage, number> = FIRST_ARTICLE_STAGES.reduce(
  (acc, stage, index) => ({ ...acc, [stage]: index }),
  {} as Record<FirstArticleStage, number>,
)

/**
 * Which stage a tool call belongs to.
 *
 * Keyed on the real registry names, so a tool that is renamed stops matching loudly (the entry no
 * longer type-checks) rather than quietly never firing. Tools absent from this map — the video and
 * avatar ones, `complete_task` — do not move the stage: they are not part of writing an article,
 * and a stray call to one must not relabel the screen.
 */
const TOOL_STAGE: Partial<Record<(typeof EXPECTED_AGENT_TOOLS)[number], FirstArticleStage>> = {
  research_topic: 'researching',
  search_articles: 'researching',
  read_attachment: 'researching',
  read_image_url: 'researching',
  get_writer_inputs: 'writing',
  generate_full_pipeline: 'writing',
  review_content: 'writing',
}

/** The tool names worth scanning for, longest first so `search_articles` cannot mask a longer name. */
const SCANNABLE = Object.keys(TOOL_STAGE).sort((a, b) => b.length - a.length)

/**
 * Read a streamed chunk and return the stage to show now.
 *
 * The chunk is scanned as text rather than parsed as a data-stream protocol on purpose: this is a
 * progress label, and a label must not be the thing that breaks when the transport's framing
 * changes. A miss costs a stale word; a parse error would cost the whole screen.
 */
export function advanceStage(current: FirstArticleStage, chunk: string): FirstArticleStage {
  let furthest = current
  for (const tool of SCANNABLE) {
    if (!chunk.includes(tool)) continue
    const stage = TOOL_STAGE[tool as (typeof EXPECTED_AGENT_TOOLS)[number]]
    if (stage && STAGE_ORDER[stage] > STAGE_ORDER[furthest]) furthest = stage
  }
  return furthest
}

/** The stages to list, with the one currently running marked. Drives the checklist on screen. */
export function stageChecklist(
  current: FirstArticleStage,
): Array<{ stage: FirstArticleStage; label: string; state: 'done' | 'working' | 'pending' }> {
  return FIRST_ARTICLE_STAGES.map((stage) => ({
    stage,
    label: FIRST_ARTICLE_STAGE_LABELS[stage],
    state:
      STAGE_ORDER[stage] < STAGE_ORDER[current]
        ? ('done' as const)
        : stage === current
          ? ('working' as const)
          : ('pending' as const),
  }))
}
