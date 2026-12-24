---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-23T16:11:22-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-23T17:28:53-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-23T16:11:22-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-23T16:11:22-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-23T16:11:22-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-23T16:11:22-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-23T16:11:22-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-23T17:28:53-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Not specified in `docs/project-plan.md`._ Per the decisions doc: interface de vídeo (UI) fora do escopo da Fase 03; visibilidade pública/unlisted e acesso anônimo ficam com as Fases 04/05 (`phase-03-videos/TD-11`); HLS fica como evolução (`phase-03-videos/TD-10`).

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:**

- `nestjs-project/` — módulo de vídeos (pré-cadastro, orquestração do upload multipart, conclusão, streaming/download), nova infraestrutura no `compose.yaml` (object storage, fila, worker) e o worker FFmpeg _(per decisions doc "Subprojects in scope")_.

**Deferred subprojects:** `next-frontend/` — sem decisão aberta nesta fase; a interface de vídeo está fora do escopo da Fase 03. Os TDs `Cross-layer` (TD-02, TD-09, TD-10) fixam apenas o contrato HTTP que o frontend consumirá numa fase futura.

**Sequencing notes:** Depende de: Fase 01, Fase 02.

**Neighbors (for boundary detection only):**

- **Phase 02:** Cadastro, Login e Gerenciamento de Conta — Fluxo completo de criação de conta, confirmação por e-mail, login, logout e recuperação de senha.
- **Phase 04:** Gerenciamento de Vídeos e Canal — Edição das informações do vídeo, fluxo de rascunho e publicação, painel de administração do canal e página pública.

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Message Queue Technology | decided | A (BullMQ + Redis — `@nestjs/bullmq`) | @nestjs/bullmq, bullmq, ioredis |
|     └─ Last revision: 2026-12-23 — `ioredis` fixado em `^5.11.1` em vez de `^6.2.0` (peer opcional do `typeorm@0.3.28`)… | | | | | | |
| phase-03-videos/TD-02 | phase | Cross-layer | Large-File Upload Protocol (até 10GB) | decided | A (S3 Multipart com URLs pré-assinadas por parte) | — |
|     └─ Last revision: 2026-12-23 — As rotas do handshake de upload usam o `slug` público como identificador: `POST… | | | | | | |
| phase-03-videos/TD-03 | phase | Backend | Upload Completion & Processing Trigger | decided | A (Conclusão explícita pelo cliente via API) | — |
|     └─ Last revision: 2026-12-23 — Rota de conclusão passa de `POST /videos/:id/upload/complete` para `POST /video… | | | | | | |
| phase-03-videos/TD-04 | phase | Backend | Object Storage Layout & Endpoint Exposure | decided | A (Bucket único privado, chaves por `videoId`, endpoints interno/público) | — |
|     └─ Last revision: 2026-12-23 — Prefixo de chave configurável por env: `S3_KEY_PREFIX` (default vazio), aplicad… | | | | | | |
| phase-03-videos/TD-05 | phase | Backend | S3 Client Library | decided | A (AWS SDK for JavaScript v3) | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
|     └─ Last revision: 2026-12-23 — Bibliotecas fixadas: `@aws-sdk/client-s3@3.1197.0` e `@aws-sdk/s3-request-presi… | | | | | | |
| phase-03-videos/TD-06 | phase | Repo-wide | Local S3-Compatible Server Image (Compose) | superseded-by phase-03-videos/TD-13 | — | — |
| phase-03-videos/TD-07 | phase | Backend | Video Worker Runtime & FFmpeg Integration | decided | A (Worker NestJS standalone, `child_process`, leitura por URL pré-assinada) | — |
|     └─ Last revision: 2026-12-23 — Timeout de execução do FFmpeg/ffprobe: `FFMPEG_TIMEOUT_MS`, default `120000` (2 min)… | | | | | | |
| phase-03-videos/TD-08 | phase | Backend | Video Status Lifecycle, Failure Handling & Job Delivery | decided | A (4 estados + retries BullMQ + falha terminal + reconciliação) | — |
|     └─ Last revision: 2026-12-23 — Parâmetros do job fixados: `attempts: 3`, `backoff: { type: 'exponential', delay: 10000 }`… | | | | | | |
| phase-03-videos/TD-09 | phase | Cross-layer | Unique Video URL Identifier | decided | A (base62 de 11 caracteres via `crypto` + `UNIQUE` + retry) | — |
|     └─ Last revision: 2026-12-23 — Todas as rotas HTTP `/videos/...` usam o `slug` como identificador de path: `PO… | | | | | | |
| phase-03-videos/TD-10 | phase | Cross-layer | Streaming & Download Delivery | decided | A (302 para URL GET pré-assinada) | — |
| phase-03-videos/TD-11 | phase | Backend | Access Policy for Stream/Download in Phase 03 | decided | A (Somente o dono do canal, apenas vídeos `ready`) | — |
|     └─ Last revision: 2026-12-23 — Os controllers de vídeo (`VideoUploadsController` e `VideosController`) usam `@SkipThrottle()` no nível da classe. Rationale: o `ThrottlerGuard` do `AuthModule` é global… | | | | | | |
| phase-03-videos/TD-12 | phase | Backend | Testing Strategy for Storage, Queue and Worker | decided | A (Serviços reais do Compose + fixture minúscula + isolamento por prefixo) | — |
|     └─ Last revision: 2026-12-23 — Isolamento por suíte concretizado: cada suíte sobrescreve `VIDEO_PROCESSING_QUE… | | | | | | |
| phase-03-videos/TD-13 | phase | Repo-wide | Local S3-Compatible Server Image (Compose) — MinIO Fork | decided | A (`pgsty/minio` com tag fixa + bucket via AWS SDK v3) | — |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase, related_phases: [3])

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-04, phase-03-videos/TD-05, phase-03-videos/TD-12, phase-03-videos/TD-13 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-07, phase-03-videos/TD-12 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-08 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-03, phase-03-videos/TD-07, phase-03-videos/TD-08, phase-03-videos/TD-12 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-07, phase-03-videos/TD-08, phase-03-videos/TD-12 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-09 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-10, phase-03-videos/TD-11 |
| Download do vídeo pelo usuário | phase-03-videos/TD-10, phase-03-videos/TD-11 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** BullMQ + Redis — É a única opção com integração oficial no NestJS 11 e com a semântica de job (attempts, backoff, `jobId` único, stalled) que o processamento de vídeo exige sem código de infraestrutura próprio. O Redis materializa o container "Message Queue" do diagrama como serviço real no Compose. A perda da atomicidade transacional (vantagem do pg-boss) é compensada por idempotência + `jobId = videoId` + reconciliação (TD-08).
**Libraries:** @nestjs/bullmq, bullmq, ioredis

**Revisions:**
- 2026-12-23 — Bibliotecas fixadas: `@nestjs/bullmq@^12.1.0` (peers `@nestjs/common|core ^10||^11||^12`, `bullmq ^3||^4||^5||^6`), `bullmq@^6.9.1` e `ioredis@^6.2.0` instalado explicitamente; Redis do Compose fixado em `redis:8-alpine` com `--maxmemory-policy noeviction` (e `--appendonly yes`). Rationale: no BullMQ v6 os backends (`ioredis`, `redis`, `pg`) são peer deps opcionais e o `ioredis` é carregado sob demanda, então precisa ser dependência direta para o backend Redis; o Redis 8 é a major suportada atual, atende ao mínimo recomendado pelo BullMQ (≥6.2) e `noeviction` é exigido para não perder jobs (fecha IC-1).
- 2026-12-23 — Nome da fila configurável por env: `VIDEO_PROCESSING_QUEUE` (default `video-processing`), validado no Joi e usado por `registerQueue`, `@InjectQueue` e `@Processor`; as suítes de teste sobrescrevem o nome. Rationale: permite o isolamento por suíte do TD-12 sem que o `video-worker` do Compose consuma jobs de teste (fecha IC-4, opção a). Ver a nota de API sobre nomes de fila em tempo de decoração em `library-refs.md`.
- 2026-12-23 — `ioredis` fixado em `^5.11.1` em vez de `^6.2.0`. Rationale: o `typeorm@0.3.28` instalado declara o peer opcional `ioredis ^5.0.4`, e o `npm install` com 6.x falha com `ERESOLVE`; o bullmq 6 aceita `ioredis >=5`, então a escolha do TD-01 não muda (desvio encontrado na SI-03.1).

### phase-03-videos/TD-02

**Recommendation:** S3 Multipart com URLs pré-assinadas — É a única opção em que o arquivo vai direto do cliente ao storage, atendendo ao mesmo tempo "sem impacto na performance" e "retomar em caso de falha" sem infraestrutura extra. Parâmetros propostos (cross-component: env + DTO + resposta da API):
- tamanho máximo de `10 * 1024^3` bytes (10GiB);
- tamanho de parte fixo de 64MiB (≈160 partes para 10GiB, dentro do limite de 10.000);
- expiração das URLs de parte de 1h, renováveis via endpoint de assinatura de partes;
- tipos aceitos `video/mp4`, `video/webm`, `video/quicktime` e `video/x-matroska`.

O tamanho e o tipo declarados são validados no início, e o tamanho real é conferido (`HeadObject`) na conclusão. A validação definitiva de que o arquivo é um vídeo fica com o `ffprobe` no worker (TD-07/TD-08).
**Libraries:** —

**Revisions:**
- 2026-12-23 — As rotas do handshake de upload usam o `slug` público como identificador: `POST /videos` inicia o upload (pré-cadastro + `CreateMultipartUpload`) e devolve o `slug`; `POST /videos/:slug/upload/parts` assina as URLs de parte. Rationale: identificador público único em todas as rotas `/videos/...`, conforme a revisão do TD-09 (fecha IC-3).

### phase-03-videos/TD-03

**Recommendation:** Conclusão explícita via API — Mantém a API como única autoridade sobre o ciclo de vida do vídeo (status, autorização e validação de tamanho no mesmo ponto), com paridade total MinIO↔S3 e testabilidade e2e direta. A notificação de bucket só se pagaria com produtores de objetos fora da API, o que não existe nesta fase.
**Libraries:** —

**Revisions:**
- 2026-12-23 — Rota de conclusão passa de `POST /videos/:id/upload/complete` para `POST /videos/:slug/upload/complete`. Rationale: o TD-09 rejeitou expor a PK UUID e o `slug` existe desde o pré-cadastro; ver a revisão do TD-09 (fecha IC-3).

### phase-03-videos/TD-04

**Recommendation:** Bucket único privado + endpoints interno/público — Ser privado por padrão casa com o fato de todo vídeo da Fase 03 ser um rascunho. As chaves por `videoId` dão idempotência ao worker. A separação interno/público é obrigatória de qualquer forma para as URLs pré-assinadas funcionarem dentro e fora da rede do Compose. Um bucket público de thumbnails pode ser reavaliado na Fase 04/05, quando houver visibilidade pública.
**Libraries:** —

**Revisions:**
- 2026-12-23 — Prefixo de chave configurável por env: `S3_KEY_PREFIX` (default vazio), aplicado antes do layout fixo, resultando em `{S3_KEY_PREFIX}videos/{videoId}/original` e `{S3_KEY_PREFIX}videos/{videoId}/thumbnail.jpg`; com o default, as chaves continuam `videos/{videoId}/original` e `videos/{videoId}/thumbnail.jpg`. As suítes de teste sobrescrevem o prefixo. Rationale: torna possível o isolamento por suíte do TD-12 sem mudar o layout de produção (fecha IC-4, opção a).

### phase-03-videos/TD-05

**Recommendation:** AWS SDK v3 — Expõe as primitivas de multipart exigidas por TD-02 e é o cliente do ambiente de produção, então MinIO vira um detalhe de ambiente, não de código. O risco do fornecedor local também pesa contra acoplar o código ao SDK da MinIO.
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-23 — Bibliotecas fixadas: `@aws-sdk/client-s3@3.1197.0` e `@aws-sdk/s3-request-presigner@3.1197.0`, sempre na mesma versão. Rationale: os pacotes do SDK v3 são lançados em conjunto, e versões desalinhadas entre o client e o presigner geram tipos de `Command`/middleware incompatíveis (fecha IC-1).

### phase-03-videos/TD-07

**Recommendation:** Atende ao container separado do diagrama sem duplicar código de domínio e invoca FFmpeg diretamente (sem dependência abandonada). A leitura por Range sobre URL pré-assinada evita copiar 10GB para extrair metadados e um frame. Parâmetros propostos:
- frame da thumbnail em `min(1s, duração/2)`, para não pegar o primeiro quadro (frequentemente preto) e funcionar em vídeos curtos;
- saída JPEG com largura de 1280px, mantendo a proporção;
- timeout por execução do FFmpeg configurável via env.
**Libraries:** —

**Revisions:**
- 2026-12-23 — Saída persistida do processamento: colunas tipadas `duration_seconds` (numeric, 3 casas decimais), `width` (int), `height` (int) e `size_bytes` (bigint, tamanho real obtido via `HeadObject` na conclusão), mais `metadata` (jsonb) com um resumo normalizado do ffprobe: `container` (`format_name`), `bit_rate`, `video_codec`, `frame_rate` e `audio_codec` (nullable). A saída bruta do ffprobe não é persistida. Rationale: colunas tipadas para o que as Fases 04/07 vão exibir e ordenar, e jsonb para o resto sem churn de schema (fecha AMB-1).
- 2026-12-23 — FFmpeg/ffprobe vêm do `apt` do Debian na imagem `node:25.6.0-slim` (sem lib npm); a versão exata do pacote é conferida na SI de implementação. Rationale: registra o pin não-npm do runtime do worker (IC-1).
- 2026-12-23 — Timeout de execução do FFmpeg/ffprobe: `FFMPEG_TIMEOUT_MS`, default `120000` (2 min) por execução. Rationale: ffprobe lê só cabeçalho/índice e a thumbnail lê um único frame via Range, então 2 min cobrem com folga arquivos de até 10GB com `moov` no fim; estourar o timeout é falha transitória, sujeita às retentativas do TD-08.

### phase-03-videos/TD-08

**Recommendation:** Entrega o ciclo pedido com tratamento de falha completo usando só as primitivas da fila escolhida (attempts, backoff, `UnrecoverableError`, `jobId`). O `complete` idempotente cobre a janela de inconsistência sem o custo de um outbox. O outbox (Option B) fica registrado como evolução caso surjam produtores assíncronos de jobs sem retry do cliente.
**Libraries:** —

**Revisions:**
- 2026-12-23 — Parâmetros do job fixados: `attempts: 3`, `backoff: { type: 'exponential', delay: 10000 }` (10s, 20s), `removeOnComplete: { age: 86400, count: 1000 }` e `removeOnFail: { age: 604800 }` (falhas retidas 7 dias para diagnóstico). Rationale: 3 tentativas absorvem indisponibilidades curtas de storage e rede sem segurar um vídeo inválido por muito tempo (erros permanentes já saem via `UnrecoverableError`); a retenção limita a memória do Redis (`noeviction`, revisão do TD-01) e mantém o histórico de falhas auditável junto com o `failure_reason` no banco.

### phase-03-videos/TD-09

**Recommendation:** Base62 de 11 caracteres via `crypto` — É a única opção ao mesmo tempo curta, não enumerável, imutável e sem dependência, com a garantia de "nunca conflitar" delegada à constraint `UNIQUE` do PostgreSQL, como pede o Ponto de Atenção.
**Libraries:** —

**Revisions:**
- 2026-12-23 — Todas as rotas HTTP `/videos/...` usam o `slug` como identificador de path: `POST /videos` (inicia e devolve o `slug`), `POST /videos/:slug/upload/parts`, `POST /videos/:slug/upload/complete`, `GET /videos/:slug`, `GET /videos/:slug/stream` e `GET /videos/:slug/download`. A PK UUID continua interna: FK no banco, `jobId` do BullMQ e chaves de storage `videos/{videoId}/...`. Rationale: o TD-09 rejeitou expor a PK, e o `slug` existe desde o pré-cadastro, então também está disponível para as rotas de upload (fecha IC-3; refletido nas revisões do TD-02 e do TD-03, enquanto o TD-10 já usava `:slug`).

### phase-03-videos/TD-10

**Recommendation:** 302 para URL pré-assinada — Satisfaz streaming (Range/206 nativo do storage) e download (`Content-Disposition: attachment`) sem que um byte de vídeo passe pela API, coerente com a decisão de upload (TD-02) e com o diagrama. HLS (Option C) fica como evolução fora do escopo.
**Libraries:** —

### phase-03-videos/TD-11

**Recommendation:** Dono do canal, apenas vídeos `ready` — Mantém a fase dentro do seu escopo e trata o vídeo como o rascunho que ele é. A abertura para público, unlisted e anônimo fica com a Fase 04 (visibilidade) e a Fase 05 (acesso anônimo), como mudança aditiva na matriz de autorização.
**Libraries:** —

**Revisions:**
- 2026-12-23 — A Fase 03 entrega um `GET /videos/:slug` mínimo, só para o dono, que devolve uma visão sem `id`: `slug`, `title`, `status`, `failure_reason` (quando `failed`), `duration_seconds`, `width`, `height`, `size_bytes`, `metadata`, `created_at` e `thumbnail_url` (GET pré-assinado de curta duração, só quando `status=ready`). Para quem não é dono, a resposta é `404` (igual a stream/download). Não há endpoint de listagem (painel e listagem do canal são da Fase 04). Rationale: o dono precisa consultar o status (polling) e os resultados do processamento para o ciclo assíncrono ser observável (fecha AMB-2, opção a).
- 2026-12-23 — Os controllers de vídeo (`VideoUploadsController` e `VideosController`) usam `@SkipThrottle()` no nível da classe. Rationale: o `ThrottlerGuard` do `AuthModule` é registrado como `APP_GUARD` e por isso vale para a aplicação inteira (10 req/min); o rate limit do phase-02-auth/TD-08 existe para os endpoints de autenticação (capability de login). Rotas de vídeo autenticadas e restritas ao dono precisam de várias chamadas legítimas por upload (assinatura de partes, polling do status de processamento), que esse limite bloquearia.

### phase-03-videos/TD-12

**Recommendation:** É o modelo que o projeto já usa com o Postgres, estendido aos novos serviços, e o único que exercita de fato presigned multipart, a fila e o FFmpeg, como exigido. Mocks ficam restritos aos testes unitários (`*.spec.ts`), conforme `.claude/rules/nestjs-testing.md`.
**Libraries:** —

**Revisions:**
- 2026-12-23 — Não existe driver de storage em filesystem local: os testes de integração e e2e rodam contra o MinIO e o Redis do Compose. O testing guide (`references/external-systems.md`: storage em fs local, fila "TBD") está desatualizado para esta fase, e o TD-12 prevalece na Fase 03. A atualização do guia é uma tarefa de follow-up separada e fora do escopo (CLAUDE.md, Scope Limits). Rationale: um driver de fs local não emite URLs pré-assinadas de multipart, então TD-02 e TD-10 ficariam sem teste (fecha IC-2).
- 2026-12-23 — Isolamento por suíte concretizado: cada suíte sobrescreve `VIDEO_PROCESSING_QUEUE` (revisão do TD-01) e `S3_KEY_PREFIX` (revisão do TD-04). Os testes de processamento ponta a ponta rodam o processor do worker in-process (Nest testing module) ligado à fila de teste, então o `video-worker` do Compose nunca consome jobs de teste. Rationale: torna executável o isolamento por "nome de fila e prefixo de chave por suíte" (fecha IC-4, opção a).

### phase-03-videos/TD-13

**Recommendation:** `pgsty/minio` com tag fixa + bucket via AWS SDK v3 — É a única opção que mantém o MinIO do enunciado com uma tag de release fixável. Criar o bucket pela aplicação elimina a dependência de uma imagem `mc` e funciona igual contra S3. O storage local é só de dev/test, então o risco de um mantenedor comunitário é aceitável, e migrar para C no futuro continua sendo troca de imagem no Compose (TD-05).
**Libraries:** —

**Note:** Supersedes phase-03-videos/TD-06 (Option A inviável: `minio/minio` e `minio/mc` removidos do Docker Hub). Decisão: `pgsty/minio:RELEASE.2026-08-04T00-00-00Z`; bucket criado de forma idempotente (`HeadBucket` → `CreateBucket`) no startup da API e do worker e nos helpers de teste; nenhuma imagem `mc`. Alternativas rejeitadas pelo usuário: Chainguard (só `latest`/`latest-dev`, pin só por digest, distroless sem shell) e RustFS/SeaweedFS (não são MinIO).

## Inherited Decisions Detail

_(inherited TDs from prior phases — phases-reader aggregation of phase 01 + both slices of phase 02 (`phase-02-auth`, `phase-02-auth-frontend`), plus the correlator-confirmed `openapi-docs-nestjs` doc; dedupe applied — no collisions)_

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Three reasons. (1) **Architectural fit.** The strict-BFF model in `next-frontend-config-base/TD-03` already nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match, and Auth.js's framework adds layers between the BFF and the cookie that buy nothing because the backend is the auth authority — Auth.js's value (DB adapters, OAuth providers, magic-link, `getServerSession` helpers) is mostly unused in this configuration. (2) **Smaller blast radius.** A ~50-LOC session helper is grep-friendly, debuggable, and test-friendly via the existing MSW+BFF integration test pattern; a misconfigured Auth.js callback is a longer fault-isolation loop. (3) **Compatibility with Next.js 16 / React 19.** Built-in `next/headers` `cookies()` is the canonical primitive both runtimes already use; Auth.js v5 versions track Next.js majors with a lag, adding compatibility risk that Option A does not have. Option C is rejected as unsafe (`localStorage` for refresh tokens) and architecturally regressive (loses RSC personalization).
**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** Three reasons. (1) **Defense in depth on the cookie content** — `httpOnly` blocks JS, encryption blocks accidental log/proxy inspection; the marginal cost is one ~3KB dep. (2) **Single cookie to manage** simplifies logout (one `session.destroy()` call) and avoids the orphan-cookie failure mode of Option A. (3) **Room to carry minimal user metadata** (`userId`, `email`, `channelSlug`) lets `app/layout.tsx` RSC render the authenticated chrome (avatar, channel name) without a per-render `/auth/me` round-trip — Phase 04+ gains compound here. Option A is a viable downgrade if the team rejects `iron-session` for any reason; the migration A→B (or B→A) is a one-Route-Handler refactor with no test changes downstream because the BFF interface is unchanged. Option C is rejected: it solves a problem (server-side revocation) the project does not have at the cost of infrastructure the project does not own.
**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** The single-flight detail is non-trivial and goes in the helper from day one — tested by MSW with a "two concurrent intercepted upstream calls; one refresh expected" assertion. Option B's client-driven pattern is rejected because it doesn't replace Option A (RSC still needs server-side refresh) — adopting B means doing both. Option C's pre-emptive timer is rejected because the failure modes (multiple tabs, sleep/wake) outweigh the latency saving and force a `"use client"` shell near the root.
**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** Three reasons. (1) **Decoupled from TD-05** — works with Route Handlers OR Server Actions; the form code does not change if TD-05 is revisited later. (2) **Aligned with shadcn's canonical form primitive** — the project already commits to `radix-nova` shadcn (`components.json`); `npx shadcn@latest add form` produces react-hook-form wrappers; choosing react-hook-form means using the supported primitive instead of hand-rolling around it. (3) **Zod-first developer ergonomics match the rest of the FE foundation** — `next-frontend-config-base/TD-01` chose Zod 4 for env; the same schemas-as-source-of-truth pattern carries to forms with zero new validator paradigm. Option B is rejected for impedance with shadcn's primitive and for over-investing in progressive-enhancement that the strict-BFF model does not require. Option C is rejected for the per-field boilerplate and the loss of client-side feedback on a project that values quick, type-safe form iteration.
**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Three reasons. (1) **Strict-BFF alignment.** `next-frontend-config-base/TD-03` named Route Handlers as the BFF surface; Option A keeps every mutation visible under `app/api/**`. (2) **Test scaffold already exists** — `next-frontend/CLAUDE.md` § Testing and `next-frontend-msw-foundation` were authored for Route-Handlers-as-functions; Option A reuses them with zero invention. (3) **Single mutation surface** — Phase 02 sets the precedent for Phases 03–07; uniformity beats per-mutation idiom-picking when the cost of inconsistency compounds (Option C). Option B has real ergonomic appeal for the simplest forms but fragments the BFF surface and forces test-pattern reinvention; if the team later wants progressive enhancement for specific forms, the migration A→B is per-form and doesn't require touching unrelated routes — A is the safer default and the cheaper baseline.
**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Two reinforcing reasons. (1) **No first-render flicker, no round-trip** — the session is delivered in the same response as the page HTML; the Client Provider hydrates with the correct initial state; users never see "Login" briefly turn into their avatar. (2) **No new BFF endpoint** — the cookie is the source of truth, RSC reads it, the Provider broadcasts it; the BFF surface stays minimal. The `router.refresh()` requirement after mid-session mutations is a small price (one line in the relevant mutation handler) for the structural benefits. Option B is rejected for the double-read-and-flicker; Option C is dominated by Option B and rejected.
**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** Three reasons. (1) **First-paint-correct** — the user sees the right outcome on the first paint, no skeleton, no flicker. (2) **Single integration pattern across both flows** — confirmation is RSC-only; reset is RSC + Client form (TD-04, TD-05 patterns reused) — both share the "RSC owns the token, Client Component owns the input" split. (3) **Email-prefetch behavior** is solved at the backend's idempotent-confirmation level (a small note for `/plan-build` to confirm; not a separate TD). Option B's Route-Handler-as-link-target adds redirects for no clean gain. Option C is dominated.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** `@nestjs/swagger` — é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.
**Libraries:** @nestjs/swagger

**Revisions:**
- 2026-05-12 — Esclarece que o CLI plugin (`classValidatorShim: true`) cobre apenas inferência de schemas de DTOs a partir de `class-validator`; documentação de operações, respostas tipadas por status code, contratos de erro (alinhados ao envelope de phase-02-auth/TD-07) e exemplos exigem decoradores explícitos (`@ApiOperation`, `@ApiResponse`, `@ApiBody`, `@ApiParam`, `@ApiQuery`, `@ApiExtraModels`). _Rationale:_ openapi.json gerado pelo bootstrap atual está genérico — sem detalhes de parâmetros, schemas de retorno por status, nem contratos de erro — porque a base instalada se apoiou só na introspecção automática. Esta revisão fixa que enriquecimento via decoradores explícitos faz parte da Option A escolhida, não é trabalho fora do escopo do TD.

### openapi-docs-nestjs/TD-02

**Recommendation:** Ambos — o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.
**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** Apenas em dev/staging — alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.
**Libraries:** —

## Inherited Conventions

_(from phases-reader — phase 01 has no conventions section of its own; the bullets below are carried by `phase-02-auth/context.md` `## Inherited Conventions` and keep their original origin tag; `phase-02-auth-frontend` contributes none)_

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_

## Inherited Deferred Capabilities

_(from phases-reader — informational-only; plan-validate does NOT fire issues based on unaddressed entries)_

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` (BFF route handler + `session.destroy()`) so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen via `/screen-inventory` extension run. Documented as a known gap. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | a tela de confirmação da conta não será implementada nesta fase corrente, será adiada — the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred per Non-UI rows above. The 3 ship-this-phase telas (signup, login, forgot-password) are inventoried and covered by their own verbs; the umbrella bullet itself is deferred to the phase that lands the missing screens. |

## Non-UI / Deferred Capabilities

| Capability | Status | Rationale | TD refs |
|-----------|--------|-----------|---------|
| (empty on first assembly — plan-resolve appends rows as user marks capabilities) | | | |

## Testing Requirements

_(from `testing-guide-nestjs-project` Skill — §3 Feature Implementation Checklist; queue processors from `artifacts/future-types.md`)_

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — do NOT write unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic |
| Guard (simple, delegates to Passport) | E2E only |
| Strategy (Passport) | E2E via guard |
| Pipe (custom transformation/validation) | Unit |
| Interceptor (response transform, logging) | Unit and/or E2E |
| Exception Filter | Unit + E2E |
| Middleware | E2E |
| Queue Processor with business logic | Unit (mock deps) + Integration (real DB/storage) |
| Queue Processor with only external system calls | Integration (real systems) |

_External systems (storage, queue) — see `references/external-systems.md` in the guide. Note: the guide's "Object Storage — Local Filesystem" strategy predates `phase-03-videos/TD-12` (real MinIO in Compose); consistency is `plan-validate`'s call._

### next-frontend

_Deferred subproject — video UI is out of scope for Phase 03; testing requirements (`testing-guide-next-frontend`) apply when the UI phase lands._
