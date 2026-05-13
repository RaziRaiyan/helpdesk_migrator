import type {
  CanonicalAgent,
  CanonicalAttachmentRef,
  CanonicalCustomer,
  CanonicalMacro,
  CanonicalMessage,
  CanonicalTag,
  CanonicalTeam,
  CanonicalTicket,
  TicketChannel,
  TicketStatus,
} from '@openmigrate/shared'
import type {
  GorgiasAttachment,
  GorgiasCustomer,
  GorgiasMacro,
  GorgiasMessage,
  GorgiasTag,
  GorgiasTeam,
  GorgiasTicket,
  GorgiasUser,
} from './types.js'

export function mapTicket(t: GorgiasTicket): CanonicalTicket {
  return {
    externalId: String(t.id),
    subject: t.subject ?? '(no subject)',
    status: mapStatus(t.status),
    priority: 'normal',
    channel: mapChannel(t.channel),
    tags: t.tags.map((tg) => tg.name),
    customFields: {},
    assigneeExternalId: t.assignee_user ? String(t.assignee_user.id) : undefined,
    teamExternalId: t.assignee_team ? String(t.assignee_team.id) : undefined,
    customerExternalId: t.customer ? String(t.customer.id) : 'unknown',
    createdAt: new Date(t.created_datetime),
    updatedAt: new Date(t.updated_datetime),
    closedAt: t.closed_datetime ? new Date(t.closed_datetime) : undefined,
    metadata: t.meta,
  }
}

export function mapMessage(m: GorgiasMessage): CanonicalMessage {
  return {
    externalId: String(m.id),
    ticketExternalId: String(m.ticket.id),
    body: m.body_text ?? '',
    bodyHtml: m.body_html ?? undefined,
    isInternal: !m.public,
    channel: mapChannel(m.channel),
    senderExternalId: m.sender ? String(m.sender.id) : 'system',
    senderType: m.sender ? 'agent' : 'system',
    attachments: m.attachments.map(mapAttachmentRef),
    createdAt: new Date(m.created_datetime),
    metadata: m.meta,
  }
}

export function mapAttachmentRef(a: GorgiasAttachment): CanonicalAttachmentRef {
  return {
    name: a.name,
    sourceUrl: a.url,
    contentType: a.content_type,
    sizeBytes: a.size,
  }
}

export function mapCustomer(c: GorgiasCustomer): CanonicalCustomer {
  return {
    externalId: String(c.id),
    name: c.name,
    email: c.email,
    phone: c.phone ?? undefined,
    preferredLanguage: c.language ?? undefined,
    preferredTimezone: c.timezone ?? undefined,
    createdAt: new Date(c.created_datetime),
    metadata: c.meta,
  }
}

export function mapAgent(u: GorgiasUser): CanonicalAgent {
  return {
    externalId: String(u.id),
    name: u.name,
    email: u.email,
    role: u.role === 'admin' ? 'admin' : 'agent',
    teamExternalIds: [],
    active: u.active,
    createdAt: new Date(u.created_datetime),
    metadata: u.meta,
  }
}

export function mapTeam(t: GorgiasTeam): CanonicalTeam {
  return {
    externalId: String(t.id),
    name: t.name,
    description: t.description ?? undefined,
    metadata: {},
  }
}

export function mapTag(t: GorgiasTag): CanonicalTag {
  return {
    name: t.name,
    color: t.color ?? undefined,
    description: t.description ?? undefined,
  }
}

export function mapMacro(m: GorgiasMacro): CanonicalMacro {
  return {
    externalId: String(m.id),
    name: m.name,
    actions: m.actions.map((a) => ({ type: a.type, value: a.value })),
    createdAt: new Date(m.created_datetime),
    updatedAt: new Date(m.updated_datetime),
    metadata: m.meta,
  }
}

function mapStatus(s: GorgiasTicket['status']): TicketStatus {
  switch (s) {
    case 'open': return 'open'
    case 'closed': return 'solved'
    case 'spam': return 'spam'
  }
}

function mapChannel(channel: string): TicketChannel {
  const map: Record<string, TicketChannel> = {
    email: 'email',
    chat: 'chat',
    voice: 'voice',
    sms: 'sms',
    instagram: 'social',
    facebook: 'social',
    twitter: 'social',
    api: 'api',
  }
  return map[channel] ?? 'unknown'
}
