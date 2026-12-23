# phase-03-videos — Progress

**Status:** completed
**SIs:** 10/10 completed

### SI-03.1 — Infra: dependências, Compose (MinIO, Redis, video-worker), FFmpeg e namespaces de configuração
- **Status:** completed
- **Tests:** 13/13 passing em `src/config` (env.validation.integration-spec.ts, swagger.config.spec.ts); suíte completa 150/150, `tsc --noEmit` e eslint limpos
- **Observations:**
  - Feito: `compose.yaml` (`minio` `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` com healthcheck `curl -f /minio/health/live`; `redis:8-alpine` com `noeviction` + AOF; `video-worker` com `npm run start:worker:dev`; `nestjs-api` depende de `minio` e `redis` healthy; volumes `minio-data` e `redis-data`), `Dockerfile.dev` (ffmpeg), scripts `start:worker` e `start:worker:dev`, dependências npm.
  - ffmpeg/ffprobe da imagem construída: `5.1.9-0+deb12u1`.
  - A imagem pgsty/minio é RHEL 9, roda como root e traz `curl`, `mc` e `minio` (sem `wget` nem `nc`); o healthcheck usa `curl`. O `mc` não é usado (TD-13).
  - Verificado: `docker compose config -q` ok; `minio` e `redis` `healthy`; `CONFIG GET maxmemory-policy` = `noeviction`; `appendonly` = `yes`; `ffmpeg -version` e `ffprobe -version` com código 0 no container.
  - **Desvio do plano:** `ioredis@^5.11.1` em vez de `^6.2.0`. `typeorm@0.3.28` declara peerOptional `ioredis@^5.0.4` e o `npm install` falha com ERESOLVE com o 6.x. O bullmq 6 aceita `ioredis >=5`. Instalar com `--legacy-peer-deps` foi descartado.
  - Credenciais do `minio` no Compose: `${S3_ACCESS_KEY_ID:-streamtube}` e `${S3_SECRET_ACCESS_KEY:-streamtube-secret}` (só dev).
  - Config: `storage.config.ts`, `queue.config.ts`, `video.config.ts`, `load` em `app.module.ts`, `env.validation.ts` e `.env.example` concluídos. As chaves também foram acrescentadas ao `.env` local (não versionado).
  - Commits: `ae9aec3` (infra e deps; inclui as 3 linhas do backend em package.json) e `b6af0ac` (config).
  - O serviço `video-worker` só fica de pé após o SI-03.6 criar `src/worker/main.worker.ts`.

### SI-03.3.1 — Infra: entidade Video, migration CreateVideos e VideosModule
- **Status:** completed
- **Tests:** `src/videos/entities/video.entity.integration-spec.ts` (7/7), `src/database/migrations.integration-spec.ts` (2/2, atualizado para 3 migrations e remoção de `videos` no revert), `src/videos/videos.module.spec.ts` (1/1); suíte completa `npm test` 158/158, `npm run test:e2e` 52/52
- **Observations:**
  - Criado `src/videos/videos.constants.ts` (`VIDEO_STATUS`, `VIDEO_ALLOWED_CONTENT_TYPES`, `VIDEO_SLUG_LENGTH`, `VIDEO_FAILURE_REASON`).
  - Criado `src/videos/entities/video.entity.ts` com todas as colunas do Data Model, `ManyToOne` para `Channel` + `@Index()` em `channel_id`; transformers `bigint`→`number` (`declared_size_bytes`, `size_bytes`) e `numeric`→`number` (`duration_seconds`).
  - Adicionado `@OneToMany(() => Video, (video) => video.channel) videos: Video[]` em `Channel` (lado inverso).
  - Gerada e aplicada a migration `src/database/migrations/1798058376553-CreateVideos.ts` via `migration:generate`/`migration:run` (enum `videos_status_enum`, FK `channel_id → channels.id`, unique em `slug`, índice em `channel_id`).
  - Criado `src/videos/videos.module.ts` (`TypeOrmModule.forFeature([Video])`) e registrado em `app.module.ts`.
  - Atualizado `src/test/create-test-data-source.ts` (`cleanAllTables` agora apaga `videos` antes de `channels`) e `src/database/migrations.integration-spec.ts` (3 migrations esperadas, `videos` em `MANAGED_TABLES`/`MANAGED_ENUM_TYPES`, `undoLastMigration` verificado removendo só `videos`).
  - **Efeito colateral necessário:** como `Channel` passou a declarar a relação inversa com `Video`, todo teste que monta uma `DataSource`/`TypeOrmModule` real incluindo `Channel` (10 arquivos em `auth/`, `users/`, `channels/`) precisou adicionar `Video` ao respectivo `ALL_ENTITIES` — sem isso o TypeORM falha ao montar os metadados (`Entity metadata for Channel#videos was not found`). Nenhuma lógica de teste mudou, só os arrays de entidades.
  - Verificado no container: `npx tsc --noEmit` limpo, `npm run lint` limpo, `npm test` 158/158, `npm run test:e2e` 52/52, `npm run build` ok.
  - Commit: `c97f312`.

