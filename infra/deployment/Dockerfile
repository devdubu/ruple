# Build stages run on the build machine; only finished output is copied into the target
# platform image, so an amd64 Runner can produce arm64 images without emulation.
FROM --platform=$BUILDPLATFORM node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df AS workspace
ENV CI=true NX_DAEMON=false
RUN npm install --global pnpm@11.25.0
WORKDIR /workspace
COPY . .
RUN pnpm install --frozen-lockfile

FROM workspace AS service-build
ARG SERVICE
RUN test -n "$SERVICE" \
  && pnpm nx build "$SERVICE" \
  && pnpm --filter "@ruple/$SERVICE" --prod deploy --legacy /release \
  && rm -rf /release/src /release/project.json /release/tsconfig*.json \
  && ! find -L /release -name '*.node' -print -quit | grep .

FROM node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df AS service
ENV NODE_ENV=production HOST=0.0.0.0
WORKDIR /app
COPY --from=service-build /release/ ./
USER 1000:1000
CMD ["node", "dist/main.js"]

FROM workspace AS web-build
ARG VITE_DEVICE_PROFILE=phone
ENV VITE_DEVICE_PROFILE=$VITE_DEVICE_PROFILE
RUN pnpm nx build web

FROM nginxinc/nginx-unprivileged:1.29.8-alpine@sha256:0c79d56aee561a1d81c63f00eee5fb5fe29279560cdc55e91425133104c7fbe6 AS web
COPY infra/deployment/nginx.conf /etc/nginx/conf.d/default.conf
COPY infra/deployment/proxy.inc infra/deployment/headers.inc /etc/nginx/conf.d/
COPY --from=web-build /workspace/dist/apps/web /usr/share/nginx/html
USER 101:101
