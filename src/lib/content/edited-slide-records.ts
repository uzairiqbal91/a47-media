import { withoutDeckLayoutSlide } from './carousel-deck-layout-record'

/**
 * ENG-2237 — the per-slide records a slide's new picture makes stale, removed for that slide only.
 *
 * A slide edited after it was painted no longer matches what was measured or prepared from its old picture: its
 * saved word layers (`deck_layout`, ENG-2229), its Canva preparations (`seedream_canva`, `editable_reconstruction`),
 * where its logo was stamped and how big its words were (`slides[].logo_stamp` / `text_geometry`,
 * `layout_metrics[].logoStamp`), and an earlier on-slide edit of it (`slide_layer_edits`). Left in place, the Canva
 * export laid the old layout over the new picture, and a moved logo came back as a second one.
 *
 * Returns a patch for the keys that change; the other slides' records stay. PURE.
 */
export function withoutEditedSlideRecords(renderMetadata: Record<string, unknown>, position: number): Record<string, unknown> {
  const patch: Record<string, unknown> = { ...withoutDeckLayoutSlide(renderMetadata, position) }

  for (const key of ['seedream_canva', 'editable_reconstruction']) {
    const record = renderMetadata[key]
    if (!record || typeof record !== 'object' || Array.isArray(record)) continue
    const slides = (record as { slides?: unknown }).slides
    if (!Array.isArray(slides)) continue
    patch[key] = { ...record, slides: slides.filter((slide) => (slide as { position?: unknown } | null)?.position !== position) }
  }

  const slides = renderMetadata.slides
  if (Array.isArray(slides)) {
    patch.slides = slides.map((slide) => {
      if (!slide || typeof slide !== 'object' || (slide as { position?: unknown }).position !== position) return slide
      const { logo_stamp: _logoStamp, text_geometry: _textGeometry, ...rest } = slide as Record<string, unknown>
      return rest
    })
  }

  const metrics = renderMetadata.layout_metrics
  if (Array.isArray(metrics)) {
    patch.layout_metrics = metrics.map((entry) => {
      if (!entry || typeof entry !== 'object' || (entry as { position?: unknown }).position !== position) return entry
      const { logoStamp: _logoStamp, ...rest } = entry as Record<string, unknown>
      return rest
    })
  }

  const layerEdits = renderMetadata.slide_layer_edits
  if (layerEdits && typeof layerEdits === 'object' && !Array.isArray(layerEdits) && String(position) in layerEdits) {
    const { [String(position)]: _stale, ...rest } = layerEdits as Record<string, unknown>
    patch.slide_layer_edits = rest
  }
  return patch
}