### SI-03.2 — StorageModule: clientes S3, bootstrap do bucket e operações de multipart/objetos
- **Status:** completed
- **Tests:** `src/storage/storage-keys.spec.ts` (2/2), `src/storage/storage.service.integration-spec.ts` (6/6, MinIO real do Compose), `src/storage/storage.module.spec.ts` (1/1); suíte completa `npm test` 167/167, `npm run test:e2e` 52/52
- **Observations:**
  - Criado `src/storage/storage.constants.ts` (tokens `S3_INTERNAL_CLIENT`/`S3_PUBLIC_CLIENT`) e `src/storage/s3-client.providers.ts` (factories injetando `storageConfig.KEY`; cliente interno com `endpoint`, cliente público com `publicEndpoint` + `requestChecksumCalculation`/`responseChecksumValidation: 'WHEN_REQUIRED'` para URLs de `UploadPart` aceitarem `PUT` simples sem parâmetros de checksum).
  - Criado `src/storage/storage-keys.ts` (`buildVideoKeys`, função pura).
  - Criado `src/storage/storage.service.ts` — multipart (`createMultipartUpload`, `signUploadPartUrl` com o cliente público, `listParts` paginando por `PartNumberMarker`, `completeMultipartUpload`, `abortMultipartUpload`) e objeto (`headObject`, `putObject`, `signGetUrl` com `client: 'public' | 'internal'`, `ensureBucket` via `HeadBucketCommand`/`CreateBucketCommand` tratando `BucketAlreadyOwnedByYou`/`BucketAlreadyExists` como sucesso, chamado em `onModuleInit`).
  - Criado `src/storage/storage.module.ts` (exporta só `StorageService`) e `src/test/minio.ts` (sobrescreve `S3_KEY_PREFIX` por suíte e `S3_PUBLIC_ENDPOINT` = `S3_ENDPOINT` para o host `localhost` do default não quebrar o teste dentro do container; `ensureTestBucket()`/`deleteTestPrefix()` via SDK direto, sem depender do Nest).
  - Testes de integração validados contra o MinIO real do Compose: multipart de 2 partes de 5MiB via `fetch` `PUT` nas URLs assinadas → `listParts` → `completeMultipartUpload` → `headObject` com tamanho somado; paginação de `listParts` com 3 partes; `abortMultipartUpload`; `Range: bytes=0-99` → `206`; `responseContentDisposition` refletido no header; `ensureBucket` chamado duas vezes sem erro.
  - Verificado no container: `npx tsc --noEmit` limpo, `npm run lint` limpo, `npm test` 167/167, `npm run test:e2e` 52/52, `npm run build` ok.
  - Commit: `b4458dd`.

