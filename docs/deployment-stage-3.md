# Stage 3 — Managed Services (Production / SaaS)

Replace self-hosted Docker services with fully managed cloud equivalents.
No disks to provision, no volumes to mount, no OS patching — each service's
uptime and durability becomes the cloud provider's responsibility.

The worker and API code do not change between Stage 2 and Stage 3.
Only environment variables (connection strings) change.

---

## What Changes

| Stage 2 (self-hosted) | Stage 3 (managed) |
|---|---|
| PostgreSQL in Docker | AWS RDS PostgreSQL |
| RabbitMQ in Docker | Amazon MQ (RabbitMQ) |
| MinIO in Docker | AWS S3 |
| ECS Fargate worker | ECS Fargate worker (unchanged) |
| docker-compose.yml | Not used in production |
| EBS volume ops | None — AWS manages storage |

---

## Step 1 — PostgreSQL → AWS RDS

RDS manages storage, backups, patching, and failover. You connect to it the same way
as a self-hosted Postgres — it's just a different hostname.

```bash
aws rds create-db-instance \
  --db-instance-identifier helpdesk-migrator \
  --db-instance-class db.r6g.xlarge \
  --engine postgres \
  --engine-version 16 \
  --master-username migrator \
  --master-user-password <strong-password> \
  --allocated-storage 500 \
  --storage-type gp3 \
  --iops 3000 \
  --multi-az \
  --backup-retention-period 7 \
  --deletion-protection \
  --no-publicly-accessible
```

**Key flags:**
- `--multi-az` — AWS maintains a standby replica in a second availability zone.
  If the primary fails, AWS promotes the standby automatically within ~60 seconds.
  No manual intervention needed.
- `--backup-retention-period 7` — automated daily backups with 7-day point-in-time recovery.
  If a migration run corrupts data, you can restore to any second in the past 7 days.
- `--deletion-protection` — prevents accidental deletion of the database.
- `--no-publicly-accessible` — RDS is only reachable from within your VPC.
  The worker and API connect to it privately.

**What you get back:**
```
helpdesk-migrator.xxxx.us-east-1.rds.amazonaws.com:5432
```

---

## Step 2 — RabbitMQ → Amazon MQ

Amazon MQ is a managed RabbitMQ service. It speaks the same AMQP protocol —
your worker code doesn't change.

```bash
aws mq create-broker \
  --broker-name helpdesk-migrator \
  --engine-type RABBITMQ \
  --engine-version 3.13 \
  --host-instance-type mq.m5.large \
  --publicly-accessible false \
  --users Username=migrator,Password=<strong-password>
```

**Key difference from Stage 2:** managed RabbitMQ enforces TLS.
The connection string changes from `amqp://` (plain) to `amqps://` (TLS).

**What you get back:**
```
amqps://b-xxxx.mq.us-east-1.amazonaws.com:5671
```

