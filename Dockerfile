# The whole site in one image: the web app, the API, the worker and the migrations.
# As it is, it runs everything in one program and needs nothing but a Postgres.
# For more than one server, run it twice: "node dist/main.mjs api" and "node dist/main.mjs worker".
FROM node:22-bookworm-slim AS build
WORKDIR /app
# Dependencies first: they change less often than the code, so this layer is usually reused.
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/seed/package.json packages/seed/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY packages packages
COPY apps apps
RUN npm run build
# Start again with only what the server needs at run time.
RUN npm ci --omit=dev --workspace=@sento/api --no-audit --no-fund

FROM node:22-bookworm-slim
ENV NODE_ENV=production WEB_DIR=/app/apps/web/dist
WORKDIR /app/apps/api
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/apps/api/dist dist
COPY --from=build /app/apps/api/migrations migrations
COPY --from=build /app/apps/web/dist /app/apps/web/dist
COPY infra/certs /etc/ssl/sento
USER node
EXPOSE 4000
CMD ["node", "--enable-source-maps", "dist/main.mjs"]