### SI-03.4 — Fila de processamento: conexão BullMQ, contrato do job e produtor
- **Status:** completed
- **Tests:** `src/video-processing/video-processing.producer.integration-spec.ts` (3/3, Redis real do Compose, fila da suíte), `src/video-processing/video-processing-queue.module.spec.ts` (1/1); suíte completa `npm test` 171/171, `npm run test:e2e` 52/52
- **Observations:**
  - Criado `src/queue/queue.module.ts` (`BullModule.forRootAsync` com `queueConfig.KEY` → `connection: {host, port}`, `exports: [BullModule]`).
  - Criado `src/video-processing/video-processing.constants.ts` (`VIDEO_PROCESSING_QUEUE` lido de `process.env` em tempo de carga do módulo, `PROCESS_VIDEO_JOB`, `VIDEO_PROCESSING_JOB_OPTIONS`) e `video-processing.types.ts` (`VideoProcessingJobData`).
  - Criado `src/video-processing/video-processing.producer.ts` (`VideoProcessingProducer.enqueue` com `jobId = videoId`) e `video-processing-queue.module.ts` (`QueueModule` + `BullModule.registerQueue`).
  - Criado `src/test/queue.ts` (sobrescreve `VIDEO_PROCESSING_QUEUE` com `test-video-processing-<uuid>` antes de qualquer import de módulo de fila; `obliterateTestQueue`).
  - **Achado e corrigido (impacto no `package.json` do Jest, não nas deps):** `@nestjs/bullmq` 12.1.0 é publicado só como ESM (`"type": "module"`, sem build CJS). O Node 25 do container já suporta `require(esm)` nativamente (confirmado rodando o app real), mas o runtime de módulos do Jest 30 não — ele ignora `node_modules` por padrão e falha com `SyntaxError: Unexpected token 'export'` ao importar `@nestjs/bullmq`/`@nestjs/bull-shared`. Corrigido com `transformIgnorePatterns` no bloco `jest` de `package.json`, liberando só esses dois pacotes para passar pelo `ts-jest`; nenhuma dependência ou script foi tocado.
  - Testes de integração validados contra o Redis real do Compose, usando a fila isolada de `src/test/queue.ts`: `enqueue` cria job `process-video` com `jobId = videoId`, `data = {videoId}` e as opções configuradas; dois `enqueue` para o mesmo `videoId` resultam em um único job novo na contagem da fila; o nome da fila em uso é o sobrescrito pela suíte, nunca `video-processing`.
  - Verificado no container: `npx tsc --noEmit` limpo, `npm run lint` limpo, `npm test` 171/171, `npm run test:e2e` 52/52, `npm run build` ok.
  - Commit: `ffa8d36`.

### SI-03.3.2 — VideosService: gerador de slug, pré-cadastro e transições de status
- **Status:** completed
- **Tests:** `src/videos/slug.util.spec.ts` (3/3), `src/videos/videos.service.spec.ts` (7/7, repo mockado), `src/videos/videos.service.integration-spec.ts` (6/6, DB real); suíte completa `npm test` 187/187, `npm run test:e2e` 52/52
- **Observations:**
  - Criado `src/videos/slug.util.ts` — `generateVideoSlug()` base62 de 11 caracteres via `crypto.randomBytes` com rejection sampling (descarta bytes ≥ 248 para manter a distribuição uniforme entre os 62 símbolos).
  - Adicionadas a `src/common/exceptions/domain.exception.ts` as 8 exceções do catálogo de erro da fase (`VideoNotFoundException`, `VideoNotReadyException`, `VideoTooLargeException`, `InvalidPartNumberException`, `UploadNotInProgressException`, `UploadIncompleteException`, `UploadSizeMismatchException`, `ChannelNotFoundException`), todas mapeadas pelo `DomainExceptionFilter` já existente (genérico, não precisou mudar).
  - Criado `src/videos/videos.service.ts` — `createDraft` (gera UUID + slug, deriva `title` do nome do arquivo sem extensão, retry em `QueryFailedError` 23505 na coluna `slug` até 5 vezes seguindo o mesmo padrão de `ChannelsService`), `setUploadId`, `findOwnedBySlug` (join em `channel`, lança `VideoNotFoundException` para slug inexistente ou dono diferente — mesmo erro nos dois casos, sem vazar existência), `findById`, `markProcessing`/`markReady` (`UPDATE ... WHERE status = <esperado>`, não afetam a linha fora do estado esperado) e `markFailed`.
  - Exportado `VideoMetadata` de `video.entity.ts` para tipar `markReady`'s `outputs.metadata` sem cast.
  - Registrado `VideosService` em `providers`/`exports` de `videos.module.ts`.
  - Verificado no container: `npx tsc --noEmit` limpo, `npm run lint` limpo, `npm test` 187/187, `npm run test:e2e` 52/52, `npm run build` ok.
  - Commit: `d28210b`.

