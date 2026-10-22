/** Versioned so a later gallery can ship without reusing a cached view. */
export const MEDIA_GALLERY_URI = 'ui://a47/media-gallery/v1.html'
/** One generation, separate from the browse gallery. */
export const MEDIA_ITEM_URI = 'ui://a47/media-item/v1.html'
/** One chat photo drop, separate from the gallery. */
export const CHAT_PHOTO_URI = 'ui://a47/chat-photo/v1.html'
export const ITEM_META_KEY = 'a47/item'

export const GALLERY_PAGE_DEFAULT = 12
export const GALLERY_PAGE_MAX = 12
export const GALLERY_THUMB_EDGE = 384
export const GALLERY_THUMB_CONCURRENCY = 4
export const GALLERY_THUMB_TIME_BUDGET_MS = 8_000
/** A finished image can be larger than this and still needs a grid thumbnail. */
export const GALLERY_THUMB_DOWNLOAD_MAX_BYTES = 12_000_000
/** Sum of inline thumbnail base64 strings on one page. */
export const GALLERY_THUMB_BASE64_BUDGET = 600_000
/** Whole tool result, including text and base64 thumbnails. */
export const GALLERY_RESULT_MAX_BYTES = 1_000_000
export const GALLERY_RATE_MAX = 30
export const GALLERY_RATE_WINDOW_MS = 60_000

export const GALLERY_REFUSED = 'This account cannot open the media gallery.'
export const GALLERY_RATE_LIMITED = 'Too many gallery requests. Try again in a moment.'
export const STATUS_RATE_LIMITED = 'Too many status checks. Try again in a moment.'
export const GALLERY_BAD_CURSOR = 'That page cursor is not valid. Ask again without a cursor.'

export const MEDIA_META_KEY = 'a47/media'
