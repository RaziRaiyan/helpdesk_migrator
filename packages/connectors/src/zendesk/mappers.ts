import type {
  CanonicalAgent,
  CanonicalAttachmentRef,
  CanonicalCustomer,
  CanonicalMessage,
  CanonicalTag,
  CanonicalTeam,
  CanonicalTicket,
  TicketChannel,
  TicketPriority,
  TicketStatus,
} from '@openmigrate/shared'
import type {
  ZendeskComment,
  ZendeskGroup,
  ZendeskTicket,
  ZendeskUser,
} from './types.js'

export function mapTicket(t: ZendeskTicket): CanonicalTicket {
  return {
    externalId: String(t.id),
    subject: t.subject,
    status: mapStatus(t.status),
    priority: mapPriority(t.priority),
    channel: mapChannel(t.channel),
    tags: t.tags,
    customFields: Object.fromEntries(t.custom_fields.map((f) => [String(f.id), f.value])),
    assigneeExternalId: t.assignee_id ? String(t.assignee_id) : undefined,
    teamExternalId: t.group_id ? String(t.group_id) : undefined,
    customerExternalId: String(t.requester_id),
    organizationExternalId: t.organization_id ? String(t.organization_id) : undefined,
    createdAt: new Date(t.created_at),
    updatedAt: new Date(t.updated_at),
    metadata: t.metadata,
  }
}

export function mapComment(c: ZendeskComment, ticketId: number): CanonicalMessage {
  return {
    externalId: String(c.id),
    ticketExternalId: String(ticketId),
    body: c.body,
    bodyHtml: c.html_body,
    isInternal: !c.public,
    channel: 'email',
    senderExternalId: String(c.author_id),
    senderType: 'agent',
    attachments: c.attachments.map((a) => ({
      name: a.file_name,
      sourceUrl: a.content_url,
      contentType: a.content_type,
      sizeBytes: a.size,
    } satisfies CanonicalAttachmentRef)),
    createdAt: new Date(c.created_at),
    metadata: c.metadata,
  }
}

export function mapUser(u: ZendeskUser): CanonicalAgent | CanonicalCustomer {
  if (u.role === 'end-user') {
    return {
      externalId: String(u.id),
      name: u.name,
      email: u.email,
      organizationExternalId: u.organization_id ? String(u.organization_id) : undefined,
      createdAt: new Date(u.created_at),
      metadata: u.user_fields,
    } satisfies CanonicalCustomer
  }

  return {
    externalId: String(u.id),
    name: u.name,
    email: u.email,
    role: u.role === 'admin' ? 'admin' : 'agent',
    teamExternalIds: u.group_id ? [String(u.group_id)] : [],
    active: u.active && !u.suspended,
    createdAt: new Date(u.created_at),
    metadata: u.user_fields,
  } satisfies CanonicalAgent
}

export function mapGroup(g: ZendeskGroup): CanonicalTeam {
  return {
    externalId: String(g.id),
    name: g.name,
    description: g.description || undefined,
    metadata: {},
  }
}

export function mapTagString(name: string): CanonicalTag {
  return { name }
}

function mapStatus(s: ZendeskTicket['status']): TicketStatus {
  switch (s) {
    case 'new':
    case 'open': return 'open'
    case 'pending':
    case 'hold': return 'pending'
    case 'solved': return 'solved'
    case 'closed': return 'closed'
  }
}

function mapPriority(p: ZendeskTicket['priority']): TicketPriority {
  return (p as TicketPriority | null) ?? 'normal'
}

function mapChannel(via: string): TicketChannel {
  const map: Record<string, TicketChannel> = {
    email: 'email',
    web: 'web',
    chat: 'chat',
    voice: 'voice',
    twitter: 'social',
    facebook: 'social',
    instagram: 'social',
    sms: 'sms',
    api: 'api',
  }
  return map[via] ?? 'unknown'
}
