import type { EntityType } from './connector.interface.js'

/**
 * Maps a custom field from the source helpdesk to one in the destination.
 * Custom field IDs are platform-specific strings (e.g. Zendesk uses numeric IDs,
 * Gorgias uses string keys). Both are represented as strings here.
 */
export interface CustomFieldMapping {
  /** Field ID or key in the source system */
  sourceFieldId: string
  /** Field ID or key in the destination system */
  destinationFieldId: string
  /** How the value should be transformed when crossing systems */
  transform: CustomFieldTransform
}

export type CustomFieldTransform =
  | { type: 'identity' }
  | { type: 'static'; value: unknown }
  | { type: 'map'; mapping: Record<string, unknown> }

/** Rename or merge tags when crossing systems. */
export interface TagMapping {
  sourceTag: string
  destinationTag: string
}

/** Per-entity migration options. */
export interface EntityConfig {
  enabled: boolean
  /** Custom field bridges specific to this entity type. */
  customFieldMappings: CustomFieldMapping[]
}

/**
 * Date range specifying which tickets to migrate.
 * Omitting `to` means "up to now".
 */
export interface MigrationScope {
  /** Only migrate tickets created on or after this date. */
  from?: Date
  /** Only migrate tickets created before this date. */
  to?: Date
  /**
   * Tickets created after this cutoff are migrated first (priority queue)
   * so agents can start using the destination helpdesk sooner.
   * Defaults to 60 days ago if not specified.
   */
  priorityAfter?: Date
}

/**
 * Complete configuration for a single migration job.
 * Created once when the user configures a migration in the UI
 * and persisted in PostgreSQL alongside the job record.
 */
export interface MigrationConfig {
  sourceSlug: string
  destinationSlug: string

  scope: MigrationScope

  /** Which entity types to migrate, and their per-entity options. */
  entities: Partial<Record<EntityType, EntityConfig>>

  /** Global tag renames applied during ticket ingestion. */
  tagMappings: TagMapping[]

  /**
   * Notification email for job status alerts (pause, complete, errors).
   * If omitted, no email notifications are sent.
   */
  notificationEmail?: string

  /**
   * Whether to perform a dry run — validate mappings and estimate counts
   * without writing anything to the destination.
   */
  dryRun: boolean
}

/**
 * Default scope: recent 60 days as priority, full history enabled.
 * Used as a base when the user hasn't customised scope yet.
 */
export function defaultScope(): MigrationScope {
  const now = new Date()
  const sixtyDaysAgo = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000)
  return {
    priorityAfter: sixtyDaysAgo,
  }
}

/**
 * Default entity config for a Gorgias → Zendesk migration.
 * All entities are enabled; custom field mappings start empty
 * and are filled in by the user via the field mapping UI.
 */
export function gorgiasToZendeskDefaults(): MigrationConfig {
  return {
    sourceSlug: 'gorgias',
    destinationSlug: 'zendesk',
    scope: defaultScope(),
    entities: {
      tags: { enabled: true, customFieldMappings: [] },
      agents: { enabled: true, customFieldMappings: [] },
      teams: { enabled: true, customFieldMappings: [] },
      customers: { enabled: true, customFieldMappings: [] },
      tickets: { enabled: true, customFieldMappings: [] },
      messages: { enabled: true, customFieldMappings: [] },
      macros: { enabled: false, customFieldMappings: [] },
    },
    tagMappings: [],
    dryRun: false,
  }
}

/**
 * Default entity config for a Zendesk → Gorgias migration.
 */
export function zendeskToGorgiasDefaults(): MigrationConfig {
  return {
    sourceSlug: 'zendesk',
    destinationSlug: 'gorgias',
    scope: defaultScope(),
    entities: {
      tags: { enabled: true, customFieldMappings: [] },
      agents: { enabled: true, customFieldMappings: [] },
      teams: { enabled: true, customFieldMappings: [] },
      customers: { enabled: true, customFieldMappings: [] },
      tickets: { enabled: true, customFieldMappings: [] },
      messages: { enabled: true, customFieldMappings: [] },
    },
    tagMappings: [],
    dryRun: false,
  }
}

/** Resolve the tag name through tagMappings, returning the original if no mapping exists. */
export function resolveTag(tagName: string, mappings: TagMapping[]): string {
  return mappings.find((m) => m.sourceTag === tagName)?.destinationTag ?? tagName
}

/** Apply a CustomFieldTransform to a value from the source system. */
export function applyTransform(value: unknown, transform: CustomFieldTransform): unknown {
  switch (transform.type) {
    case 'identity':
      return value
    case 'static':
      return transform.value
    case 'map':
      return transform.mapping[String(value)] ?? value
  }
}
