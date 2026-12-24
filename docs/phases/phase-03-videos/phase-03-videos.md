---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-23T17:28:53-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-23T17:28:53-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-23T17:28:53-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-23T16:11:22-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar no `nestjs-project/` o serviço de armazenamento de arquivos (vídeos e thumbnails) e o serviço de processamento em segundo plano (filas), viabilizando upload de vídeos de até 10GB sem impacto na performance com pré-cadastro automático como rascunho, processamento automático após o upload (extração de duração e metadados), geração automática de thumbnail a partir de um frame, URL única por vídeo sem conflito, reprodução via streaming sem download completo e download do vídeo pelo usuário — cumprindo os entregáveis "upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas".

---

## Step Implementations

### SI-03.1 — Infra: dependências, Compose (MinIO, Redis, video-worker), FFmpeg e namespaces de configuração

**Description:** Instala todas as dependências npm da fase, adiciona ao `compose.yaml` o object storage, a fila e o container do worker, instala FFmpeg na imagem de dev e cria os namespaces `storage`, `queue` e `video` com validação Joi — base de infraestrutura que todos os SIs seguintes consomem.

**Technical actions:**

1. Instalar em `nestjs-project/` (dentro do container): `@nestjs/bullmq@^12.1.0`, `bullmq@^6.9.1`, `ioredis@^5.11.1` (dependência direta — peer opcional carregado sob demanda no bullmq v6; 5.x e não 6.x porque o `typeorm@0.3.28` instalado declara o peer opcional `ioredis ^5.0.4` e o 6.x quebra o `npm install` com `ERESOLVE` — desvio registrado em `library-refs.md`) (per `phase-03-videos/TD-01`) e `@aws-sdk/client-s3@3.1197.0` + `@aws-sdk/s3-request-presigner@3.1197.0` com versão exata e idêntica (per `phase-03-videos/TD-05`). Adicionar em `package.json` os scripts `start:worker:dev` (`nest start --watch --entryFile worker/main.worker`) e `start:worker` (`node dist/worker/main.worker`), cujo entrypoint é criado no SI-03.6 (per `phase-03-videos/TD-07`).
2. Atualizar `nestjs-project/Dockerfile.dev` — `apt install -y procps curl ffmpeg` (FFmpeg/ffprobe do `apt` do Debian em `node:25.6.0-slim`, sem lib npm); registrar a versão de `ffmpeg -version` da imagem construída no `progress.md` do SI (per `phase-03-videos/TD-07`).
3. Atualizar `nestjs-project/compose.yaml`: serviço `minio` com `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` (`server /data --console-address ":9001"`, portas `9000`/`9001`, `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD` interpolados de `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY`, volume nomeado, healthcheck escrito só após conferir quais binários a imagem traz) e nenhuma imagem `mc` (per `phase-03-videos/TD-13`); serviço `redis` com `redis:8-alpine`, `command: redis-server --maxmemory-policy noeviction --appendonly yes`, healthcheck `redis-cli ping` (per `phase-03-videos/TD-01`); serviço `video-worker` com o mesmo `build` (`Dockerfile.dev`) e volume do `nestjs-api`, `command: npm run start:worker:dev`, `depends_on` `db`/`minio`/`redis` com `condition: service_healthy` (per `phase-03-videos/TD-07`); `nestjs-api` passa a depender de `minio` e `redis` saudáveis. Hosts sempre pelo nome de serviço do Compose (CLAUDE.md, Docker Networking).
4. Criar `src/config/storage.config.ts` — `registerAs('storage', ...)` com `endpoint` (`S3_ENDPOINT`, default `http://minio:9000`), `publicEndpoint` (`S3_PUBLIC_ENDPOINT`, default `http://localhost:9000`), `region` (`S3_REGION`, default `us-east-1`), `accessKeyId` (`S3_ACCESS_KEY_ID`), `secretAccessKey` (`S3_SECRET_ACCESS_KEY`), `bucket` (`S3_BUCKET`, default `streamtube`), `keyPrefix` (`S3_KEY_PREFIX`, default vazio — per `phase-03-videos/TD-04`), `presignedGetTtlSeconds` (`S3_PRESIGNED_GET_TTL_SECONDS`, default `900`, o default do presigner); `src/config/queue.config.ts` — `registerAs('queue', ...)` com `host` (`REDIS_HOST`, default `redis`), `port` (`REDIS_PORT`, default `6379`), `videoProcessingQueue` (`VIDEO_PROCESSING_QUEUE`, default `video-processing` — per `phase-03-videos/TD-01`); `src/config/video.config.ts` — `registerAs('video', ...)` com `maxUploadSizeBytes` (`UPLOAD_MAX_SIZE_BYTES`, default `10737418240`), `partSizeBytes` (`UPLOAD_PART_SIZE_BYTES`, default `67108864`), `partUrlTtlSeconds` (`UPLOAD_PART_URL_TTL_SECONDS`, default `3600`) (per `phase-03-videos/TD-02`) e `ffmpegTimeoutMs` (`FFMPEG_TIMEOUT_MS`, default `120000` — per `phase-03-videos/TD-07`, revisão de 2026-12-23). Adicionar os três factories ao `load` do `ConfigModule.forRoot` em `src/app.module.ts` (per `phase-01-configuracao-base/TD-01`, `phase-01-configuracao-base/TD-03`).
5. Atualizar `src/config/env.validation.ts` com todas as chaves acima (`S3_ACCESS_KEY_ID` e `S3_SECRET_ACCESS_KEY` obrigatórias; `S3_KEY_PREFIX` com `.allow('')`; `UPLOAD_PART_SIZE_BYTES` com `min(5242880)`, mínimo de parte do S3; URIs validadas com `.uri()`) (per `phase-01-configuracao-base/TD-02`) e `nestjs-project/.env.example` com valores compatíveis com o Compose.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` (novas chaves de storage, queue e video) | Integration: defaults aplicados, chaves obrigatórias rejeitadas quando ausentes, `S3_KEY_PREFIX` vazio aceito, `UPLOAD_PART_SIZE_BYTES` < 5MiB rejeitado | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d db mailpit minio redis nestjs-api` sobe os cinco serviços e `docker compose ps` mostra `minio` e `redis` como `healthy`.
- `docker compose exec redis redis-cli CONFIG GET maxmemory-policy` retorna `noeviction` e `CONFIG GET appendonly` retorna `yes`.
- `docker compose exec nestjs-api ffprobe -version` e `ffmpeg -version` terminam com código 0.
- Subir a aplicação sem `S3_ACCESS_KEY_ID` falha na validação Joi do bootstrap; com o `.env.example` copiado para `.env`, o E2E existente (`GET /` → 200) continua passando.
- O serviço `video-worker` está definido no Compose com a mesma imagem do `nestjs-api` e o comando `npm run start:worker:dev` (o processo só fica de pé após o SI-03.6 criar o entrypoint).

---

### SI-03.2 — StorageModule: clientes S3, bootstrap do bucket e operações de multipart/objetos

**Description:** Cria o serviço de armazenamento de arquivos sobre o AWS SDK v3 — dois clientes (interno para operações, público para assinar URLs entregues ao cliente), criação idempotente do bucket no startup e todas as operações que upload, worker e entrega usam — testado contra o MinIO real do Compose.

**Technical actions:**

