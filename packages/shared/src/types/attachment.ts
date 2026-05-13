export interface CanonicalAttachment {
  name: string
  buffer: Buffer
  contentType: string
  sizeBytes: number
}

/** Returned after uploading to the destination. Some platforms (e.g. Zendesk)
 *  require a short-lived token instead of a URL when attaching to a comment. */
export interface UploadedAttachment {
  url?: string
  token?: string
}
