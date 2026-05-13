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
  MigrationTicketMeta,
  UploadedAttachment,
} from './types/index.js'

export type EntityType =
  | 'tags'
  | 'agents'
  | 'teams'
  | 'customers'
  | 'tickets'
  | 'messages'
  | 'macros'

export interface ExtractOptions {
  cursor?: string
  dateRange?: { from: Date; to?: Date }
  limit?: number
}

/** Opaque remote ID in the destination system. */
export type RemoteId = string

/**
 * Maps source externalIds → destination RemoteIds.
 * Built up progressively as prerequisite entities are migrated first.
 */
export interface IdMap {
  agents: Map<string, RemoteId>
  teams: Map<string, RemoteId>
  customers: Map<string, RemoteId>
  tags: Map<string, RemoteId>
  tickets: Map<string, RemoteId>
}

export interface MigrationEvent {
  type: 'ticket.created' | 'ticket.updated' | 'message.created'
  externalId: string
  occurredAt: Date
}

/**
 * The contract every helpdesk connector must implement.
 *
 * Connectors are stateless — all state lives in the job database.
 * Extraction methods return AsyncIterables so the worker can stream
 * records without loading everything into memory.
 */
export interface HelpdeskConnector {
  readonly name: string
  readonly slug: string

  /** Verify credentials are valid before starting a job. */
  validateCredentials(): Promise<void>

  /** Estimate record counts for progress reporting and ETA calculation. */
  estimateCount(entity: EntityType, options?: ExtractOptions): Promise<number>

  supportedExtractions(): EntityType[]
  supportedIngestions(): EntityType[]

  // ── Extraction (source side) ─────────────────────────────────────────────

  extractTags(): AsyncIterable<CanonicalTag>
  extractAgents(): AsyncIterable<CanonicalAgent>
  extractTeams(): AsyncIterable<CanonicalTeam>
  extractCustomers(options?: ExtractOptions): AsyncIterable<CanonicalCustomer>
  extractTickets(options?: ExtractOptions): AsyncIterable<CanonicalTicket>
  extractMessages(ticketExternalId: string): AsyncIterable<CanonicalMessage>
  extractMacros?(): AsyncIterable<CanonicalMacro>
  downloadAttachment(ref: CanonicalAttachmentRef): Promise<CanonicalAttachment>

  // ── Ingestion (destination side) ─────────────────────────────────────────

  ingestTag(tag: CanonicalTag): Promise<RemoteId>
  ingestAgent(agent: CanonicalAgent): Promise<RemoteId>
  ingestTeam(team: CanonicalTeam): Promise<RemoteId>
  ingestCustomer(customer: CanonicalCustomer): Promise<RemoteId>
  /** idMap resolves source externalIds to destination RemoteIds for assignee/team/customer. */
  ingestTicket(ticket: CanonicalTicket, idMap: IdMap): Promise<RemoteId>
  /**
   * uploadTokens: attachment tokens obtained from uploadAttachment() calls for
   * attachments belonging to this message. Passed separately so tokens are
   * obtained immediately before the message is created (Zendesk tokens expire in 60 min).
   */
  ingestMessage(
    ticketRemoteId: RemoteId,
    message: CanonicalMessage,
    idMap: IdMap,
    uploadTokens?: string[],
  ): Promise<RemoteId>
  uploadAttachment(attachment: CanonicalAttachment): Promise<UploadedAttachment>

  // ── Observability ────────────────────────────────────────────────────────

  /**
   * One-time setup at job start. Creates any destination-side infrastructure
   * needed for migration observability (e.g., custom fields in Zendesk).
   * Optional: connectors that cannot support this (e.g., Gorgias) omit it.
   */
  setupMigrationObservability?(jobId: string): Promise<void>

  /**
   * Called once per ticket when all messages finish migrating.
   * Updates the destination ticket with final migration status, tags, and metadata.
   */
  updateMigrationMeta(ticketRemoteId: RemoteId, meta: MigrationTicketMeta): Promise<void>

  // ── Live / delta sync (optional) ─────────────────────────────────────────

  registerWebhook?(callbackUrl: string): Promise<string>
  deregisterWebhook?(webhookId: string): Promise<void>
  parseWebhookEvent?(
    payload: unknown,
    headers: Record<string, string>,
  ): MigrationEvent | null
}
