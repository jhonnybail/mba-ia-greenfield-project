---
libs:
  "@nestjs/bullmq":
    version: "^12.1.0"
    context7_id: "n/a (context7 MCP unavailable; sourced from npm registry + package README/types + docs.nestjs.com/techniques/queues)"
    fetched_at: "2026-12-23T17:05:00-03:00"
  "bullmq":
    version: "^6.9.1"
    context7_id: "n/a (context7 MCP unavailable; sourced from npm registry + package dist types + docs.bullmq.io migrate-from-v5-to-v6)"
    fetched_at: "2026-12-23T17:05:00-03:00"
  "ioredis":
    version: "^5.11.1"
    context7_id: "n/a (context7 MCP unavailable; sourced from npm registry + bullmq v6 redis-connection source)"
    fetched_at: "2026-12-23T17:05:00-03:00"
  "@aws-sdk/client-s3":
    version: "3.1197.0"
    context7_id: "n/a (context7 MCP unavailable; sourced from npm registry + package dist-types)"
    fetched_at: "2026-12-23T17:05:00-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "3.1197.0"
    context7_id: "n/a (context7 MCP unavailable; sourced from npm registry + package README/dist-types)"
    fetched_at: "2026-12-23T17:05:00-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-23T17:28:53-03:00"
---

# Library References — phase-03-videos

Installed backend stack (from `nestjs-project/package.json` and `Dockerfile.dev`): `@nestjs/common` / `@nestjs/core` `^11.0.1`, `typescript ^5.7.3`, Node 25 (`node:25.6.0-slim`), CommonJS.

> **Source note:** the context7 MCP was not available in the resolve session. APIs below were checked against the published tarballs (README + `.d.ts` of the exact pinned versions) and the official docs pages that were reachable. `docs.nestjs.com/techniques/queues` returned HTTP 500 at fetch time, so the `@nestjs/bullmq` surface is taken from the 12.1.0 package types and README. Re-check with context7 at implementation time (CLAUDE.md, Library Documentation Lookup).

## npm libraries

### @nestjs/bullmq

Used by: `phase-03-videos/TD-01`, TD-07 (worker), TD-08 (job options), TD-12 (test queue).

- **Version:** `12.1.0` (latest). Peer deps: `@nestjs/common` / `@nestjs/core` `^10 || ^11 || ^12`, `bullmq ^3 || ^4 || ^5 || ^6`. Depends on `@nestjs/bull-shared ^12.1.0`. Compatible with the installed Nest 11.
- **Install (README):** `npm i --save @nestjs/bullmq bullmq`. **Discrepancy:** the README omits `ioredis`. With bullmq v6 it must be added explicitly (see bullmq below): `npm i @nestjs/bullmq bullmq ioredis`.
- **Module API (12.1.0 types):**
  - `BullModule.forRoot(options)` / `forRoot(configKey, options)` / `forRootAsync(asyncConfig)` / `forRootAsync(configKey, asyncConfig)`. The connection goes in `connection` (Redis host = Compose service name `redis`, never `localhost`).
  - `BullModule.registerQueue(...options: RegisterQueueOptions[])` / `registerQueueAsync(...)`. `RegisterQueueOptions.name` is the queue name.
  - `@InjectQueue(name)` → `Queue`; `queue.add(jobName, data, { jobId, attempts, backoff, removeOnComplete, removeOnFail })`.
  - `@Processor(queueName | ProcessorOptions, workerOptions?)` on a class that `extends WorkerHost`, implementing `abstract process(job: Job, token?: string): Promise<any>`.
  - `@OnWorkerEvent(event)` / `@OnQueueEvent` / `@QueueEventsListener` are available.
- **Note on env-configurable queue name (TD-01 revision):** `@Processor(name)` and `@InjectQueue(name)` take the name at **class-decoration time**, so `VIDEO_PROCESSING_QUEUE` must be resolved from `process.env` (a module-level constant read before the classes load) and not via the async `ConfigService`. `registerQueueAsync` can use config, but the decorators still need the static value. Tests that override the queue name must set the env var before importing the processor and producer modules.
- **Standalone worker (TD-07):** the processor is registered in a separate `NestFactory.createApplicationContext(WorkerModule)` entrypoint. The API module registers the queue (producer only) and does not import the processor.

