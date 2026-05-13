import cors from '@fastify/cors'
import Fastify from 'fastify'

const app = Fastify({ logger: true })

await app.register(cors, {
  origin: process.env['CORS_ORIGIN'] ?? 'http://localhost:5173',
})

// ── Health ────────────────────────────────────────────────────────────────────

app.get('/health', async () => ({ status: 'ok', timestamp: new Date().toISOString() }))

// ── Jobs (Chunk 2+) ───────────────────────────────────────────────────────────
// Routes will be registered here as each chunk is implemented:
//   POST /jobs               — create migration job
//   GET  /jobs/:id           — get job status + progress
//   POST /jobs/:id/pause     — pause a running job
//   POST /jobs/:id/resume    — resume a paused job
//   POST /jobs/:id/cancel    — cancel a job

// ── Connectors ────────────────────────────────────────────────────────────────
// POST /connectors/validate  — validate helpdesk credentials before creating a job

const port = Number(process.env['PORT'] ?? 3001)
const host = process.env['HOST'] ?? '0.0.0.0'

await app.listen({ port, host })
