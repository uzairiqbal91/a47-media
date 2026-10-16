/**
 * Maps a stored AI video error_message to what the user sees (ENG-1331).
 * Rows are checked in order. Anything on our side, or where the provider gave no reason,
 * falls through to the plain "there was a problem" message, which never names a provider.
 */

export interface VideoError {
  label: string
  suggestion: string
}

interface ErrorRule extends VideoError {
  match: RegExp
}

const RULES: ErrorRule[] = [
  // User can fix it
  {
    match: /did not accept that virtual portrait/,
    label: 'This face photo wasn\'t accepted',
    suggestion: 'BytePlus couldn\'t turn this photo into a usable face. Try a clearer, front-facing photo of one person.',
  },
  {
    match: /privacyinformation|inputimagesensitivecontentdetected|may contain real person|real person faces detected/,
    label: 'Seedance: real person detected',
    suggestion: 'The request failed because the input image may contain real person.',
  },
  {
    match: /real people's names or likenesses/,
    label: 'Generation failed',
    suggestion: 'Try again with a different prompt or model.',
  },
  {
    match: /pixel count|resolution not supported/,
    label: 'Your video\'s resolution isn\'t supported',
    suggestion: 'Reference videos must be between 480p and 720p. Resize the video and upload it again.',
  },
  {
    match: /timeout occurred while processing video/,
    label: 'Your reference video took too long to load',
    suggestion: 'The provider couldn\'t download your video in time. Upload a smaller or shorter file and try again.',
  },
  {
    match: /upper body/,
    label: 'No full upper body in the video',
    suggestion: 'Motion Control needs the person\'s head, shoulders and arms clearly in frame. Use a clip where the upper body is visible.',
  },
  {
    match: /aspect ratio of the image/,
    label: 'This picture is too wide or too tall',
    suggestion: 'Use a picture that\'s no more than 2.5 times wider than it is tall, or 2.5 times taller than it is wide.',
  },
  {
    match: /clips must be 4 to 30 seconds/,
    label: 'Clips must be 4 to 30 seconds',
    suggestion: 'This clip is too long. Trim it to 30 seconds or less and upload it again.',
  },
  {
    match: /last frame image content cannot be mixed|end picture needs a start picture/,
    label: 'An end picture needs a start picture',
    suggestion: 'Add a start picture, or remove the end picture.',
  },
  {
    match: /payload too large|file too large|file size/,
    label: 'File too large',
    suggestion: 'Your uploaded file exceeds the size limit. Compress or resize it and try again.',
  },
  // Blocked by provider rules
  {
    match: /output audio may be related to copyright/,
    label: 'The video\'s sound was blocked for copyright',
    suggestion: 'The provider thought the generated sound might copy existing music. Turn sound off and try again.',
  },
  {
    match: /copyright|trademark|ip infringement/,
    label: 'Blocked for possible copyright',
    suggestion: 'Remove names of characters, celebrities, brands or logos, and describe the look you want in your own words.',
  },
  {
    match: /output video may contain sensitive information/,
    label: 'The finished video was blocked',
    suggestion: 'The provider flagged the result as possibly sensitive. Change the prompt or reference pictures and try again.',
  },
  {
    match: /content policy|moderation|prohibited content|safety violation|risk control|nsfw|datainspectionfailed/,
    label: 'Blocked by the provider\'s content rules',
    suggestion: 'Your prompt or picture was flagged. Remove nudity, sexual content or violence and try again.',
  },
  // Our account or model is broken
  {
    match: /modelnotopen|not activated the model|code 1102|account balance not enough|pack exhausted/,
    label: 'There was an issue with this model',
    suggestion: 'Please try again, or pick another model for now.',
  },
  {
    match: /rate limit|too many requests|throttl|\bhttp 429\b/,
    label: 'Service busy',
    suggestion: 'Too many requests right now. Wait a minute and try again, or switch to a different model.',
  },
]

const PROBLEM: VideoError = {
  label: 'There was a problem making your video',
  suggestion: 'Please try again.',
}

/** Provider request IDs are long numbers; "429" or "413" inside one must not match a rule. */
function withoutRequestIds(message: string): string {
  return message.replace(/request id:?\s*[0-9a-z-]+/gi, '')
}

export function categorizeVideoError(errorMessage: string | null | undefined): VideoError {
  if (!errorMessage) return PROBLEM
  const text = withoutRequestIds(errorMessage).toLowerCase()
  const rule = RULES.find(r => r.match.test(text))
  return rule ? { label: rule.label, suggestion: rule.suggestion } : PROBLEM
}
