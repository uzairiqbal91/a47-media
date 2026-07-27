import type { AgentToolName } from './tool-registry'

export const TOOL_LABELS: Record<AgentToolName, string> = {
  research_topic: 'Researching the topic',
  search_articles: 'Searching the library',
  generate_full_pipeline: 'Creating the content',
  get_workspace_status: 'Checking status',
  review_content: 'Updating review',
  list_content_feed: 'Reading the content feed',
  publish_content: 'Publishing',
  get_video_assembly: 'Loading the video breakdown',
  reorder_video_scenes: 'Reordering scenes',
  render_video: 'Rendering the video',
  generate_video: 'Making the video',
  generate_avatar: 'Creating the avatar video',
  get_avatar_status: 'Checking the avatar',
  list_avatars: 'Listing avatars',
  delete_avatar: 'Deleting the avatar',
  resolve_partial_video: 'Resolving the partial video',
  reframe_as_opinion: 'Reframing as opinion',
  read_image_url: 'Reading the image',
  watch_video: 'Watching the video',
  complete_task: 'Wrapping up',
}
