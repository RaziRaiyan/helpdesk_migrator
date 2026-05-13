import type {
  CanonicalAgent,
  CanonicalAttachment,
  CanonicalAttachmentRef,
  CanonicalCustomer,
  CanonicalMacro,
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
import {
  mapAgent,
  mapCustomer,
  mapMacro,
  mapMessage,
  mapTag,
  mapTeam,
  mapTicket,
} from './mappers.js'
import type {
  GorgiasCustomer,
  GorgiasMacro,
  GorgiasPaginatedResponse,
  GorgiasMessage,
  GorgiasTag,
  GorgiasTeam,
  GorgiasTicket,
  GorgiasUser,
} from './types.js'

export interface GorgiasCredentials {
  /** Gorgias subdomain — the part before .gorgias.com */
  domain: string
  email: string
  apiKey: string
}

export class GorgiasConnector implements HelpdeskConnector {
  readonly name = 'Gorgias'
  readonly slug = 'gorgias'

  private readonly client: HttpClient
  private readonly authHeader: string

  constructor(private readonly credentials: GorgiasCredentials) {
    this.authHeader = `Basic ${Buffer.from(
      `${credentials.email}:${credentials.apiKey}`,
    ).toString('base64')}`

    this.client = new HttpClient({
      baseUrl: `https://${credentials.domain}.gorgias.com/api`,
      headers: { Authorization: this.authHeader },
      // Gorgias rate limits are not publicly documented.
      // Conservative default: 2 req/s. Tune via subclassing if needed.
      rateLimit: 2,
    })
  }

  async validateCredentials(): Promise<void> {
    try {
      // GET /users returns a paginated list of users — lightweight enough for a ping
      await this.client.get('/users', { limit: '1' })
    } catch (err) {
      if (err instanceof ConnectorHttpError && (err.isUnauthorized || err.isForbidden)) {
        throw new Error(
          `Gorgias credentials are invalid for domain "${this.credentials.domain}". ` +
          'Check your email and API key.',
        )
      }
      throw err
    }
  }

  async estimateCount(entity: EntityType, options?: ExtractOptions): Promise<number> {
    const endpointMap: Partial<Record<EntityType, string>> = {
      tickets: '/tickets',
      customers: '/customers',
      agents: '/users',
    }
    const endpoint = endpointMap[entity]
    if (!endpoint) return 0

    const params: Record<string, string> = { limit: '1' }
    if (options?.dateRange?.from) {
      params['created_datetime__gte'] = options.dateRange.from.toISOString()
    }

    const res = await this.client.get<GorgiasPaginatedResponse<unknown>>(endpoint, params)
    return res.data.meta.nb_objects
  }

  supportedExtractions(): EntityType[] {
    return ['tags', 'agents', 'teams', 'customers', 'tickets', 'messages', 'macros']
  }

  supportedIngestions(): EntityType[] {
    // Ingestion into Gorgias is implemented as the source API solidifies.
    // Gorgias is primarily a source in the Gorgias→Zendesk flow.
    return ['tags', 'teams', 'customers', 'tickets', 'messages']
  }

  // ── Extraction ────────────────────────────────────────────────────────────

  async *extractTags(): AsyncIterable<CanonicalTag> {
    // Gorgias tags endpoint returns a flat list, not paginated
    const res = await this.client.get<{ data: GorgiasTag[] }>('/tags')
    for (const tag of res.data.data) yield mapTag(tag)
  }

  async *extractAgents(): AsyncIterable<CanonicalAgent> {
    yield* this.paginate<GorgiasUser, CanonicalAgent>('/users', mapAgent)
  }

  async *extractTeams(): AsyncIterable<CanonicalTeam> {
    yield* this.paginate<GorgiasTeam, CanonicalTeam>('/teams', mapTeam)
  }

  async *extractCustomers(options?: ExtractOptions): AsyncIterable<CanonicalCustomer> {
    const params: Record<string, string> = {}
    if (options?.dateRange?.from) {
      params['created_datetime__gte'] = options.dateRange.from.toISOString()
    }
    yield* this.paginate<GorgiasCustomer, CanonicalCustomer>('/customers', mapCustomer, params, options?.cursor)
  }

  async *extractTickets(options?: ExtractOptions): AsyncIterable<CanonicalTicket> {
    const params: Record<string, string> = { order_by: 'created_datetime:desc' }
    if (options?.dateRange?.from) {
      params['created_datetime__gte'] = options.dateRange.from.toISOString()
    }
    if (options?.dateRange?.to) {
      params['created_datetime__lte'] = options.dateRange.to.toISOString()
    }
    yield* this.paginate<GorgiasTicket, CanonicalTicket>('/tickets', mapTicket, params, options?.cursor)
  }

  async *extractMessages(ticketExternalId: string): AsyncIterable<CanonicalMessage> {
    yield* this.paginate<GorgiasMessage, CanonicalMessage>(
      '/messages',
      mapMessage,
      { ticket_id: ticketExternalId, order_by: 'created_datetime:asc' },
    )
  }

  async *extractMacros(): AsyncIterable<CanonicalMacro> {
    yield* this.paginate<GorgiasMacro, CanonicalMacro>('/macros', mapMacro)
  }

  async downloadAttachment(ref: CanonicalAttachmentRef): Promise<CanonicalAttachment> {
    const response = await fetch(ref.sourceUrl, {
      headers: { Authorization: this.authHeader },
    })
    if (!response.ok) {
      throw new Error(
        `Failed to download attachment "${ref.name}" from Gorgias: HTTP ${response.status}`,
      )
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    return {
      name: ref.name,
      buffer,
      contentType: ref.contentType,
      sizeBytes: buffer.byteLength,
    }
  }

  // ── Ingestion (Gorgias as destination) ───────────────────────────────────

  async ingestTag(tag: CanonicalTag): Promise<RemoteId> {
    // Gorgias tags are created implicitly; return the name as the stable ID.
    return tag.name
  }

  async ingestTeam(team: CanonicalTeam): Promise<RemoteId> {
    const res = await this.client.post<{ id: number }>('/teams', {
      name: team.name,
      ...(team.description && { description: team.description }),
    })
    return String(res.data.id)
  }

  async ingestCustomer(customer: CanonicalCustomer): Promise<RemoteId> {
    // Upsert by email: check existence first to avoid duplicates
    const existing = await this.findCustomerByEmail(customer.email)
    if (existing) return String(existing.id)

    const res = await this.client.post<{ id: number }>('/customers', {
      name: customer.name,
      email: customer.email,
      ...(customer.phone && { phone: customer.phone }),
      ...(customer.preferredLanguage && { language: customer.preferredLanguage }),
      ...(customer.preferredTimezone && { timezone: customer.preferredTimezone }),
    })
    return String(res.data.id)
  }

  async ingestTicket(_ticket: CanonicalTicket, _idMap: IdMap): Promise<RemoteId> {
    throw new Error(
      'Gorgias ticket ingestion not yet implemented — Gorgias is primarily a migration source.',
    )
  }

  async ingestMessage(
    _ticketRemoteId: RemoteId,
    _message: CanonicalMessage,
    _idMap: IdMap,
    _uploadTokens?: string[],
  ): Promise<RemoteId> {
    throw new Error('Gorgias message ingestion not yet implemented.')
  }

  async ingestAgent(_agent: CanonicalAgent): Promise<RemoteId> {
    throw new Error('Gorgias agent creation is not supported via API — agents must be invited manually.')
  }

  async uploadAttachment(_attachment: CanonicalAttachment): Promise<UploadedAttachment> {
    throw new Error('Gorgias attachment upload not yet implemented.')
  }

  // ── Observability ─────────────────────────────────────────────────────────

  /**
   * Swaps the openmigrate status tag on the Gorgias ticket.
   * Gorgias has no custom field API for ticket metadata, so tags are the only
   * machine-readable signal available. The full meta JSON is not stored.
   *
   * Fetches current ticket tags first to avoid wiping unrelated tags.
   */
  async updateMigrationMeta(
    ticketRemoteId: RemoteId,
    meta: MigrationTicketMeta,
  ): Promise<void> {
    const ticketRes = await this.client.get<{ tags: Array<{ name: string }> }>(
      `/tickets/${ticketRemoteId}`,
    )
    const currentTags = ticketRes.data.tags.map((t) => t.name)

    const OPENMIGRATE_PREFIX = 'openmigrate:'
    const filteredTags = currentTags.filter((t) => !t.startsWith(OPENMIGRATE_PREFIX))
    const newTags = [...filteredTags, `openmigrate:${meta.status}`]

    await this.client.patch<unknown>(`/tickets/${ticketRemoteId}`, {
      tags: newTags.map((name) => ({ name })),
    })
  }

  // ── Webhook (delta sync) ─────────────────────────────────────────────────

  parseWebhookEvent(
    payload: unknown,
    _headers: Record<string, string>,
  ): MigrationEvent | null {
    if (payload == null || typeof payload !== 'object') return null
    const p = payload as Record<string, unknown>
    if (typeof p['id'] !== 'number' || typeof p['type'] !== 'string') return null

    const typeMap: Record<string, MigrationEvent['type']> = {
      'ticket-created': 'ticket.created',
      'ticket-updated': 'ticket.updated',
      'message-created': 'message.created',
    }
    const type = typeMap[p['type'] as string]
    if (!type) return null

    return { type, externalId: String(p['id']), occurredAt: new Date() }
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private async findCustomerByEmail(email: string): Promise<{ id: number } | null> {
    try {
      const res = await this.client.get<GorgiasPaginatedResponse<GorgiasCustomer>>(
        '/customers',
        { email, limit: '1' },
      )
      return res.data.data[0] ?? null
    } catch {
      return null
    }
  }

  private async *paginate<TRaw, TOut>(
    path: string,
    mapper: (raw: TRaw) => TOut,
    params: Record<string, string> = {},
    startCursor?: string,
  ): AsyncIterable<TOut> {
    let cursor = startCursor

    while (true) {
      const queryParams: Record<string, string> = { ...params, limit: '100' }
      if (cursor) queryParams['cursor'] = cursor

      const res = await this.client.get<GorgiasPaginatedResponse<TRaw>>(path, queryParams)

      for (const item of res.data.data) {
        yield mapper(item)
      }

      cursor = res.data.meta.next_cursor ?? undefined
      if (!cursor) break
    }
  }
}
