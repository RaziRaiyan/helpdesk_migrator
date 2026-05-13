/**
 * Migration worker entry point.
 *
 * Runs as a long-lived ECS Fargate task (run_task, not a service).
 * Reads JOB_ID from env, polls job status from the control plane,
 * and processes extraction → ingestion via RabbitMQ queues.
 *
 * Implemented in Chunk 4 (Worker pipeline).
 */

const jobId = process.env['JOB_ID']
const controlPlaneUrl = process.env['CONTROL_PLANE_URL']

if (!jobId || !controlPlaneUrl) {
  console.error('Missing required env vars: JOB_ID, CONTROL_PLANE_URL')
  process.exit(1)
}

console.log(`Worker starting for job ${jobId}`)
console.log('Worker pipeline not yet implemented — see Chunk 4')
process.exit(0)
