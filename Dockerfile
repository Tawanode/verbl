FROM node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS dependencies
COPY package.json package-lock.json ./
# This driver ships native prebuilds. npm 10 otherwise invokes node-gyp even
# on platforms where the bundled driver works. Compile only if the probe fails.
RUN npm ci --ignore-scripts --no-audit --no-fund && \
    (node -e "require('better-sqlite3')(':memory:').close()" || \
     (apt-get update && apt-get install -y --no-install-recommends python3 make g++ && \
      npm_config_nodedir=/usr/local npm rebuild better-sqlite3 && \
      node -e "require('better-sqlite3')(':memory:').close()"))

FROM base AS build
ENV VERBL_STANDALONE=1
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
RUN mkdir -p /app/data /app/.next && chown node:node /app/data /app/.next
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/src/infrastructure/db/*.mts ./src/infrastructure/db/
COPY --from=build /app/scripts/database.mts ./scripts/database.mts
COPY --from=dependencies /app/node_modules/zod ./node_modules/zod
COPY --from=dependencies /app/node_modules/better-sqlite3 ./node_modules/better-sqlite3
USER node
EXPOSE 3000
CMD ["sh", "-c", "node scripts/database.mts seed && exec node server.js"]
