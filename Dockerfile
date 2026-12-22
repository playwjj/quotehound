# QuoteHound single-image build: API + admin (static) + storefront (Nuxt SSR),
# run by a small supervisor script. See README "Deployment" for the trade-off.
FROM node:22-alpine AS build
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* ./
COPY apps/api/package.json apps/api/
COPY apps/admin/package.json apps/admin/
COPY apps/storefront/package.json apps/storefront/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile || pnpm install
COPY . .
RUN pnpm --filter @quotehound/shared build \
 && pnpm --filter @quotehound/api build \
 && pnpm --filter @quotehound/admin build \
 && pnpm --filter @quotehound/storefront build \
 && pnpm prune --prod

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /app/apps/admin/dist ./apps/admin/dist
COPY --from=build /app/apps/storefront/.output ./apps/storefront/.output
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY docker/entrypoint.sh ./entrypoint.sh
COPY docker/serve-admin.mjs ./docker/serve-admin.mjs
RUN chmod +x entrypoint.sh
# 3000 storefront, 3001 api, 5173 admin static (serve via reverse proxy in prod)
EXPOSE 3000 3001 5173
CMD ["./entrypoint.sh"]
