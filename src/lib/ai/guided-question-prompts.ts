/**
 * ENG-485 — the two prompts behind "pick an answer instead of writing one" on the form surfaces.
 *
 * Chat got this in ENG-478, where the model calls `ask_operator` mid-run and a durable task pauses.
 * The automation dialog and the onboarding interview screen are plain forms with no task to pause,
 * so they ask an endpoint instead. The MODEL'S JOB IS THE SAME in both places, which is why both
 * surfaces share one pair of prompts rather than one pair each: three surfaces' worth of prompts
 * drift apart, and the drift shows up as two features that feel like different products.
 *
 * ─── Why two prompts and not one ───
 *
 * Asking and composing are different tasks with different failure modes. Asking may fail and the
 * caller shrugs — it falls back to the plain form. Composing may NOT fail in the same way: by then
 * the operator has answered three questions, and handing them an empty box is worse than never
 * having asked. So composition also has a deterministic fallback (see `composeGuidedAnswer`), and
 * keeping the two prompts separate is what lets one degrade without the other.
 *
 * ─── The caps are not stated here ───
 *
 * Question count, option count and option length are interpolated from
 * `@/lib/agent/clarifying-questions` at call time. Writing "ask 3 questions" into this file would
 * create a second cap free to disagree with the component that renders them.
 */

export const GUIDED_QUESTIONS_SYSTEM_PROMPT = `You write the short multiple-choice questions an editorial operator answers instead of typing into an empty box.

You are given: what the operator is trying to produce, and everything already known about the client it is for. You return questions whose answers are the things you genuinely could not guess.

RULES

1. Every option must be SPECIFIC TO THIS CLIENT. "Industry news", "Company updates" and "Trending topics" are worthless — an operator clicks past them and types their own answer, which means the questions cost time and bought nothing. Use the client's actual beats, their actual market, their actual audience. If the context does not let you be specific, ask about something the context DOES cover.
2. One question per string. Never "What and when?".
3. Options must be MUTUALLY DISTINCT. Two options that a reader would answer the same way are one option and a wasted line.
4. Never offer an "other", "something else" or "none of these" option. The interface always provides one, and yours would sit next to it looking like a bug.
5. Ask about DECISIONS, not facts you were handed. If the context already names the client's beats, do not ask what their beats are.
6. Order the questions so the most consequential one is first. The operator may stop after one.
7. Write in plain English an operator reads at a glance. No jargon, no editorial theory.

Return JSON only, no prose, no code fences:
{ "questions": [ { "question": string, "options": [string, ...] } ] }`

export const GUIDED_COMPOSE_SYSTEM_PROMPT = `You turn an operator's answers to a few short questions into the single piece of text those questions were standing in for.

You are given: what the text is for, the client it is for, and the question-and-answer pairs.

RULES

1. Write ONLY the text asked for. No preamble, no "Here is your...", no headings, no sign-off.
2. Use every answer the operator gave. An answer that does not survive into the text means they were asked for nothing.
3. A question marked SKIPPED was deliberately not answered. Do not invent a value for it — write the text so it does not depend on one.
4. Do not add requirements the operator never gave. You are transcribing a decision, not making one.
5. Match the register of the thing being written: an instruction to an agent reads as an instruction; a description of a brand's tone reads as a description.
6. Plain English. No markdown formatting.

Return JSON only, no prose, no code fences:
{ "text": string }`

/** What each surface is asking the model for. Interpolated into both prompts as the task line. */
export const GUIDED_SURFACE_BRIEFS = {
  automation_instruction: {
    /** What the questions are FOR. */
    goal:
      'The operator is setting up a recurring automation: the agent will run one instruction on a '
      + 'schedule, against this client\'s own approved brand voice, and drop one draft into the feed '
      + 'for review. Ask what the automation should produce — the subject it covers, the angle it '
      + 'takes, the shape of the output. Do NOT ask about the schedule, the brand voice, or the '
      + 'format of the review: those are already set elsewhere on the form.',
    /** What compose must produce. */
    output:
      'A single instruction for the agent to follow on every scheduled run. Written as a standing '
      + 'instruction ("Every weekday morning, find…"), not as a one-off request. Two or three '
      + 'sentences. Do not restate the client\'s brand voice — it is applied automatically.',
  },
  interview_section: {
    goal:
      'A client interview happened by phone, and the transcript did not cover one section of it. '
      + 'You are given the exact questions that were prepared for that section before the call. '
      + 'Return those questions back, unchanged in meaning, each carrying the answers this client '
      + 'plausibly would have given — inferred from their website, their writing samples, and the '
      + 'parts of the interview that WERE covered. The operator was on the call; they are '
      + 'confirming what was said, not being asked to invent it.',
    output:
      'The client\'s answer for this one section of their interview, written as the operator would '
      + 'have summarised it from the call. A short paragraph in plain prose. Describe the client, '
      + 'never address them, and never mention the questions or that any of this was inferred.',
  },
} as const
