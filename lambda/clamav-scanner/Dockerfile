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

# The Lambda platform force-sets LAMBDA_TASK_ROOT=/var/task on container
# images (an image ENV does not survive), and the RIC resolves the
# "<module>.<method>" handler spec against it — so the code must live
# exactly there, flattened (no directory components in the spec).
WORKDIR /var/task
COPY --from=build /src/node_modules ./node_modules
COPY --from=build /src/dist/ ./

ENTRYPOINT ["/usr/local/bin/npx", "aws-lambda-ric"]
CMD ["handler.handler"]
