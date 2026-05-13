import type {
  CanonicalAgent,
  CanonicalAttachment,
  CanonicalAttachmentRef,
  CanonicalCustomer,
  CanonicalMessage,
  CanonicalTag,
  CanonicalTeam,
  CanonicalTicket,
  EntityType,
  ExtractOptions,
  HelpdeskConnector,
  IdMap,
  MigrationEvent,
  MigrationTicketMeta,
  RemoteId,
  UploadedAttachment,
} from '@openmigrate/shared'
import { ConnectorHttpError, HttpClient } from '../_base/http-client.js'
import { mapComment, mapGroup, mapTagString, mapTicket, mapUser } from './mappers.js'
import type {
  ZendeskCommentsResponse,
  ZendeskGroup,
  ZendeskGroupsResponse,
  ZendeskIncrementalResponse,
  ZendeskTicket,
  ZendeskTicketFieldResponse,
  ZendeskUploadResponse,
  ZendeskUser,
  ZendeskUserSearchResponse,
  ZendeskUsersResponse,
} from './types.js'

export interface ZendeskCredentials {
  /** Zendesk subdomain (the part before .zendesk.com) */
  subdomain: string
  email: string
  apiToken: string
}

export class ZendeskConnector implements HelpdeskConnector {
  readonly name = 'Zendesk'
  readonly slug = 'zendesk'

  private readonly client: HttpClient
  /** Custom field IDs created by setupMigrationObservability(). */
  private migrationStatusFieldId: number | null = null
  private migrationMetaFieldId: number | null = null

  constructor(private readonly credentials: ZendeskCredentials) {
    const token = Buffer.from(
      `${credentials.email}/token:${credentials.apiToken}`,
    ).toString('base64')

    this.client = new HttpClient({
      baseUrl: `https://${credentials.subdomain}.zendesk.com/api/v2`,
      headers: { Authorization: `Basic ${token}` },
      // Zendesk standard: 100 req/min = ~1.67 req/s. Stay under with 1.5.
      rateLimit: 1.5,
    })
  }

  async validateCredentials(): Promise<void> {
    try {
      await this.client.get('/users/me')
    } catch (err) {
      if (err instanceof ConnectorHttpError && (err.isUnauthorized || err.isForbidden)) {
        throw new Error(
          `Zendesk credentials invalid for subdomain "${this.credentials.subdomain}"`,
        )
      }
      throw err
    }
  }

  async estimateCount(entity: EntityType, _options?: ExtractOptions): Promise<number> {
    if (entity === 'tickets') {
      const res = await this.client.get<{ count: { value: number } }>('/tickets/count')
      return res.data.count.value
    }
    if (entity === 'agents') {
      const res = await this.client.get<{ count: { value: number } }>('/users/count')
      return res.data.count.value
    }
    return 0
  }

  supportedExtractions(): EntityType[] {
    return ['tags', 'agents', 'teams', 'customers', 'tickets', 'messages', 'macros']
  }

  supportedIngestions(): EntityType[] {
    return ['tags', 'agents', 'teams', 'customers', 'tickets', 'messages']
  }

  async *extractTags(): AsyncIterable<CanonicalTag> {
    const res = await this.client.get<{ tags: Array<{ name: string; count: number }> }>('/tags')
    for (const tag of res.data.tags) yield mapTagString(tag.name)
  }

  async *extractAgents(): AsyncIterable<CanonicalAgent> {
    for await (const user of this.paginateUsers('agent')) {
      yield mapUser(user) as CanonicalAgent
    }
    for await (const user of this.paginateUsers('admin')) {
      yield mapUser(user) as CanonicalAgent
    }
  }

  async *extractTeams(): AsyncIterable<CanonicalTeam> {
    const res = await this.client.get<ZendeskGroupsResponse>('/groups')
    for (const group of res.data.groups) {
      if (!(group as ZendeskGroup).deleted) yield mapGroup(group as ZendeskGroup)
    }
  }

