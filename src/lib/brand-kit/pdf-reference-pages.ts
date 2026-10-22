/**
 * ENG-1504 (Asad, 20 Oct, C11) — a PDF as carousel style references. Canva's one-file export of a
 * carousel is a PDF, so he exported it page by page as PNGs and uploaded those one at a time. Now the
 * PDF itself is accepted: each page is drawn as a PNG IN THE BROWSER (`unpdf`, loaded only when a PDF
 * is picked) and uploaded like any picked image, so the server path is unchanged.
 */

/** Pages drawn from one PDF; a carousel is rarely longer, and each page is an upload. */
export const PDF_REFERENCE_MAX_PAGES = 12
/** The width each page is drawn at: the carousel's own width. */
const PAGE_WIDTH_PX = 1080

export function isPdfFile(file: Pick<File, 'type' | 'name'>): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

type PageRenderer = (bytes: Uint8Array) => Promise<{ totalPages: number; render: (page: number) => Promise<ArrayBuffer> }>

/** A `data:image/png;base64,…` link as its bytes, decoded here (the site's CSP refuses `fetch` of `data:`). PURE. */
export function dataUrlBytes(dataUrl: string): ArrayBuffer {
  const comma = dataUrl.indexOf(',')
  const binary = atob(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

const unpdfRenderer: PageRenderer = async (bytes) => {
  const { getDocumentProxy, renderPageAsImage } = await import('unpdf')
  const pdf = await getDocumentProxy(bytes)
  // `toDataURL: true`: unpdf's own ArrayBuffer path re-reads the page with `fetch(dataUrl)`, which the
  // site's connect-src refuses (ENG-1504 review).
  return { totalPages: pdf.numPages, render: async (page) => dataUrlBytes(await renderPageAsImage(pdf, page, { width: PAGE_WIDTH_PX, toDataURL: true })) }
}

/** Each page of `file` (up to {@link PDF_REFERENCE_MAX_PAGES}) as a PNG file, named after the PDF. */
export async function pdfPagesAsImages(file: File, renderer: PageRenderer = unpdfRenderer): Promise<{ images: File[]; totalPages: number }> {
  const { totalPages, render } = await renderer(new Uint8Array(await file.arrayBuffer()))
  const base = file.name.replace(/\.pdf$/i, '') || 'reference'
  const images: File[] = []
  for (let page = 1; page <= Math.min(totalPages, PDF_REFERENCE_MAX_PAGES); page += 1) {
    images.push(new File([await render(page)], `${base}-page-${page}.png`, { type: 'image/png' }))
  }
  return { images, totalPages }
}
