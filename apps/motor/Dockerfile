# syntax=docker/dockerfile:1
# WhatsApp engine service. Self-contained: build from this folder.
#   docker build -t boramarca-motor apps/motor
# Same Debian in both stages, so the glibc matches.
ARG NODE_IMAGE=node:24.21.0-bookworm-slim

FROM rust:1.100.1-bookworm AS build
WORKDIR /motor
# Dependencies first: changing only src/ does not recompile everything.
COPY motor/Cargo.toml motor/Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs && cargo build --release --locked && rm -rf src
COPY motor/src ./src
RUN touch src/main.rs && cargo build --release --locked

FROM ${NODE_IMAGE} AS runtime
# TLS roots for the engine; the folder of the sessions belongs to the app user.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -o node -g node -m 700 /data
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8086 DATA_DIR=/data MOTOR_PATH=/app/boramarca-motor
WORKDIR /app
COPY --from=build /motor/target/release/boramarca-motor ./boramarca-motor
COPY package.json ./
COPY src ./src
USER node
VOLUME /data
EXPOSE 8086
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8086)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# No dependencies and no build step: Node runs the TypeScript directly.
CMD ["node", "src/main.ts"]
