# Pricing & Infrastructure Cost

This document covers two things:
1. What it costs us (OpenMigrate) to run a migration on our managed platform (Option 2)
2. What we should charge customers

This is relevant only for the **managed SaaS platform** (Option 2).
For self-hosted deployments (Option 1), users bear their own infra costs.

---

## Our Infrastructure Cost Per Migration

### Assumptions

The estimates below are based on a representative 100K ticket migration:

| Factor | Assumption |
|---|---|
| Tickets | 100,000 |
| Messages per ticket (avg) | 5 → 500K messages total |
| Attachments | 20% of messages, avg 1MB each → ~100K attachments → ~100GB |
| AWS region | us-east-1 |
| Migration duration | 4–8 hours (dominated by source API rate limits) |
| Infrastructure model | Shared (RDS, MQ run 24/7, cost attributed per job) |

---

### Duration Estimate

Migration time is almost entirely determined by source API rate limits — not our compute.

| Phase | Rate limit | Time (100K tickets) |
|---|---|---|
| Extract tickets from Gorgias | ~2 req/s (conservative) | ~8 min |
| Extract messages from Gorgias | ~2 req/s, 1 call/ticket | ~14 hours |
| Ingest tickets into Zendesk | 100 tickets/batch, 100 req/min | ~10 min |
| Ingest messages into Zendesk | 100 req/min | ~1–2 hours |
| Attachment transfer (parallel) | ~50 Mbps sustained | ~5 hours |

**Realistic total: 4–8 hours** for 100K tickets.
The message extraction phase from Gorgias is the dominant bottleneck.

---

### Cost Breakdown (100K Tickets, avg attachment load)

| Component | Details | Cost |
|---|---|---|
| **ECS Fargate worker** | 1 vCPU, 2GB RAM × 8 hrs @ $0.0494/hr | $0.40 |
| **RDS PostgreSQL** | db.t3.medium, 24/7, 8hrs attributed from 720hr month | $0.54 |
| **Amazon MQ / CloudAMQP** | CloudAMQP shared plan, 8hrs attributed | $0.21 |
| **S3 storage + requests** | 100GB staged briefly + 200K PUT/GET requests | $0.57 |
| **Data transfer OUT** | 100GB attachment egress @ $0.09/GB | $9.00 |
| **Total** | | **~$10.70** |

### Cost Range by Attachment Volume

| Attachment load | Example | Our cost |
|---|---|---|
| Light (text-only tickets) | SaaS / software support | $1.50–$2.00 |
| Medium (images, PDFs) | E-commerce, retail | $8.00–$15.00 |
| Heavy (audio, video, large files) | Healthcare, legal, media | $30.00–$50.00 |

**Data transfer OUT is the dominant and most variable cost.**
100GB of attachments costs $9. 500GB costs $45. Text-only tickets cost near zero.

---

### Fixed Infrastructure Costs (Platform-Level)

These run 24/7 regardless of how many jobs are active.

| Service | Monthly cost |
|---|---|
| RDS PostgreSQL (db.t3.medium) | ~$49 |
| CloudAMQP (shared RabbitMQ) | ~$19 |
| Misc (logs, secrets, networking) | ~$10 |
| **Total fixed** | **~$78/month** |

**Break-even point:** fixed costs dominate until you're running ~20–30 jobs per month.
Below that, consider Aurora Serverless v2 (scales to zero) to reduce idle cost.

---

### The Costs That Actually Matter

Infra cost per migration is negligible compared to:

| Cost | Estimate |
|---|---|
| Engineering time per support incident | $200–$500/incident (2–5 hrs @ ~$100/hr) |
| SOC 2 Type II audit (annual) | $30,000–$50,000/year |
| Legal fees for DPA templates | $5,000–$15,000 upfront |
| Customer refund for a failed migration | Full refund — $500–$5,000 |

Compliance and support are the real cost drivers at scale, not compute.

---

## Pricing Model

### Core Principle

Charge per ticket migrated. This aligns cost with value — large customers pay more,
small customers pay less, and the unit is easy for customers to reason about
("I have 200K tickets, what will this cost me?").

### Per-Ticket Tiers

| Volume | Price per ticket | Example (100K tickets) |
|---|---|---|
| 0–10K | $0.010 | $100 |
| 10K–100K | $0.008 | $720 (last 90K at $0.008) |
| 100K–1M | $0.005 | $4,220 (first two tiers + 900K at $0.005) |
| 1M+ | Custom / enterprise | Negotiated |

Customers pay the blended rate across tiers — the same way AWS bills compute.

### Attachment Surcharge

Because data transfer OUT is the dominant variable cost and scales with attachment volume,
add a surcharge above a free threshold:

| Attachment data transferred | Price |
|---|---|
| First 10GB | Included free |
| 10GB–100GB | $0.05/GB |
| 100GB+ | $0.03/GB |

This prevents a customer with 100K text tickets from subsidising one with 100K video attachments.

### Live Sync (Ongoing)

Live sync (delta sync of new/updated tickets after initial migration) is ongoing work,
not a one-time job. Charge a monthly subscription per workspace:

| Plan | Sync frequency | Price |
|---|---|---|
| Basic | Every 15 minutes | $49/month |
| Pro | Every 5 minutes | $149/month |
| Enterprise | Real-time (webhook) | Custom |

Live sync ends when the customer fully cuts over to the destination helpdesk and cancels.

### What We Don't Charge For

- Failed tickets (dead-lettered records that couldn't be migrated)
- Re-runs of a failed job (up to one retry at no charge)
- Dry runs (credential validation and ticket count estimation)
- Historical data stored in our system (we don't store it — it goes straight to the destination)

---

## Margin at Scale

### Per Migration Job

| Scenario | Revenue | Infra cost | Gross margin |
|---|---|---|---|
| 100K tickets, light attachments | $720 | $2 | ~99% |
| 100K tickets, avg attachments | $720 | $11 | ~98% |
| 100K tickets, heavy attachments | $720 + attachment surcharge | $40 | ~94% |
| 1M tickets, avg attachments | ~$4,720 | ~$80 | ~98% |

Gross margin on compute is very high. Net margin after support, compliance, and fixed
platform costs depends entirely on volume — see break-even analysis below.

### Monthly Break-Even

Assuming $78/month fixed infra + $20K/month in team costs (support, ops, compliance amortised):

| Monthly jobs | Avg revenue/job | Monthly revenue | Break-even? |
|---|---|---|---|
| 5 jobs × 100K tickets | $720 | $3,600 | No ($20K+ costs) |
| 30 jobs × 100K tickets | $720 | $21,600 | Roughly |
| 100 jobs × 100K tickets | $720 | $72,000 | Comfortably |

The business only makes sense at volume. The right go-to-market is targeting
**destination helpdesk vendors** (e.g. Kim.cc, Richpanel) who offer migration
as a feature to every new customer they onboard — each vendor brings a pipeline
of migrations, not one-off deals.

---

## Risks to the Pricing Model

| Risk | Mitigation |
|---|---|
| Customer has 500GB of video attachments | Attachment surcharge above 10GB threshold |
| Source API rate limits make job take 3+ days | Fargate `run_task` has no time limit — cost stays the same per-hour rate |
| Customer disputes charges for failed tickets | Don't charge for dead-lettered records |
| Customer runs a dry run, decides not to migrate | Don't charge for dry runs |
| Enterprise customer wants predictable flat rate | Custom enterprise pricing with a ticket cap |
