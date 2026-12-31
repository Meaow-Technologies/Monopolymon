# Stage 1: Build TypeScript
FROM node:22-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# Stage 2: Minimal runtime (rendering uses the OFL font files bundled in assets/fonts)
FROM node:22-slim AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=builder /app/dist ./dist
# Bundled OFL fonts (Bitter, Archivo, Barlow Condensed, IBM Plex Mono) used by src/render.
COPY assets/fonts ./assets/fonts

# Persistent store directory (mount a Railway Volume at /app/data).
# The container runs as the image's non-root `node` user (UID 1000), so the
# mounted volume must be writable by that UID.
RUN mkdir -p /app/data && chown -R node:node /app

USER node

CMD ["node", "dist/index.js"]
