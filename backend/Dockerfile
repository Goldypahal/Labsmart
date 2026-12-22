# Production Dockerfile for Labsmart Backend
FROM node:20-alpine AS builder

WORKDIR /app

# Use the PostgreSQL schema for production builds
ENV PRISMA_SCHEMA=prisma/schema.postgres.prisma

# Install build dependencies
COPY package*.json ./
COPY prisma ./prisma/
COPY prisma.config.ts ./

RUN npm ci

COPY . .

# Generate PostgreSQL Prisma client and compile TypeScript (fail loudly on errors)
RUN npx prisma generate --schema=prisma/schema.postgres.prisma
RUN npm run build

FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=5001
ENV PRISMA_SCHEMA=prisma/schema.postgres.prisma

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder /app/dist ./dist

EXPOSE 5001

CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && exec node dist/server.js"]
