/**
 * ENG-978 — how much of an attached PDF or Word report is read. A leaf module with no imports, so the
 * workflow-safe tool registry can state these limits in the read_attachment description without
 * pulling the intake module's image-model table into the registry's import graph. Re-exported from
 * `chat-attachments.ts`, the intake's one import site.
 */

/** Pages of a PDF that are read, from the first. A longer report is read up to here and says so. */
export const CHAT_DOCUMENT_MAX_PAGES = 50

/**
 * The text kept from one document, measured as it TRAVELS: the UTF-8 bytes of its JSON-encoded
 * sections. `read_attachment` returns all of it in one result, and the durable effect ledger refuses
 * a result over 32 KB (`MAX_SAFE_EFFECT_RESULT_BYTES`) — so the cap is set in that unit, with room for
 * the rest of the result, rather than in characters (an Arabic character is two bytes, a newline two
 * once escaped). About 20,000 characters of English; the rest is left unread and said so.
 */
export const CHAT_DOCUMENT_MAX_TEXT_BYTES = 22_000

/** The text cap in the words the model and the operator are told. */
export const CHAT_DOCUMENT_TEXT_LIMIT_LABEL = 'about 20,000 characters'
