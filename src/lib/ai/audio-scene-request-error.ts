/** A sound scene request refused with its own HTTP status (`audioSceneError` answers with it). */
export class AudioSceneRequestError extends Error {
  constructor(message: string, public status: number) { super(message) }
}
