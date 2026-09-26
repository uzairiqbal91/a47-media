/**
 * A file labelled with the type storage must see (ENG-840).
 *
 * supabase-js's `uploadToSignedUrl` sends a File as a multipart part carrying the File's OWN type
 * and ignores the `contentType` option for it (storage-js 2.97). So a type decided from the name,
 * for a file the browser left untyped (Windows does this for `.mov`) or labelled oddly
 * (`image/jpg`), only reaches the bucket's type check when the File itself carries it.
 */
export function withUploadType(file: File, type: string): File {
  return file.type === type ? file : new File([file], file.name, { type, lastModified: file.lastModified })
}
