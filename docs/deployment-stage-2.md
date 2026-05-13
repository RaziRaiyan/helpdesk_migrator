# Stage 2 — Self-Hosted on a Single VM

Run the full stack on one cloud VM using Docker Compose.
No managed services, no Kubernetes — just Docker on a machine you control.

This stage is suitable for teams who want full control, lower cost, and are comfortable
owning their own ops. A 1–2M ticket migration is well within reach on appropriately sized hardware.

---

## Prerequisites

- AWS account (or any cloud provider with block storage equivalents)
- EC2 instance running Amazon Linux 2023 or Ubuntu 22.04
- Two EBS volumes attached to the instance (see below)
- Docker and Docker Compose installed on the VM
- This repository cloned onto the VM

---

## Step 1 — Create and Attach EBS Volumes

EBS volumes are separate from the EC2 instance. If the instance crashes, the volumes
survive and can be reattached to a new instance without data loss.

Create one volume for PostgreSQL data and one for MinIO (attachment storage).
Keeping them on separate volumes eliminates I/O contention between the database
and file storage — the most common bottleneck during large migrations.

```bash
# Create the PostgreSQL volume (gp3, 500 GB, 3000 IOPS)
aws ec2 create-volume \
  --availability-zone us-east-1a \
  --size 500 \
  --volume-type gp3 \
  --iops 3000 \
  --tag-specifications 'ResourceType=volume,Tags=[{Key=Name,Value=postgres-data}]'
# Note the returned VolumeId: vol-0abc123

# Create the MinIO volume (gp3, 2 TB, 6000 IOPS)
aws ec2 create-volume \
  --availability-zone us-east-1a \
  --size 2000 \
  --volume-type gp3 \
  --iops 6000 \
  --tag-specifications 'ResourceType=volume,Tags=[{Key=Name,Value=minio-data}]'
# Note the returned VolumeId: vol-0def456

# Attach both volumes to your EC2 instance
aws ec2 attach-volume \
  --volume-id vol-0abc123 \
  --instance-id i-0xyz789 \
  --device /dev/xvdb

aws ec2 attach-volume \
  --volume-id vol-0def456 \
  --instance-id i-0xyz789 \
  --device /dev/xvdc
```

**Recommended VM sizing:**

| Resource | Minimum | Comfortable |
|---|---|---|
| vCPU | 4 | 8 |
| RAM | 16 GB | 32 GB |
| OS disk | 50 GB | 100 GB |
| PostgreSQL EBS | 100 GB | 500 GB |
| MinIO EBS | 500 GB | 2 TB |

---

## Step 2 — Format and Mount the Volumes (One-Time Setup)

SSH into the VM and run the following. These steps are done **once only** on first setup.
Never reformat a volume that already has data — you will lose everything on it.

```bash
# Verify the devices are visible
lsblk
# xvdb    500G
# xvdc    2000G

# Format both volumes (FIRST TIME ONLY)
sudo mkfs -t xfs /dev/xvdb
sudo mkfs -t xfs /dev/xvdc

# Create mount points
sudo mkdir -p /mnt/postgres-data
sudo mkdir -p /mnt/minio-data

# Mount for the current session
sudo mount /dev/xvdb /mnt/postgres-data
sudo mount /dev/xvdc /mnt/minio-data

# Get stable UUIDs (device names like /dev/xvdb can change across reboots)
sudo blkid
# /dev/xvdb: UUID="aaa-111-bbb"
# /dev/xvdc: UUID="ccc-222-ddd"

# Register mounts in /etc/fstab so the OS mounts them automatically on every boot
echo "UUID=aaa-111-bbb  /mnt/postgres-data  xfs  defaults,nofail  0  2" | sudo tee -a /etc/fstab
echo "UUID=ccc-222-ddd  /mnt/minio-data     xfs  defaults,nofail  0  2" | sudo tee -a /etc/fstab

# Fix ownership so Docker containers can write to these directories
sudo chown -R 1000:1000 /mnt/postgres-data
sudo chown -R 1000:1000 /mnt/minio-data
```

