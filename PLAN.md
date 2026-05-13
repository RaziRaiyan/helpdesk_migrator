# OpenMigrate — Implementation Plan

## Project Overview

OpenMigrate is an open-source, self-hostable tool that migrates customer support tickets between helpdesk platforms with minimal downtime. It handles migrations at scale (1M–2M tickets), supports pause/resume, provides real-time observability, and is designed so adding a new helpdesk connector requires touching only one well-defined module.

**Primary v1 migration paths:** Gorgias → Zendesk and Zendesk → Gorgias

---

## Architecture Decisions

### Compute — ECS Fargate `run_task`, not a Service
- Worker runs as a one-shot Fargate task (`run_task`), not an ECS Service
- Services auto-restart on exit — they fight against a pause state. `run_task` exits cleanly on pause/completion and nothing restarts it
- Control plane calls `run_task` again when the owner resumes
- No idle compute cost during pauses

### Queues — RabbitMQ
- Two queues per job: **priority** (recent 60 days) + **standard** (full historical)
- Priority queue ensures agents can switch to the destination helpdesk quickly — recent tickets are fully migrated before older history trickles in
- Dead-letter queue for items that fail after max retries
- Workers poll job status before each batch — stop pulling when job is paused

### State — PostgreSQL
- Every migratable item gets a row with status: `pending → in_progress → done / dead_lettered`
- **Reconciliation sweep**: lightweight Lambda runs every 5 minutes, resets items stuck in `in_progress` > 15 minutes back to `pending` — handles worker crashes without manual intervention
- When a worker restarts, it re-hydrates from the DB and continues exactly where it left off

### Attachment Pipeline — Direct Stream (not MinIO by default)
- **Default path**: download from source into worker memory → upload to destination upload API → get token → bundle token into the specific message that owns the attachment
- **Large file path (>50MB)**: route through MinIO to avoid memory pressure
- MinIO is kept in docker-compose but is **not mandatory** in the hot path
- Zendesk upload tokens expire in 60 minutes — tokens are obtained immediately before message creation and never stored in the database

### Inline Images in HTML Bodies
- Gorgias `body_html` can contain `<img src="https://storage.gorgias.com/...">` tags
- These break after migration if Gorgias access is revoked
- `HtmlBodyProcessor` utility parses HTML, identifies Gorgias-hosted images, downloads them, re-uploads to destination, and rewrites the `src` attributes before creating the destination message
- Four categories: Gorgias-hosted (re-host), external CDN (leave alone), CID references (already in `attachments[]`, handled by attachment pipeline), data URIs (leave alone)

### Migration Observability — Multi-Layer Signalling on Destination Tickets
Three layers applied to every destination ticket:
1. **Tag** (ephemeral): `openmigrate:in-progress` → swapped to `openmigrate:complete` when done. Destination teams can wire their own automation to these tags.
2. **Custom field** (machine-readable): `Migration Status` dropdown (`migrating | complete | failed | partial`). Enables Zendesk views/filters.
3. **Metadata** (permanent audit trail): stored in destination ticket's meta/custom JSON field. Never stripped. Cross-references the source ticket.

```json
{
  "openmigrate": {
    "source_helpdesk": "gorgias",
    "source_ticket_id": "1001",
    "source_url": "https://shop.gorgias.com/tickets/1001",
    "status": "in_progress",
    "messages_migrated": 3,
    "messages_total": 7,
    "attachments_migrated": 1,
    "attachments_total": 4,
    "migration_started_at": "2024-03-01T10:00:00Z",
    "migration_completed_at": null
  }
}
```

Meta is updated **once per ticket** when all messages finish — not after every message (avoids burning rate limits on large tickets).

Blocking replies is **not our responsibility**. Signalling clearly is enough.

### Error Classification
- **Transient** (429, 5xx): retry with exponential backoff
- **Permanent/operator** (401, 403): pause job immediately, notify owner, wait for manual fix
- **Data errors** (malformed record, field mismatch): dead-letter the item, continue migrating the rest

### Migration Order
Prerequisites must be migrated before dependents:
```
tags → agents → teams → customers → tickets → messages + attachments
```
`IdMap` threads through all ingestion: maps source `externalId` → destination `RemoteId` for agents, teams, customers. Used when creating tickets (resolving assignee, team, requester).

---

## Tech Stack