  async *extractCustomers(options?: ExtractOptions): AsyncIterable<CanonicalCustomer> {
    for await (const user of this.paginateUsers('end-user', options?.cursor)) {
      yield mapUser(user) as CanonicalCustomer
    }
  }

  /**
   * Uses incremental cursor export for efficient extraction of large datasets.
   * Falls back to time-based export when no cursor is provided.
   */
  async *extractTickets(options?: ExtractOptions): AsyncIterable<CanonicalTicket> {
    if (options?.cursor) {
      yield* this.incrementalTicketExport(options.cursor)
      return
    }

    const startTime = options?.dateRange?.from
      ? Math.floor(options.dateRange.from.getTime() / 1000)
      : 0

    yield* this.incrementalTicketExport(undefined, startTime)
  }

  async *extractMessages(ticketExternalId: string): AsyncIterable<CanonicalMessage> {
    let cursor: string | null = null

    while (true) {
      const params: Record<string, string> = { 'page[size]': '100' }
      if (cursor) params['page[after]'] = cursor

      const res = await this.client.get<ZendeskCommentsResponse>(
        `/tickets/${ticketExternalId}/comments`,
        params,
      )

      for (const comment of res.data.comments) {
        yield mapComment(comment, Number(ticketExternalId))
      }

      if (!res.data.meta.has_more || !res.data.meta.after_cursor) break
      cursor = res.data.meta.after_cursor
    }
  }

