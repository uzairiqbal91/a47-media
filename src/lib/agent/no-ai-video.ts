/**
 * ENG-1217 — the chat agent no longer makes AI-generated video (`generate_video` storyboard →
 * scenes → stitch was dropped on 10 Oct 2026: it failed at submit for every request and nothing
 * had stitched since 7 Aug). Its tools stay registered (retired / hidden) so old conversations,
 * ledger rows and approvals still resolve, but the model is never offered them.
 *
 * One sentence the system prompt and every tool refusal share, so the agent offers what it CAN
 * make instead of promising a video. Pure on purpose: the workflow-safe registry graph may reach it.
 */
export const NO_AI_VIDEO_GUIDANCE =
  'You cannot make an AI-generated video; never offer or promise one. When the operator asks for a video: '
  + 'if make_reel is among your tools, offer a REEL of real footage about the story (make_reel), and if no '
  + 'usable clip is found, a photo slideshow video made from the story\'s carousel (make_slideshow); if '
  + 'make_reel is NOT among your tools, say plainly that you cannot make videos here and offer a carousel or '
  + 'an image instead. A video SCRIPT is text: generate_full_pipeline with modality "text".'