| Layer | Technology | Notes |
|---|---|---|
| Monorepo | pnpm workspaces | `apps/web`, `apps/api`, `packages/connectors`, `packages/worker`, `packages/shared` |
| Frontend | React + Vite + ShadCN + Tailwind | Configurable CSS variable theme |
| Backend API | Node.js + Fastify | Control plane: job CRUD, pause/resume, notifications |
| Job Workers | ECS Fargate (`run_task`) | Docker image; runs on any cloud or self-hosted |
| Queue | RabbitMQ | Priority + standard + dead-letter queues |
| Database | PostgreSQL | Job state, entity status, field mappings |
| Object Storage | MinIO (local) / S3 / GCS / Azure Blob | Large files (>50MB) + job artifacts only |
| Observability | OpenTelemetry + Grafana/Prometheus | Self-hostable |
| Notifications | SNS → email | Pause alerts, completion, dead-letter threshold |
| Testing | Vitest | Fixture-based unit tests per connector |

---

## Monorepo Structure

```
openmigrate/
├── apps/
│   ├── web/                        React frontend (port 5173)
│   └── api/                        Fastify control plane (port 3001)
├── packages/
│   ├── shared/                     Canonical types, connector interface, utilities
│   │   └── src/
│   │       ├── types/              CanonicalTicket, CanonicalMessage, CanonicalAgent, etc.
│   │       ├── connector.interface.ts
│   │       ├── migration-config.ts MigrationConfig, CustomFieldMapping, TagMapping
│   │       ├── html-body-processor.ts  extractInlineImages, replaceInlineImageSrcs
│   │       └── rate-limiter.ts
│   ├── connectors/
│   │   └── src/
│   │       ├── _base/              HttpClient (rate limiting, retry, backoff)
│   │       ├── gorgias/            types, mappers, GorgiasConnector
│   │       └── zendesk/            types, mappers, ZendeskConnector
│   └── worker/                     ECS Fargate entry point
│       └── Dockerfile
├── infra/                          Terraform modules (Chunk 7)
├── docker-compose.yml              PostgreSQL, RabbitMQ, MinIO (dev)
├── tsconfig.base.json
└── pnpm-workspace.yaml
```

---

## Connector Interface Contract

Every helpdesk connector implements `HelpdeskConnector`. Adding a new helpdesk = one new folder in `packages/connectors`.

```typescript
interface HelpdeskConnector {
  readonly name: string
  readonly slug: string

  validateCredentials(): Promise<void>
  estimateCount(entity: EntityType, options?: ExtractOptions): Promise<number>
  supportedExtractions(): EntityType[]
  supportedIngestions(): EntityType[]

  // Extraction
  extractTags(): AsyncIterable<CanonicalTag>
  extractAgents(): AsyncIterable<CanonicalAgent>
  extractTeams(): AsyncIterable<CanonicalTeam>
  extractCustomers(options?: ExtractOptions): AsyncIterable<CanonicalCustomer>
  extractTickets(options?: ExtractOptions): AsyncIterable<CanonicalTicket>
  extractMessages(ticketExternalId: string): AsyncIterable<CanonicalMessage>
  extractMacros?(): AsyncIterable<CanonicalMacro>
  downloadAttachment(ref: CanonicalAttachmentRef): Promise<CanonicalAttachment>

  // Ingestion
  ingestTag(tag: CanonicalTag): Promise<RemoteId>
  ingestAgent(agent: CanonicalAgent): Promise<RemoteId>
  ingestTeam(team: CanonicalTeam): Promise<RemoteId>
  ingestCustomer(customer: CanonicalCustomer): Promise<RemoteId>
  ingestTicket(ticket: CanonicalTicket, idMap: IdMap): Promise<RemoteId>
  ingestMessage(ticketRemoteId: RemoteId, message: CanonicalMessage, idMap: IdMap): Promise<RemoteId>
  uploadAttachment(attachment: CanonicalAttachment): Promise<UploadedAttachment>

  // Observability
  setupMigrationObservability?(jobId: string): Promise<void>
  updateMigrationMeta(ticketRemoteId: RemoteId, meta: MigrationTicketMeta): Promise<void>

  // Delta sync (optional)
  registerWebhook?(callbackUrl: string): Promise<string>
  deregisterWebhook?(webhookId: string): Promise<void>
  parseWebhookEvent?(payload: unknown, headers: Record<string, string>): MigrationEvent | null
}
```

---

## Chunk 1 — Monorepo Scaffold ✅ Done

