/**
 * ENG-477 U7 (R8, R10, R13, R15; KD6, KTD4) — what the agent is asked, for the first article.
 *
 * ─── One sentence, composed on the client, sent down the ATTENDED path ───
 *
 * This produces the text of a normal chat message. That is the whole design: the first article is
 * an ordinary attended turn in the workspace, so it is held to exactly the same source rules, voice
 * rules and gates as every other article, and it re-uses the existing generators rather than
 * standing up a parallel one.
 *
 * It is emphatically NOT `runWorkspaceAgentTurn`, which looks like the ready-made "run the agent
 * from server code" helper and is unattended-only on three counts: `requireOnboarded: true`;
 * `forbiddenTools: HEADLESS_FORBIDDEN_TOOLS`, which strips `reframe_as_opinion` — the exact tool
 * for a topic with no verifiable sources; and `HEADLESS_DIRECTIVE`, which says "Do not ask
 * clarifying questions". All three are right for a 3am cron and wrong for a screen with a person in
 * front of it. `HEADLESS_DIRECTIVE`'s own docblock records a nine-hour production outage caused by
 * exactly that mismatch — nine hourly runs, zero drafts, on Shahroz Personal Branding, which is one
 * of the two workspaces this ticket's baseline was measured from.
 *
 * ─── What it must NOT say ───
 *
 * **No image.** KD6 makes the first article free, and text generation already is — measured
 * 2026-07-26 and pinned by `graphics-queue.test.ts`: the pipeline formats are not charged anywhere,
 * and every `deduct_credits` call site is video, avatar, voice, image, or an agent read/watch tool.
 * So "free" needs no billing code; it needs this instruction never to ask for a picture. A hero
 * image would route through `ai-images`, which charges, and a new workspace with an empty balance
 * would fail on the last screen of onboarding.
 *
 * **No research shortcut.** The instruction says research THEN write. It never names a source, a
 * URL or a fact — an invented citation in the sentence that asks for the article is the fastest
 * possible way to violate source fidelity, and the topic came from an LLM suggestion, not a
 * verified corpus.
 *
 * **No fallback if the topic is dry.** If nothing can be sourced the agent says so and the operator
 * picks another. Widening the search is ENG-176's settled failure: the run looks successful while
 * citing a query nobody asked for.
 */

export interface FirstArticleInstructionInput {
  /** The story, as chosen from the suggestions (or typed by the operator). */
  topic: string
  /** The client, named so the turn reads like a brief rather than a template. */
  workspaceName: string
}

/** Belt against a pathological paste reaching the composer. The picker's topics are short. */
const MAX_TOPIC_CHARS = 300

/**
 * The first article's brief, as the operator would have typed it.
 *
 * Deliberately written in the second person and in plain language: it lands in the chat as a
 * visible user message that the CLIENT may well read over a screen-share, so it has to look like a
 * sensible instruction a human gave — not a machine-readable envelope.
 */
export function composeFirstArticleInstruction({
  topic,
  workspaceName,
}: FirstArticleInstructionInput): string {
  const cleaned = topic.replace(/\s+/g, ' ').trim().slice(0, MAX_TOPIC_CHARS)
  if (!cleaned) {
    throw new Error('composeFirstArticleInstruction: a topic is required')
  }

  return [
    `Write ${workspaceName}'s first article, on this story: ${cleaned}`,
    '',
    'Research it first and write it from what you find — in their voice, following their editorial guideline and writing limits.',
    'If you cannot verify sources for this story, say so and stop rather than writing it up as reported fact. Do not substitute a different story.',
    'Text only, no images.',
  ].join('\n')
}
