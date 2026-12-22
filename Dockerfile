# QuoteHound single-image build: API + admin (static) + storefront (Nuxt SSR)
# behind one port, run by docker/supervisor.mjs.
# The build runs on the builder's own CPU; only native packages (sharp) are
# fetched for the target CPU, so ARM images need no slow emulated build.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
ARG TARGETARCH
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /src
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/admin/package.json apps/admin/
COPY apps/storefront/package.json apps/storefront/
COPY packages/shared/package.json packages/shared/
# Scripts run after the sources are in place (nuxt prepare needs them).
RUN cpu=$(echo "$TARGETARCH" | sed 's/amd64/x64/') \
 && npm pkg set --json "pnpm.supportedArchitectures={\"cpu\":[\"current\",\"$cpu\"]}" \
 && pnpm install --frozen-lockfile --ignore-scripts
COPY . .
RUN cpu=$(echo "$TARGETARCH" | sed 's/amd64/x64/') \
 && pnpm rebuild esbuild \
 && pnpm --filter @quotehound/shared build \
 && pnpm --filter @quotehound/api build \
 && pnpm --filter @quotehound/admin build \
 && pnpm --filter @quotehound/storefront build \
 && npm pkg set --json "pnpm.supportedArchitectures={\"cpu\":[\"$cpu\"]}" \
 && pnpm --filter @quotehound/api deploy --prod /out

FROM node:22-alpine
# CJK font for Chinese text in PDFs.
RUN apk add --no-cache font-wqy-zenhei
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
COPY --from=build /out ./api
COPY --from=build /src/apps/admin/dist ./admin
COPY --from=build /src/apps/storefront/.output ./storefront
COPY docker/supervisor.mjs ./supervisor.mjs
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "supervisor.mjs"]