**Deliverables:**
- pnpm workspace with all packages and apps bootstrapped
- `HelpdeskConnector` interface + all canonical types (`CanonicalTicket`, `CanonicalMessage`, `CanonicalAgent`, `CanonicalTeam`, `CanonicalCustomer`, `CanonicalTag`, `CanonicalMacro`, `IdMap`)
- `RateLimiter` — token bucket with `Retry-After` header support
- `HttpClient` — rate-limited fetch wrapper with exponential backoff on 5xx, 429 handling
- `MigrationConfig` schema — `CustomFieldMapping` (identity/static/map transforms), `TagMapping`, `MigrationScope`, `gorgiasToZendeskDefaults()`, `zendeskToGorgiasDefaults()`
- Docker Compose: PostgreSQL 16, RabbitMQ 3 + management UI, MinIO + auto-bucket init
- React + Vite + Tailwind + ShadCN-ready frontend shell (CSS variables wired)
- Fastify API shell with health check and CORS

---

## Chunk 2 — Connectors + Tests ✅ Done

**Deliverables:**
- **Gorgias connector** (extraction complete):
  - `extractTickets`, `extractMessages`, `extractCustomers`, `extractAgents`, `extractTeams`, `extractTags`, `extractMacros`
  - Cursor-based pagination throughout
  - `validateCredentials` hits a real endpoint with a clear error on 401/403
  - `downloadAttachment` uses stored auth header (no private property hacks)
  - `ingestCustomer` upserts by email to prevent duplicates
  - `ingestAgent` throws with explanation — Gorgias does not support agent creation via API
  - `parseWebhookEvent` with null-guard on malformed payloads
- **Zendesk connector** (extraction + partial ingestion):
  - `extractTickets` via incremental cursor export (efficient for large datasets)
  - `extractMessages` cursor paginated
  - `extractUsers` (agents + end-users) cursor paginated
  - `extractTags`, `extractTeams`, `extractMacros`
  - `ingestTicket` via Ticket Import API — preserves `created_at`, `archive_immediately` for closed tickets
  - `ingestTeam` creates Zendesk group
  - `uploadAttachment` two-step: POST bytes → get token (valid 60 min)
- **Fixtures**: realistic JSON responses for Gorgias (tickets, messages, customers, agents, tags, macros) and Zendesk (tickets, comments, users)
- **Tests — 55 passing**:
  - `shared/rate-limiter.test.ts` — 6 tests (token bucket, onRateLimited, fake timers)
  - `gorgias/mappers.test.ts` — 20 tests (all entity mappers)
  - `gorgias/connector.test.ts` — 18 tests (fetch mocked with vi.stubGlobal)
  - `zendesk/mappers.test.ts` — 17 tests (all entity mappers)

---

## Chunk 3 — Complete Ingestion + Observability Types

**Deliverables:**

### Complete Zendesk Ingestion
- `ingestAgent` — create agent in Zendesk (requires admin; document that bulk user import must be enabled by Zendesk support)
- `ingestCustomer` — upsert by email: check existence first, create only if not found
- `ingestMessage` — create comment with correct `author_id`, `created_at`, `public` flag, and `uploads[]` tokens for attachments. Uses Ticket Import API's comment endpoint to preserve timestamps.

### Observability Types in `packages/shared`
```typescript
interface MigrationTicketMeta {
  status: 'in_progress' | 'complete' | 'failed' | 'partial'
  sourceHelpdesk: string
  sourceTicketId: string
  sourceUrl?: string
  messagesMigrated: number
  messagesTotal: number
  attachmentsMigrated: number
  attachmentsTotal: number
  startedAt: Date
  completedAt?: Date
}
```

### Connector Observability Methods
- `setupMigrationObservability(jobId)`:
  - **Zendesk**: creates `Migration Status` dropdown custom field if it doesn't exist; optionally creates a trigger that posts a warning internal note if an agent replies to an `openmigrate:in-progress` ticket
  - **Gorgias**: no-op (Gorgias custom fields not manageable via API)
- `updateMigrationMeta(ticketRemoteId, meta)`:
  - **Zendesk**: swaps tag (`in-progress` → `complete`), updates custom field value, writes meta JSON to custom field
  - **Gorgias**: updates `meta` field on the ticket

