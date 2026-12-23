---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-23T17:28:53-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-23T17:28:53-03:00"
issues:
  - id: IC-1
    status: resolved
    summary: "TD-01/TD-05 name npm packages but every phase-03 TD has Libraries: —"
    resolved_by: phase-03-videos/TD-01, phase-03-videos/TD-05
  - id: IC-2
    status: resolved
    summary: "Testing guide local-filesystem storage strategy contradicts TD-12/TD-05"
    resolved_by: phase-03-videos/TD-12
  - id: IC-3
    status: resolved
    summary: "TD-03 route uses :id while TD-10/TD-09 make :slug the public video identifier"
    resolved_by: phase-03-videos/TD-09
  - id: IC-4
    status: resolved
    summary: "TD-12 per-suite key prefix/queue name vs TD-04 fixed key layout and TD-01 queue"
    resolved_by: phase-03-videos/TD-01, phase-03-videos/TD-04
  - id: AMB-1
    status: resolved
    summary: "'metadados' undefined — which ffprobe fields are persisted and in what shape"
    resolved_by: phase-03-videos/TD-07
  - id: AMB-2
    status: resolved
    summary: "No TD says how the owner reads status/metadata/thumbnail in Phase 03 vs Phase 04"
    resolved_by: phase-03-videos/TD-11
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

## Resolved Issues

- **IC-1** — TD-01/TD-05 name npm packages but every phase-03 TD has Libraries: —. Added `**Libraries:** @nestjs/bullmq, bullmq, ioredis` to TD-01 and `**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner` to TD-05, with revisions pinning `@nestjs/bullmq ^12.1.0`, `bullmq ^6.9.1`, `ioredis ^6.2.0` (an optional peer in bullmq v6, so it is installed explicitly), the AWS SDK at `3.1197.0` (same version for both packages), `redis:8-alpine` with `noeviction`, and FFmpeg from Debian apt (TD-07). `library-refs.md` generated. resolved_by: phase-03-videos/TD-01, phase-03-videos/TD-05.
- **IC-2** — Testing guide local-filesystem storage strategy contradicts TD-12/TD-05. TD-12 revision: no local-filesystem storage driver; integration/e2e tests run against the Compose MinIO and Redis. TD-12 prevails for Phase 03 over the outdated `references/external-systems.md`. Updating the guide is a separate, out-of-scope follow-up task. resolved_by: phase-03-videos/TD-12.
- **IC-3** — TD-03 route used `:id` while TD-10/TD-09 make `:slug` the public identifier. TD-09 revision: every `/videos/...` route uses `slug` (`POST /videos`, `POST /videos/:slug/upload/parts`, `POST /videos/:slug/upload/complete`, `GET /videos/:slug`, `/stream`, `/download`). The UUID PK stays internal (FK, BullMQ `jobId`, storage keys). Reflected in TD-02 and TD-03 revisions. resolved_by: phase-03-videos/TD-09.
- **IC-4** — TD-12 per-suite key prefix/queue name vs TD-04 fixed key layout and TD-01 queue. Option (a): TD-01 revision `VIDEO_PROCESSING_QUEUE` (default `video-processing`) and TD-04 revision `S3_KEY_PREFIX` (default empty). TD-12 revision: suites override both, and the end-to-end processing tests run the processor in-process on the test queue, so the Compose `video-worker` never consumes test jobs. resolved_by: phase-03-videos/TD-01, phase-03-videos/TD-04.
- **AMB-1** — 'metadados' undefined. TD-07 revision: typed columns `duration_seconds` (numeric, 3 decimals), `width`, `height`, `size_bytes` (bigint, from `HeadObject`), plus a `metadata` jsonb holding `container`, `bit_rate`, `video_codec`, `frame_rate`, `audio_codec` (nullable). Raw ffprobe output is not persisted. resolved_by: phase-03-videos/TD-07.
- **AMB-2** — No TD said how the owner reads status/metadata/thumbnail. Option (a): TD-11 revision adds a minimal owner-only `GET /videos/:slug` that returns an id-less view (status, `failure_reason`, processing outputs, `created_at`, plus a short-lived presigned `thumbnail_url` only when `ready`). Non-owners get 404. No listing endpoint (Phase 04). resolved_by: phase-03-videos/TD-11.
