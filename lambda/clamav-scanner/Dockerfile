# ClamAV scanner Lambda image (P5-02, FR-123, D§12). Debian base + the AWS
# Lambda Runtime Interface Client because ClamAV is not packaged for the
# AL2023 AWS base images. Virus definitions are baked in at build time and
# refreshed by rebuilding this image weekly (NFR-224,
# .github/workflows/scanner-image.yml).

# ---- build: compile TS + native RIC deps -------------------------------------------
FROM node:24-bookworm-slim AS build
WORKDIR /src
# aws-lambda-ric compiles a native addon; these are its documented build deps.
RUN apt-get update && apt-get install -y --no-install-recommends \
      g++ make cmake unzip autoconf automake libtool libcurl4-openssl-dev python3 xz-utils \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---- runtime: clamav + fresh definitions -------------------------------------------
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      clamav ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    # Definitions snapshot — the image rebuild cadence is the refresh
    # mechanism; freshclam never runs at invoke time (read-only filesystem).
    && freshclam --foreground --stdout

WORKDIR /function
COPY --from=build /src/node_modules ./node_modules
# Flattened: the RIC resolves "<module>.<method>" against LAMBDA_TASK_ROOT —
# no directory components. Lambda defaults the task root to /var/task on
# custom images, so point it at the code explicitly.
COPY --from=build /src/dist/ ./
ENV LAMBDA_TASK_ROOT=/function

ENTRYPOINT ["/usr/local/bin/npx", "aws-lambda-ric"]
CMD ["handler.handler"]
