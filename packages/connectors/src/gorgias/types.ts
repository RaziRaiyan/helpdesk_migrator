/** Gorgias REST API response shapes. */

export interface GorgiasTicket {
  id: number
  external_id: string | null
  status: 'open' | 'closed' | 'spam'
  channel: string
  subject: string | null
  created_datetime: string
  updated_datetime: string
  closed_datetime: string | null
  tags: Array<{ name: string }>
  customer: { id: number } | null
  assignee_user: { id: number } | null
  assignee_team: { id: number } | null
  meta: Record<string, unknown>
}

export interface GorgiasMessage {
  id: number
  ticket: { id: number }
  source: { type: string; from?: { address?: string; id?: number; type: string } }
  sender: { id: number } | null
  channel: string
  via: string
  subject: string | null
  body_text: string | null
  body_html: string | null
  public: boolean
  created_datetime: string
  attachments: GorgiasAttachment[]
  meta: Record<string, unknown>
}

export interface GorgiasAttachment {
  id: number
  name: string
  url: string
  content_type: string
  size: number
}

export interface GorgiasCustomer {
  id: number
  external_id: string | null
  name: string
  email: string
  phone: string | null
  language: string | null
  timezone: string | null
  created_datetime: string
  meta: Record<string, unknown>
}

export interface GorgiasUser {
  id: number
  name: string
  email: string
  role: string
  active: boolean
  created_datetime: string
  meta: Record<string, unknown>
}

export interface GorgiasTeam {
  id: number
  name: string
  description: string | null
  decoration: Record<string, unknown>
}

export interface GorgiasTag {
  name: string
  color: string | null
  description: string | null
}

export interface GorgiasMacro {
  id: number
  name: string
  created_datetime: string
  updated_datetime: string
  actions: Array<{
    type: string
    value?: unknown
  }>
  meta: Record<string, unknown>
}

export interface GorgiasPaginatedResponse<T> {
  data: T[]
  meta: {
    next_cursor: string | null
    nb_objects: number
  }
}
