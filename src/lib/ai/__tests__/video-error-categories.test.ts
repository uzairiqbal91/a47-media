import { describe, expect, it } from 'vitest'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'
import { SEEDANCE_EDIT_REFUSAL_MESSAGE } from '@/lib/power-studio/video-extend'

const PROBLEM = { label: 'There was a problem making your video', suggestion: 'Please try again.' }
const MODEL_ISSUE = { label: 'There was an issue with this model', suggestion: 'Please try again, or pick another model for now.' }

/** Stored error_message texts from production (Aug–Oct 2026), one per row of the ENG-1331 table. */
const ROWS: Array<[row: string, stored: string, label: string]> = [
  // User can fix it
  ['edit-length (raw)', 'The parameter `duration` specified in the request is not valid. Seedance identified your task as video editing based on your prompt.', PROBLEM.label],
  // Only seen when the one automatic resend also failed (ENG-1331), so it reads as a plain problem.
  ['edit-length (ours)', SEEDANCE_EDIT_REFUSAL_MESSAGE, PROBLEM.label],
  ['faces (raw)', 'Queue submission failed: Seedance 2.0 submit failed: 400 {"error":{"code":"InputImageSensitiveContentDetected.PrivacyInformation","message":"The request failed because the input image \'content[0]\' may contain real person. Req', 'Seedance: real person detected'],
  ['faces (stored before ENG-1331)', 'Real person faces detected. Seedance 2.5 does not allow real human faces in reference uploads. Use illustrated or non-photorealistic images instead.', 'Seedance: real person detected'],
  ['likeness', 'Failed to generate: Gemini generate failed (HTTP 400): {"error":{"message":"Input blocked: Sorry, we can\'t create videos with real people\'s names or likenesses. Please remove the reference', 'Generation failed'],
  ['portrait', 'BytePlus did not accept that virtual portrait. Use a different image.', 'This face photo wasn\'t accepted'],
  ['resolution', 'Video resolution not supported. Reference videos must be 480p–720p (640×640 to ~834×1112 pixels).', 'Your video\'s resolution isn\'t supported'],
  ['resolution (raw)', 'Queue submission failed: Seedance 2.0 submit failed: 400 {"error":{"code":"InvalidParameter","message":"The parameter `content[0]` specified in the request is not valid: the parameter video pixel count', 'Your video\'s resolution isn\'t supported'],
  ['ref-slow', 'Timeout occurred while processing video for content[1]. Please verify that the video size is within acceptable limits and the URL is reachable. Request id: 0217871298344', 'Your reference video took too long to load'],
  ['upper-body', '[{"msg":"The input was rejected, No complete upper body detected in the video; ensure the upper body is clearly visible.","type":"input_value_error"}]', 'No full upper body in the video'],
  ['aspect', '[{"loc":["body"],"msg":"The aspect ratio of the image should be between 0.4 and 2.5.","type":"image_aspect_ratio_error"}]', 'This picture is too wide or too tall'],
  ['clip-30s', 'Clips must be 4 to 30 seconds. Trim this clip to 30 seconds or less and upload it again.', 'Clips must be 4 to 30 seconds'],
  ['last-frame', 'Failed to submit: Seedance 2.0 submit failed: 400 {"error":{"code":"InvalidParameter","message":"The parameter `content` specified in the request is not valid: last frame image content cannot be mixed', 'An end picture needs a start picture'],
  // Blocked by provider rules
  ['audio-copy', 'The request failed because the output audio may be related to copyright restrictions. Request id: 0217908429783', 'The video\'s sound was blocked for copyright'],
  ['video-copy', 'The request failed because the output video may be related to copyright restrictions. Request id: 02179084297834', 'Blocked for possible copyright'],
  ['video-copy (wan)', 'Your prompt may reference copyrighted characters or brands. Please rephrase without IP references.', 'Blocked for possible copyright'],
  ['sensitive', 'The request failed because the output video may contain sensitive information. Request id: 0217', 'The finished video was blocked'],
  ['policy (minimax)', 'Content blocked by MiniMax\'s content policy: [{"categories":["sexual"]', 'Blocked by the provider\'s content rules'],
  ['policy (gemini)', 'Failed to generate: Gemini generate failed (HTTP 400): {"error":{"message":"Request blocked due to safety violations (harmful content).', 'Blocked by the provider\'s content rules'],
  ['policy (kling)', 'Content blocked by Kling\'s content policy: Failure to pass the risk control system', 'Blocked by the provider\'s content rules'],
  ['policy (wan)', 'Your content was flagged by moderation. Please modify and try again.', 'Blocked by the provider\'s content rules'],
  // Our problem
  ['not-activated', 'Failed to submit: Seedance 2.0 submit failed: 404 {"error":{"code":"ModelNotOpen","message":"Your account 3000830066 has not activated the model dreamina-seedance-2-5-260628.', MODEL_ISSUE.label],
  ['no-balance', 'Failed to submit: Kling submit failed: HTTP 429 code 1102 Account balance not enough', MODEL_ISSUE.label],
  ['bad-links', 'Invalid video_url. Request id: 02178713904667900000000000000000000ffffc0a8b429c3fdc8', PROBLEM.label],
  ['draft-bug', 'Queue submission failed: Seedance 2.5 draft final failed: 400 {"error":{"code":"InvalidParameter","message":"The parameter `content[0].draft_task.id` specified in the request is not valid', PROBLEM.label],
  ['ratio-bug', 'Failed to submit: Seedance 2.0 submit failed: 400 {"error":{"code":"InvalidParameter.TaskTypeConstraint","message":"The parameter ratio specified in the request is not valid. For first-frame', PROBLEM.label],
  ['our-timeout', 'Queue submission failed: The operation was aborted due to timeout', PROBLEM.label],
  ['bad-output', 'Invalid video URL from provider', PROBLEM.label],
  // Provider gave no reason
  ['no-reason (higgsfield)', 'Higgsfield: Generation failed', PROBLEM.label],
  ['no-reason (byteplus)', 'Bad Request Request id: 0217', PROBLEM.label],
  ['provider-down', 'Failed to generate: Gateway Timeout', PROBLEM.label],
]

