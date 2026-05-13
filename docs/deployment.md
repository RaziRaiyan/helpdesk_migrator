# Deployment Guide

This project is designed to run anywhere Docker runs — from a laptop to a cloud provider.
The architecture graduates naturally from local dev to production without code changes.
Only config and where services are hosted changes.

---

## Local Development

Everything runs on one machine via Docker Compose.

```bash
pnpm docker:up   # starts PostgreSQL, RabbitMQ, MinIO
pnpm dev         # starts API + web in parallel
```

| Service | URL |
|---|---|
| Web UI | http://localhost:5173 |
| API | http://localhost:3001 |
| RabbitMQ management | http://localhost:15672 |
| MinIO console | http://localhost:9001 |

Credentials for all local services are in [`docker-compose.yml`](../docker-compose.yml).
They are intentionally hardcoded — do not use them in any non-local environment.

---

## Progression: Three Stages

### Stage 1 — Local dev (what you have now)

One machine, one `docker compose up`. All services share the same host, CPU, RAM, and disk.

**When this breaks down:** MinIO under heavy attachment load (millions of files) will saturate
disk I/O on the same host that PostgreSQL is writing to. For testing with small datasets this
is fine. For realistic migration volumes, move to Stage 2.

---

### Stage 2 — Self-hosted on a single VM

> Full instructions: [deployment-stage-2.md](./deployment-stage-2.md)

Run `docker-compose.yml` on one beefy cloud VM (AWS `r6i.xlarge` or equivalent).
No managed services, no Kubernetes — just Docker on a machine you control.

**Key change from local:** Mount PostgreSQL data and MinIO data on **separate EBS volumes**
(or equivalent) to eliminate I/O contention between the database and file storage.

```
/dev/xvdb  →  /var/lib/docker-volumes/postgres   (gp3, 500 GB, 3000 IOPS)
/dev/xvdc  →  /var/lib/docker-volumes/minio      (gp3, 2 TB, 6000 IOPS)
```

Update `docker-compose.yml` volume mounts to point at these paths, or use named Docker
volumes backed by those mounts.

**Recommended VM sizing for a 1–2M ticket migration:**

| Resource | Minimum | Comfortable |
|---|---|---|
| vCPU | 4 | 8 |
| RAM | 16 GB | 32 GB |
| OS disk | 50 GB | 100 GB |
| Postgres disk | 100 GB | 500 GB |
| MinIO disk | 500 GB | 2 TB |

**Self-hosted trade-offs:**

| Pro | Con |
|---|---|
| Cheapest option | You own backups and recovery |
| Full control | Single point of failure (one VM) |
| No managed service lock-in | Vertical scaling only |
| Simple — one compose file | Disk failure = data loss without backups |

**What persists when the VM crashes:**
EBS volumes are independent of the EC2 instance. If the instance crashes or is terminated,
the volumes survive untouched. To recover: launch a new EC2 instance, reattach the same
EBS volumes, and `docker compose up`. PostgreSQL data is fully intact — no snapshot needed.

**What snapshots protect against (separate concern):**
- The volume itself fails (disk corruption, hardware fault) — rare but possible
- The volume is accidentally deleted
- You need to clone the data to a different region or account

Set up automated EBS snapshots on a daily schedule as a safety net for these cases.
Snapshots are not your recovery path for a VM crash — reattaching the existing volume is.

---

### Stage 3 — Managed services (production / SaaS)

> Full instructions: [deployment-stage-3.md](./deployment-stage-3.md)

Replace self-hosted services with managed equivalents. The worker and API code
do not change — only the connection strings in environment variables do.

| Self-hosted | Managed replacement | Notes |
|---|---|---|
| PostgreSQL (Docker) | AWS RDS PostgreSQL / Cloud SQL | Point-in-time recovery, automated backups, Multi-AZ |
| RabbitMQ (Docker) | Amazon MQ / CloudAMQP | Managed clustering, automatic failover |
| MinIO | AWS S3 / GCS / Azure Blob | Replace MinIO — don't run MinIO in prod if S3 is available |
| ECS Fargate tasks | ECS Fargate (same) | Already designed for this — no change needed |

**Why managed services:**

- Uptime is someone else's problem (RDS SLA: 99.95%)
- Point-in-time recovery on Postgres means a bad migration run can be rolled back
- S3 has eleven 9s of durability — you can't replicate that with MinIO on a single disk
- Each service scales independently — RDS can be upgraded without touching RabbitMQ

**Environment variables to swap at Stage 3:**

```bash
# Postgres
DATABASE_URL=postgresql://user:pass@rds-endpoint:5432/helpdesk_migrator

# RabbitMQ
RABBITMQ_URL=amqps://user:pass@b-xxxx.mq.us-east-1.amazonaws.com:5671

# Storage (S3-compatible interface — MinIO and S3 both speak this)
STORAGE_ENDPOINT=https://s3.us-east-1.amazonaws.com
STORAGE_BUCKET=helpdesk-migrator-attachments
STORAGE_ACCESS_KEY=...
STORAGE_SECRET_KEY=...
STORAGE_REGION=us-east-1
```

Because MinIO exposes the same S3 API as AWS S3, the storage client in the worker
uses the same code path for both. Switching from MinIO (Stage 2) to S3 (Stage 3)
is purely a config change.

---

## What Changes Between Stages (Summary)

| | Stage 1 (local) | Stage 2 (self-hosted VM) | Stage 3 (managed) |
|---|---|---|---|
| PostgreSQL | Docker Compose | Docker Compose, separate volume | RDS / Cloud SQL |
| RabbitMQ | Docker Compose | Docker Compose | Amazon MQ / CloudAMQP |
| Storage | MinIO (Docker) | MinIO (Docker), separate volume | S3 / GCS / Azure Blob |
| Worker | Local process | ECS Fargate `run_task` | ECS Fargate `run_task` |
| Code changes | — | None | None |
| Config changes | — | Volume mount paths | Connection strings |

The code never changes between stages. Only `docker-compose.yml` volume mounts
(Stage 1 → 2) and environment variables (Stage 2 → 3) do.

---

## Single-Machine Trade-offs at a Glance

This comes up often when teams first deploy. Running all services on one machine is not
inherently wrong — it depends on your failure tolerance and scale.

| Concern | One machine | Separate machines |
|---|---|---|
| Single point of failure | Entire stack goes down together | Services fail independently |
| Resource contention | Postgres memory spike can starve RabbitMQ | Each service has its own ceiling |
| Scaling | Vertical only (bigger machine) | Scale each service independently |
| Cost | Cheapest — one instance | More instances, more cost |
| Ops complexity | Near-zero — one compose file | Networking, service discovery, secrets |
| Blast radius of a crash | Full outage | Partial degradation |

For a batch migration workload (not a 24/7 SaaS), failures are recoverable:

- **Postgres goes down mid-migration** → job pauses, resumes when it comes back
- **RabbitMQ goes down** → in-flight messages are lost, but the reconciliation sweep
  resets `in_progress` items back to `pending` using Postgres as the source of truth
- **Whole machine goes down** → same story — restore from snapshot, resume job

The workload that will actually saturate a single machine before anything else is
**MinIO under attachment load** (millions of files read/written during migration).
Separate disk volumes solve this without needing separate machines.
