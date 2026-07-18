# Multi-stage build per D§14 / NFR-200: node:24-alpine build stage,
# distroless nodejs24 runtime (no shell, no package manager), non-root user.
# Runtime base is debian13 per D§14 (stakeholder-approved change, 2026-07-17):
# the original debian12 base shipped libssl3 with 6 unpatched HIGH/CRITICAL
# OpenSSL CVEs; debian13 scans clean (P0-06 evidence) and is current Debian
# stable per TEC-003.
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

# Fetch the Prisma schema engine for the runtime platform (P2-03): installs
# run --ignore-scripts, so the engine postinstall never ran, and the runtime
# rootfs is read-only so it cannot download at boot. The build stage is
# alpine (musl) while the runtime is debian13 (glibc/openssl3), hence the
# explicit target override.
RUN PRISMA_CLI_BINARY_TARGETS=debian-openssl-3.0.x \
    node node_modules/@prisma/engines/dist/scripts/postinstall.js

# RDS global CA bundle so database TLS is fully verified at runtime
# (NFR-221; the distroless image has no OS trust store update mechanism).
RUN node -e "fetch('https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem').then(r=>{if(!r.ok)throw new Error(r.status);return r.text()}).then(t=>require('fs').writeFileSync('rds-ca.pem',t))"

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
# Schema + migrations + CLI config for the boot-time `prisma migrate deploy`
# (P2-03; Prisma 7 reads the datasource URL from prisma.config.ts).
COPY --from=build /build/prisma ./prisma
COPY --from=build /build/prisma.config.ts ./prisma.config.ts
COPY --from=build /build/rds-ca.pem ./rds-ca.pem

EXPOSE 3000
# distroless nodejs images use `node` as the entrypoint. entrypoint.js runs
# role bootstrap + prisma migrate deploy, then starts the server (D§15.3);
# a failed migration exits non-zero so ECS rolls the deploy back.
CMD ["dist/entrypoint.js"]
