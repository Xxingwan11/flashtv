# ---- build ----
FROM node:26-alpine AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@12 --activate
COPY package.json pnpm-lock.yaml* ./
RUN pnpm install --frozen-lockfile || pnpm install
COPY . .
RUN pnpm build

# ---- runtime ----
FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable && corepack prepare pnpm@12 --activate
COPY package.json pnpm-lock.yaml* ./
RUN pnpm install --prod --frozen-lockfile || pnpm install --prod
COPY --from=build /app/dist ./dist
EXPOSE 8080
CMD ["node", "dist/src/server/index.js"]