### Ticket Ingestion Lifecycle
```
ingestTicket()
  → Creates ticket with:
       tag: openmigrate:in-progress
       custom field: migration_status = "migrating"
       meta: { status: "in_progress", messages_total: N, ... }

for each message:
  → ingestMessage()   (no meta updates during this loop)

updateMigrationMeta()
  → Swaps tag to openmigrate:complete
  → Sets custom field = "complete"
  → Writes final meta with completed_at timestamp
```

### Tests
- Complete Zendesk ingestion tests with mocked fetch
- `setupMigrationObservability` and `updateMigrationMeta` tests for both connectors

---

## Chunk 4 — Worker Pipeline

**Deliverables:**

### PostgreSQL Schema
```sql
migration_jobs (
  id, source_slug, destination_slug, status,
  config JSONB,           -- MigrationConfig
  created_at, paused_at, pause_reason, resumed_at, completed_at
)

migration_items (
  id, job_id, entity_type, source_id, destination_id,
  status,                 -- pending | in_progress | done | dead_lettered
  attempts, last_error, last_attempted_at, worker_id
)

migration_attachments (
  id, job_id, message_source_id,
  source_url, staging_key,          -- MinIO key if large file routed through staging
  destination_token, destination_url,
  source VARCHAR(10),               -- 'attachment' | 'inline'
  status,                           -- pending | staged | attached | failed
  size_bytes
)
```

### RabbitMQ Queues
```
helpdesk.migration.priority   ← recent tickets (after priorityAfter date)
helpdesk.migration.standard   ← historical tickets
helpdesk.migration.dlq        ← dead-letter queue (max retries exceeded)
```

### Worker State Machine
```
Worker starts (run_task)
  → Reads JOB_ID from env
  → Checks job status in DB — exits cleanly if not 'running'

Loop:
  → Poll job status (check for pause signal before each batch)
  → Consume batch from RabbitMQ
  → Process: extract from source → ingest to destination
  → Mark items done in DB
  → On permanent error (401/403): set job status='paused', notify, exit 0
  → On transient error: retry with backoff
  → On data error: dead-letter the item, continue

All items done → set job status='complete', send completion notification, exit 0
```

### Reconciliation Sweep (Lambda, runs every 5 min)
```sql
UPDATE migration_items
SET status = 'pending', worker_id = NULL
WHERE status = 'in_progress'
  AND last_attempted_at < NOW() - INTERVAL '15 minutes'
```

### Control Plane API Routes
```
POST   /jobs                    Create migration job
GET    /jobs/:id                Job status + progress counts
POST   /jobs/:id/pause          Signal worker to pause
POST   /jobs/:id/resume         Call ecs.run_task() to restart worker
POST   /jobs/:id/cancel         Cancel job
GET    /jobs/:id/items          Paginated item list with status filter
GET    /jobs/:id/dead-letters   Dead-lettered items
POST   /connectors/validate     Validate source + destination credentials
```

### Migration Execution Order
```
1. setupMigrationObservability()   one-time: create custom field in destination
2. Extract + ingest tags
3. Extract + ingest agents
4. Extract + ingest teams
5. Extract + ingest customers
6. Extract + ingest tickets       (with in-progress meta tag)
7. For each ticket: messages + attachments + inline images
8. updateMigrationMeta()           per ticket on completion
```

---

## Chunk 5 — Attachment Pipeline + Inline Images + Notifications

**Deliverables:**

### Attachment Pipeline
Direct stream is the default. Large files (>50MB) route through MinIO.

```typescript
async function migrateAttachment(ref, sourceConnector, destConnector, storage) {
  if ((ref.sizeBytes ?? 0) > LARGE_FILE_THRESHOLD) {
    // stream via MinIO to avoid memory pressure
    const key = await storage.stage(ref, sourceConnector)
    return destConnector.uploadFromStaged(storage.getStream(key))
  }
  // direct: download into memory, upload immediately
  const file = await sourceConnector.downloadAttachment(ref)
  return destConnector.uploadAttachment(file)
}
```

### Per-Message Attachment Flow
Tokens are obtained and used **immediately** — never stored in DB (60 min expiry):
```
For each message:
  ① Identify all attachments (message.attachments[]) + inline images (body_html img src)
  ② Download + upload to destination upload API → collect tokens
  ③ Run HtmlBodyProcessor.replaceInlineImageSrcs() on body_html with new URLs
  ④ Create destination comment:
       html_body:  modified body_html
       uploads:    [...attachmentTokens, ...inlineImageTokens]
```