### bullmq

Used by: TD-01, TD-08 (`UnrecoverableError`, attempts/backoff, `jobId`).

- **Version:** `6.9.1` (latest). `engines.node >=14.18.0`. Peer deps, **all optional**: `ioredis >=5`, `redis >=5`, `pg >=8`, `bullmq-otel >=2`.
- **v6 backends:** v6 loads `ioredis` lazily (`require('ioredis')` in `redis-connection.js`). If it is missing, v6 throws `"BullMQ could not load the optional 'ioredis' package. Install it with npm install ioredis…"`. You can also pass a ready-made client instance (ioredis, node-redis, Bun) in `connection`.
- **Breaking changes v5 → v6 (docs.bullmq.io/guide/migrations/migrate-from-v5-to-v6):**
  - Repeatable jobs were removed (`add(..., { repeat })`, `getRepeatableJobs`, `removeRepeatable*`). Use `upsertJobScheduler` instead.
  - `repeat.utc` was removed.
  - `debounce` was replaced by deduplication.
  - `await queue.resume()` is now async.
  - FlowProducer jobs without a `jobId` now get a UUID.
  - Custom `IQueueBackend` methods were renamed.
  - None of these touch TD-08's surface (`attempts`, `backoff`, `jobId`, `removeOnComplete`/`removeOnFail`, `UnrecoverableError`, `Worker`, `Queue.add`). Avoid the removed `repeat` API (for example, in reconciliation) and use a Job Scheduler or a cron outside BullMQ if one is needed.
- **Job options (`BaseJobOptions`):** `attempts?: number`, `backoff?: number | BackoffOptions`, `jobId?: string` (unique; adding an existing `jobId` is ignored, which gives the dedup that `jobId = videoId` relies on in TD-08), `removeOnComplete?: boolean | number | KeepJobs`, `removeOnFail?: …`.
- **`UnrecoverableError`:** exported from `bullmq` (`classes/errors/unrecoverable-error`). Throwing it inside `process()` fails the job without consuming the remaining attempts (TD-08 terminal failure).
- **Redis server:** `RedisConnection.minimumVersion = '5.0.0'`, `recommendedMinimumVersion = '6.2.0'`. At startup BullMQ warns `IMPORTANT! Eviction policy is X. It should be "noeviction"` when `maxmemory-policy` ≠ `noeviction`.
- **Key prefix:** `prefix` (Redis backend only, default `bull`) namespaces queue keys. The queue name override from the TD-01 revision is enough for test isolation, and `prefix` is an optional extra.

### ioredis

Used by: TD-01 (Redis backend driver for bullmq v6).

- **Version:** `^5.11.1` (latest 5.x). Satisfies bullmq's optional peer `ioredis >=5`. Install it as a direct dependency.
- **Deviation (2026-12-23, SI-03.1):** originally pinned `^6.2.0`; replaced by `^5.11.1` because `typeorm@0.3.28` (installed) declares the optional peer `ioredis ^5.0.4`, so `npm install` with 6.x fails with `ERESOLVE`. bullmq 6 accepts `ioredis >=5`, so nothing changes for TD-01. Revisit 6.x when typeorm widens its peer range. Accepted by the architect.
- **Note:** with 5.x pinned, the `connection: { host, port }` options shape used in the NestJS/bullmq docs applies as-is. bullmq builds the client itself from `connection` options, so app code does not need to construct an `IORedis` instance. If one is constructed for a worker, bullmq requires `maxRetriesPerRequest: null` on Worker connections. Confirm the 6.x constructor options at implementation.

### @aws-sdk/client-s3

Used by: TD-02, TD-03, TD-04, TD-05, TD-07, TD-10, TD-11, TD-13 (bucket bootstrap via `HeadBucketCommand` / `CreateBucketCommand`).