### SI-03.5 — Endpoints do fluxo de upload (iniciar, assinar partes, concluir)
- **Status:** completed
- **Tests:** `test/video-uploads.e2e-spec.ts` (8/8, app real + MinIO real + Redis real); suíte completa `npm test` 187/187, `npm run test:e2e` 60/60
- **Observations:**
  - Adicionado `ChannelsService.findByUserId(userId)`, lançando `ChannelNotFoundException` (404) quando o usuário autenticado não tem canal.
  - Adicionado `VideosService.removeDraft(id)` (delete restrito a `status = draft`), usado como ação compensatória quando a criação do multipart upload no S3 falha após o rascunho já ter sido persistido.
  - Reaproveitadas as 8 exceções de domínio já adicionadas na SI-03.3.2 (`VideoTooLargeException`, `InvalidPartNumberException`, `UploadNotInProgressException`, `UploadIncompleteException`, `UploadSizeMismatchException`, `ChannelNotFoundException`).
  - Criados `src/videos/dto/create-video-upload.dto.ts` (`filename`, `content_type` restrito a `VIDEO_ALLOWED_CONTENT_TYPES`, `size_bytes` inteiro positivo) e `src/videos/dto/sign-upload-parts.dto.ts` (`part_numbers`: array de inteiros positivos únicos, 1 a 10000 itens).
  - Criado `src/videos/video-upload.service.ts`:
    - `initiate`: rejeita `size_bytes` acima de `UPLOAD_MAX_SIZE_BYTES` antes de resolver o canal; calcula `part_count = ceil(size_bytes / UPLOAD_PART_SIZE_BYTES)`; cria o rascunho via `VideosService.createDraft`; abre o multipart upload no S3 e grava o `upload_id`; em caso de falha no S3, remove o rascunho e relança o erro original.
    - `signParts`: exige status `draft` (senão `UploadNotInProgressException`), valida que nenhum número de parte excede `part_count` (senão `InvalidPartNumberException`), assina uma URL PUT por parte pedida e retorna também as partes já recebidas pelo storage (`listParts`), para permitir retomar um upload interrompido.
    - `complete`: idempotente — se já `ready`, retorna sem reenfileirar; se `processing`, reenfileira (dedupe por `jobId=videoId` já garantido pelo produtor) e retorna; se `failed`, `UploadNotInProgressException`; em `draft`, exige que todas as partes declaradas estejam presentes (senão `UploadIncompleteException`), completa o multipart upload, confere o tamanho real via `headObject` contra `declared_size_bytes` (divergência → `markFailed` com `UPLOAD_SIZE_MISMATCH` e `UploadSizeMismatchException`), e só então marca `processing` e enfileira o job de processamento.
  - Criado `src/videos/video-uploads.controller.ts` — `VideoUploadsController` (`@Controller('videos')`, `@SkipThrottle()` por ser throttled globalmente a 10 req/min via `AuthModule`, o que não serve ao fluxo de upload): `POST /videos` (201), `POST /videos/:slug/upload/parts` (200), `POST /videos/:slug/upload/complete` (202) — todos protegidos (guard JWT global), documentados com `@nestjs/swagger` e o envelope de erro compartilhado.
  - Atualizado `videos.module.ts` (ordem de merge 03.3.1 → 03.3.2 → **03.5** → 03.7): registra `VideoUploadsController`/`VideoUploadService` e importa `StorageModule`, `VideoProcessingQueueModule` e `ChannelsModule`.
  - Fix de infraestrutura de teste: aplicado em `test/jest-e2e.json` o mesmo ajuste de `transformIgnorePatterns` já aprovado para o jest unitário (SI-03.4), necessário porque o `AppModule` agora importa a cadeia `VideosModule → VideoProcessingQueueModule → @nestjs/bullmq` (ESM-only) também no runtime e2e.
  - `test/video-uploads.e2e-spec.ts` cobre: criação de rascunho com plano de partes; 401 sem token; 400 `VALIDATION_ERROR` (content-type não suportado); 400 `VIDEO_TOO_LARGE`; fluxo feliz completo (assinar parte → PUT real no MinIO → concluir → `processing`, idempotente em uma segunda chamada); 409 `UPLOAD_INCOMPLETE`; 400 `INVALID_PART_NUMBER`; 404 `VIDEO_NOT_FOUND` para um usuário que não é dono do vídeo.
  - Verificado no container: `npx tsc --noEmit` limpo, `npm run lint` limpo, `npm test` 187/187, `npm run test:e2e` 60/60, `npm run build` ok.
  - Commit: `0c932a9`.

