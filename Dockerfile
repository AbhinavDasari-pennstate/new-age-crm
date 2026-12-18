# One image for the web and worker services; ECS picks the command (infra/src/service.ts).
# Not yet built anywhere: Docker was unavailable when this was written. The first build runs in the staging deploy.
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @newage/web build

FROM node:22-bookworm-slim AS run
ENV NODE_ENV=production
WORKDIR /app/worker
# Web: the Next.js standalone server plus its static files.
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone /app/web
COPY --from=build --chown=node:node /repo/apps/web/.next/static /app/web/apps/web/.next/static
# Worker: the workspace and its dependencies, run from source through tsx.
COPY --from=build --chown=node:node /repo/package.json /repo/pnpm-workspace.yaml /repo/tsconfig.base.json ./
COPY --from=build --chown=node:node /repo/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/apps/worker ./apps/worker
COPY --from=build --chown=node:node /repo/packages ./packages
USER node
EXPOSE 3000
CMD ["node", "/app/web/apps/web/server.js"]
