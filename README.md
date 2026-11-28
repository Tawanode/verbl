# Verbl

**Words into action.** Verbl is a voice-first commerce operating system for merchant-operated counters. M0 provides the branded initialization screen, a live application health endpoint, and the development and packaging foundation.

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

The Node process runs as the unprivileged `node` user. The named volume `verbl_data` is mounted at `/app/data`. Compose reserves `DATABASE_PATH=/app/data/store.db` and `DEMO_MODE=true` for the persistence milestone. M0 creates no database. Ordinary `docker compose down` retains the volume. Adding `-v` would delete its contents.

## Develop and test

Use the Node 22 patch in [.nvmrc](.nvmrc) and npm. On Windows PowerShell with restricted script execution, use `npm.cmd` and `npx.cmd` for the commands below. Stop the container first if using the same host port.

```sh
npm ci
npm run dev
```

The development server listens on loopback port 3000. Run checks from a second terminal.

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

## Application boundaries

| Location | M0 responsibility |
| --- | --- |
| `src/app/` | App Router shell, metadata and shared design tokens |
| `src/app/api/v1/health/` | Dynamic Node route returning uncached JSON |
| `src/server/` | Report the running application's status and process uptime |
| `public/` | Local brand asset |
| `tests/{unit,integration,e2e}/` | Process reporting, route contract and browser smoke tests |

`GET /api/v1/health` returns HTTP 200 when the running application answers. The only service in M0 is `services.application`, with `status` and integer `uptimeSeconds` sampled on each request. Database access and completed migrations become readiness conditions in M1.

The modular monolith grows along the boundaries in [the architecture](docs/ARCHITECTURE.md). Reusable UI belongs in `src/components` and workflows in `src/features`. Application services depend on a framework-independent domain and repository ports. SQLite adapters belong in `src/infrastructure/db`. Shared DTOs, intelligence and voice adapters have separate modules. Add those directories, `drizzle/`, and `scripts/` with their first implementations.

The [engineering instructions](AGENTS.md) and [roadmap](docs/ROADMAP.md) govern milestone gates. For submission, the official Compose filename is `docker-compose.yml`; the foundational specifications use the earlier name `compose.yaml`.

## Round 2 submission requirements

| Official requirement | M0 implementation |
| --- | --- |
| Public GitHub project | Publication is pending authorization. |
| Docker setup file named `docker-compose.yml` | The repository uses this single Compose file. |
| Application port published through Compose | The default mapping is `127.0.0.1:3000:3000`. The server listens on `0.0.0.0:3000` inside the container. |
| Exposed port opens the actual application | The root URL displays the Verbl initialization screen. |
| Main screen opens without secret API keys | M0 requires no secret credentials or external database. |
| Include `.env.example` when environment variables are used | It contains only the optional `VERBL_PORT=3000` default. |
| Startup without an `.env` file | Compose uses built-in defaults for zero-file startup. |
| Approximately 300 or more lines of original code written during the hackathon | Pending genuine application implementation in later milestones. |

## M0 verification record

On 28 November 2026, Node 22.23.5 passed a strict-peer lockfile install, type checking, lint, both Vitest tests, both Chromium smoke tests and the production build. Docker Engine 29.9.3 and Compose 5.7.1 built and started the app on Linux/amd64 without an environment file. The production screen and health route returned HTTP 200. A temporary file survived container removal and recreation on the named volume and was then removed.

The clean-source build used a copy of the Git-visible workspace files while the repository awaited its first commit. npm reported ESLint 9.39.5 as out of support. The React, import and accessibility plugins in the pinned Next ESLint configuration still declare a maximum supported ESLint major of 9.
