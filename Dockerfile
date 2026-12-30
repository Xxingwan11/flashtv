# ---- build ----
FROM node:26-alpine AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@12 --activate
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* ./
RUN pnpm install --frozen-lockfile || pnpm install
COPY . .
RUN pnpm build

# ---- runtime ----
FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8090
ENV SQLITE_PATH=/app/data/flashtv.db
RUN corepack enable && corepack prepare pnpm@12 --activate \
  && mkdir -p /app/data && chown node:node /app/data
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* ./
RUN pnpm install --prod --frozen-lockfile || pnpm install --prod
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist/web ./dist/web
USER node
EXPOSE 8090
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8090/api/health || exit 1
CMD ["node", "dist/src/server/index.js"]