### SI-03.6 — Video worker: entrypoint standalone, FFmpeg e processor do job
- **Status:** completed
- **Tests:** `src/video-processing/ffprobe-metadata.parser.spec.ts` (6/6), `src/video-processing/ffmpeg.service.integration-spec.ts` (3/3, MinIO real), `src/video-processing/video-processing.processor.spec.ts` (8/8, deps mockadas), `src/video-processing/video-processing.processor.integration-spec.ts` (3/3, DB + MinIO + Redis + FFmpeg reais, fila isolada), `src/worker/worker.module.spec.ts` (1/1); suíte completa `npm test` 208/208, `npm run test:e2e` 60/60
- **Observations:**
  - FFmpeg/ffprobe já estavam disponíveis na imagem (`Dockerfile.dev` e `compose.yaml`/serviço `video-worker` preparados previamente pelo DevOps); este SI só criou o código que faltava para o processo subir.
  - Criado `src/video-processing/ffprobe-metadata.parser.ts` — `parseFfprobeOutput(json)` função pura (sem I/O) que normaliza a saída do `ffprobe -show_format -show_streams`: `audio_codec` nulo sem stream de áudio, `NotAVideoError` quando o JSON é ilegível ou não há stream de vídeo; `thumbnailTimestamp(duration) = min(1, duration/2)`.
  - Criado `src/video-processing/ffmpeg.service.ts` — `FfmpegService.probe(url)` via `execFile('ffprobe', ...)` e `extractThumbnail(url, atSeconds)` via `execFile('ffmpeg', ['-vf', 'scale=1280:-2', ...], { encoding: 'buffer' })`, sem lib npm, usando `child_process` puro. Confirmado empiricamente (fora do Jest) que o `ffprobe` encerra com código de saída 1 (não zero) para um arquivo que não é vídeo (`moov atom not found`); `probe` captura essa falha de processo e a transforma em `NotAVideoError`, exceto quando o processo foi encerrado pelo próprio timeout configurado (`error.killed`), caso em que o erro original (transitório) é relançado sem reclassificar — decisão registrada aqui por não estar explícita no plano.
  - Criado `src/video-processing/video-processing.processor.ts` — `VideoProcessingProcessor` (`@Processor(VIDEO_PROCESSING_QUEUE)` estendendo `WorkerHost`): ignora (sem I/O) vídeo que não existe mais ou que não está em `processing`; resolve a URL GET pelo cliente **interno**; `NotAVideoError` do probe vira `UnrecoverableError`; extrai a miniatura, grava via `putObject` na chave de `buildVideoKeys`, e chama `markReady`. `@OnWorkerEvent('failed')`: só chama `markFailed` quando o erro é `UnrecoverableError` (motivo `NOT_A_VIDEO`) ou as tentativas se esgotaram (`job.attemptsMade >= job.opts.attempts`, motivo `PROCESSING_FAILED`); nunca em tentativa intermediária; erros do próprio `markFailed` são logados e não relançados (contexto de background, per `.claude/rules/nestjs-services.md`).
  - Criado `src/worker/worker.module.ts` — mesmo `ConfigModule.forRoot`/`envValidationSchema`/`TypeOrmModule.forRootAsync` do `AppModule` (sem duplicar a factory), `QueueModule` + `BullModule.registerQueue` + `StorageModule` + `VideosModule` (per o plano). **Achado durante a implementação:** `autoLoadEntities: true` só carrega uma entidade se algum módulo importado registra seu `TypeOrmModule.forFeature`; como `Video` referencia `Channel` (`@ManyToOne`) e `Channel` referencia `User` (`@OneToOne`), e nenhum módulo do worker registrava `User`, o worker falhava no boot com `Entity metadata for Channel#user was not found` — corrigido importando também `UsersModule` (que importa `ChannelsModule`, que registra `Channel`), fechando a cadeia Video → Channel → User. Criado `src/worker/main.worker.ts` (`NestFactory.createApplicationContext` + `enableShutdownHooks`).
  - Geradas as fixtures `src/test/fixtures/videos/sample.mp4` (2s, 320x240, H.264+AAC, via `ffmpeg -f lavfi`) e `not-a-video.mp4` (texto puro com extensão `.mp4`), com `README.md` documentando os comandos.
  - Teste de integração do processor usa a fila isolada de `src/test/queue.ts`, o prefixo isolado de `src/test/minio.ts`, um `DataSource` próprio com `User`/`Channel`/`Video` e `QueueEvents` + `job.waitUntilFinished` para aguardar o processamento real (sem polling manual do lado do enqueue); a asserção de `thumbnail_key` usa o prefixo configurado pela suíte (`process.env.S3_KEY_PREFIX`), não uma string vazia, pois o processor sempre monta a chave com o prefixo real do `storageConfig`. Como o `@OnWorkerEvent('failed')` roda como um listener assíncrono separado do `QueueEvents` que resolve `waitUntilFinished`, o teste do caminho `not-a-video.mp4` faz um polling curto (até 5s) no banco em vez de assumir consistência imediata entre as duas notificações.
  - Confirmado manualmente com `docker compose up -d video-worker`: o container sobe (`Up`), compila e loga `WorkerModule dependencies initialized` sem erros, liberando o serviço que ficava preso em `restart: on-failure` por falta do entrypoint.
  - Verificado no container: `npx tsc --noEmit` limpo, `npm run lint` limpo, `npm test` 208/208, `npm run test:e2e` 60/60, `npm run build` ok.
  - Commit: `4f95dbe`.