**Alternative:** [CloudAMQP](https://www.cloudamqp.com) is a popular third-party managed
RabbitMQ service that works on AWS, GCP, and Azure. Easier to set up than Amazon MQ
and has a generous free tier for low-volume use.

---

## Step 3 — MinIO → AWS S3

S3 is the simplest swap. There's no instance to provision — S3 is just an API endpoint.
Because MinIO exposes the same S3-compatible API, the worker uses the same code path
for both. Switching is purely a connection string change.

```bash
# Create the bucket
aws s3api create-bucket \
  --bucket helpdesk-migrator-attachments \
  --region us-east-1

# Block all public access
aws s3api put-public-access-block \
  --bucket helpdesk-migrator-attachments \
  --public-access-block-configuration \
    "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"

# Enable versioning (protects against accidental deletion of attachments)
aws s3api put-bucket-versioning \
  --bucket helpdesk-migrator-attachments \
  --versioning-configuration Status=Enabled

# Lifecycle rule: expire versioned objects after 90 days to control cost
aws s3api put-bucket-lifecycle-configuration \
  --bucket helpdesk-migrator-attachments \
  --lifecycle-configuration '{
    "Rules": [{
      "ID": "expire-old-versions",
      "Status": "Enabled",
      "NoncurrentVersionExpiration": { "NoncurrentDays": 90 }
    }]
  }'
```

**What you get:** An S3 endpoint — no hostname to manage, infinite capacity, 11 nines
of durability across multiple availability zones automatically.

---

## Step 4 — IAM Role for the Worker

In Stage 2, the worker accessed MinIO with a username/password.
In Stage 3, the worker accesses S3 using an IAM role attached to the ECS task —
no credentials stored in env vars.

```bash
# Create the IAM policy
aws iam create-policy \
  --policy-name helpdesk-migrator-worker \
  --policy-document '{
    "Version": "2012-10-17",
    "Statement": [
      {
        "Effect": "Allow",
        "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:ListBucket"],
        "Resource": [
          "arn:aws:s3:::helpdesk-migrator-attachments",
          "arn:aws:s3:::helpdesk-migrator-attachments/*"
        ]
      }
    ]
  }'

# Create the IAM role for ECS tasks
aws iam create-role \
  --role-name helpdesk-migrator-worker \
  --assume-role-policy-document '{
    "Version": "2012-10-17",
    "Statement": [{
      "Effect": "Allow",
      "Principal": { "Service": "ecs-tasks.amazonaws.com" },
      "Action": "sts:AssumeRole"
    }]
  }'

# Attach the policy to the role
aws iam attach-role-policy \
  --role-name helpdesk-migrator-worker \
  --policy-arn arn:aws:iam::123456789:policy/helpdesk-migrator-worker
```

Attach this role to the ECS task definition as the `taskRoleArn`. The worker then
accesses S3 automatically without any credentials in environment variables.

---

## Step 5 — Environment Variables

The only thing that changes in the application between Stage 2 and Stage 3.

```bash
# Stage 2 (self-hosted)
DATABASE_URL=postgresql://migrator:migrator_dev@localhost:5432/helpdesk_migrator
RABBITMQ_URL=amqp://migrator:migrator_dev@localhost:5672
STORAGE_ENDPOINT=http://localhost:9000
STORAGE_BUCKET=helpdesk-migrator-attachments
STORAGE_ACCESS_KEY=migrator
STORAGE_SECRET_KEY=migrator_dev

# Stage 3 (managed)
DATABASE_URL=postgresql://migrator:<password>@helpdesk-migrator.xxxx.us-east-1.rds.amazonaws.com:5432/helpdesk_migrator
RABBITMQ_URL=amqps://migrator:<password>@b-xxxx.mq.us-east-1.amazonaws.com:5671
STORAGE_ENDPOINT=https://s3.amazonaws.com
STORAGE_BUCKET=helpdesk-migrator-attachments
STORAGE_REGION=us-east-1
# ACCESS_KEY and SECRET_KEY are not needed — IAM role on the ECS task handles auth
```

Store these in **AWS Secrets Manager** or **AWS Systems Manager Parameter Store** —
not in a `.env` file and never in source control.

```bash
# Store the database URL as a secret
aws secretsmanager create-secret \
  --name helpdesk-migrator/database-url \
  --secret-string "postgresql://migrator:<password>@rds-endpoint:5432/helpdesk_migrator"

# Reference it in your ECS task definition instead of hardcoding
```

---

## Infrastructure as Code

At Stage 3, infrastructure is defined in Terraform rather than managed manually via CLI.
The `infra/` directory in this repo is the right place for these files.

Suggested structure:

```
infra/
  vpc.tf          VPC, subnets, security groups, NAT gateway
  rds.tf          RDS PostgreSQL instance and subnet group
  mq.tf           Amazon MQ broker
  s3.tf           Attachment bucket, lifecycle rules
  ecs.tf          ECS cluster, task definition, IAM roles
  secrets.tf      Secrets Manager entries
  variables.tf    Input variables (region, instance sizes, etc.)
  outputs.tf      Connection strings, ARNs
```

Using Terraform means the entire Stage 3 infrastructure can be stood up in a new
AWS account with a single `terraform apply` — no manual CLI steps.

---

## What You Own vs What AWS Owns

| Responsibility | Stage 2 | Stage 3 |
|---|---|---|
| Disk provisioning | You | AWS |
| OS patching | You | AWS |
| Database backups | You (EBS snapshots) | AWS (automated, PITR) |
| Database failover | Manual (reattach volume) | AWS (automatic, ~60s) |
| Queue clustering | Single node | AWS (managed cluster) |
| Storage durability | One EBS volume | 11 nines, multi-AZ |
| Scaling | Vertical (bigger VM) | Per-service, independent |
| 3am pager when DB fails | You | AWS |
| Estimated monthly cost | ~$150–300 | ~$400–800 |

The cost jump is real. What you're buying is someone else's pager going off at 3am
when the database has a problem — not yours.
