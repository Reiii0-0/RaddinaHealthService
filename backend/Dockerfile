FROM node:22-bookworm-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY backend/package.json ./backend/package.json

RUN pnpm install --frozen-lockfile --filter backend...

COPY shared ./shared
COPY backend ./backend

RUN pnpm --filter backend build

FROM node:22-bookworm-slim AS runner

ENV NODE_ENV=production
ENV PORT=3000
ENV TZ=Asia/Jakarta
ENV UPLOAD_DIR=/app/uploads
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY backend/package.json ./backend/package.json

RUN pnpm install --prod --frozen-lockfile --filter backend...

COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/backend/migrations ./backend/migrations
COPY --from=builder /app/shared ./shared

RUN mkdir -p /app/uploads/medicines /app/uploads/invoices && \
    chown -R node:node /app/uploads /app/backend

USER node

EXPOSE 3000

CMD ["pnpm", "--filter", "backend", "start:prod"]
