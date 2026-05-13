export type MigrationObservabilityStatus = 'in_progress' | 'complete' | 'failed' | 'partial'

export interface MigrationTicketMeta {
  source_helpdesk: string
  source_ticket_id: string
  source_url: string
  status: MigrationObservabilityStatus
  messages_migrated: number
  messages_total: number
  attachments_migrated: number
  attachments_total: number
  migration_started_at: string
  migration_completed_at: string | null
}