1. Criar `src/storage/storage.constants.ts` (tokens `S3_INTERNAL_CLIENT` e `S3_PUBLIC_CLIENT`, `as const`) e `src/storage/s3-client.providers.ts` — factories que injetam `storageConfig.KEY` e constroem `new S3Client({ endpoint, region, forcePathStyle: true, credentials })`: o interno com `endpoint` (`S3_ENDPOINT`) e o público com `publicEndpoint` (`S3_PUBLIC_ENDPOINT`) (per `phase-03-videos/TD-04`, `phase-03-videos/TD-05`). No cliente de assinatura configurar `requestChecksumCalculation: 'WHEN_REQUIRED'` e `responseChecksumValidation: 'WHEN_REQUIRED'`, para que as URLs de `UploadPart` não carreguem parâmetros de checksum que um `PUT` simples não satisfaz (library-refs `@aws-sdk/client-s3`, gotcha a confirmar no teste).
2. Criar `src/storage/storage-keys.ts` — função pura `buildVideoKeys(keyPrefix, videoId)` que retorna `{ original: '{prefix}videos/{videoId}/original', thumbnail: '{prefix}videos/{videoId}/thumbnail.jpg' }` (per `phase-03-videos/TD-04`).
3. Criar `src/storage/storage.service.ts` — `StorageService` com as operações de multipart: `createMultipartUpload(key, contentType): Promise<string>` (`CreateMultipartUploadCommand`, retorna o `UploadId`), `signUploadPartUrl(key, uploadId, partNumber, expiresIn): Promise<string>` (`getSignedUrl` sobre `UploadPartCommand` com o cliente **público**), `listParts(key, uploadId)` (`ListPartsCommand` paginando por `PartNumberMarker` até `IsTruncated = false`, retorna `{ partNumber, etag, size }[]`), `completeMultipartUpload(key, uploadId, parts)` (`CompleteMultipartUploadCommand` com `MultipartUpload.Parts` ordenadas) e `abortMultipartUpload(key, uploadId)` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03`).
4. Completar `StorageService` com operações de objeto: `headObject(key): Promise<{ contentLength: number }>` (`HeadObjectCommand`), `putObject(key, body, contentType)` (`PutObjectCommand`), `signGetUrl(key, { client: 'public' | 'internal', expiresIn, responseContentType?, responseContentDisposition? })` (`GetObjectCommand` + `getSignedUrl`; default `expiresIn` = `presignedGetTtlSeconds`) (per `phase-03-videos/TD-07`, `phase-03-videos/TD-10`, `phase-03-videos/TD-11`) e `ensureBucket()` (`HeadBucketCommand` → `CreateBucketCommand` se ausente, tratando `BucketAlreadyOwnedByYou`/`BucketAlreadyExists` como sucesso), chamado em `onModuleInit` — API e worker sobem o bucket sozinhos, sem imagem `mc` (per `phase-03-videos/TD-13`).
5. Criar `src/storage/storage.module.ts` (`providers`: os dois clientes + `StorageService`; `exports`: `[StorageService]`) e `src/test/minio.ts` — helper de teste que, ao ser importado, sobrescreve `process.env.S3_KEY_PREFIX` com `test/<uuid>/` (isolamento por suíte) e `S3_PUBLIC_ENDPOINT` com o valor de `S3_ENDPOINT` (o host `localhost` não alcança o MinIO de dentro do container), e exporta `ensureTestBucket()` e `deleteTestPrefix()` (remove os objetos do prefixo da suíte) (per `phase-03-videos/TD-12`, `phase-03-videos/TD-13`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `buildVideoKeys` | Unit: layout com prefixo vazio e com prefixo de suíte | `src/storage/storage-keys.spec.ts` |
| `StorageService` | Integration (MinIO real do Compose): multipart com 2 partes de 5MiB enviadas por `fetch` `PUT` nas URLs assinadas → `listParts` → `completeMultipartUpload` → `headObject` com tamanho somado; `abortMultipartUpload`; `putObject` + `signGetUrl` com `Range` → `206`; `responseContentDisposition` refletido no header; `ensureBucket` chamado duas vezes sem erro | `src/storage/storage.service.integration-spec.ts` |
| `StorageModule` | Unit: compilação com `ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] })` resolvendo os dois clientes e o service | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.1 (dependências do AWS SDK, serviço `minio` e `storageConfig`)

**Acceptance criteria:**

- Uma URL de `UploadPart` assinada por `signUploadPartUrl` aceita `PUT` direto do corpo da parte, sem cabeçalhos de checksum, e o objeto montado por `completeMultipartUpload` tem `ContentLength` igual à soma das partes.
- `listParts` devolve todas as partes enviadas mesmo quando o storage pagina a resposta.
- Um GET com `Range: bytes=0-99` na URL de `signGetUrl` retorna `206` com 100 bytes.
- Uma URL de `signGetUrl` com `responseContentDisposition: 'attachment; filename="clip.mp4"'` faz o storage responder `Content-Disposition: attachment; filename="clip.mp4"`.
- Subir a aplicação com o bucket inexistente cria o bucket; subir de novo (ou API e worker ao mesmo tempo) não gera erro.
- Com `S3_KEY_PREFIX=test/abc/`, as chaves geradas começam com `test/abc/videos/`; com o default, começam com `videos/`.

---

### SI-03.3.1 — Infra: entidade Video, migration CreateVideos e VideosModule (auto-split from SI-03.3 by /plan-build)

_Auto-split rationale: original SI would have 6 test files (entity, migrations runner, module, slug util, service unit, service integration); split per "infrastructure vs behavior"._

**Description:** Cria a tabela `videos` (entidade, migration e lado inverso em `Channel`), as constantes do domínio de vídeo e o `VideosModule` registrado no `AppModule`, atualizando os helpers de teste que conhecem todas as tabelas.

**Technical actions:**

1. Criar `src/videos/videos.constants.ts` — `VIDEO_STATUS = { DRAFT: 'draft', PROCESSING: 'processing', READY: 'ready', FAILED: 'failed' } as const` (per `phase-03-videos/TD-08`), `VIDEO_ALLOWED_CONTENT_TYPES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska'] as const` (per `phase-03-videos/TD-02`), `VIDEO_SLUG_LENGTH = 11` (per `phase-03-videos/TD-09`) e `VIDEO_FAILURE_REASON` (mensagens de `failure_reason`: não é vídeo, tamanho divergente, processamento falhou) — único dono deste arquivo na fase.
2. Criar `src/videos/entities/video.entity.ts` — `@Entity('videos')` com todas as colunas, tipos, defaults e nulabilidade de `### Data Model → Video` (enum `status` default `'draft'`, `slug` `varchar(11)` unique, transformers `bigint`/`numeric` → `number`), `@ManyToOne(() => Channel, (channel) => channel.videos)` + `@JoinColumn({ name: 'channel_id' })` e `@Index()` em `channel_id`; adicionar `@OneToMany(() => Video, (video) => video.channel) videos: Video[]` em `src/channels/entities/channel.entity.ts` (relação nos dois lados, `.claude/rules/nestjs-entities.md`).
3. Gerar a migration via `npm run migration:generate -- src/database/migrations/CreateVideos`, revisar o SQL (tipo enum, FK, índices unique/FK) e rodar `npm run migration:run` (`.claude/rules/typeorm-migrations.md`).
4. Atualizar `src/test/create-test-data-source.ts` — `cleanAllTables` passa a executar `DELETE FROM "videos"` antes de `"channels"`; atualizar `src/database/migrations.integration-spec.ts` — importar a nova migration e `Video`, incluir `videos` em `MANAGED_TABLES`, esperar 3 migrations e que `undoLastMigration()` remova `videos`.
5. Criar `src/videos/videos.module.ts` — `imports: [TypeOrmModule.forFeature([Video])]` e registrar `VideosModule` nos `imports` de `src/app.module.ts` (`.claude/rules/nestjs-modules.md`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: `slug` unique, `status` default `'draft'` e enum rejeitando valor fora da lista, FK para `channels`, colunas de processamento nulas no pré-cadastro, `metadata` jsonb gravado/lido, `size_bytes`/`duration_seconds` lidos como `number`, timestamps automáticos | `src/videos/entities/video.entity.integration-spec.ts` |
| Migrations runner | Integration: 3 migrations aplicadas, `videos` presente em `information_schema.tables`, `undoLastMigration` remove `videos`, schema restaurado no `afterAll` | `src/database/migrations.integration-spec.ts` |
| `VideosModule` | Unit: compilação com `TypeOrmModule.forFeature([Video])` | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.1 (`app.module.ts` já com os novos `load` — ordem de merge do arquivo compartilhado)

**Acceptance criteria:**

- `npm run migration:run` cria a tabela `videos` com o tipo enum de status, `slug` unique e FK `channel_id → channels.id`.
- Inserir dois vídeos com o mesmo `slug` falha com violação de unique (`23505`).
- Inserir um vídeo com `status = 'archived'` é rejeitado pelo enum.
- Um vídeo inserido só com os campos de pré-cadastro fica com `status = 'draft'` e `size_bytes`, `duration_seconds`, `width`, `height`, `metadata`, `thumbnail_key`, `failure_reason` nulos.
- `npm run migration:revert` remove a tabela `videos` e o tipo enum sem afetar `users`, `channels`, `refresh_tokens` e `verification_tokens`.

---

### SI-03.3.2 — VideosService: gerador de slug, pré-cadastro e transições de status (auto-split from SI-03.3 by /plan-build)

_Auto-split rationale: original SI would have 6 test files; split per "infrastructure vs behavior" — esta parte concentra o contrato de banco compartilhado por upload (SI-03.5), worker (SI-03.6) e entrega (SI-03.7)._

**Description:** Implementa o gerador de slug base62 e o `VideosService`, dono único das escritas e leituras da tabela `videos` (pré-cadastro com retry de slug, busca do dono por slug e transições do ciclo de 4 estados), junto com as exceções de domínio da fase.

**Technical actions:**

1. Criar `src/videos/slug.util.ts` — `generateVideoSlug(): string` com `VIDEO_SLUG_LENGTH` caracteres do alfabeto base62 a partir de `crypto.randomBytes`, com rejection sampling (descarta bytes ≥ 248) para não enviesar a distribuição; sem dependência externa (per `phase-03-videos/TD-09`).
2. Adicionar a `src/common/exceptions/domain.exception.ts` todas as exceções de `### Error Catalog` desta fase — `VideoNotFoundException` (`VIDEO_NOT_FOUND`, 404), `VideoNotReadyException` (`VIDEO_NOT_READY`, 409), `VideoTooLargeException` (`VIDEO_TOO_LARGE`, 400), `InvalidPartNumberException` (`INVALID_PART_NUMBER`, 400), `UploadNotInProgressException` (`UPLOAD_NOT_IN_PROGRESS`, 409), `UploadIncompleteException` (`UPLOAD_INCOMPLETE`, 409), `UploadSizeMismatchException` (`UPLOAD_SIZE_MISMATCH`, 422), `ChannelNotFoundException` (`CHANNEL_NOT_FOUND`, 404) — único dono deste arquivo na fase (per `phase-02-auth/TD-07`).
3. Criar `src/videos/videos.service.ts` — `VideosService` injetando `Repository<Video>`. `createDraft(input: { channelId, filename, contentType, declaredSizeBytes, partCount, keyFor: (videoId) => string })`: gera `id` (UUID) e `slug`, deriva `title` do nome sem extensão, grava com `status = 'draft'`; em `QueryFailedError` `23505` cujo `detail` contém `slug`, gera novo slug e tenta de novo (até 5 vezes, depois relança) (per `phase-03-videos/TD-09`). `setUploadId(id, uploadId)`.
4. Completar `VideosService` com leitura e transições: `findOwnedBySlug(slug, userId)` (join em `channel`, lança `VideoNotFoundException` quando o slug não existe ou `channel.user_id ≠ userId` — per `phase-03-videos/TD-11`), `findById(id)`, `markProcessing(id, sizeBytes)` (`UPDATE ... WHERE status = 'draft'`, zera `upload_id`), `markReady(id, outputs)` (grava `duration_seconds`, `width`, `height`, `metadata`, `thumbnail_key`; `WHERE status = 'processing'`) e `markFailed(id, reason)` (per `phase-03-videos/TD-08`).
5. Registrar `VideosService` em `providers` e `exports` de `src/videos/videos.module.ts`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generateVideoSlug` | Unit: 11 caracteres, só `[0-9A-Za-z]`, 1.000 gerações sem repetição | `src/videos/slug.util.spec.ts` |
| `VideosService` | Unit (repo mockado): retry após `23505` em `slug`, relança após 5 colisões, relança erro que não é de slug, `findOwnedBySlug` lança para dono diferente, derivação de `title` | `src/videos/videos.service.spec.ts` |
| `VideosService` | Integration (DB real): `createDraft` persiste `draft` com slug único; `findOwnedBySlug` para dono e não dono; `markProcessing` só afeta `draft`; `markReady` só afeta `processing`; `markFailed` grava `failure_reason` | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.3.1 (entidade, constantes e módulo)

**Acceptance criteria:**

- `createDraft` persiste um vídeo `draft` com `slug` de 11 caracteres base62 e `title` igual ao nome do arquivo sem extensão.
- Quando o slug sorteado já existe, `createDraft` grava o vídeo com outro slug em vez de propagar a violação de unique.
- `findOwnedBySlug` com o `userId` de outro usuário lança `VIDEO_NOT_FOUND` — o mesmo erro de um slug inexistente.
- `markProcessing` sobre um vídeo que não está em `draft` não altera a linha; `markReady` sobre um vídeo que não está em `processing` não altera a linha.
- `markFailed` deixa o vídeo em `failed` com `failure_reason` preenchido.

---

### SI-03.4 — Fila de processamento: conexão BullMQ, contrato do job e produtor

**Description:** Materializa o serviço de processamento em segundo plano do lado produtor — conexão BullMQ/Redis compartilhada por API e worker, nome de fila configurável resolvido em tempo de decoração, contrato do job `process-video` e o `VideoProcessingProducer` com `jobId = videoId` — testado contra o Redis do Compose.

**Technical actions:**

1. Criar `src/queue/queue.module.ts` — `QueueModule` com `BullModule.forRootAsync({ inject: [queueConfig.KEY], useFactory: (cfg) => ({ connection: { host: cfg.host, port: cfg.port } }) })` e `exports: [BullModule]`; importado por API (via SI-03.5) e worker (SI-03.6), nunca duplicando a configuração de conexão (per `phase-03-videos/TD-01`, library-refs `@nestjs/bullmq` / `ioredis`).
2. Criar `src/video-processing/video-processing.constants.ts` — `VIDEO_PROCESSING_QUEUE = process.env.VIDEO_PROCESSING_QUEUE ?? 'video-processing'` lido no carregamento do módulo (o nome entra em `@InjectQueue`/`@Processor` em tempo de decoração), `PROCESS_VIDEO_JOB = 'process-video'` e `VIDEO_PROCESSING_JOB_OPTIONS` = `{ attempts: 3, backoff: { type: 'exponential', delay: 10000 }, removeOnComplete: { age: 86400, count: 1000 }, removeOnFail: { age: 604800 } }` (ver `### Events/Messages`) (per `phase-03-videos/TD-01`, `phase-03-videos/TD-08`). Criar `src/video-processing/video-processing.types.ts` com `VideoProcessingJobData { videoId: string }`.
3. Criar `src/video-processing/video-processing.producer.ts` — `VideoProcessingProducer` com `@InjectQueue(VIDEO_PROCESSING_QUEUE) private readonly queue: Queue` e `enqueue(videoId: string): Promise<void>` → `queue.add(PROCESS_VIDEO_JOB, { videoId }, { ...VIDEO_PROCESSING_JOB_OPTIONS, jobId: videoId })` (per `phase-03-videos/TD-08`).
4. Criar `src/video-processing/video-processing-queue.module.ts` — `imports: [QueueModule, BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE })]`, `providers`/`exports`: `[VideoProcessingProducer]`.
5. Criar `src/test/queue.ts` — helper que, ao ser importado **antes** de qualquer módulo de fila, sobrescreve `process.env.VIDEO_PROCESSING_QUEUE` com `test-video-processing-<uuid>` (cada arquivo de teste do Jest tem seu próprio `process.env`), e exporta `obliterateTestQueue(queue)` para limpar a fila da suíte no `afterAll` (per `phase-03-videos/TD-12`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingProducer` | Integration (Redis real, fila da suíte): `enqueue` cria job `process-video` com `data.videoId`, `id = videoId` e as opções de `VIDEO_PROCESSING_JOB_OPTIONS`; segundo `enqueue` com o mesmo `videoId` não cria outro job; o job vai para a fila de teste e não para `video-processing` | `src/video-processing/video-processing.producer.integration-spec.ts` |
| `VideoProcessingQueueModule` | Unit: compilação com `ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] })`, `QueueModule` e `registerQueue` resolvendo o produtor | `src/video-processing/video-processing-queue.module.spec.ts` |

**Dependencies:** SI-03.1 (dependências BullMQ, serviço `redis` e `queueConfig`)

**Acceptance criteria:**

- `enqueue(videoId)` deixa na fila um job `process-video` cujo id é o próprio `videoId` e cujo payload é `{ "videoId": "<uuid>" }`.
- Chamar `enqueue` duas vezes com o mesmo `videoId` enquanto o primeiro job existe resulta em um único job na fila.
- Com `VIDEO_PROCESSING_QUEUE` sobrescrito antes do import, produtor e fila usam o nome sobrescrito; sem a variável, o nome é `video-processing`.
- A aplicação conectada ao Redis do Compose não emite o aviso `IMPORTANT! Eviction policy is ...` do BullMQ.

---

### SI-03.5 — Endpoints do fluxo de upload: iniciar, assinar partes e concluir

**Route:** POST /videos, POST /videos/:slug/upload/parts, POST /videos/:slug/upload/complete
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Authenticated; rotas com `:slug` só para o dono (per `### Authorization Matrix`)

