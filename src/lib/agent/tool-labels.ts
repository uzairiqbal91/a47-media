import type { AgentToolName } from './tool-registry'

export const TOOL_LABELS: Record<AgentToolName, string> = {
  research_topic: 'Researching the topic',
  search_articles: 'Searching the library',
  generate_full_pipeline: 'Creating the content',
  edit_carousel_image: 'Editing the carousel image',
  get_workspace_status: 'Checking status',
  review_content: 'Updating review',
  list_content_feed: 'Reading the content feed',
  publish_content: 'Publishing',
  get_video_assembly: 'Loading the video breakdown',
  reorder_video_scenes: 'Reordering scenes',
  render_video: 'Rendering the video',
  generate_video: 'Making the video',
  resolve_partial_video: 'Resolving the partial video',
  reframe_as_opinion: 'Reframing as opinion',
  read_image_url: 'Reading the image',
  watch_video: 'Watching the video',
  remember_desk_habit: 'Saving a desk habit',
  complete_task: 'Wrapping up',
}