### `HtmlBodyProcessor` (`packages/shared/src/html-body-processor.ts`)
```typescript
// Extract inline images matching a predicate
extractInlineImages(
  html: string,
  shouldRehost: (src: string) => boolean,
): { html: string; inlineImages: InlineImageRef[] }

// Replace src attributes after upload
replaceInlineImageSrcs(
  html: string,
  replacements: Map<string, string>,  // originalSrc → newSrc
): string
```

Gorgias predicate — re-host if src matches:
- `{domain}.gorgias.com`
- `storage.gorgias.com`
- `gorgias-attachments` (S3 bucket prefix)

### Notifications (SNS → email)
| Trigger | Message content |
|---|---|
| Job paused (operator error) | What failed, which entity type, how many items pending, link to resume |
| Job complete | Duration, total items migrated, dead-letter count, link to report |
| Dead-letter threshold (>50 items) | Summary of failure reasons |
| Progress summary (every 6h, configurable) | % complete, estimated time remaining, throughput |

### Dead-Letter Report
- CSV export: `source_id, entity_type, error, attempts, last_attempted_at`
- Available via `GET /jobs/:id/dead-letters?format=csv`
- Also emailed on job completion if any dead-lettered items exist

---

## Chunk 6 — Frontend UI

**Deliverables:**

### Helpdesk Selector
- Source + destination picker from supported helpdesk list
- Credential entry form (domain, email, API key)
- Live validation via `POST /connectors/validate` before proceeding

### Field Mapping UI
- Visual mapper: source fields → destination fields
- Auto-map fields with identical or similar names
- Custom field bridges: map Gorgias custom field ID → Zendesk custom field ID
- Tag renames: add/remove `TagMapping` entries
- Channel mapping overrides
- Save as named template for reuse

### Job Dashboard
- Real-time progress via WebSocket: items migrated, remaining, ETA
- Throughput graph (items/min over time)
- Entity breakdown: tags ✓, agents ✓, teams ✓, customers 45%, tickets 12%, messages 8%
- Error log: failed items grouped by error type, with retry button
- Dead-letter viewer: expandable rows with full error detail + CSV export
- Job controls: Pause / Resume / Cancel buttons

### Scope Configuration
- Date range picker: migrate from date X to now
- Priority cutoff: tickets newer than this date go in priority queue
- Entity toggles: enable/disable migration of each entity type

---

## Chunk 7 — Additional Connectors + Infrastructure

**Deliverables:**

### Additional Connectors
- Kustomer
- Richpanel
- Shopify Inbox
- Reamaze
- Kim.cc
- Freshdesk (stretch)
- Intercom (stretch)

Each follows the same `HelpdeskConnector` interface. Contributing a new connector = implement the interface + add fixtures + write mapper tests.

### Terraform Modules
```
infra/
├── aws/
│   ├── ecs-worker/          ECS task definition, IAM role, CloudWatch logs
│   ├── rds/                 PostgreSQL RDS instance
│   ├── rabbitmq/            Amazon MQ (RabbitMQ)
│   ├── s3/                  Attachment staging + artifact bucket
│   ├── lambda/              Reconciliation sweep + notification triggers
│   └── sns/                 Notification topics
├── gcp/
│   └── cloud-run-worker/    GCP equivalent of ECS worker
└── docker-compose.prod.yml  Self-hosted production compose
```

### Connector Contribution Guide
- Interface walkthrough
- Fixture format and naming conventions
- Rate limit documentation template
- How to add a new helpdesk to the UI selector

---

## Open Questions / Future Scope

| Topic | Decision pending |
|---|---|
| Two-way sync | Reply from destination appears in source. Feasible via webhooks + source connector `ingestMessage`. Gorgias supports message creation via API. Zendesk does too. Worth exploring in v2. |
| Delta sync (ongoing) | After historical migration, keep syncing new tickets via webhooks. Architecture is in place (webhook registration on connector interface). Scheduling mechanism TBD. |
| Multi-tenant SaaS mode | Currently designed for self-hosted. Adding auth (OAuth2 per customer) + tenant isolation in PostgreSQL needed for hosted offering. |
| Custom field discovery | UI needs to call a `listCustomFields()` method per connector so the field mapping UI can show actual field names, not IDs. Add to connector interface in Chunk 6. |
| Attachment size limits | Zendesk has a 50MB per-file limit on standard plans, 500MB on Enterprise. Need to surface this as a pre-flight check in dry run mode. |