  async downloadAttachment(ref: CanonicalAttachmentRef): Promise<CanonicalAttachment> {
    const token = Buffer.from(
      `${this.credentials.email}/token:${this.credentials.apiToken}`,
    ).toString('base64')

    const response = await fetch(ref.sourceUrl, {
      headers: { Authorization: `Basic ${token}` },
    })
    if (!response.ok) {
      throw new Error(`Failed to download attachment ${ref.sourceUrl}: ${response.status}`)
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    return { name: ref.name, buffer, contentType: ref.contentType, sizeBytes: buffer.byteLength }
  }

  // ── Ingestion ─────────────────────────────────────────────────────────────

  async ingestTag(tag: CanonicalTag): Promise<RemoteId> {
    // Tags in Zendesk are created implicitly when applied to a ticket.
    return tag.name
  }

  /**
   * Upsert agent by email: if an account with this email already exists in
   * Zendesk, return its ID rather than creating a duplicate.
   */
  async ingestAgent(agent: CanonicalAgent): Promise<RemoteId> {
    const existing = await this.findUserByEmail(agent.email)
    if (existing) return String(existing.id)

    const res = await this.client.post<{ user: { id: number } }>('/users', {
      user: {
        name: agent.name,
        email: agent.email,
        role: agent.role === 'admin' ? 'admin' : 'agent',
      },
    })
    return String(res.data.user.id)
  }

  async ingestTeam(team: CanonicalTeam): Promise<RemoteId> {
    const res = await this.client.post<{ group: { id: number } }>('/groups', {
      group: { name: team.name },
    })
    return String(res.data.group.id)
  }

  /**
   * Upsert customer (end-user) by email: avoids creating duplicate requester
   * accounts for customers who already exist in the destination.
   */
  async ingestCustomer(customer: CanonicalCustomer): Promise<RemoteId> {
    const existing = await this.findUserByEmail(customer.email)
    if (existing) return String(existing.id)

    const res = await this.client.post<{ user: { id: number } }>('/users', {
      user: {
        name: customer.name,
        email: customer.email,
        role: 'end-user',
        ...(customer.phone && { phone: customer.phone }),
      },
    })
    return String(res.data.user.id)
  }

  /**
   * Uses Zendesk Ticket Import API to preserve original timestamps.
   * Closed tickets go directly to archive to avoid polluting the active queue.
   */
  async ingestTicket(ticket: CanonicalTicket, idMap: IdMap): Promise<RemoteId> {
    const isClosed = ticket.status === 'closed' || ticket.status === 'solved'

    const payload = {
      ticket: {
        subject: ticket.subject,
        status: ticket.status === 'solved' ? 'solved' : ticket.status,
        priority: ticket.priority,
        tags: [...ticket.tags, 'openmigrate:in-progress'],
        created_at: ticket.createdAt.toISOString(),
        updated_at: ticket.updatedAt.toISOString(),
        solved_at: ticket.closedAt?.toISOString(),
        assignee_id: ticket.assigneeExternalId
          ? idMap.agents.get(ticket.assigneeExternalId)
          : undefined,
        group_id: ticket.teamExternalId
          ? idMap.teams.get(ticket.teamExternalId)
          : undefined,
        requester_id: idMap.customers.get(ticket.customerExternalId),
        external_id: ticket.externalId,
        archive_immediately: isClosed,
      },
    }

    const res = await this.client.post<{ ticket: { id: number } }>(
      '/imports/tickets',
      payload,
    )
    return String(res.data.ticket.id)
  }

  /**
   * Adds a comment to an already-created destination ticket.
   * uploadTokens (from uploadAttachment()) are bundled into the comment so
   * attachments are bound to the specific message that owns them.
   * Tokens must be obtained immediately before this call — they expire in 60 min.
   */
  async ingestMessage(
    ticketRemoteId: RemoteId,
    message: CanonicalMessage,
    idMap: IdMap,
    uploadTokens?: string[],
  ): Promise<RemoteId> {
    const authorId = idMap.agents.get(message.senderExternalId)
      ?? idMap.customers.get(message.senderExternalId)

    const comment: Record<string, unknown> = {
      html_body: message.bodyHtml ?? message.body,
      public: !message.isInternal,
      author_id: authorId,
      created_at: message.createdAt.toISOString(),
    }

    if (uploadTokens && uploadTokens.length > 0) {
      comment['uploads'] = uploadTokens
    }

    await this.client.put<unknown>(`/imports/tickets/${ticketRemoteId}`, {
      ticket: { comment },
    })
    // Zendesk doesn't return the comment ID from the import endpoint.
    return `${ticketRemoteId}-comment`
  }

  /**
   * Two-step upload: POST file bytes → get token → caller embeds token in comment.
   */
  async uploadAttachment(attachment: CanonicalAttachment): Promise<UploadedAttachment> {
    const token = Buffer.from(
      `${this.credentials.email}/token:${this.credentials.apiToken}`,
    ).toString('base64')

    const url = new URL(
      `/api/v2/uploads?filename=${encodeURIComponent(attachment.name)}`,
      `https://${this.credentials.subdomain}.zendesk.com`,
    )

    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        Authorization: `Basic ${token}`,
        'Content-Type': attachment.contentType,
      },
      body: attachment.buffer,
    })

    if (!response.ok) {
      throw new Error(`Zendesk attachment upload failed: ${response.status}`)
    }

    const body = await response.json() as ZendeskUploadResponse
    return { token: body.upload.token, url: body.upload.attachment.content_url }
  }

  // ── Observability ─────────────────────────────────────────────────────────

  /**
   * Creates two Zendesk custom ticket fields:
   * 1. "Migration Status" (tagger/dropdown) — drives Zendesk views and automation
   * 2. "Migration Meta" (textarea) — stores the full openmigrate JSON audit trail
   *
   * Field IDs are cached on the instance for use in updateMigrationMeta().
   * Safe to call multiple times — Zendesk will create a second field if called again,
   * but the worker ensures this is called exactly once per job.
   */
  async setupMigrationObservability(_jobId: string): Promise<void> {
    const [statusRes, metaRes] = await Promise.all([
      this.client.post<ZendeskTicketFieldResponse>('/ticket_fields', {
        ticket_field: {
          type: 'tagger',
          title: 'Migration Status',
          custom_field_options: [
            { name: 'Migrating', value: 'migrating' },
            { name: 'Complete', value: 'complete' },
            { name: 'Failed', value: 'failed' },
            { name: 'Partial', value: 'partial' },
          ],
        },
      }),
      this.client.post<ZendeskTicketFieldResponse>('/ticket_fields', {
        ticket_field: {
          type: 'textarea',
          title: 'Migration Meta',
        },
      }),
    ])

    this.migrationStatusFieldId = statusRes.data.ticket_field.id
    this.migrationMetaFieldId = metaRes.data.ticket_field.id
  }

  /**
   * Called once per ticket when all messages finish migrating.
   * - Swaps `openmigrate:in-progress` tag for the final status tag
   * - Updates the Migration Status custom field dropdown
   * - Writes the full MigrationTicketMeta JSON to the Migration Meta textarea
   */
  async updateMigrationMeta(
    ticketRemoteId: RemoteId,
    meta: MigrationTicketMeta,
  ): Promise<void> {
    const statusTag = `openmigrate:${meta.status}`

    const ticketUpdate: Record<string, unknown> = {
      additional_tags: [statusTag],
      remove_tags: ['openmigrate:in-progress'],
    }

    if (this.migrationStatusFieldId !== null && this.migrationMetaFieldId !== null) {
      ticketUpdate['custom_fields'] = [
        { id: this.migrationStatusFieldId, value: meta.status },
        { id: this.migrationMetaFieldId, value: JSON.stringify({ openmigrate: meta }) },
      ]
    }

    await this.client.put<unknown>(`/tickets/${ticketRemoteId}`, {
      ticket: ticketUpdate,
    })
  }

  parseWebhookEvent(
    payload: unknown,
    _headers: Record<string, string>,
  ): MigrationEvent | null {
    if (payload == null || typeof payload !== 'object') return null
    const p = payload as Record<string, unknown>
    if (typeof p['ticket_id'] !== 'number') return null

    return {
      type: 'ticket.updated',
      externalId: String(p['ticket_id']),
      occurredAt: new Date(),
    }
  }

  // ── Internal helpers ──────────────────────────────────────────────────────

  private async findUserByEmail(email: string): Promise<ZendeskUser | null> {
    try {
      const res = await this.client.get<ZendeskUserSearchResponse>(
        '/users/search',
        { query: `email:${email}` },
      )
      return res.data.users[0] ?? null
    } catch {
      return null
    }
  }

  private async *incrementalTicketExport(
    cursor?: string,
    startTime = 0,
  ): AsyncIterable<CanonicalTicket> {
    let nextCursor = cursor
    let nextStartTime = startTime

    while (true) {
      const params: Record<string, string> = {}
      if (nextCursor) {
        params['cursor'] = nextCursor
      } else {
        params['start_time'] = String(nextStartTime)
      }

      const res = await this.client.get<
        ZendeskIncrementalResponse<'tickets'> & { tickets: ZendeskTicket[] }
      >('/incremental/tickets/cursor', params)

      for (const ticket of res.data.tickets ?? []) {
        yield mapTicket(ticket)
      }

      if (res.data.end_of_stream || !res.data.after_cursor) break
      nextCursor = res.data.after_cursor ?? undefined
    }
  }

  private async *paginateUsers(
    role: ZendeskUser['role'],
    startCursor?: string,
  ): AsyncIterable<ZendeskUser> {
    let cursor = startCursor ?? null

    while (true) {
      const params: Record<string, string> = { role, 'page[size]': '100' }
      if (cursor) params['page[after]'] = cursor

      const res = await this.client.get<ZendeskUsersResponse>('/users', params)

      for (const user of res.data.users) yield user

      if (!res.data.meta.has_more || !res.data.meta.after_cursor) break
      cursor = res.data.meta.after_cursor
    }
  }
}
