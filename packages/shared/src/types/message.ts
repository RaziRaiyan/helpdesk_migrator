import type { TicketChannel } from './ticket.js'

export interface CanonicalAttachmentRef {
  name: string
  /** URL to download from the source system. */
  sourceUrl: string
  contentType: string
  sizeBytes?: number
}

export interface CanonicalMessage {
  externalId: string
  ticketExternalId: string
  body: string
  bodyHtml?: string
  /** false = public reply, true = internal note */
  isInternal: boolean
  channel: TicketChannel
  senderExternalId: string
  senderType: 'agent' | 'customer' | 'system'
  attachments: CanonicalAttachmentRef[]
  createdAt: Date
  metadata: Record<string, unknown>
}
