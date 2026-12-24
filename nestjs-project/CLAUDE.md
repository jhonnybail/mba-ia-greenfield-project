# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (`db`, `mailpit`, `minio`, `redis`) plus the idle `nestjs-api` container used to run commands — **never** start the NestJS application server or the video worker unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app"):

```bash
docker compose up -d nestjs-api db mailpit minio redis
```

> `docker compose up -d` **without service names also starts `video-worker`**, which runs `npm run start:worker:dev` (watch mode) as soon as its container starts. Name the services explicitly when you only want infrastructure.

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # db, minio, redis must show "(healthy)"; nestjs-api and mailpit "Up"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Redis:** `docker compose exec redis redis-cli ping` — expect `PONG`
- **MinIO:** `curl -f http://localhost:9000/minio/health/live` (from the host) — expect HTTP `200`. This is the same probe as the `minio` healthcheck in `compose.yaml`.

The bucket (`S3_BUCKET`, default `streamtube`) does **not** exist on a fresh volume until the API or the worker starts: both create it idempotently at startup (`StorageService.onModuleInit` → `ensureBucket`). Tests create it themselves (see "Test execution").

Only start the NestJS dev server (`npm run start:dev`) or the worker (`docker compose up -d video-worker`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# Start containers
docker compose up -d

# Install dependencies (first time only)
docker compose exec nestjs-api npm install

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000`. The container idles (`tail -f /dev/null`); the server only runs when you start it with `npm run start:dev`
- `video-worker` — video processing worker (same image as `nestjs-api`, FFmpeg included); runs `npm run start:worker:dev` on start, `restart: on-failure`, no exposed port
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube`
- `mailpit` — SMTP sink for local email, SMTP port `1025`, web UI `http://localhost:8025`
- `minio` — S3-compatible object storage (`pgsty/minio`, pinned release tag), API port `9000`, web console `http://localhost:9001` (login = `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`, default `streamtube` / `streamtube-secret`), volume `minio-data`
- `redis` — Redis 8 for the BullMQ queue, port `6379`, started with `--maxmemory-policy noeviction --appendonly yes`, volume `redis-data`

**Existing `.env` files:** `.env` is not versioned. If yours predates Phase 03, copy the new keys (`S3_*`, `REDIS_*`, `VIDEO_PROCESSING_QUEUE`, `UPLOAD_*`, `FFMPEG_TIMEOUT_MS`) from `.env.example`. `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` are required by the Joi schema, so the API and the worker refuse to boot without them.

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Verify Redis and MinIO are ready
docker compose exec redis redis-cli ping            # PONG
curl -f http://localhost:9000/minio/health/live      # HTTP 200

# Check container logs
docker compose logs nestjs-api
docker compose logs video-worker   # expect "WorkerModule dependencies initialized"
docker compose logs db

# Tear down the entire environment
docker compose down
```

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/ (API and worker)
npm run start:prod                       # Run compiled API build

npm test                                 # Unit + integration tests (--runInBand built in)
npm run test:integration                 # Only *.integration-spec.ts (--runInBand built in)
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report (--runInBand built in)
npm run test:e2e                         # End-to-end tests (--runInBand built in)

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Video worker

The worker normally runs as its own Compose service, not via `exec` in `nestjs-api`:

```bash
docker compose up -d video-worker        # host: starts the worker (runs npm run start:worker:dev)
docker compose logs -f video-worker      # host: follow worker logs
docker compose restart video-worker      # host: restart after changing env vars
```

Scripts it uses (defined in `package.json`):

```bash
npm run start:worker:dev                 # Worker in watch mode (entry: src/worker/main.worker.ts)
npm run start:worker                     # Compiled worker: node dist/worker/main.worker (after npm run build)
```

Do not also run `start:worker:dev` inside `nestjs-api` while the `video-worker` container is up: two workers would consume the same queue.

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose logs video-worker
docker compose exec db pg_isready -U streamtube
docker compose exec redis redis-cli ping
curl -f http://localhost:9000/minio/health/live
curl http://localhost:3000
```

### Test execution

Integration and e2e suites share a single test database. They **must** run serially; every test script in `package.json` (`test`, `test:integration`, `test:cov`, `test:e2e`) already passes `--runInBand`:

```bash
docker compose exec nestjs-api npm test
docker compose exec nestjs-api npm run test:e2e
```

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

**Required services.** Integration and e2e suites run against the real Compose services: `db`, `minio` and `redis` must be up and healthy. FFmpeg comes from the image (`Dockerfile.dev`), so tests must run inside `nestjs-api`. The `video-worker` container is **not** needed, and a running one does not interfere (see isolation below).

**Per-suite isolation for storage and queue.** Suites that touch MinIO or the queue import the helpers in `src/test/` **before** any module that reads storage or queue config:

| Helper | What it does on import | Functions |
|--------|------------------------|-----------|
| `src/test/minio.ts` | Sets `S3_KEY_PREFIX=test/<uuid>/` and `S3_PUBLIC_ENDPOINT=S3_ENDPOINT` (so presigned URLs resolve inside the container) | `ensureTestBucket()` in `beforeAll`, `deleteTestPrefix()` in `afterAll` |
| `src/test/queue.ts` | Sets `VIDEO_PROCESSING_QUEUE=test-video-processing-<uuid>` (the Compose worker listens on `video-processing`, so it never takes test jobs) | `obliterateTestQueue(queue)` in `afterAll` |

The import order matters: `VIDEO_PROCESSING_QUEUE` is read when `video-processing.constants.ts` loads, so a late `import '../test/queue'` has no effect.

**Video fixtures** live in `src/test/fixtures/videos/`: `sample.mp4` (2s, 320x240, H.264 + AAC) for the happy path and `not-a-video.mp4` (plain text) for the failure path. The commands that generated them are in the folder's `README.md`. The 10GB limit is covered by contract tests (size validation, part count), never by uploading large files.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["dotenv/config"]` — without this, `.env` is not loaded inside the Jest process. `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.
- `transformIgnorePatterns: ["/node_modules/(?!(@nestjs/bullmq|@nestjs/bull-shared)/)"]` — `@nestjs/bullmq` 12 and `@nestjs/bull-shared` ship as ESM only. Node 25 loads them at runtime, but Jest's module runtime does not, and fails with `SyntaxError: Unexpected token 'export'`. This lets `ts-jest` transform those two packages. It must stay in **both** `package.json` and `test/jest-e2e.json`; add any future ESM-only package to the same pattern.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

### `createTestDataSource` Never Synchronizes

`src/test/create-test-data-source.ts`'s `synchronize` option defaults to `false` and must stay that way: the shared dev DB's schema is owned by migrations (see the root `typeorm-migrations.md` rule — `synchronize: true` is never sanctioned), and every caller besides `migrations.integration-spec.ts` only queries tables migrations already created. A `true` default here previously caused `DataSource.synchronize()` to run on every integration/e2e suite's `beforeAll`, racing TypeORM's foreign-key creation against the real schema and, combined with the DDL pitfall below, corrupting the shared DB (tables silently missing, `migrations` tracking table empty) — the apparent symptom was Jest hanging or the suite failing with unrelated `QueryFailedError`s on later runs. If you need a one-off schema change in a test, do it through `migrations` + `runMigrations()`/`undoLastMigration()` like `migrations.integration-spec.ts` does, never through `synchronize`.

### Serialize DDL Against the Shared DB

`migrations.integration-spec.ts`'s `beforeAll` used to `DROP TABLE ... CASCADE` all five managed tables via `Promise.all`. Because `channels`, `videos`, `refresh_tokens` and `verification_tokens` all reference other managed tables by FK, firing their CASCADE drops concurrently let Postgres lock them in different orders and reliably triggered `QueryFailedError: deadlock detected` — which, left unhandled, skipped the schema repair and left the shared DB inconsistent for every later suite in the same `--runInBand` run. Any future DDL against the real managed tables (drop, create, alter) in a test must run sequentially (`for...of` + `await`), never `Promise.all`.

### `globalSetup` Applies Pending Migrations Before Any Suite

`src/test/global-setup.ts` is registered as `jest.globalSetup` in `package.json` and as `globalSetup` in `test/jest-e2e.json`. Jest runs it exactly once per invocation, before any test file, regardless of `--runInBand` — it opens its own `DataSource`, calls `runMigrations()` (idempotent: a no-op when the DB is already up to date) and `destroy()`s. This exists because `createTestDataSource`'s `synchronize: false` default (above) means nothing else applies the schema on a genuinely fresh database (`docker compose down -v && up -d --build`, or simply recreating the `db` container — it has no volume, so every recreation starts empty): only `migrations.integration-spec.ts` runs migrations, and only for itself, so every other suite used to fail on the first run with `relation "..." does not exist` and only pass from the second run onward (when `migrations.integration-spec.ts` had already created the schema). It does not conflict with `migrations.integration-spec.ts`, which still owns dropping and recreating the schema inside its own `beforeAll`/`afterAll`.

In `test/jest-e2e.json` the path is `<rootDir>/../src/test/global-setup.ts`, not `<rootDir>/src/...`: that config's `rootDir: "."` resolves relative to the directory the config file lives in (`test/`), not the project root.

### Migrations Need `uuid-ossp` Enabled First

`CreateUsersAndChannels`'s columns default to `uuid_generate_v4()`, which needs the Postgres `uuid-ossp` extension — never enabled anywhere in this codebase before `src/database/migrations/1775687773259-EnableUuidOssp.ts` (`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`), timestamped to run before every other migration. Without it, `npm run migration:run` (and the test `globalSetup` above) fails on a genuinely fresh database with `function uuid_generate_v4() does not exist`. Hand-written SQL, not CLI-generated: `migration:generate` only diffs entity schemas, it cannot express "enable an extension". When you add a migration that lists every migration class explicitly (`src/test/global-setup.ts`, `migrations.integration-spec.ts`), this one must be first in the array; `src/database/data-source.ts` picks it up automatically via its glob.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM="StreamTube" <noreply@streamtube.com>

# Right — single quotes outside, so the inner double quotes stay part of the value
MAIL_FROM='"StreamTube" <noreply@streamtube.com>'
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

### Keys added in Phase 03

All are validated by `src/config/env.validation.ts` and exposed through `registerAs` namespaces. Defaults are the `.env.example` values.

| Key | Namespace (`src/config/`) | `.env.example` value | Purpose |
|-----|---------------------------|----------------------|---------|
| `S3_ENDPOINT` | `storage.config.ts` | `http://minio:9000` | Internal endpoint for every storage operation (API and worker) |
| `S3_PUBLIC_ENDPOINT` | `storage.config.ts` | `http://localhost:9000` | Only for signing URLs returned to clients (see "Video Pipeline") |
| `S3_REGION` | `storage.config.ts` | `us-east-1` | SigV4 region (MinIO accepts any) |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | `storage.config.ts` | `streamtube` / `streamtube-secret` | **Required.** Also become MinIO's root credentials in `compose.yaml` |
| `S3_BUCKET` | `storage.config.ts` | `streamtube` | Single private bucket, created at startup |
| `S3_KEY_PREFIX` | `storage.config.ts` | _(empty)_ | Prefix for every object key; tests set it per suite |
| `S3_PRESIGNED_GET_TTL_SECONDS` | `storage.config.ts` | `900` | TTL of stream, download and thumbnail URLs |
| `REDIS_HOST` / `REDIS_PORT` | `queue.config.ts` | `redis` / `6379` | BullMQ connection |
| `VIDEO_PROCESSING_QUEUE` | `queue.config.ts` | `video-processing` | Queue name; tests override it per suite |
| `UPLOAD_MAX_SIZE_BYTES` | `video.config.ts` | `10737418240` (10GiB) | Maximum declared upload size |
| `UPLOAD_PART_SIZE_BYTES` | `video.config.ts` | `67108864` (64MiB) | Fixed multipart part size |
| `UPLOAD_PART_URL_TTL_SECONDS` | `video.config.ts` | `3600` | TTL of each presigned `UploadPart` URL |
| `FFMPEG_TIMEOUT_MS` | `video.config.ts` | `120000` | Per-call timeout for `ffprobe` / `ffmpeg` |

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module

Two entrypoints share this codebase and the same Docker image:

| Process | Entrypoint | Root module | Container |
|---------|-----------|-------------|-----------|
| HTTP API | `src/main.ts` | `AppModule` | `nestjs-api` |
| Video worker | `src/worker/main.worker.ts` (`NestFactory.createApplicationContext`, no HTTP) | `WorkerModule` (`src/worker/worker.module.ts`) | `video-worker` |

Modules added in Phase 03:

| Module | Path | Responsibility |
|--------|------|----------------|
| `StorageModule` | `src/storage/` | Two S3 clients (internal / public endpoint), multipart operations, presigned URLs, `HeadObject` / `PutObject`, bucket bootstrap. Exports only `StorageService`. Object keys come from `buildVideoKeys` in `storage-keys.ts` |
| `QueueModule` | `src/queue/` | BullMQ connection to Redis (`BullModule.forRootAsync`) |
| `VideoProcessingQueueModule` | `src/video-processing/video-processing-queue.module.ts` | Registers the queue and exports `VideoProcessingProducer` (used by the API) |
| `VideosModule` | `src/videos/` | `Video` entity, `VideosService` (slug, draft creation, status transitions), upload flow (`VideoUploadsController`, `VideoUploadService`), read/stream/download (`VideosController`, `VideoDeliveryService`) |

The worker-only pieces, `VideoProcessingProcessor` and `FfmpegService` (`src/video-processing/`), are registered as providers of `WorkerModule`, never of `AppModule`.

## Video Pipeline

The upload and processing flow, and the rules that keep it correct:

1. `POST /videos` creates the draft (`status = draft`) and opens an S3 multipart upload. `POST /videos/:slug/upload/parts` returns presigned `UploadPart` URLs plus the parts already received, so an interrupted upload can resume. The client `PUT`s the parts **directly to storage**.
2. `POST /videos/:slug/upload/complete` (202) completes the multipart upload, checks the real size with `HeadObject`, sets `status = processing` and enqueues the job. It is idempotent: calling it again re-enqueues with the same `jobId`.
3. The worker probes the file, extracts the thumbnail, then sets `ready`; or sets `failed` with a `failure_reason`.
4. `GET /videos/:slug`, `/stream` and `/download` are owner-only. Stream and download answer `302` to a short-lived presigned URL, and the storage serves `Range` / `206` itself.

Rules:

- **No video bytes through the API**, neither on upload nor on playback. Any new endpoint that streams a file through Nest contradicts the architecture.
- **Two S3 clients.** Use the *public* client only to sign URLs returned to clients; use the *internal* client for everything else, including URLs the worker hands to FFmpeg. Both use `forcePathStyle: true` (required by MinIO).
- **Object keys are deterministic and never contain user input:** `{S3_KEY_PREFIX}videos/{videoId}/original` and `.../thumbnail.jpg`. The uploaded filename is stored only in the DB (`original_filename`).
- **Public identifier = `slug`** (11-char base62, `UNIQUE`, retry on collision). The UUID `id` is internal (FK, `jobId`, storage key) and never leaves the API.
- **`status` is the technical processing state** (`draft → processing → ready | failed`). Phase 04's editorial state and visibility must get their own fields; do not add values to this enum for them.
- **Queue semantics:** `jobId = videoId` deduplicates jobs. Job options live in `VIDEO_PROCESSING_JOB_OPTIONS` (`src/video-processing/video-processing.constants.ts`): 3 attempts with exponential backoff. A file that is not a video throws `UnrecoverableError`: no retries, `failure_reason = VIDEO_FAILURE_REASON.NOT_A_VIDEO`. Other errors are retried and set `VIDEO_FAILURE_REASON.PROCESSING_FAILED` only after the last attempt (constants in `src/videos/videos.constants.ts`). The processor ignores jobs whose video is no longer `processing`, so re-delivery is safe.
- **FFmpeg via `execFile`**, never through a shell and never through a wrapper library. FFmpeg reads the source through a presigned URL using HTTP Range requests; it never downloads the full file.
- **Redis must keep `--maxmemory-policy noeviction`** (set in `compose.yaml`): any eviction policy can silently drop queued jobs.
- **Worker entity loading:** `WorkerModule` uses `autoLoadEntities`, which only loads entities registered via `TypeOrmModule.forFeature` in an imported module. The `Video → Channel → User` relation chain therefore requires `UsersModule` in the worker's imports; without it, boot fails with `Entity metadata for Channel#user was not found`. When a new entity enters the worker's relation graph, import its module there too.
- **Dependency pin:** `ioredis` is `^5.11.1`, not 6.x, because `typeorm@0.3.28` declares the optional peer `ioredis@^5.0.4` and `npm install` fails with `ERESOLVE` on 6.x (bullmq accepts `>=5`). Do not upgrade it or install with `--legacy-peer-deps` until typeorm widens that range.

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.