### SI-03.7 — Endpoints de leitura, streaming e download
- **Status:** completed
- **Tests:** `src/videos/video-delivery.service.spec.ts` (9/9, deps mockadas), `src/videos/video-delivery.service.integration-spec.ts` (3/3, DB + MinIO reais); suíte completa `npm test` 224/224, `npm run test:e2e` 60/60
- **Observations:**
  - Criado `src/videos/dto/video-view.dto.ts` — `VideoViewDto` com exatamente os campos do contrato (`slug`, `title`, `status`, `failure_reason`, `duration_seconds`, `width`, `height`, `size_bytes`, `metadata`, `created_at`, `thumbnail_url`), sem `id`; DTO de resposta, então todo campo leva `@ApiProperty` explícito (não há decorators de `class-validator` para o plugin do Swagger introspectar).
  - Criado `src/videos/video-delivery.service.ts` — `getOwnerView` mapeia `findOwnedBySlug` para o DTO (`thumbnail_url` só quando `status === ready` e há `thumbnail_key`; `failure_reason` só quando `status === failed`); `getStreamUrl`/`getDownloadUrl` reusam uma checagem privada `assertReady` (`VideoNotReadyException` fora de `ready`), assinando a URL pública do `original_key` com `responseContentType`/`responseContentDisposition` respectivamente; o nome do arquivo no `Content-Disposition` passa por `sanitizeFilename` (remove aspas e caracteres de controle, mas preserva espaços e demais caracteres).
  - Criado `src/videos/videos.controller.ts` — `VideosController` (`@Controller('videos')`, `@SkipThrottle()`, coexistindo com `VideoUploadsController` no mesmo prefixo sem colisão de rotas): `GET /videos/:slug` (200, `VideoViewDto`), `GET /videos/:slug/stream` e `GET /videos/:slug/download` com `@Redirect()` retornando `{ url, statusCode: 302 }`.
  - Registrados `VideosController`/`VideoDeliveryService` em `videos.module.ts` (merge aditivo sobre a SI-03.5, sem novos imports de módulo — `StorageModule` já estava presente).
  - Teste de integração sobe `VideosService`+`VideoDeliveryService`+`StorageModule` reais contra Postgres e MinIO (prefixo isolado da suíte): URL de stream atende `Range: bytes=0-99` com `206` e o `Content-Type` do vídeo; URL de download responde `Content-Disposition: attachment; filename="clip.mp4"`; `thumbnail_url` baixa o JPEG gravado.
  - Verificado no container: `npx tsc --noEmit` limpo, `npm run lint` limpo, `npm test` 224/224, `npm run test:e2e` 60/60, `npm run build` ok.
  - Commit: `33c2800`.

