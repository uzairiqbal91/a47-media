/**
 * ENG-1956: a branch preview never calls a vendor. It saves a fake video for each row it
 * charged for. Rows made here carry `options.previewMock = true`, and the queue drain skips
 * them, so a row left `pending` on the shared staging database can never reach a paid vendor.
 */
export const PREVIEW_MOCK_OPTION = 'previewMock'

/** PostgREST column for `.is(column, null)`: keeps only rows no preview made. */
export const PREVIEW_MOCK_FILTER_COLUMN = `options->>${PREVIEW_MOCK_OPTION}`
