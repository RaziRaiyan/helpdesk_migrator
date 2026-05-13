export type TicketStatus = 'open' | 'pending' | 'solved' | 'closed' | 'spam'
export type TicketPriority = 'urgent' | 'high' | 'normal' | 'low'
export type TicketChannel =
  | 'email'
  | 'chat'
  | 'voice'
  | 'social'
  | 'sms'
  | 'api'
  | 'web'
  | 'unknown'

export interface CanonicalTicket {
  externalId: string
  subject: string
  status: TicketStatus
  priority: TicketPriority
  channel: TicketChannel
  tags: string[]
  customFields: Record<string, unknown>
  assigneeExternalId?: string
  teamExternalId?: string
  customerExternalId: string
  organizationExternalId?: string
  createdAt: Date
  updatedAt: Date
  closedAt?: Date
  /** Source-specific fields preserved verbatim for auditing/debugging. */
  metadata: Record<string, unknown>
}