The `nofail` flag in fstab means if a volume fails to mount on boot, the OS still starts
instead of hanging at the mount step.

After this one-time setup, the OS automatically mounts both volumes on every subsequent
reboot. You never need to run `mount` manually again — by the time you SSH in, the volumes
are already mounted.

---

## Step 3 — Update docker-compose.yml

Change the volume mounts from local subdirectories (Stage 1) to the EBS-backed paths.

**Before (Stage 1 — local dev):**
```yaml
services:
  postgres:
    volumes:
      - .docker-data/postgres:/var/lib/postgresql/data

  minio:
    volumes:
      - .docker-data/minio:/data
```

**After (Stage 2 — VM with EBS):**
```yaml
services:
  postgres:
    volumes:
      - /mnt/postgres-data:/var/lib/postgresql/data

  minio:
    volumes:
      - /mnt/minio-data:/data
```

This is the only change to `docker-compose.yml`. Docker sees a regular host directory —
it has no awareness of EBS. The OS is what makes that directory backed by a persistent volume.

---

## Step 4 — Configure Environment Variables

Create a `.env` file in the project root on the VM. Do not commit this file.

```bash
# .env
DATABASE_URL=postgresql://migrator:migrator_dev@localhost:5432/helpdesk_migrator
RABBITMQ_URL=amqp://migrator:migrator_dev@localhost:5672
STORAGE_ENDPOINT=http://localhost:9000
STORAGE_BUCKET=helpdesk-migrator-attachments
STORAGE_ACCESS_KEY=migrator
STORAGE_SECRET_KEY=migrator_dev
```

---

## Step 5 — Start the Stack

```bash
pnpm docker:up
pnpm start   # or run the worker directly via ECS Fargate
```

---

## Recovery: VM Crashes

The instance is disposable. The EBS volumes are not.

```bash
# 1. Launch a new EC2 instance in the same availability zone

# 2. Reattach the existing volumes (do NOT format them)
aws ec2 attach-volume \
  --volume-id vol-0abc123 \
  --instance-id i-newinstance \
  --device /dev/xvdb

aws ec2 attach-volume \
  --volume-id vol-0def456 \
  --instance-id i-newinstance \
  --device /dev/xvdc

# 3. SSH into the new instance
#    Mount the volumes (fstab entries don't exist on a brand new instance)
sudo mount /dev/xvdb /mnt/postgres-data
sudo mount /dev/xvdc /mnt/minio-data
#    Re-add fstab entries so future reboots auto-mount
echo "UUID=aaa-111-bbb  /mnt/postgres-data  xfs  defaults,nofail  0  2" | sudo tee -a /etc/fstab
echo "UUID=ccc-222-ddd  /mnt/minio-data     xfs  defaults,nofail  0  2" | sudo tee -a /etc/fstab

# 4. Start the stack — data is fully intact
docker compose up -d
```

**Tip:** Bake the fstab entries into a custom AMI so any new instance launched from it is
mount-ready without the manual step above.

---

## Backups — EBS Snapshots

Snapshots protect against volume failure and accidental deletion — not VM crashes
(VM crashes are handled by reattaching the existing volumes as shown above).

```bash
# Snapshot both volumes daily
aws ec2 create-snapshot \
  --volume-id vol-0abc123 \
  --description "postgres-data $(date +%Y-%m-%d)"

aws ec2 create-snapshot \
  --volume-id vol-0def456 \
  --description "minio-data $(date +%Y-%m-%d)"
```

Automate this with AWS Data Lifecycle Manager (DLM) so you don't have to remember:

```bash
# DLM creates snapshots on a schedule and automatically deletes old ones
aws dlm create-lifecycle-policy \
  --description "Daily snapshots for helpdesk-migrator" \
  --state ENABLED \
  --execution-role-arn arn:aws:iam::123456789:role/AWSDataLifecycleManagerDefaultRole \
  --policy-details file://dlm-policy.json
```

Keep a minimum of 7 daily snapshots. Restore from snapshot only when the volume
itself is unrecoverable — not for routine VM crashes.
