# Verbl

**Words into action.** Verbl is a voice-first commerce operating system for merchant-operated counters. The M1 prototype provides a branded initialization screen and persistent SQLite catalogues and drafts for a sweet shop and a grocery store.

## Run locally with Docker

From the repository root, with Docker Engine and the Compose plugin running, use the following command. Compose discovers [docker-compose.yml](docker-compose.yml) automatically. Initial image and package downloads need internet access. All application assets are local.

```sh
docker compose up --build -d --wait
```

Open the [initialization screen](http://localhost:3000) or [application health](http://localhost:3000/api/v1/health). The default configuration needs zero API keys, external databases, or environment files. Compose publishes the app on loopback. To use another host port, set `VERBL_PORT` in your shell or copy the optional [.env.example](.env.example) to `.env` and edit it.

```sh
docker compose ps
docker compose logs app
docker compose stop
docker compose up -d --wait
```

The Node process runs as the unprivileged `node` user. The named volume `verbl_data` is mounted at `/app/data`. Compose sets `DATABASE_PATH=/app/data/store.db` and `DEMO_MODE=true`. Startup applies the committed migrations and seeds missing demo profiles before starting the server. Ordinary `docker compose down` retains the volume. Adding `-v` would delete its contents.

## Develop and test

Use the Node 22 patch in [.nvmrc](.nvmrc) and npm. On Windows PowerShell with restricted script execution, use `npm.cmd` and `npx.cmd` for the commands below. Stop the container first if using the same host port.

```sh
npm ci --ignore-scripts
node -e "require('better-sqlite3')(':memory:').close()"
npm run dev
```

The probe loads the native SQLite driver shipped with the pinned package. On a platform that needs local compilation, install the node-gyp build prerequisites and run `npm rebuild better-sqlite3` with the same Node 22 runtime. The development server listens on loopback port 3000. Run checks from a second terminal.

```sh
npm run typecheck
npm run lint
npm test
npx playwright install chromium
npm run test:e2e
npm run build
docker compose config --quiet
```

`npm test` runs Vitest once. Use `npm run test:unit` or `npm run test:integration` to select a suite. Playwright starts its own local web server on port 3100 and checks keyboard access and health navigation at desktop and mobile widths. After a local production build, `npm start` serves it on loopback. Docker sets `VERBL_STANDALONE=1` during its build to package the standalone server.

## Catalogue and database

Each seeded profile starts with 20 sellable variants, one fictional customer, an empty open cart and opening stock movements. Read the profiles at `GET /api/v1/stores`. Under `/api/v1/stores/{storeId}`, use `/products` for active catalogue entries with aliases and attributes, `/carts` for persisted carts and `/carts/{cartId}` for items and open clarifications. Use store IDs `sweets` and `grocery`.

Application repository contracts live in `src/application` and SQLite implementations in `src/infrastructure/db`. Node route handlers use these through the server layer. Health returns HTTP 200 when the database is reachable, its migration history matches the packaged SQL and both profile markers exist. An unavailable foundation returns HTTP 503.

Local development defaults to `data/store.db`. Override `DATABASE_PATH` to use a separate file. The first database request initializes the local file. To apply the checked-in SQL or seed explicitly, run `npm run db:migrate` or `npm run db:seed`. Replaying seed preserves initialized profiles. A conflicting unmarked store aborts seeding. Keep the SQL, journal and snapshots in `drizzle/` under version control. The reviewed SQLite migration uses STRICT tables.

To reset a disposable demo profile, set `DEMO_MODE=true` and explicitly select the file using `DATABASE_PATH`. For example, `npm run db:reset-demo -- sweets RESET:sweets` replaces the sweets profile and its records in a transaction. This command requires a marked demo profile. Ordinary startup never resets a store.

The [engineering instructions](AGENTS.md) and [roadmap](docs/ROADMAP.md) govern milestone gates. For submission, the official Compose filename is `docker-compose.yml`; the foundational specifications use the earlier name `compose.yaml`.

## Round 2 submission requirements

| Official requirement | Current implementation |
| --- | --- |
| Public GitHub project | [Tawanode/verbl on GitHub](https://github.com/Tawanode/verbl) is public. |
| Docker setup file named `docker-compose.yml` | The repository uses this single Compose file. |
| Application port published through Compose | The default mapping is `127.0.0.1:3000:3000`. The server listens on `0.0.0.0:3000` inside the container. |
| Exposed port opens the actual application | The root URL displays the Verbl initialization screen. |
| Main screen opens without secret API keys | M0 requires no secret credentials or external database. |
| Include `.env.example` when environment variables are used | It contains only the optional `VERBL_PORT=3000` default. |
| Startup without an `.env` file | Compose uses built-in defaults for zero-file startup. |
| Approximately 300 or more lines of original code written during the hackathon | Original application code requires a submission review. Exclude third-party skills, generated output, dependencies and documentation. |

## M1 dependency audit

On 28 November 2026, `npm audit` reported four moderate entries on one development dependency chain. The underlying advisory affects the esbuild development server. Verbl uses Drizzle Kit to generate migrations and runs the resulting SQL through its SQLite migration runner. The standalone production container does not ship this tooling. `npm audit --omit=dev` reported zero vulnerabilities.

| Locked package | Audit finding |
| --- | --- |
| `esbuild@0.18.20` (nested under `@esbuild-kit/core-utils`) | Affected by [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99). |
| `@esbuild-kit/core-utils@3.3.2` | Includes the affected esbuild version. |
| `@esbuild-kit/esm-loader@2.6.5` | Pulls in the affected core-utils chain. |
| `drizzle-kit@0.31.11` | Pulls in the affected loader for development tooling. |

npm proposed replacing Drizzle Kit with `0.18.1`, a breaking downgrade. M1 retains the verified lockfile.

## M0 verification record

On 28 November 2026, Node 22.23.5 passed a strict-peer lockfile install, type checking, lint, both Vitest tests, both Chromium smoke tests and the production build. Docker Engine 29.9.3 and Compose 5.7.1 built and started the app on Linux/amd64 without an environment file. The production screen and health route returned HTTP 200. A temporary file survived container removal and recreation on the named volume and was then removed.

The clean-source build used a copy of the Git-visible workspace files while the repository awaited its first commit. npm reported ESLint 9.39.5 as out of support. The React, import and accessibility plugins in the pinned Next ESLint configuration still declare a maximum supported ESLint major of 9.