**Description:** Entrega o upload de até 10GB direto do cliente ao storage por S3 Multipart com URLs pré-assinadas por parte, com pré-cadastro automático como rascunho ao iniciar e conclusão explícita idempotente que dispara o processamento.

**Technical actions:**

1. Criar `src/videos/dto/create-video-upload.dto.ts` (`filename`, `content_type` com `@IsIn(VIDEO_ALLOWED_CONTENT_TYPES)`, `size_bytes` inteiro ≥ 1) e `src/videos/dto/sign-upload-parts.dto.ts` (`part_numbers`: `@IsArray`, `@ArrayMinSize(1)`, `@ArrayMaxSize(10000)`, `@ArrayUnique`, `@IsInt({ each: true })`, `@Min(1, { each: true })`) conforme `### API Contracts` → `#### Validation Rules` (per `phase-02-auth/TD-06`, `phase-03-videos/TD-02`). Adicionar `findByUserId(userId): Promise<Channel>` a `src/channels/channels.service.ts`, lançando `ChannelNotFoundException` quando não há canal.
2. Criar `src/videos/video-upload.service.ts` — `VideoUploadService.initiate(userId, dto)`: rejeita `size_bytes` > `maxUploadSizeBytes` com `VideoTooLargeException`; resolve o canal; `part_count = ceil(size_bytes / partSizeBytes)`; `videosService.createDraft(...)` com `original_key` de `buildVideoKeys`; `storageService.createMultipartUpload(original_key, content_type)` e `videosService.setUploadId`; se o storage falhar, remove o rascunho e relança; retorna `{ slug, status: 'draft', part_size, part_count }` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-08`, `phase-03-videos/TD-04`).
3. Implementar `VideoUploadService.signParts(userId, slug, dto)`: `findOwnedBySlug`; fora de `draft` → `UploadNotInProgressException`; número de parte > `part_count` → `InvalidPartNumberException`; assina cada parte com `signUploadPartUrl(..., partUrlTtlSeconds)` e devolve `uploaded_parts` a partir de `listParts` (retomada) (per `phase-03-videos/TD-02`).
4. Implementar `VideoUploadService.complete(userId, slug)`: `ready` → devolve `{ slug, status: 'ready' }` sem enfileirar; `processing` → `producer.enqueue(video.id)` (dedup por `jobId`, reconciliação) e devolve `processing`; `failed` → `UploadNotInProgressException`; `draft` → `listParts` (menos de `part_count` partes → `UploadIncompleteException`), `completeMultipartUpload`, `headObject` (tamanho ≠ `declared_size_bytes` → `markFailed(UPLOAD_SIZE_MISMATCH)` + `UploadSizeMismatchException`), `markProcessing(id, size)` e só então `enqueue` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-08`).
5. Criar `src/videos/video-uploads.controller.ts` — `@ApiTags('videos') @Controller('videos')`, `@SkipThrottle()` na classe (per `phase-03-videos/TD-11`, revisão de 2026-12-23 — o `ThrottlerGuard` global de 10 req/min do `AuthModule` é para endpoints de auth), handlers `@Post()` (201), `@Post(':slug/upload/parts')` (`@HttpCode(200)`) e `@Post(':slug/upload/complete')` (`@HttpCode(202)`) usando `@CurrentUser()` (`user.sub`), sem `@Public()`, com `@ApiBearerAuth('access-token')`, `@ApiOperation` e um `@ApiResponse` por status de `### API Contracts` referenciando `ApiErrorEnvelope` nos erros (per `openapi-docs-nestjs/TD-01`). Registrar controller e `VideoUploadService` em `src/videos/videos.module.ts`, com `imports` de `StorageModule`, `VideoProcessingQueueModule` e `ChannelsModule`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadService` | Unit (deps mockadas): limite de tamanho, cálculo de `part_count`, compensação do rascunho quando o storage falha, ramos de `complete` por status (`ready` sem enqueue, `processing` re-enfileira, `failed` 409, partes faltando, tamanho divergente marca `failed`), número de parte fora do intervalo | `src/videos/video-upload.service.spec.ts` |
| `VideoUploadService` | Integration (DB + MinIO + Redis reais, prefixo e fila da suíte): `initiate` cria rascunho e multipart real; partes enviadas por `fetch` nas URLs de `signParts`; `complete` monta o objeto, grava `size_bytes`, passa a `processing` e deixa o job `process-video` com `id = videoId`; segundo `complete` não duplica o job | `src/videos/video-upload.service.integration-spec.ts` |
| `ChannelsService.findByUserId` | Integration: retorna o canal do usuário; lança `ChannelNotFoundException` para usuário sem canal | `src/channels/channels.service.integration-spec.ts` |

**Dependencies:** SI-03.2 (`StorageService`), SI-03.3.2 (`VideosService` + exceções), SI-03.4 (`VideoProcessingProducer`)

**Acceptance criteria:**

- `POST /videos` com `{ filename: "clip.mp4", content_type: "video/mp4", size_bytes: 134217728 }` retorna `201` com `slug` de 11 caracteres, `status: "draft"`, `part_size: 67108864` e `part_count: 2`, e o vídeo fica gravado como `draft`.
- `POST /videos` com `size_bytes: 10737418241` retorna `400` com `error: "VIDEO_TOO_LARGE"`; com `content_type: "image/png"` retorna `400` com `error: "VALIDATION_ERROR"`; sem token retorna `401`.
- `POST /videos/:slug/upload/parts` com `{ part_numbers: [1, 2] }` retorna `200` com duas URLs que aceitam `PUT` direto no storage, `expires_in: 3600` e `uploaded_parts` listando as partes já enviadas.
- `POST /videos/:slug/upload/parts` com `part_numbers: [3]` em um vídeo de 2 partes retorna `400` `INVALID_PART_NUMBER`; por outro usuário retorna `404` `VIDEO_NOT_FOUND`; em vídeo já `processing` retorna `409` `UPLOAD_NOT_IN_PROGRESS`.
- `POST /videos/:slug/upload/complete` com todas as partes enviadas retorna `202` com `status: "processing"` e um job `process-video` com id igual ao id interno do vídeo fica na fila.
- `POST /videos/:slug/upload/complete` com parte faltando retorna `409` `UPLOAD_INCOMPLETE` e o vídeo continua `draft`; repetido após sucesso retorna `202` sem criar segundo job.
- Quando o tamanho real difere do declarado, `POST /videos/:slug/upload/complete` retorna `422` `UPLOAD_SIZE_MISMATCH` e o vídeo fica `failed` com `failure_reason`.
- Nenhuma resposta dos três endpoints expõe o `id` interno nem o `UploadId`.

---

### SI-03.6 — Video worker: entrypoint standalone, FFmpeg e processor do job

**Description:** Entrega o processamento automático após o upload (duração e metadados via ffprobe) e a geração automática de thumbnail a partir de um frame, num worker NestJS standalone que consome a fila no container `video-worker`, com falha terminal para arquivos que não são vídeo e idempotência por status.

**Technical actions:**

1. Criar `src/video-processing/ffprobe-metadata.parser.ts` — funções puras `parseFfprobeOutput(json)` → `{ duration_seconds, width, height, metadata: { container, bit_rate, video_codec, frame_rate, audio_codec } }` (`container` de `format.format_name`, `audio_codec` nulo sem stream de áudio; lança `NotAVideoError` quando não há stream de vídeo ou o JSON é ilegível) e `thumbnailTimestamp(durationSeconds)` = `min(1, duration / 2)` (per `phase-03-videos/TD-07`).
2. Criar `src/video-processing/ffmpeg.service.ts` — `FfmpegService` com `probe(url)` (`execFile('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', url], { timeout: ffmpegTimeoutMs })`) e `extractThumbnail(url, atSeconds): Promise<Buffer>` (`execFile('ffmpeg', ['-ss', String(atSeconds), '-i', url, '-frames:v', '1', '-vf', 'scale=1280:-2', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'], { encoding: 'buffer', timeout })`), via `child_process`, sem lib npm (per `phase-03-videos/TD-07`).
3. Criar `src/video-processing/video-processing.processor.ts` — `@Processor(VIDEO_PROCESSING_QUEUE)` estendendo `WorkerHost`; `process(job)` segue o "Processing contract" de `### Events/Messages`: ignora vídeo fora de `processing`; URL GET pelo cliente **interno** (`signGetUrl(key, { client: 'internal' })`); `NotAVideoError` vira `UnrecoverableError`; `putObject` da thumbnail (`image/jpeg`) na chave de `buildVideoKeys`; `markReady` com as saídas. `@OnWorkerEvent('failed')`: quando o erro é `UnrecoverableError` ou `job.attemptsMade >= job.opts.attempts`, chama `markFailed(videoId, VIDEO_FAILURE_REASON...)` — registra e não relança (contexto de background) (per `phase-03-videos/TD-07`, `phase-03-videos/TD-08`).
4. Criar `src/worker/worker.module.ts` — `ConfigModule.forRoot` com o mesmo `load` e `envValidationSchema` do `AppModule`, `TypeOrmModule.forRootAsync` a partir de `databaseConfig` (mesma factory, sem duplicar parâmetros — Inherited Conventions), `QueueModule`, `BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE })`, `StorageModule` (cria o bucket no startup do worker — per `phase-03-videos/TD-13`), `VideosModule`; `providers: [VideoProcessingProcessor, FfmpegService]`. Criar `src/worker/main.worker.ts` — `NestFactory.createApplicationContext(WorkerModule)` + `enableShutdownHooks()` (entrypoint dos scripts `start:worker*` do SI-03.1) (per `phase-03-videos/TD-07`).
5. Gerar e commitar as fixtures minúsculas `src/test/fixtures/videos/sample.mp4` (≈2s, 320x240, H.264 + AAC, via `ffmpeg -f lavfi -i testsrc=...` + `sine`) e `src/test/fixtures/videos/not-a-video.mp4` (bytes de texto com extensão `.mp4`), registrando o comando de geração em `src/test/fixtures/videos/README.md` (per `phase-03-videos/TD-12`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `parseFfprobeOutput` / `thumbnailTimestamp` | Unit: normalização do resumo, `audio_codec` nulo sem áudio, `NotAVideoError` sem stream de vídeo, timestamp em vídeo de 0,5s e de 10s | `src/video-processing/ffprobe-metadata.parser.spec.ts` |
| `VideoProcessingProcessor` | Unit (deps mockadas): vídeo `ready` ignorado sem I/O, `NotAVideoError` → `UnrecoverableError`, handler `failed` marca `failed` só em falha terminal (Unrecoverable ou tentativas esgotadas) e não em tentativa intermediária | `src/video-processing/video-processing.processor.spec.ts` |
| `FfmpegService` | Integration (binários reais): `probe` sobre `sample.mp4` servido por URL pré-assinada do MinIO traz duração/dimensões; `extractThumbnail` devolve JPEG com 1280px de largura; timeout configurado aborta o processo | `src/video-processing/ffmpeg.service.integration-spec.ts` |
| `VideoProcessingProcessor` | Integration (DB + MinIO + Redis + FFmpeg reais, processor in-process ligado à fila da suíte): job de `sample.mp4` leva o vídeo a `ready` com `duration_seconds`, `width`, `height`, `metadata` e objeto `thumbnail.jpg` no storage; `not-a-video.mp4` leva a `failed` com `failure_reason` em uma única tentativa; job repetido de vídeo `ready` não altera nada | `src/video-processing/video-processing.processor.integration-spec.ts` |
| `WorkerModule` | Unit: compilação resolvendo `VideoProcessingProcessor` e `FfmpegService` | `src/worker/worker.module.spec.ts` |

**Dependencies:** SI-03.2 (`StorageService`), SI-03.3.2 (`VideosService`), SI-03.4 (`QueueModule` e constantes da fila)

**Acceptance criteria:**

- Com `docker compose up -d`, o serviço `video-worker` fica `running` e `docker compose logs video-worker` mostra o worker conectado à fila `video-processing` sem erros.
- Um job `process-video` de um vídeo MP4 válido em `processing` deixa o vídeo `ready` com `duration_seconds` (3 casas), `width`, `height` e `metadata` com `container`, `bit_rate`, `video_codec`, `frame_rate` e `audio_codec`.
- Após o processamento existe o objeto `{S3_KEY_PREFIX}videos/{videoId}/thumbnail.jpg`, JPEG com 1280px de largura e proporção mantida, extraído em `min(1s, duração/2)`.
- Um job de um arquivo que não é vídeo deixa o vídeo `failed` com `failure_reason` sem consumir as tentativas restantes.
- Um job para um vídeo que já está `ready` termina sem alterar a linha nem regravar a thumbnail.
- Um erro transitório na primeira tentativa (ex.: storage indisponível) não marca o vídeo como `failed`; o vídeo só vai a `failed` quando as tentativas se esgotam.

---

### SI-03.7 — Endpoints de leitura, streaming e download

**Route:** GET /videos/:slug, GET /videos/:slug/stream, GET /videos/:slug/download
**Test Specs:** _pending /plan-test-specs_
**Authorization:** Owner only (não dono e slug inexistente → 404) (per `### Authorization Matrix`)

**Description:** Entrega a reprodução via streaming sem download completo e o download do vídeo pelo usuário por `302` para GET pré-assinado, mais a visão mínima do dono que torna o ciclo assíncrono observável (status, resultados do processamento e thumbnail).

**Technical actions:**

1. Criar `src/videos/dto/video-view.dto.ts` — `VideoViewDto` com exatamente os campos de `### API Contracts` → `#### GET /videos/:slug` (`slug`, `title`, `status`, `failure_reason`, `duration_seconds`, `width`, `height`, `size_bytes`, `metadata`, `created_at`, `thumbnail_url`), sem `id`, usado como schema de resposta no OpenAPI (per `phase-03-videos/TD-11`, `openapi-docs-nestjs/TD-01`).
2. Criar `src/videos/video-delivery.service.ts` — `VideoDeliveryService.getOwnerView(userId, slug)`: `findOwnedBySlug` e mapeamento para `VideoViewDto`; `failure_reason` só quando `failed`; `thumbnail_url` = `signGetUrl(thumbnail_key, { client: 'public' })` só quando `ready`, senão `null` (per `phase-03-videos/TD-11`).
3. Implementar `VideoDeliveryService.getStreamUrl(userId, slug)` (vídeo não `ready` → `VideoNotReadyException`; `signGetUrl(original_key, { client: 'public', responseContentType: content_type })`) e `getDownloadUrl(userId, slug)` (mesma checagem; `responseContentDisposition: attachment; filename="<original_filename>"` com aspas e caracteres de controle removidos do nome) (per `phase-03-videos/TD-10`, `phase-03-videos/TD-11`).
4. Criar `src/videos/videos.controller.ts` — `@ApiTags('videos') @Controller('videos')` com `@SkipThrottle()` na classe (per `phase-03-videos/TD-11`, revisão de 2026-12-23), `@Get(':slug')` (200, `VideoViewDto`), `@Get(':slug/stream')` e `@Get(':slug/download')` respondendo com `@Redirect()` e retorno `{ url, statusCode: 302 }`; `@CurrentUser()`, sem `@Public()`, `@ApiBearerAuth('access-token')`, `@ApiOperation` e `@ApiResponse` para 200/302 (header `Location`)/401/404/409 com `ApiErrorEnvelope` (per `openapi-docs-nestjs/TD-01`).
5. Registrar `VideosController` e `VideoDeliveryService` em `src/videos/videos.module.ts` (importando `StorageModule` se ainda não importado — merge após o SI-03.5, ver `### Parallelization & Suggested Owners`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoDeliveryService` | Unit (deps mockadas): `thumbnail_url` só em `ready`, `failure_reason` só em `failed`, `VIDEO_NOT_READY` para `draft`/`processing`/`failed`, sanitização do `filename` no `Content-Disposition`, view sem `id` | `src/videos/video-delivery.service.spec.ts` |
| `VideoDeliveryService` | Integration (DB + MinIO reais, prefixo da suíte): URL de stream de um vídeo `ready` atende `Range: bytes=0-99` com `206` e `Content-Type` do vídeo; URL de download responde `Content-Disposition: attachment; filename="clip.mp4"`; `thumbnail_url` baixa o JPEG | `src/videos/video-delivery.service.integration-spec.ts` |

**Dependencies:** SI-03.2 (`StorageService.signGetUrl`), SI-03.3.2 (`VideosService.findOwnedBySlug` + exceções)

**Acceptance criteria:**

- `GET /videos/:slug` pelo dono retorna `200` com `slug`, `title`, `status`, `failure_reason`, `duration_seconds`, `width`, `height`, `size_bytes`, `metadata`, `created_at` e `thumbnail_url`, sem `id`.
- Para um vídeo `ready`, `thumbnail_url` é uma URL que baixa o JPEG; para `draft`/`processing`/`failed`, `thumbnail_url` é `null`; `failure_reason` só é não nulo em `failed`.
- `GET /videos/:slug/stream` de um vídeo `ready` do dono retorna `302` com `Location` para uma URL que responde `206` a um GET com `Range`.
- `GET /videos/:slug/download` de um vídeo `ready` do dono retorna `302` com `Location` para uma URL que responde com `Content-Disposition: attachment; filename="<original_filename>"`.
- `GET /videos/:slug/stream` ou `/download` de vídeo em `draft`, `processing` ou `failed` retorna `409` com `error: "VIDEO_NOT_READY"`.
- As três rotas retornam `404` `VIDEO_NOT_FOUND` para slug inexistente e para vídeo de outro usuário, e `401` sem token.

---

### SI-03.8 — E2E do ciclo completo do vídeo e export do contrato OpenAPI

**Description:** Prova os entregáveis da fase ponta a ponta — upload direto ao storage, processamento automático, streaming e download — numa única suíte E2E que encadeia todos os endpoints com o worker rodando in-process, e publica o contrato atualizado em `openapi.json`.

**Technical actions:**

1. Criar `test/video-lifecycle.e2e-spec.ts` — importar primeiro `src/test/queue.ts` e `src/test/minio.ts` (fila, prefixo e `S3_PUBLIC_ENDPOINT` da suíte); subir o `AppModule` reproduzindo os pipes/filtros globais de `main.ts` e limpando o `ThrottlerStorage` no `beforeEach`, como em `test/auth.e2e-spec.ts` (`.claude/rules/nestjs-testing.md`); subir em paralelo um testing module com `VideoProcessingProcessor` + dependências ligado à fila da suíte (processor in-process — o `video-worker` do Compose nunca consome jobs de teste) (per `phase-03-videos/TD-12`).
2. Encadear o fluxo com o dono autenticado (registro → confirmação → login, reusando o padrão de `test/auth.e2e-spec.ts`) usando `src/test/fixtures/videos/sample.mp4`: `POST /videos` → `POST /videos/:slug/upload/parts` → `PUT` da(s) parte(s) direto na URL assinada → `POST /videos/:slug/upload/complete` → polling de `GET /videos/:slug` até `ready` (com timeout) → `GET /videos/:slug/stream` (302) seguido de GET com `Range` na `Location` (206) → `GET /videos/:slug/download` (302) com `Content-Disposition: attachment` na `Location` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03`, `phase-03-videos/TD-10`).
3. Cobrir na mesma suíte as bordas de ciclo que só aparecem com tudo integrado: `409 VIDEO_NOT_READY` em stream/download antes do processamento; `404 VIDEO_NOT_FOUND` para um segundo usuário em todas as rotas `/videos/:slug...`; vídeo `not-a-video.mp4` termina `failed` com `failure_reason` visível em `GET /videos/:slug`; limpeza do prefixo e da fila no `afterAll`.
4. Regenerar `nestjs-project/openapi.json` via `docker compose exec nestjs-api npm run openapi:export` e conferir os seis endpoints `/videos...` com schemas de request/response e erros por status (per `openapi-docs-nestjs/TD-02`, `openapi-docs-nestjs/TD-01`).
5. Estender `src/openapi-export.integration-spec.ts` com asserções para os endpoints de vídeo: os seis paths presentes, requisito de segurança `access-token`, `summary` não vazio e respostas de erro referenciando `ApiErrorEnvelope`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Ciclo de vida do vídeo (upload → processamento → stream → download) | E2E (supertest + MinIO + Redis + FFmpeg reais, processor in-process na fila da suíte) | `test/video-lifecycle.e2e-spec.ts` |
| Export OpenAPI (endpoints de vídeo) | Integration: paths, segurança, summaries e envelope de erro dos endpoints `/videos...` | `src/openapi-export.integration-spec.ts` |

A fixture cabe em uma parte de 64MiB; o multipart com várias partes já é coberto com bytes sintéticos em `src/storage/storage.service.integration-spec.ts` (SI-03.2), porque o S3 exige ≥ 5MiB por parte não final e uma fixture de vídeo desse tamanho foge da "fixture minúscula" do `phase-03-videos/TD-12`.

**Dependencies:** SI-03.5, SI-03.6, SI-03.7 (todos os endpoints e o processor)

**Acceptance criteria:**

- Um dono autenticado consegue, só com a API e o storage, enviar `sample.mp4`, concluir o upload e ver `GET /videos/:slug` chegar a `ready` com `duration_seconds`, `width`, `height`, `metadata` e `thumbnail_url`.
- Após `ready`, a `Location` de `GET /videos/:slug/stream` responde `206` a um GET com `Range: bytes=0-1023` e a `Location` de `GET /videos/:slug/download` responde com `Content-Disposition: attachment`.
- Antes do processamento terminar, stream e download retornam `409 VIDEO_NOT_READY`; um segundo usuário recebe `404 VIDEO_NOT_FOUND` em todas as rotas do vídeo.
- Um arquivo que não é vídeo termina em `failed` e `GET /videos/:slug` mostra `failure_reason`.
- O `nestjs-project/openapi.json` commitado contém os seis endpoints `/videos...` com `security: access-token` e respostas de erro referenciando `ApiErrorEnvelope`.
- Nenhum job da suíte aparece na fila `video-processing` usada pelo `video-worker` do Compose.

---

### SI-03.9 — Documentação: CLAUDE.md da raiz e do nestjs-project

**Description:** Atualiza a documentação operacional e de arquitetura para refletir o código real da fase — novos containers, módulos, comandos, verificações de prontidão e convenções de teste com storage e fila reais (CLAUDE.md, Working Principles → Documentation).

**Technical actions:**

1. Atualizar `CLAUDE.md` (raiz) — seção "Architecture": "Message Queue (TBD)" passa a "Message Queue (BullMQ + Redis)" (per `phase-03-videos/TD-01`); "Object Storage (S3/MinIO)" cita o MinIO local `pgsty/minio` com bucket criado pela aplicação (per `phase-03-videos/TD-13`); "Video Worker" descreve o worker NestJS standalone no container `video-worker` com FFmpeg via `child_process` (per `phase-03-videos/TD-07`).
2. Atualizar `nestjs-project/CLAUDE.md` — "Environment Startup Verification" e "Development Environment": serviços `minio` (portas 9000/9001), `redis` e `video-worker`, com as verificações de prontidão (`docker compose exec redis redis-cli ping` → `PONG`; healthcheck do `minio` definido no SI-03.1) e a regra de que "subir o ambiente" inclui `minio` e `redis` mas não o `video-worker` nem o servidor da API sem pedido explícito.
3. Atualizar `nestjs-project/CLAUDE.md` — "Commands": `npm run start:worker:dev` / `npm run start:worker` e `docker compose logs video-worker`; "Architecture": `StorageModule`, `QueueModule`, `VideoProcessingQueueModule`, `VideosModule` e o entrypoint `src/worker/main.worker.ts` + `WorkerModule`.
4. Atualizar `nestjs-project/CLAUDE.md` — "Test execution": suítes de integração/E2E exigem `minio` e `redis` de pé; isolamento por suíte via `src/test/queue.ts` e `src/test/minio.ts` importados antes dos módulos de fila/storage (fila, `S3_KEY_PREFIX` e `S3_PUBLIC_ENDPOINT` sobrescritos); fixtures em `src/test/fixtures/videos/` (per `phase-03-videos/TD-12`). Na seção existente "Environment File Conventions", listar as chaves de storage/queue/video adicionadas no SI-03.1.

**Tests:** _(empty — documentação; verificada pelos ACs contra o código entregue nos SIs anteriores)_

**Dependencies:** SI-03.5, SI-03.6, SI-03.7 (a documentação descreve o código real)

**Acceptance criteria:**

- O `CLAUDE.md` da raiz não menciona mais a fila como "TBD" e descreve Redis/BullMQ, MinIO e o container `video-worker`.
- Seguindo apenas o `nestjs-project/CLAUDE.md`, é possível subir `db`, `mailpit`, `minio` e `redis`, verificar a prontidão de cada um e iniciar o worker com o comando documentado.
- Todo comando, script npm, serviço do Compose e caminho de arquivo citado nas seções novas existe no repositório.

---

## Technical Specifications

### Data Model

#### Video

Tabela `videos` (entidade `Video`, `src/videos/entities/video.entity.ts`). A PK UUID é interna — FK, `jobId` do BullMQ e chaves de storage — e nunca sai na API; o identificador público é `slug` (per `phase-03-videos/TD-09`).

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | uuid | PK, generated | Interno: `jobId` da fila e segmento `{videoId}` das chaves de storage (per `phase-03-videos/TD-09`, `phase-03-videos/TD-04`) |
| channel_id | uuid | FK → channels.id, not null | Canal dono do vídeo; o dono é `channels.user_id` (per `phase-03-videos/TD-11`) |
| slug | varchar(11) | unique, not null | Base62 de 11 caracteres gerado via `crypto`; colisão resolvida por retry sobre a constraint `UNIQUE` (per `phase-03-videos/TD-09`) |
| title | varchar(255) | not null | Valor inicial derivado de `original_filename` sem extensão; editável na Fase 04 |
| original_filename | varchar(255) | not null | Nome de arquivo declarado no pré-cadastro; usado no `Content-Disposition` do download (per `phase-03-videos/TD-10`) |
| content_type | varchar(100) | not null | Tipo declarado; um de `video/mp4`, `video/webm`, `video/quicktime`, `video/x-matroska` (per `phase-03-videos/TD-02`) |
| declared_size_bytes | bigint | not null | Tamanho declarado no pré-cadastro, ≤ `10 * 1024^3` (per `phase-03-videos/TD-02`) |
| part_count | integer | not null | `ceil(declared_size_bytes / part size)` com parte fixa de 64MiB (per `phase-03-videos/TD-02`) |
| status | enum `videos_status_enum` | not null, default `'draft'`, values: `'draft'`, `'processing'`, `'ready'`, `'failed'` | Ciclo de 4 estados (per `phase-03-videos/TD-08`) |
| upload_id | varchar | nullable | `UploadId` do `CreateMultipartUpload`; nunca exposto na API; zerado após a conclusão (per `phase-03-videos/TD-02`) |
| original_key | varchar | not null | `{S3_KEY_PREFIX}videos/{videoId}/original` (per `phase-03-videos/TD-04`) |
| thumbnail_key | varchar | nullable | `{S3_KEY_PREFIX}videos/{videoId}/thumbnail.jpg`, preenchido pelo worker (per `phase-03-videos/TD-04`, `phase-03-videos/TD-07`) |
| size_bytes | bigint | nullable | Tamanho real via `HeadObject` na conclusão (per `phase-03-videos/TD-07`) |
| duration_seconds | numeric(10,3) | nullable | Duração extraída pelo ffprobe, 3 casas decimais (per `phase-03-videos/TD-07`) |
| width | integer | nullable | Largura do stream de vídeo (per `phase-03-videos/TD-07`) |
| height | integer | nullable | Altura do stream de vídeo (per `phase-03-videos/TD-07`) |
| metadata | jsonb | nullable | Resumo normalizado do ffprobe: `container` (`format_name`), `bit_rate`, `video_codec`, `frame_rate`, `audio_codec` (nullable); a saída bruta não é persistida (per `phase-03-videos/TD-07`) |
| failure_reason | text | nullable | Preenchido apenas quando `status = 'failed'` (per `phase-03-videos/TD-08`, `phase-03-videos/TD-11`) |
| created_at | timestamp | not null, auto-generated | `@CreateDateColumn` |
| updated_at | timestamp | not null, auto-generated | `@UpdateDateColumn` |

**Relations:** `Video` → `Channel` (many-to-one via `channel_id`); `Channel` → `Video` (one-to-many, lado inverso adicionado em `channel.entity.ts`)
**Indexes:** `(slug)` — unique; `(channel_id)` — FK
**Column transformers:** `bigint` (`declared_size_bytes`, `size_bytes`) e `numeric` (`duration_seconds`) chegam do driver `pg` como string — a entidade aplica transformer para `number` (10GiB < `Number.MAX_SAFE_INTEGER`).
**Migration:** `src/database/migrations/<timestamp>-CreateVideos.ts`, gerada via `npm run migration:generate`.

---

### API Contracts

Todas as rotas usam o `slug` público como identificador de path (per `phase-03-videos/TD-09`). Todas exigem `Authorization: Bearer <access_token>` — o `JwtAuthGuard` global (`APP_GUARD`) protege por padrão e nenhuma rota desta fase recebe `@Public()`. Erros seguem o envelope herdado `{ statusCode, error, message }` (per `phase-02-auth/TD-07`). Bytes de vídeo nunca passam pela API: o upload vai direto ao storage por URLs pré-assinadas de parte (per `phase-03-videos/TD-02`) e streaming/download respondem `302` para GET pré-assinado (per `phase-03-videos/TD-10`).

#### POST /videos (SI-03.5)

Inicia o upload: pré-cadastra o vídeo como `draft` e abre o `CreateMultipartUpload` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-08`). O `UploadId` fica no servidor.

**Request headers:**
- Content-Type: application/json
- Authorization: Bearer <access_token>

**Request body:**
- filename: string, required — 1 a 255 caracteres
- content_type: string, required — um de `video/mp4`, `video/webm`, `video/quicktime`, `video/x-matroska`
- size_bytes: integer, required — ≥ 1; ≤ `UPLOAD_MAX_SIZE_BYTES` (default `10737418240` = 10GiB)

**Response 201:**
- slug: string — 11 caracteres base62
- status: string — `"draft"`
- part_size: integer — bytes por parte (default `67108864` = 64MiB)
- part_count: integer — `ceil(size_bytes / part_size)`

**Error responses:**
- 400 VALIDATION_ERROR: corpo inválido (campo ausente, `content_type` fora da lista, `size_bytes` não inteiro/≤ 0)
- 400 VIDEO_TOO_LARGE: `size_bytes` acima de `UPLOAD_MAX_SIZE_BYTES`
- 401: token ausente ou inválido
- 404 CHANNEL_NOT_FOUND: usuário autenticado sem canal

---

#### POST /videos/:slug/upload/parts (SI-03.5)

Assina URLs `PUT` de parte (expiração de 1h, renováveis chamando o endpoint de novo) e informa as partes já recebidas pelo storage (`ListParts`) para retomada (per `phase-03-videos/TD-02`).

**Request headers:**
- Content-Type: application/json
- Authorization: Bearer <access_token>

**Request path parameters:**
- slug: string — slug do vídeo

**Request body:**
- part_numbers: integer[], required — 1 a 10000 itens, únicos, cada um entre 1 e `part_count` do vídeo

**Response 200:**
- parts: array of `{ part_number: integer, url: string }` — URL `PUT` pré-assinada pelo cliente S3 de endpoint público (`S3_PUBLIC_ENDPOINT`)
- expires_in: integer — segundos de validade das URLs (default `3600`)
- uploaded_parts: array of `{ part_number: integer, size: integer }` — partes já presentes no storage

**Error responses:**
- 400 VALIDATION_ERROR: `part_numbers` ausente, vazio, não inteiro ou com duplicatas
- 400 INVALID_PART_NUMBER: algum número de parte maior que `part_count`
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou vídeo de outro dono
- 409 UPLOAD_NOT_IN_PROGRESS: vídeo fora de `draft`

---

#### POST /videos/:slug/upload/complete (SI-03.5)

Conclusão explícita pelo cliente (per `phase-03-videos/TD-03`): `ListParts` → `CompleteMultipartUpload` → `HeadObject` (tamanho real) → `draft → processing` → enfileira o job com `jobId = videoId`. Idempotente: repetir em `processing` re-enfileira (dedup por `jobId`, reconciliação) e em `ready` só devolve o estado (per `phase-03-videos/TD-08`).

**Request headers:**
- Authorization: Bearer <access_token>

**Request path parameters:**
- slug: string — slug do vídeo

**Request body:** none.

**Response 202:**
- slug: string
- status: string — `"processing"` ou `"ready"`

**Error responses:**
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou vídeo de outro dono
- 409 UPLOAD_INCOMPLETE: o storage não tem as `part_count` partes
- 409 UPLOAD_NOT_IN_PROGRESS: vídeo em `failed`
- 422 UPLOAD_SIZE_MISMATCH: tamanho real (`HeadObject`) difere do declarado — o vídeo vai para `failed`

---

#### GET /videos/:slug (SI-03.7)

Visão mínima, só para o dono, sem `id` (per `phase-03-videos/TD-11`). Usada para polling do status.

**Request headers:**
- Authorization: Bearer <access_token>

**Request path parameters:**
- slug: string — slug do vídeo

**Response 200:**
- slug: string
- title: string
- status: string — `"draft"` | `"processing"` | `"ready"` | `"failed"`
- failure_reason: string | null — não nulo só quando `status = "failed"`
- duration_seconds: number | null
- width: integer | null
- height: integer | null
- size_bytes: integer | null
- metadata: `{ container, bit_rate, video_codec, frame_rate, audio_codec }` | null
- created_at: string (ISO-8601)
- thumbnail_url: string | null — GET pré-assinado de curta duração (`S3_PRESIGNED_GET_TTL_SECONDS`), só quando `status = "ready"`

**Error responses:**
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou vídeo de outro dono

---

#### GET /videos/:slug/stream (SI-03.7)

`302` para GET pré-assinado do original com `ResponseContentType` = `content_type`; o storage atende `Range` com `206` nativo (per `phase-03-videos/TD-10`).

**Request headers:**
- Authorization: Bearer <access_token>

**Request path parameters:**
- slug: string — slug do vídeo

**Response 302:**
- Header `Location`: URL GET pré-assinada (cliente de endpoint público), validade `S3_PRESIGNED_GET_TTL_SECONDS`
- Sem corpo

**Error responses:**
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou vídeo de outro dono
- 409 VIDEO_NOT_READY: `status` diferente de `ready`

---

#### GET /videos/:slug/download (SI-03.7)

`302` para GET pré-assinado com `ResponseContentDisposition: attachment; filename="<original_filename>"` (per `phase-03-videos/TD-10`).

**Request headers:**
- Authorization: Bearer <access_token>

**Request path parameters:**
- slug: string — slug do vídeo

**Response 302:**
- Header `Location`: URL GET pré-assinada com `response-content-disposition=attachment`
- Sem corpo

**Error responses:**
- 401: token ausente ou inválido
- 404 VIDEO_NOT_FOUND: slug inexistente ou vídeo de outro dono
- 409 VIDEO_NOT_READY: `status` diferente de `ready`

---

#### Validation Rules — Upload de vídeo

| Field | Rule | Source |
|-------|------|--------|
| filename | string, 1–255 caracteres | DTO (`class-validator`, per `phase-02-auth/TD-06`) |
| content_type | `@IsIn(VIDEO_ALLOWED_CONTENT_TYPES)` — `video/mp4`, `video/webm`, `video/quicktime`, `video/x-matroska` | DTO (per `phase-03-videos/TD-02`) |
| size_bytes | inteiro ≥ 1 no DTO; ≤ `UPLOAD_MAX_SIZE_BYTES` no service (limite vem de env) | DTO + `VideoUploadService` (per `phase-03-videos/TD-02`) |
| part_numbers | array de inteiros 1–10000, `ArrayMinSize(1)`, `ArrayMaxSize(10000)`, `ArrayUnique`; ≤ `part_count` no service | DTO + `VideoUploadService` (per `phase-03-videos/TD-02`) |
| tamanho real | `HeadObject.ContentLength` == `declared_size_bytes` na conclusão | `VideoUploadService` (per `phase-03-videos/TD-02`) |
| é vídeo de fato | ffprobe encontra stream de vídeo; senão falha terminal | worker (per `phase-03-videos/TD-07`, `phase-03-videos/TD-08`) |

---

### Authorization Matrix

Fase 03 libera stream/download só ao dono do canal e só para vídeos `ready`; público/unlisted/anônimo ficam para as Fases 04/05 como mudança aditiva (per `phase-03-videos/TD-11`). Quem não é dono recebe `404` (não `403`) para não revelar a existência do slug.

| Endpoint | Anonymous | Authenticated (não dono) | Owner |
|----------|-----------|--------------------------|-------|
| POST /videos | ✗ (401) | ✓ — cria no próprio canal | — |
| POST /videos/:slug/upload/parts | ✗ (401) | ✗ (404 VIDEO_NOT_FOUND) | ✓ (só em `draft`) |
| POST /videos/:slug/upload/complete | ✗ (401) | ✗ (404 VIDEO_NOT_FOUND) | ✓ |
| GET /videos/:slug | ✗ (401) | ✗ (404 VIDEO_NOT_FOUND) | ✓ |
| GET /videos/:slug/stream | ✗ (401) | ✗ (404 VIDEO_NOT_FOUND) | ✓ (só em `ready`) |
| GET /videos/:slug/download | ✗ (401) | ✗ (404 VIDEO_NOT_FOUND) | ✓ (só em `ready`) |

---

### Error Catalog

**Error response format:** herdado de `phase-02-auth` (per `phase-02-auth/TD-07`) — `{ statusCode: number, error: string, message: string }`, com `error` = código de domínio. Validação de DTO mantém `error: "VALIDATION_ERROR"` e `message` como array. Novas exceções estendem `DomainException` em `src/common/exceptions/domain.exception.ts` e são mapeadas pelo `DomainExceptionFilter` existente.

| Code | HTTP | Message | Trigger |
|------|------|---------|---------|
| VIDEO_NOT_FOUND | 404 | Video not found | Qualquer rota `/videos/:slug...` com slug inexistente ou vídeo de outro dono (per `phase-03-videos/TD-11`) |
| VIDEO_NOT_READY | 409 | Video is not ready | `GET /videos/:slug/stream` ou `/download` com `status` ≠ `ready` (per `phase-03-videos/TD-11`) |
| VIDEO_TOO_LARGE | 400 | Video exceeds the maximum upload size | `POST /videos` com `size_bytes` > `UPLOAD_MAX_SIZE_BYTES` (per `phase-03-videos/TD-02`) |
| INVALID_PART_NUMBER | 400 | Part number out of range | `POST /videos/:slug/upload/parts` com número de parte > `part_count` (per `phase-03-videos/TD-02`) |
| UPLOAD_NOT_IN_PROGRESS | 409 | Upload is not in progress | `POST .../upload/parts` fora de `draft`; `POST .../upload/complete` em `failed` (per `phase-03-videos/TD-08`) |
| UPLOAD_INCOMPLETE | 409 | Not all parts were uploaded | `POST .../upload/complete` quando `ListParts` não traz as `part_count` partes (per `phase-03-videos/TD-03`) |
| UPLOAD_SIZE_MISMATCH | 422 | Uploaded size does not match the declared size | `POST .../upload/complete` com `HeadObject.ContentLength` ≠ `declared_size_bytes`; vídeo vai para `failed` (per `phase-03-videos/TD-02`) |
| CHANNEL_NOT_FOUND | 404 | Channel not found | `POST /videos` por usuário sem canal (defensivo — o cadastro sempre cria o canal) |
| VALIDATION_ERROR | 400 | (array de erros de campo) | Corpo inválido nos endpoints de upload (herdado, per `phase-02-auth/TD-06`) |

---

### Events/Messages

#### Fila `VIDEO_PROCESSING_QUEUE` — job `process-video`

**Transport:** BullMQ sobre Redis (`redis:8-alpine`, `--maxmemory-policy noeviction --appendonly yes`), via `@nestjs/bullmq` (per `phase-03-videos/TD-01`).
**Queue name:** env `VIDEO_PROCESSING_QUEUE` (default `video-processing`), validado no Joi e lido de `process.env` em tempo de carga do módulo (`src/video-processing/video-processing.constants.ts`), porque `@Processor(name)` e `@InjectQueue(name)` recebem o nome em tempo de decoração (per `phase-03-videos/TD-01`, library-refs `@nestjs/bullmq`). Suítes de teste sobrescrevem o nome antes de importar produtor/processor (per `phase-03-videos/TD-12`).
**Job name:** `process-video`

**Payload:**

```json
{ "videoId": "uuid" }
```

**Job options:**
- `jobId`: `videoId` — `add` com `jobId` existente é ignorado, dando o dedup que a reconciliação usa (per `phase-03-videos/TD-08`, `phase-03-videos/TD-01`)
- `attempts` / `backoff`: `attempts: 3`, `backoff: { type: 'exponential', delay: 10000 }` — retentativas em 10s e 20s (per `phase-03-videos/TD-08`, revisão de 2026-12-23)
- `removeOnComplete` / `removeOnFail`: `{ age: 86400, count: 1000 }` / `{ age: 604800 }` — jobs concluídos retidos por 24h (máx. 1000), falhos por 7 dias (per `phase-03-videos/TD-08`, revisão de 2026-12-23)

**Producer:** `VideoProcessingProducer` (`src/video-processing/video-processing.producer.ts`), chamado por `VideoUploadService.complete` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-08`)
**Consumer:** `VideoProcessingProcessor` (`src/video-processing/video-processing.processor.ts`, `@Processor(VIDEO_PROCESSING_QUEUE)` estendendo `WorkerHost`), registrado só no `WorkerModule` do container `video-worker` (`NestFactory.createApplicationContext`); a API registra a fila apenas como produtora (per `phase-03-videos/TD-07`)
**Trigger:** `POST /videos/:slug/upload/complete` após `CompleteMultipartUpload` + `HeadObject` ok + transição `draft → processing`; re-disparado (dedup por `jobId`) quando o `complete` é repetido com o vídeo ainda em `processing` — cobre a janela em que o status foi gravado mas o enqueue falhou (per `phase-03-videos/TD-08`)
**Delivery semantics:** at-least-once (BullMQ) com consumidor idempotente — job de vídeo já `ready` é ignorado; chaves por `videoId` tornam a regravação da thumbnail segura (per `phase-03-videos/TD-08`, `phase-03-videos/TD-04`)

**Processing contract (consumer):**
1. Carrega o vídeo por `videoId`; se `status` ≠ `processing` (ex.: já `ready`), encerra sem efeito.
2. Gera URL GET pré-assinada pelo cliente S3 **interno** (`S3_ENDPOINT`) e roda `ffprobe` sobre ela via `child_process.execFile` com timeout `FFMPEG_TIMEOUT_MS` — leitura por Range, sem copiar o arquivo (per `phase-03-videos/TD-07`).
3. Sem stream de vídeo (ou saída do ffprobe ilegível) → lança `UnrecoverableError` (falha terminal, sem consumir as tentativas restantes) (per `phase-03-videos/TD-08`, library-refs `bullmq`).
4. Extrai frame em `min(1s, duração/2)`, JPEG com largura 1280px mantendo proporção; `PutObject` em `{S3_KEY_PREFIX}videos/{videoId}/thumbnail.jpg` (per `phase-03-videos/TD-07`, `phase-03-videos/TD-04`).
5. Persiste `duration_seconds`, `width`, `height`, `metadata`, `thumbnail_key` e `processing → ready`.

**Retry / terminal semantics:** erro transitório (rede, timeout do FFmpeg, storage) → retry conforme `attempts`/`backoff`; `UnrecoverableError` ou tentativas esgotadas → handler `@OnWorkerEvent('failed')` grava `processing → failed` com `failure_reason` (per `phase-03-videos/TD-08`). O handler roda em contexto de background: registra e não relança (`.claude/rules/nestjs-services.md`, seção "Background tasks").

---

## Dependency Map

```
SI-03.1 (root)
├── SI-03.2 — depends on SI-03.1 (AWS SDK instalado, serviço minio, storageConfig)
├── SI-03.3.1 — depends on SI-03.1 (app.module.ts com os novos load antes de registrar VideosModule)
│   └── SI-03.3.2 — depends on SI-03.3.1 (entidade, constantes e módulo antes do service)
└── SI-03.4 — depends on SI-03.1 (BullMQ instalado, serviço redis, queueConfig)

SI-03.2 + SI-03.3.2 + SI-03.4
├── SI-03.5 — upload: storage multipart + VideosService + produtor da fila
└── SI-03.6 — worker: storage (GET interno, thumbnail) + VideosService + fila

SI-03.2 + SI-03.3.2
└── SI-03.7 — leitura/stream/download: signGetUrl + findOwnedBySlug

SI-03.5 + SI-03.6 + SI-03.7
├── SI-03.8 — E2E do ciclo completo + export OpenAPI
└── SI-03.9 — documentação do código real
```

### Parallelization & Suggested Owners

| SI | Depends on | Wave | Runs in parallel with | Suggested owner |
|----|------------|------|-----------------------|-----------------|
| SI-03.1 | — | 1 | — | `devops` |
| SI-03.2 | SI-03.1 | 2 | SI-03.3.1, SI-03.4 (e SI-03.3.2 quando esta começar) | `backend` |
| SI-03.3.1 | SI-03.1 | 2 | SI-03.2, SI-03.4 | `backend` |
| SI-03.4 | SI-03.1 | 2 | SI-03.2, SI-03.3.1, SI-03.3.2 | `backend` |
| SI-03.3.2 | SI-03.3.1 | 3 (começa assim que SI-03.3.1 fecha, sem esperar SI-03.2/SI-03.4) | SI-03.2, SI-03.4 | `backend` |
| SI-03.5 | SI-03.2, SI-03.3.2, SI-03.4 | 4 | SI-03.6, SI-03.7 | `backend` |
| SI-03.6 | SI-03.2, SI-03.3.2, SI-03.4 | 4 | SI-03.5, SI-03.7 | `backend` |
| SI-03.7 | SI-03.2, SI-03.3.2 | 4 (pode começar antes de SI-03.4 fechar) | SI-03.5, SI-03.6 | `backend` |
| SI-03.8 | SI-03.5, SI-03.6, SI-03.7 | 5 | SI-03.9 | `qa` |
| SI-03.9 | SI-03.5, SI-03.6, SI-03.7 | 5 | SI-03.8 | `redator` |

Linearized order: SI-03.1 → {SI-03.2, SI-03.3.1, SI-03.4} → SI-03.3.2 → {SI-03.5, SI-03.6, SI-03.7} → {SI-03.8, SI-03.9}.

**Shared files — single owner and merge order:**

| File | Owner SI | Other SIs that touch it | Merge order |
|------|----------|-------------------------|-------------|
| `nestjs-project/package.json`, `package-lock.json` | SI-03.1 (todas as libs e scripts `start:worker*`) | — | — |
| `nestjs-project/compose.yaml`, `Dockerfile.dev`, `.env.example` | SI-03.1 | — | — |
| `src/config/env.validation.ts`, `src/config/env.validation.integration-spec.ts`, `src/config/{storage,queue,video}.config.ts` | SI-03.1 | — | — |
| `src/app.module.ts` | SI-03.1 (`load` dos configs) | SI-03.3.1 (import `VideosModule`) | SI-03.1 → SI-03.3.1 (já garantido pela dependência) |
| `src/test/create-test-data-source.ts` | SI-03.3.1 | — | — |
| `src/database/migrations.integration-spec.ts` | SI-03.3.1 | — | — |
| `src/channels/entities/channel.entity.ts` | SI-03.3.1 | — | — |
| `src/videos/videos.constants.ts` | SI-03.3.1 | — (03.5/03.6 só importam) | — |
| `src/common/exceptions/domain.exception.ts` | SI-03.3.2 (todas as exceções da fase) | — | — |
| `src/videos/videos.module.ts` | SI-03.3.1 (cria) | SI-03.3.2 (provider), SI-03.5 (controller/service/imports), SI-03.7 (controller/service) | SI-03.3.1 → SI-03.3.2 → SI-03.5 → SI-03.7 (SI-03.7 rebaseia sobre SI-03.5; edição aditiva) |
| `src/channels/channels.service.ts` + `channels.service.integration-spec.ts` | SI-03.5 | — | — |
| `src/test/minio.ts` / `src/test/queue.ts` | SI-03.2 / SI-03.4 | — (consumidos por 03.5–03.8) | — |
| `nestjs-project/openapi.json`, `src/openapi-export.integration-spec.ts` | SI-03.8 | — | — |
| `CLAUDE.md`, `nestjs-project/CLAUDE.md` | SI-03.9 | — | — |

---

## Deliverables

- [ ] SI-03.1 — Infra: dependências, Compose (MinIO, Redis, video-worker), FFmpeg e namespaces de configuração _(capabilities: serviço de armazenamento; serviço de processamento em segundo plano)_
- [ ] SI-03.2 — StorageModule: clientes S3, bootstrap do bucket e operações de multipart/objetos _(capability: serviço de armazenamento de arquivos — vídeos e thumbnails)_
- [ ] SI-03.3.1 — Infra: entidade Video, migration CreateVideos e VideosModule _(capability: pré-cadastro como rascunho — persistência)_
- [ ] SI-03.3.2 — VideosService: gerador de slug, pré-cadastro e transições de status _(entregável: URLs únicas geradas)_
- [ ] SI-03.4 — Fila de processamento: conexão BullMQ, contrato do job e produtor _(capability: serviço de processamento em segundo plano — filas)_
- [ ] SI-03.5 — Endpoints do fluxo de upload: iniciar, assinar partes e concluir _(entregável: upload de até 10GB funcional)_
- [ ] SI-03.6 — Video worker: entrypoint standalone, FFmpeg e processor do job _(entregável: processamento automático do vídeo; thumbnail automática)_
- [ ] SI-03.7 — Endpoints de leitura, streaming e download _(entregável: streaming funcionando; download do vídeo)_
- [ ] SI-03.8 — E2E do ciclo completo do vídeo e export do contrato OpenAPI _(verificação ponta a ponta dos quatro entregáveis)_
- [ ] SI-03.9 — Documentação: CLAUDE.md da raiz e do nestjs-project

**Full test suites:**

- [ ] Backend tests pass (`cd nestjs-project && docker compose exec nestjs-api npm test -- --runInBand`) — exige `db`, `mailpit`, `minio` e `redis` de pé
- [ ] E2E tests pass (`cd nestjs-project && docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`cd nestjs-project && docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`cd nestjs-project && docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully (`cd nestjs-project && docker compose exec nestjs-api npm run build`) — inclui `dist/worker/main.worker.js` para `npm run start:worker`
