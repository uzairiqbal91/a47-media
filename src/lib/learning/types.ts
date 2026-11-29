/**
 * ENG-39 · Workspace learning loop types. ENG-892 · every rejection teaches.
 *
 * Single-table model: workspace_learning_rules holds the full lifecycle.
 * Since ENG-892 a rejection is distilled into 1–5 lessons that are ACTIVE at once (`applied`);
 * dismiss and revert are the undo. `proposed` survives only on rows written before ENG-892.
 */

export type LearningRuleStatus = 'proposed' | 'applied' | 'dismissed' | 'reverted'

/**
 * ENG-2006 — who reads a lesson (`workspace_learning_rules.scope`). `all`: every non-ad reader
 * (carousels, captions, articles, the painter, chat, the morning pack, the lesson checks). `ads`: a
 * lesson from an Ad review comment, read only by the video-ad paths (`plan_ad`, its Enhance step).
 */
export const LESSON_SCOPES = ['all', 'ads'] as const
export type LessonScope = (typeof LESSON_SCOPES)[number]

/** Which stage of the work a lesson is about — and so which stage is handed it. */
export const LESSON_TARGETS = ['copy', 'caption', 'visual', 'topic', 'sourcing', 'format'] as const
export type LessonTarget = (typeof LESSON_TARGETS)[number]

/**
 * The mechanical bans a lesson may carry, each mapped to a vetted pattern in `lesson-check.ts`.
 * A closed list on purpose: a model-written regular expression would be run on every piece.
 */
export const LESSON_BAN_PATTERNS = ['hashtags', 'emoji', 'exclamation_marks'] as const
export type LessonBanPattern = (typeof LESSON_BAN_PATTERNS)[number]

/** One mechanical ban: a closed-list pattern, where it applies. */
export interface LessonBan {
  /** `slides` = every slide's visible text; `all` = caption and slides. */
  field: 'caption' | 'slides' | 'all'
  pattern: LessonBanPattern
}

/**
 * Stored on `workspace_learning_rules.check_spec` as `{ "bans": [...] }`. An empty list is an explicit
 * "no ban" (the model said so, or inference ran and found none); SQL NULL means never inferred.
 */
export interface LessonCheckSpec {
  bans: LessonBan[]
}

/** One lesson as the distiller returns it, before it is stored. */
export interface DistilledLesson {
  text: string
  targets: LessonTarget[]
  bans: LessonBan[]
  failure_signature: string
  /** The existing lesson this one restates or updates, as the distiller judged it (a listed id). */
  same_as?: string | null
}

/** An active lesson as every reader receives it. */
export interface WorkspaceLesson {
  id: string
  text: string
  targets: LessonTarget[]
  bans: LessonBan[]
  /**
   * ENG-981 — the lesson demands real photos only ("authentic news photography only", "reject any
   * illustrated slides"). Derived on every read from its current words (`inferLessonRealPhotosOnly`),
   * never stored and never from a model. One active `visual` lesson with it switches a carousel to the
   * photo-only rule (photos tried on every picture slide, no painted picture in their place) exactly
   * as the operator's own "no illustrations" does (`realPhotosOnlyLessons`). ENG-1010 reads it too.
   */
  realPhotosOnly: boolean
  failureSignature: string
  hitCount: number
  /**
   * ENG-2100 — a universal ad lesson (`ad_universal_lessons`, approved by Andre) for every brand's
   * video ads, not one brand's own. Only the video-ad readers (`loadAdLessons`) ever return one.
   */
  universal?: true
}

/** What the reviewer was looking at when they rejected — the distiller reads all of it. */
export interface RejectedPieceContext {
  caption: string
  slides: Array<{ headline: string; body: string }>
  /** Non-carousel pieces: a bounded preview of the body. */
  snippet: string
}

export interface RejectionContext {
  reason: string
  piece: RejectedPieceContext
  /** The workspace's open lessons, so the distiller can say which one a new lesson restates. */
  existing?: Array<{ id: string; text: string }>
  /** The reviewer is A47 staff: a fallback lesson is first rephrased neutrally (their words if not). */
  reviewerIsStaff?: boolean
  /**
   * The model calls finish by this time (ms since epoch): each call's timeout fits what is left, and
   * a call with too little time is skipped (the reviewer's words are kept). Absent, no deadline.
   */
  deadlineAt?: number
  /** The clock, for tests. */
  now?: () => number
}
