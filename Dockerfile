# No `# syntax=` line: the build uses BuildKit's built-in Dockerfile frontend, pinned with BuildKit's
# image by digest in the workflows, rather than pulling a frontend image by a moving tag.

# Both stages pin Node's image by the digest of its multi-platform index, which Dependabot moves
# (.github/dependabot.yml); a new major moves by hand, with @types/node.

# Build stage: runs on the build machine's own platform, because the output (static files and
# TypeScript sources) is the same for every target platform.
FROM --platform=$BUILDPLATFORM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Edge builds pass the short commit, which Settings → About shows after the version (vite.config.ts).
ARG KINOPEER_COMMIT=""
# Sentry's auth token, which only the release and edge workflows pass (#663), as a BuildKit secret:
# in this step's environment alone, never in a layer, an argument or the image's history. Without it
# the build still stamps its files with debug IDs and uploads nothing (`sentryPlugins` in vite.config.ts).
# Mounted as a file, which every BuildKit reads, rather than with `env=`, which an older engine's
# built-in frontend refuses, so a local `docker compose … --build` still builds.
RUN --mount=type=secret,id=sentry_auth_token \
    KINOPEER_SENTRY_AUTH_TOKEN="$(cat /run/secrets/sentry_auth_token 2>/dev/null)" npm run build && rm server/*.test.ts
# The data folder is made here and copied below, so the runtime stage runs nothing on the target
# platform: a RUN there building arm64 on an amd64 runner, where the workflows set up no QEMU, would
# run slowly under the emulators BuildKit's image bundles. ci.yml's smoke test checks it's writable.
RUN mkdir /data

# Runtime: Node runs server/*.ts directly (type stripping), so no node_modules are needed.
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5
# Edge builds pass the edge worker of Kinopeer's TMDB proxy; empty, the server uses the released
# versions' (server/main.ts → tmdbProxy). TMDB_PROXY_URL at run time replaces either.
ARG KINOPEER_TMDB_PROXY=""
ENV KINOPEER_TMDB_PROXY=$KINOPEER_TMDB_PROXY
# The commit an edge build was made from, which its error reports name after the version, so they go
# to Sentry's edge environment (server/errorReports.ts → serverVersion); empty for a release.
ARG KINOPEER_COMMIT=""
ENV KINOPEER_COMMIT=$KINOPEER_COMMIT
# KINOPEER_CONTAINER tells the server that localhost is its own container (server/container.ts).
ENV NODE_ENV=production \
    PORT=8080 \
    KINOPEER_DATA_DIR=/data \
    KINOPEER_CONTAINER=1
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/server ./server
# The matches store's rules, which server/matches.ts shares with the WebUI build.
COPY --from=build /app/src/logic/titleMatches.ts ./src/logic/titleMatches.ts
# What the server reads of Prowlarr's answers, shared with the WebUI build, which calls Prowlarr from the page.
COPY --from=build /app/src/releases/prowlarrResults.ts ./src/releases/prowlarrResults.ts
# Kinopeer's Sentry and PostHog projects, the only ones the telemetry relay (server/telemetryRelay.ts) passes.
COPY --from=build /app/src/logic/telemetryConfig.ts ./src/logic/telemetryConfig.ts
# The install method's values, which the usage heartbeat shares with the WebUI build.
COPY --from=build /app/src/logic/installMethod.ts ./src/logic/installMethod.ts
# The install ID's shape, which the server and the WebUI build check it by (#642).
COPY --from=build /app/src/logic/installId.ts ./src/logic/installId.ts
# The error reports' events, which the server makes as the browser builds do (server/errorReports.ts),
# and the 429's wait it keeps to.
COPY --from=build /app/src/logic/errorReports.ts ./src/logic/errorReports.ts
COPY --from=build /app/src/logic/retryAfter.ts ./src/logic/retryAfter.ts
# The transactions of the requests the server traces (server/tracing.ts).
COPY --from=build /app/src/logic/tracing.ts ./src/logic/tracing.ts
# Their speed metrics (#646).
COPY --from=build /app/src/logic/tracingMeasurements.ts ./src/logic/tracingMeasurements.ts
# The usage heartbeat (server/usage.ts): the event contract, its capture, PostHog's batch API and
# the heartbeat's properties, shared with the WebUI build.
COPY --from=build /app/src/logic/usageEvents.ts ./src/logic/usageEvents.ts
COPY --from=build /app/src/logic/usageCapture.ts ./src/logic/usageCapture.ts
COPY --from=build /app/src/logic/posthogBatch.ts ./src/logic/posthogBatch.ts
COPY --from=build /app/src/logic/heartbeat.ts ./src/logic/heartbeat.ts
# The release versions the update check reads and compares (server/updateCheck.ts, #715).
COPY --from=build /app/src/logic/releaseVersion.ts ./src/logic/releaseVersion.ts
COPY --from=build /app/dist ./dist
# Settings saved from the app (the TMDB key). Mount a volume here to keep them across updates.
COPY --from=build --chown=node:node /data /data
VOLUME /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" || exit 1
CMD ["node", "server/main.ts"]
