FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@latest --activate

# ── Dependencies ──────────────────────────────────────────────────────────────
FROM base AS deps
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/connectors/package.json ./packages/connectors/
COPY packages/worker/package.json ./packages/worker/
RUN pnpm install --frozen-lockfile --filter @openmigrate/worker...

# ── Build ─────────────────────────────────────────────────────────────────────
FROM deps AS build
COPY packages/shared ./packages/shared
COPY packages/connectors ./packages/connectors
COPY packages/worker ./packages/worker
RUN pnpm --filter @openmigrate/shared build
RUN pnpm --filter @openmigrate/connectors build
RUN pnpm --filter @openmigrate/worker build

# ── Runtime ───────────────────────────────────────────────────────────────────
FROM node:20-alpine AS runner
RUN corepack enable && corepack prepare pnpm@latest --activate
WORKDIR /app

COPY --from=build /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/shared/package.json ./packages/shared/
COPY --from=build /app/packages/connectors/dist ./packages/connectors/dist
COPY --from=build /app/packages/connectors/package.json ./packages/connectors/
COPY --from=build /app/packages/worker/dist ./packages/worker/dist
COPY --from=build /app/packages/worker/package.json ./packages/worker/
COPY --from=build /app/node_modules ./node_modules

ENV NODE_ENV=production

CMD ["node", "packages/worker/dist/index.js"]