- **Version:** `3.1197.0` (latest), `engines.node >=20.0.0`. **Pin exactly the same version as `@aws-sdk/s3-request-presigner`.**
- **Commands confirmed in 3.1197.0 dist-types:** `CreateMultipartUploadCommand`, `UploadPartCommand` (presigned per part with `Bucket`, `Key`, `UploadId`, `PartNumber`), `ListPartsCommand`, `CompleteMultipartUploadCommand` (`MultipartUpload: { Parts: [{ ETag, PartNumber }] }`), `AbortMultipartUploadCommand`, `HeadObjectCommand` (`ContentLength` gives the real size → `size_bytes`), `GetObjectCommand` (supports `ResponseContentDisposition` and `ResponseContentType`, used for download/stream/thumbnail presign), `PutObjectCommand` (thumbnail upload by the worker).
- **Client config for MinIO:** `new S3Client({ endpoint, region, forcePathStyle: true, credentials })`. Use two clients, one for the internal endpoint (operations) and one for the public endpoint (signing URLs for the client), per TD-04.
- **Gotcha (verify at implementation):** client config `requestChecksumCalculation` / `responseChecksumValidation` (flexible checksums, default `WHEN_SUPPORTED` in recent v3). With the default, presigned `UploadPart` URLs can carry checksum parameters that a browser `PUT` cannot satisfy, and some MinIO builds reject them. Set `requestChecksumCalculation: 'WHEN_REQUIRED'` (and `responseChecksumValidation: 'WHEN_REQUIRED'`) on the signing client if part uploads fail signature or checksum validation.

### @aws-sdk/s3-request-presigner

Used by: TD-02 (part URLs), TD-07 (worker's internal GET URL for ffprobe/ffmpeg), TD-10 (stream/download 302), TD-11 revision (`thumbnail_url`).

- **Version:** `3.1197.0`. It has no dependency on `@aws-sdk/client-s3` (it depends on `@aws-sdk/signature-v4-multi-region`, `@aws-sdk/core`, and others), so the npm version alignment is the app's responsibility.
- **API:** `getSignedUrl(client, command, options?: RequestPresigningArguments): Promise<string>`. `options.expiresIn` is in seconds; the default is `900` per the README. `signableHeaders` / `unhoistableHeaders` / `hoistableHeaders` control which `x-amz-*` headers are signed versus hoisted to the query string.
- **README example:** `const url = await getSignedUrl(client, new GetObjectCommand(params), { expiresIn: 3600 });`.
- Download: `new GetObjectCommand({ Bucket, Key, ResponseContentDisposition: 'attachment; filename="…"' })`.

## Non-npm pins (infrastructure)

| Component | TD | Pin | Status |
|-----------|----|-----|--------|
| Redis | phase-03-videos/TD-01 | `redis:8-alpine` with `--maxmemory-policy noeviction --appendonly yes` | **Verified** on Docker Hub (`library/redis:8-alpine` tag exists; latest 8.x alpine seen: `8.8.6-alpine`). Redis 8 ≥ BullMQ's recommended 6.2. |
| FFmpeg / ffprobe | phase-03-videos/TD-07 | Debian `apt-get install ffmpeg` in `node:25.6.0-slim` | Exact package version to verify at SI implementation (`ffmpeg -version` in the built image). |
| MinIO server | phase-03-videos/TD-13 (supersedes TD-06) | `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` (multi-arch; `-arm64` variants also exist) | **Decided by the user on 2026-12-23.** Community-maintained fork of `minio/minio` (Pigsty project, ~9.6M pulls on Docker Hub). Replaces the TD-06 pin `minio/minio:RELEASE.2025-09-07T16-13-09Z`: on 2026-12-23 `minio/minio` and `minio/mc` no longer existed on Docker Hub (`hub.docker.com/v2/repositories/minio/minio/` returned "object not found", `docker pull` returned "repository does not exist"), and `quay.io/minio/*` refused anonymous access. Check which binaries the image ships before writing the Compose healthcheck. |
| MinIO client (bucket bootstrap) | phase-03-videos/TD-13 | **None. No `mc` image is used.** | The application creates the bucket idempotently with the AWS SDK v3 (`HeadBucketCommand`, then `CreateBucketCommand` if missing; treat `BucketAlreadyOwnedByYou` / `BucketAlreadyExists` as success because the API and the worker can start at the same time) at API and worker startup, and in the test helpers. `pgsty/mc:RELEASE.2026-12-16T00-00-00Z` exists but is deliberately not used. Both commands ship in `@aws-sdk/client-s3@3.1197.0`. |
