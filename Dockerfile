FROM oven/bun:1-slim

WORKDIR /app

COPY package.json tsconfig.json ./
COPY shared ./shared
COPY server ./server
COPY client ./client
COPY public ./public

RUN bun run build \
  && mkdir -p /app/data \
  && chown -R bun:bun /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    SECRET_SANTA_DB=/app/data/secretsanta.sqlite \
    SKIP_CLIENT_BUILD=1

USER bun

VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["bun", "-e", "const r = await fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health'); if (!r.ok) process.exit(1);"]

CMD ["bun", "run", "server/index.ts"]
