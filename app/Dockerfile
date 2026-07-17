# Multi-stage build per D§14 / NFR-200: node:24-alpine build stage,
# distroless nodejs24 runtime (no shell, no package manager), non-root user.
# Runtime base is the debian13 variant (current Debian stable per TEC-003):
# the debian12 image named in D§14 ships libssl3 with 6 unpatched
# HIGH/CRITICAL OpenSSL CVEs; debian13 scans clean (P0-06 evidence).
# D§14 wording sync raised as a doc change request 2026-07-17.
# Read-only rootfs + /tmp tmpfs are enforced at runtime (compose / ECS task).

# ---- Build stage -----------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /build

# Backend deps (cache-friendly: lockfiles first)
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

# Frontend deps
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci --ignore-scripts

# Source
COPY . .

# Build backend (Nest -> dist/) and frontend (Vite -> web/dist/)
RUN npm run build && cd web && npm run build

# Production-only backend deps for the runtime image
RUN npm ci --omit=dev --ignore-scripts

# ---- Runtime stage ---------------------------------------------------------
FROM gcr.io/distroless/nodejs24-debian13:nonroot
WORKDIR /app
ENV NODE_ENV=production
# The :nonroot tag already defaults to uid 65532; declared explicitly so the
# non-root guarantee is visible in the Dockerfile itself (NFR-200; Trivy
# DS-0002 / Semgrep missing-user check).
USER nonroot

COPY --from=build /build/node_modules ./node_modules
COPY --from=build /build/dist ./dist
COPY --from=build /build/web/dist ./web/dist

EXPOSE 3000
# distroless nodejs images use `node` as the entrypoint
CMD ["dist/main.js"]