### SI-03.8 — E2E do ciclo completo do vídeo e export do contrato OpenAPI
- **Status:** completed
- **Tests:** `test/video-lifecycle.e2e-spec.ts` (14/14, API + MinIO + Redis + FFmpeg + Postgres reais, processor in-process na fila da suíte); `src/openapi-export.integration-spec.ts` (28/28, +19 asserções de `/videos`); suíte completa `npm test` 243/243, `npm run test:e2e` 74/74, `npx tsc --noEmit` e `npm run lint` limpos, `npm run build` ok
- **Observations:**
  - `test/video-lifecycle.e2e-spec.ts`: importa `src/test/queue` e `src/test/minio` primeiro; sobe o `AppModule` com os pipes/filtros do `main.ts` e limpa o `ThrottlerStorage` no `beforeEach`; um segundo testing module (TypeORM + `QueueModule` + `StorageModule` + `VideoProcessingProcessor`) consome a fila isolada da suíte. `afterAll` faz `obliterate` da fila e `deleteTestPrefix`.
  - Cobertura: ciclo completo com `sample.mp4` (create → parts → PUT presigned direto no MinIO → complete → polling até `ready` com duration/width/height/size/metadata/thumbnail JPEG real → stream 302 + `Range: bytes=0-1023` → 206 com `Content-Range` e bytes iguais → download 302 com `Content-Disposition: attachment` e bytes idênticos); `complete` idempotente (processing e ready); job da suíte ausente da fila `video-processing` de produção; `not-a-video.mp4` termina `failed` com `failure_reason` e `complete` posterior dá 409; `VIDEO_NOT_READY` 409 em draft e processing (stream/download); 404 `VIDEO_NOT_FOUND` para um segundo usuário nas 5 rotas com slug, e para slug inexistente; 401 sem token nas 6 rotas; `VIDEO_TOO_LARGE`, content type inválido e `complete` sem partes enviadas.
  - O `409` em `processing` é determinístico porque o status é forçado direto no banco; a janela real entre `complete` e o fim do worker é curta demais para ser asserida sem flakiness. O multipart de várias partes continua coberto em `storage.service.integration-spec.ts`.
  - `openapi.json` regenerado (`npm run openapi:export`): seis operações `/videos...` com `security: access-token`, `summary` e respostas de erro (`>= 400`) referenciando `ApiErrorEnvelope`.
  - Lição de teste: `app.get(AuthService)` não dá acesso ao `mailService` privado (e `eslint --fix` remove o cast `as unknown as`); o teste usa `app.get(MailService)` para capturar o token de confirmação.
  - Observação operacional: várias sessões rodando `npm test` ao mesmo tempo no container `nestjs-api` dividem o mesmo Postgres e causam falhas espúrias (module specs com timeout, integrações de vídeo). Rodar uma suíte por vez.
  - Commit: `8877b6b`.