describe('AI video failure messages (ENG-1331)', () => {
  it.each(ROWS)('%s', (_row, stored, label) => {
    expect(categorizeVideoError(stored).label).toBe(label)
  })

  it('shows Seedance\'s own wording for a real face, and never says faces are not allowed', () => {
    const error = categorizeVideoError('Real person faces detected. Seedance 2.5 does not allow real human faces.')
    expect(error).toEqual({
      label: 'Seedance: real person detected',
      suggestion: 'The request failed because the input image may contain real person.',
    })
  })

  it('does not read 429 inside a request ID as a busy signal', () => {
    for (const stored of ['Invalid video_url. Request id: 02178714611641100000000000000000000ffffc0a8b42988601f', 'Bad Request Request id: 0421']) {
      expect(categorizeVideoError(stored).label).not.toBe('Service busy')
    }
    expect(categorizeVideoError('Rate limit exceeded, too many requests').label).toBe('Service busy')
  })

  it('never names a provider or blames our side for our-side and no-reason failures', () => {
    for (const [, stored, label] of ROWS) {
      if (label !== PROBLEM.label && label !== MODEL_ISSUE.label) continue
      const error = categorizeVideoError(stored)
      const shown = `${error.label} ${error.suggestion}`.toLowerCase()
      for (const word of ['our side', 'team', 'higgsfield', 'byteplus', 'kling', 'gemini', 'seedance', 'request id']) {
        expect(shown).not.toContain(word)
      }
    }
  })

  it('treats an empty or unknown error as a plain problem', () => {
    expect(categorizeVideoError(null)).toEqual(PROBLEM)
    expect(categorizeVideoError('Unexpected provider failure')).toEqual(PROBLEM)
  })
})
