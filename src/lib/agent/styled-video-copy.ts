/**
 * ENG-1269 (V5) — what the agent is told about `make_reel` when style-matched videos are switched on
 * (ENG-1264). Dependency-light: the tool catalog imports it.
 */
export { STYLED_MAX_STORIES } from '@/lib/clip-reel/styled-request'

export const STYLED_MAKE_REEL_DESCRIPTION =
  'Make a VIDEO in the brand\'s video style from real footage: a REEL (one story, one vertical video, possibly several clips) '
  + 'or a video CAROUSEL (one page per story, a clip on each page where one exists, photo or text pages otherwise). '
  + 'Use it for "make me a reel/video about…", "a video carousel of these stories", "the top 5 tech stories this week as a video", '
  + 'or pasted Instagram/TikTok/X video links. A trailer, teaser, highlight reel or fast/quick-cut edit of a video the operator pasted '
  + '("a 30-second fast-cut podcast trailer from <YouTube link>") is ALWAYS this tool with that link in post_url, never an audio or text piece. It researches each story with dated sources, writes every page, finds a clip for each page '
  + '(the client\'s pasted links first, then official accounts, news outlets and other credible accounts), and puts a PLAN in this chat in a '
  + 'few minutes. The operator checks the plan (they can swap a clip or change a page) and approves it; only then is the video made, and '
  + 'it appears as a piece to watch and approve. Only a person can approve the plan or the video: never call review_content to approve either. '
  + 'Charged 55 cents per page that shows a clip (held now, settled to the final pages; refunded in full if nothing is made). '
  + 'Pick the format from the operator\'s words: several stories or "carousel" → format "carousel"; otherwise a reel. A vague ask with no '
  + 'stories named → brief and story_count. Subtitles are on wherever someone speaks unless the operator asked for none (subtitles false). '
  + 'A style the operator named ("my Evolving style") → style. A link to copy the look of ("following this reference <link>") → reference_url: '
  + 'the video is drawn in that look (it takes a minute or two longer), and when it is made its card offers "Save this look" to keep it. '
  + 'SLIDES FROM ONE VIDEO: when the operator wants several slides or clips cut from ONE video ("a 7-slide carousel from this video, '
  + 'each slide a different clip", or "make it longer" about a video carousel made in this chat) → format "carousel", slides_from_video '
  + '(the number of slides, 2–8; for "longer" with no number, 7), and post_url: the video link (from their message, or the link the earlier '
  + 'video in this chat was made from). Every slide is a different moment of that video, in story order, the cover its hook; no end card. '
  + 'A long YouTube video (a talk, podcast or keynote of up to 3 hours) works too: its moments are picked from its transcript, and its plan '
  + 'takes about 10 minutes to appear (tell the operator so). With no number of slides asked ("a carousel reel of this video"), 7. '
  + 'A carousel of a particular video they name with NO link ("find Garry Tan\'s YC talk and make a carousel of it") → format "carousel", '
  + 'slides_from_video, and find_video (who, where, what) instead of post_url: it is searched on YouTube and X and shown in the plan to confirm. '
  + 'FIND A VIDEO: when the operator asks you to find a particular existing video (a talk, interview, keynote, podcast episode) '
  + 'with no link ("find that 2-hour Garry Tan talk at Y Combinator and make a highlight reel") → find_video: who, where and what it is in a '
  + 'few words. It is searched on YouTube, X and TikTok (any date) and shown in the plan for the operator to confirm; no news research runs. '
  + 'Never put such an ask in story. A YouTube link the operator pastes (a Short, a talk, an interview) goes in post_url like an X or Instagram link: make_reel cuts the moment of the story from it, or says plainly why it cannot; never send a YouTube link as reference_url. '
  + 'There is no AI-generated video.'