### SI-03.9 — Documentação: CLAUDE.md da raiz e do nestjs-project
- **Status:** completed
- **Tests:** no tests (documentação). Verificado contra o código entregue: todo comando, script npm, serviço do Compose e caminho citado existe no repositório. Comandos de prontidão executados no ambiente: `redis-cli ping` → `PONG`, `maxmemory-policy` = `noeviction`, `curl -f http://localhost:9000/minio/health/live` → 200, `ffmpeg`/`ffprobe` 5.1.9 no `nestjs-api`, log `WorkerModule dependencies initialized` no `video-worker`
- **Observations:**
  - `CLAUDE.md` (raiz): Message Queue = BullMQ + Redis (TD-01); Object Storage = `pgsty/minio` com tag fixa e bucket criado pela aplicação (TD-13, que supera TD-06); Video Worker = processo Nest standalone no container `video-worker` (TD-07); exceção documentada à regra de rede para `S3_PUBLIC_ENDPOINT` (TD-04).
  - `nestjs-project/CLAUDE.md`: serviços `minio`/`redis`/`video-worker`/`mailpit` e prontidão de cada um; comandos do worker; isolamento de testes por `src/test/queue.ts` e `src/test/minio.ts` (a ordem de import importa); fixtures; `transformIgnorePatterns` para `@nestjs/bullmq`/`@nestjs/bull-shared` em `package.json` e `test/jest-e2e.json`; tabela das chaves de env da fase; aviso para quem tem `.env` anterior à fase; tabela de entrypoints e módulos; seção nova "Video Pipeline".
  - Correção que veio junto: o exemplo "Right" do `MAIL_FROM` em "Environment File Conventions" usava aspas duplas por fora, o que contradizia o `.env.example` (`d8d8715`). Agora usa aspas simples por fora.
  - Conciliação plano × Compose: o plano diz que "subir o ambiente" não inclui o worker, mas `docker compose up -d` sem nomes de serviço sobe o `video-worker` (watch). O comando padrão documentado passa a nomear os serviços de infra, e um aviso explica o comportamento do `up -d` sem nomes.
  - Desvios e limitações da fase registrados nos docs:
    - `ioredis` `^5.11.1` em vez de `^6.2.0`, por causa do peer opcional do `typeorm@0.3.28` (SI-03.1).
    - O `409 VIDEO_NOT_READY` em `processing` só é testado com o status forçado no banco, porque a janela real é curta demais para uma asserção estável. O multipart com várias partes só é coberto em `storage.service.integration-spec.ts`; o E2E usa uma parte (SI-03.8).
  - Commits: `8853ae6` (SI-03.9) e, em separado, `606c8cb` (correção da linha desatualizada do `next-frontend/` no `CLAUDE.md` da raiz, fora do escopo da SI).
