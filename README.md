# OpenMigrate

Open-source helpdesk migration platform. Move tickets, messages, attachments, agents, teams, and configuration between helpdesk platforms — reliably, at scale, without taking your support team offline.

---

## The Problem

Switching helpdesks is painful. A team with 1–2 million historical tickets can't just export a CSV and call it done. They face:

- **Days of downtime** — a full historical migration takes 3–4 days. You can't ask agents to stop working for that long.
- **Data fidelity** — messages, internal notes, attachments, timestamps, author attribution, tags, and custom fields all need to survive the move intact.
- **Dependency ordering** — you can't migrate tickets before agents exist, or messages before tickets exist.
- **Rate limits** — source and destination APIs both throttle you. One unhandled 429 can stall a migration silently.
- **Failures mid-migration** — expired API keys, network blips, and platform outages happen. The migration needs to pause cleanly and resume exactly where it left off.

OpenMigrate solves all of these.

---

## How It Works

### Zero-downtime migration strategy

OpenMigrate migrates **recent tickets first** (configurable, default: last 2 months). Agents can switch to the destination helpdesk within hours while the full historical backfill runs in the background. A live sync keeps new tickets flowing to the destination during the transition.

```
Day 0:  Start migration
        → Last 2 months migrate first (~hours)
        → Agents switch to destination helpdesk
        → Live sync: new tickets appear in destination automatically

Day 1–4: Historical backfill runs in background
          → Agents are already working in destination
          → Old tickets appear progressively
```

### Reliable by design

- **Pausable / resumable** — every migrated record is tracked in PostgreSQL. If a migration pauses (expired API key, platform outage, manual pause), it resumes from exactly where it stopped. Nothing is re-migrated twice.
- **Priority queue** — recent tickets are processed before historical ones so agents can cut over faster.
- **Dead-letter handling** — records that can't be migrated (malformed data, unsupported fields) are logged and skipped. The migration continues. A full report is generated at the end.
- **Adaptive rate limiting** — a token-bucket rate limiter respects each platform's API limits and backs off automatically on 429 responses, using `Retry-After` headers where available.
- **Attachment streaming** — attachments are streamed to intermediate cloud storage (S3 / GCS / Azure Blob / MinIO) and never loaded fully into worker memory. Supports audio, video, and large files.

### Field mapping

Source and destination helpdesks don't share the same data model. OpenMigrate has a visual field mapping UI where you can:

- Auto-map fields with matching names
- Map source fields to different destination fields
- Set default values for required destination fields with no source equivalent
- Apply transform functions (e.g. status `closed` → `solved`)
- Save mapping templates per helpdesk pair for reuse

---

## Supported Helpdesks

| Helpdesk | Extract (source) | Ingest (destination) |
|---|---|---|
| Gorgias | ✅ | 🚧 In progress |
| Zendesk | ✅ | 🚧 In progress |
| Kustomer | Planned | Planned |
| Richpanel | Planned | Planned |
| Shopify Inbox | Planned | Planned |
| Reamaze | Planned | Planned |
| Kim.cc | Planned | Planned |

---

## What Gets Migrated

**Prerequisite entities** (migrated first, in order):

1. Tags
2. Agents / users
3. Teams / groups
4. Organizations / companies

**Primary entities:**

- Tickets / conversations (with original timestamps preserved)
- Messages — public replies and internal notes
- Attachments — files, images, audio, video
- Customer / contact records

**Configuration entities** (optional):

- Macros / canned responses
- Views / saved searches
- Triggers and automations *(best-effort — logic may not translate 1:1)*
- Custom fields

---

## Architecture

```
                    ┌─────────────────────┐
                    │   Web UI (React)     │  Field mapping, job control, progress
                    └────────┬────────────┘
                             │
                    ┌────────▼────────────┐
                    │   Control Plane API  │  Create/pause/resume jobs, notifications
                    │   (Fastify)          │
                    └────────┬────────────┘
                             │
              ┌──────────────▼──────────────┐
              │         RabbitMQ             │  Priority queue (recent first)
              │  extraction ──► ingestion    │  Dead-letter queue for failed items
              └──────────────┬──────────────┘
                             │
              ┌──────────────▼──────────────┐
              │      Migration Worker        │  Long-running ECS Fargate task
              │  (ECS Fargate run_task)      │  Runs for days if needed
              └──────┬───────────┬──────────┘
                     │           │
          ┌──────────▼──┐   ┌───▼──────────┐
          │  PostgreSQL  │   │  S3 / MinIO  │
          │  Job state   │   │  Attachments │
          │  ID mapping  │   │  (staging)   │
          └─────────────┘   └──────────────┘
```

**Key architectural decisions:**

- Workers run as ECS Fargate **tasks** (`run_task`), not services — they start when a job starts and exit when done or paused. No idle compute cost.
- PostgreSQL is the source of truth for migration state. If a worker crashes, the reconciliation sweep resets stale `in_progress` records back to `pending` and the next worker picks up cleanly.
- Attachments are staged in cloud storage (not passed through worker memory) so large files don't cause OOM.
- The `HelpdeskConnector` interface is the extensibility boundary — adding a new helpdesk means implementing one interface in a new folder. No changes to the worker, API, or UI.

See [`docs/deployment.md`](docs/deployment.md) for how to deploy, from local dev to production.

---

## Monorepo Structure

```
apps/
  web/               React frontend (Vite + Tailwind + ShadCN)
  api/               Control plane API (Fastify)
packages/
  shared/            Canonical types, HelpdeskConnector interface, RateLimiter
  connectors/        One folder per helpdesk
    _base/           Shared HTTP client with rate limiting and retry
    gorgias/         Gorgias connector (types, mappers, connector class)
    zendesk/         Zendesk connector (types, mappers, connector class)
  worker/            ECS Fargate migration worker + Dockerfile
docs/
  deployment.md      Local dev → self-hosted → managed services progression
docker-compose.yml   Local dev: PostgreSQL, RabbitMQ, MinIO
```

---

## Getting Started

**Prerequisites:** Node 20+, pnpm 9+, Docker

```bash
# Install dependencies
pnpm install

# Start infrastructure (PostgreSQL, RabbitMQ, MinIO)
pnpm docker:up

# Start API + web in parallel
pnpm dev
```

| Service | URL |
|---|---|
| Web UI | http://localhost:5173 |
| API | http://localhost:3001/health |
| RabbitMQ UI | http://localhost:15672 |
| MinIO console | http://localhost:9001 |

---

## Adding a New Helpdesk Connector

Implement the `HelpdeskConnector` interface from `@openmigrate/shared`:

```
packages/connectors/src/
  your-helpdesk/
    types.ts      # API response shapes
    mappers.ts    # API types → canonical types
    index.ts      # YourHelpdeskConnector class
```

The connector interface requires extraction methods (for use as a source) and ingestion methods (for use as a destination). You can implement only one side if needed — `supportedExtractions()` and `supportedIngestions()` declare what your connector supports.

See the [Gorgias connector](packages/connectors/src/gorgias/) and [Zendesk connector](packages/connectors/src/zendesk/) as reference implementations.

---

## License

MIT
