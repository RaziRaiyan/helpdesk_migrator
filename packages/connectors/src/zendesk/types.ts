/** Zendesk REST API response shapes. */

export interface ZendeskTicket {
  id: number
  subject: string
  status: 'new' | 'open' | 'pending' | 'hold' | 'solved' | 'closed'
  priority: 'urgent' | 'high' | 'normal' | 'low' | null
  type: string | null
  channel: string
  tags: string[]
  assignee_id: number | null
  group_id: number | null
  requester_id: number
  organization_id: number | null
  custom_fields: Array<{ id: number; value: unknown }>
  created_at: string
  updated_at: string
  metadata: Record<string, unknown>
}

export interface ZendeskComment {
  id: number
  type: 'Comment' | 'VoiceComment'
  author_id: number
  body: string
  html_body: string
  public: boolean
  attachments: ZendeskAttachment[]
  created_at: string
  metadata: Record<string, unknown>
}

export interface ZendeskAttachment {
  id: number
  file_name: string
  content_url: string
  content_type: string
  size: number
  thumbnails: unknown[]
}

export interface ZendeskUser {
  id: number
  name: string
  email: string
  role: 'end-user' | 'agent' | 'admin'
  active: boolean
  suspended: boolean
  group_id: number | null
  organization_id: number | null
  created_at: string
  user_fields: Record<string, unknown>
}

export interface ZendeskGroup {
  id: number
  name: string
  description: string
  deleted: boolean
  created_at: string
}

export interface ZendeskOrganization {
  id: number
  name: string
  external_id: string | null
  tags: string[]
  organization_fields: Record<string, unknown>
  created_at: string
}

export interface ZendeskTicketListResponse {
  tickets: ZendeskTicket[]
  meta: { has_more: boolean; after_cursor: string | null; before_cursor: string | null }
  links: { prev: string | null; next: string | null }
}

export interface ZendeskCommentsResponse {
  comments: ZendeskComment[]
  meta: { has_more: boolean; after_cursor: string | null }
}

export interface ZendeskUsersResponse {
  users: ZendeskUser[]
  meta: { has_more: boolean; after_cursor: string | null }
}

export interface ZendeskGroupsResponse {
  groups: ZendeskGroup[]
}

export interface ZendeskIncrementalResponse<T extends string> {
  [key: string]: unknown
  end_of_stream: boolean
  after_cursor: string | null
  end_time: number
}

export interface ZendeskUploadResponse {
  upload: {
    token: string
    attachment: ZendeskAttachment
  }
}

export interface ZendeskJobStatus {
  job_status: {
    id: string
    status: 'queued' | 'working' | 'failed' | 'completed' | 'killed'
    results: Array<{ id: number; action: string; status: string; errors?: string }>
  }
}

export interface ZendeskTicketField {
  id: number
  type: string
  title: string
  active: boolean
  custom_field_options?: Array<{ name: string; value: string }>
}

export interface ZendeskTicketFieldResponse {
  ticket_field: ZendeskTicketField
}

export interface ZendeskUserSearchResponse {
  users: ZendeskUser[]
  count: number
}
