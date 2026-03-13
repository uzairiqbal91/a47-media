/** Content output fields selected by the Library query (scalar URLs, not raw JSONB) */
export interface LibraryContentOutput {
  id: string
  status: string | null
  is_current: boolean
  hero_image: { status: string; image_url?: string } | null
  infographic_image: { image_url: string } | null
  generated_image_urls: string[] | null
  video_url: string | null
  video_status: 'processing' | 'completed' | 'failed' | null
}

/** News join as selected by the Library query */
export interface LibraryArticle {
  news_id: string
  title: string
  summary?: string | null
  category: string | null
  image_scrape_url: string | null
}

/** Format spec join */
export interface LibraryFormatSpec {
  id: string
  spec_name: string
  format: 'video' | 'audio' | 'text' | 'graphic'
}

/** Lens join (nested through lens_versions) */
export interface LibraryLens {
  id: string
  name: string
  archived_at: string | null
}

export interface LibraryLensVersion {
  id: string
  lenses: LibraryLens | null
}

/** Complete type for a run row in the Library page */
export interface LibraryRun {
  id: string
  status: string
  created_at: string
  completed_at: string | null
  automation_id: string | null
  news: LibraryArticle | null
  lens_versions: LibraryLensVersion | null
  format_specs: LibraryFormatSpec | null
  content_outputs: LibraryContentOutput[]
}
