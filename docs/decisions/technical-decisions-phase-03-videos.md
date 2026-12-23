---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-23
scope_description: "Upload e processamento de vídeos: fila de processamento, upload direto de até 10GB ao object storage, worker FFmpeg (metadados + thumbnail), URL única, streaming/download e ciclo de status do vídeo."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — backend: recebe o módulo de vídeos (pré-cadastro, orquestração do upload multipart, conclusão, streaming/download), a nova infraestrutura no `compose.yaml` (object storage, fila, worker) e o worker FFmpeg. Todos os TDs deste documento incidem aqui.
- `next-frontend/` — **sem decisão aberta neste documento.** A interface de vídeo está fora do escopo da Fase 03 (definido no enunciado do desafio). Os TDs marcados `Cross-layer` (TD-02, TD-09, TD-10) fixam o contrato HTTP que o frontend consumirá numa fase futura; nenhuma escolha de implementação de UI é feita aqui.

**Decisões herdadas (não reabertas):** `@nestjs/config` + Joi + `registerAs` (phase-01-configuracao-base/TD-01..TD-04), guards JWT próprios com `@Public()` (phase-02-auth/TD-02), class-validator (phase-02-auth/TD-06), envelope de erro `{ statusCode, error, message }` com `DomainException` (phase-02-auth/TD-07), `@nestjs/throttler` em memória (phase-02-auth/TD-08), `@nestjs/swagger` + `openapi.json` exportado (openapi-docs-nestjs/TD-01..TD-03). Object storage S3-compatível (MinIO local / S3 em produção) já está dado pelo `docs/diagrams/software-arch.mermaid`; aqui decide-se **como** usá-lo, não **qual**.

**Restrições observadas no código atual:** `nestjs-project/compose.yaml` sobe apenas `nestjs-api`, `db` e `mailpit`; o `Dockerfile.dev` (node:25.6.0-slim) não tem FFmpeg; testes de integração/e2e rodam dentro do container `nestjs-api` com `--runInBand` contra serviços reais do Compose.

---

## TD-01: Message Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** O diagrama de arquitetura registra o container "Message Queue" como **TBD** — é a principal decisão de stack aberta da fase. A fila recebe um job por vídeo enviado e o entrega ao worker FFmpeg. Requisitos derivados do plano: processamento pesado em segundo plano sem bloquear o usuário (Pontos de Atenção), retentativas em caso de falha, e um serviço real subindo no Compose. O volume esperado é baixo (um job por upload), mas cada job pode levar minutos (arquivos de até 10GB).

**Options:**

### Option A: BullMQ + Redis (`@nestjs/bullmq`)
- Fila baseada em Redis com a integração oficial do NestJS (`BullModule`, `@Processor` + `WorkerHost`). Suporta retentativas com backoff exponencial, `jobId` determinístico (deduplicação), detecção de jobs travados (stalled), concorrência por worker, progresso e eventos.
- **Pros:** Integração de primeira classe documentada em docs.nestjs.com (techniques/queues). Semântica pronta para o problema (attempts/backoff/stalled/removeOnComplete). Redis é um container leve. O worker pode rodar como processo separado consumindo a mesma fila (TD-07).
- **Cons:** Adiciona Redis como nova dependência de infra. Redis precisa de `maxmemory-policy noeviction` para não perder jobs. Enfileirar (Redis) e atualizar o vídeo (Postgres) não são atômicos, então é preciso uma estratégia de consistência (tratada em TD-08).

### Option B: RabbitMQ (AMQP, `amqplib` / `@nestjs/microservices`)
- Broker AMQP dedicado com filas duráveis, ack manual, dead-letter exchanges e roteamento flexível.
- **Pros:** Broker robusto e agnóstico de linguagem, com DLX nativo para falhas terminais. Bom caminho se o worker um dia for escrito em outra linguagem.
- **Cons:** Retentativa com atraso exige montar a topologia à mão (TTL + DLX) ou instalar um plugin. O transporte `@nestjs/microservices` é orientado a mensagens/eventos, não a jobs (sem attempts, progresso nem stalled prontos). O container é mais pesado e há mais conceitos a operar, um exagero para um único tipo de job.

### Option C: pg-boss (fila sobre PostgreSQL)
- Fila implementada em tabelas do PostgreSQL já existente (`SKIP LOCKED`), com retry, expiração e agendamento.
- **Pros:** Zero infraestrutura nova. O job pode ser enfileirado **na mesma transação** que muda o status do vídeo (consistência transacional grátis).
- **Cons:** Não há integração oficial com NestJS. O diagrama prevê um container de fila separado do banco. O enunciado exige que a "fila real" suba no Compose, e reaproveitar o Postgres enfraquece a demonstração desse requisito. A carga de polling recai sobre o banco transacional.

**Recommendation:** **Option A (BullMQ + Redis)**. É a única opção com integração oficial no NestJS 11 e com a semântica de job (attempts, backoff, `jobId` único, stalled) que o processamento de vídeo exige sem código de infraestrutura próprio. O Redis materializa o container "Message Queue" do diagrama como serviço real no Compose. A perda da atomicidade transacional (vantagem do pg-boss) é compensada por idempotência + `jobId = videoId` + reconciliação (TD-08).

**Decision:** A (BullMQ + Redis — `@nestjs/bullmq`) — aprovada pelo usuário em 2026-12-23, seguindo a Recommendation.

**Libraries:** @nestjs/bullmq, bullmq, ioredis

**Revisions:**
- 2026-12-23 — Bibliotecas fixadas: `@nestjs/bullmq@^12.1.0` (peers `@nestjs/common|core ^10||^11||^12`, `bullmq ^3||^4||^5||^6`), `bullmq@^6.9.1` e `ioredis@^6.2.0` instalado explicitamente; Redis do Compose fixado em `redis:8-alpine` com `--maxmemory-policy noeviction` (e `--appendonly yes`). Rationale: no BullMQ v6 os backends (`ioredis`, `redis`, `pg`) são peer deps opcionais e o `ioredis` é carregado sob demanda, então precisa ser dependência direta para o backend Redis; o Redis 8 é a major suportada atual, atende ao mínimo recomendado pelo BullMQ (≥6.2) e `noeviction` é exigido para não perder jobs (fecha IC-1).
- 2026-12-23 — Nome da fila configurável por env: `VIDEO_PROCESSING_QUEUE` (default `video-processing`), validado no Joi e usado por `registerQueue`, `@InjectQueue` e `@Processor`; as suítes de teste sobrescrevem o nome. Rationale: permite o isolamento por suíte do TD-12 sem que o `video-worker` do Compose consuma jobs de teste (fecha IC-4, opção a). Ver a nota de API sobre nomes de fila em tempo de decoração em `library-refs.md`.
- 2026-12-23 — `ioredis` fixado em `^5.11.1` em vez de `^6.2.0`. Rationale: o `typeorm@0.3.28` instalado declara o peer opcional `ioredis ^5.0.4`, e o `npm install` com 6.x falha com `ERESOLVE`; o bullmq 6 aceita `ioredis >=5`, então a escolha do TD-01 não muda (desvio encontrado na SI-03.1).

---

## TD-02: Large-File Upload Protocol (até 10GB)

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** O plano exige upload de até 10GB "sem travar o sistema" e que "permita retomar em caso de falha de conexão" (Pontos de Atenção). Passar o arquivo pela API é critério de reprovação automática do desafio. O protocolo define o handshake entre cliente e backend, por isso é Cross-layer: o backend expõe os endpoints e o cliente (frontend futuro, testes e2e hoje) executa a sequência. Limites do S3 que restringem as opções: um `PUT` único aceita no máximo 5GiB; no multipart, cada parte tem de 5MiB a 5GiB (a última pode ser menor) e o upload tem no máximo 10.000 partes. Por isso o `PUT` pré-assinado único **não comporta 10GB** e foi descartado.

**Options:**

### Option A: S3 Multipart Upload com URLs pré-assinadas por parte
- A API cria o multipart upload (`CreateMultipartUpload`) e devolve o `uploadId`, o tamanho de parte e as URLs pré-assinadas de `UploadPart`. O cliente envia as partes **diretamente ao storage** (em paralelo, se quiser), guardando os `ETag`. Ao fim, chama a API para concluir (`CompleteMultipartUpload`). Para retomar, a API lista as partes já recebidas (`ListParts`) e assina apenas as faltantes.
- **Pros:** Zero byte de vídeo passa pela API, que só troca JSON pequeno, e nada trava. Retomável por parte, atendendo o Ponto de Atenção. Protocolo nativo do S3, então funciona igual no MinIO e no S3 de produção. Sem servidor de upload adicional.
- **Cons:** Handshake com mais passos (iniciar → assinar partes → concluir). O cliente precisa gerenciar `ETag`s e lógica de retry por parte. Uploads abandonados deixam partes órfãs no storage, que precisam de limpeza (expiração de multipart incompleto: lifecycle no S3; no MinIO, o sweep padrão `stale_uploads_expiry` = 24h).

### Option B: Protocolo tus (`@tus/server` + `@tus/s3-store`)
- Servidor tus (montado na API ou em container próprio) recebe `PATCH`es de chunks e os repassa ao S3 via multipart. Retomada nativa via `HEAD` + `Upload-Offset`.
- **Pros:** Protocolo aberto e padronizado de upload retomável, com clientes prontos (tus-js-client, Uppy). A retomada é transparente ao cliente.
- **Cons:** **Os bytes atravessam o processo Node** (API ou servidor tus): 10GB por upload passam pela rede e pela CPU do backend, o que contraria o requisito de não impactar a API e a seta "Frontend → Storage" do diagrama. Para não travar a API seria preciso um container a mais. Adiciona dependências e estado de upload fora do S3.

### Option C: Upload em chunks via API (multipart/form-data por chunk, repassado ao S3)
- O cliente divide o arquivo e envia cada chunk à API, que faz streaming de cada um como parte do multipart para o S3.
- **Pros:** Controle total no backend (autorização e validação por chunk). Nenhuma URL pré-assinada exposta.
- **Cons:** Todo o tráfego de 10GB passa pela API, o mesmo problema da Option B sem os benefícios de um protocolo padronizado. Ocupa conexões e memória do event loop. É o caminho que o enunciado aponta como errado.

**Recommendation:** **Option A (S3 Multipart com URLs pré-assinadas)**. É a única opção em que o arquivo vai direto do cliente ao storage, atendendo ao mesmo tempo "sem impacto na performance" e "retomar em caso de falha" sem infraestrutura extra. Parâmetros propostos (cross-component: env + DTO + resposta da API):
- tamanho máximo de `10 * 1024^3` bytes (10GiB);
- tamanho de parte fixo de 64MiB (≈160 partes para 10GiB, dentro do limite de 10.000);
- expiração das URLs de parte de 1h, renováveis via endpoint de assinatura de partes;
- tipos aceitos `video/mp4`, `video/webm`, `video/quicktime` e `video/x-matroska`.

O tamanho e o tipo declarados são validados no início, e o tamanho real é conferido (`HeadObject`) na conclusão. A validação definitiva de que o arquivo é um vídeo fica com o `ffprobe` no worker (TD-07/TD-08).

**Decision:** A (S3 Multipart Upload com URLs pré-assinadas por parte) — aprovada pelo usuário em 2026-12-23, seguindo a Recommendation.

**Revisions:**
- 2026-12-23 — As rotas do handshake de upload usam o `slug` público como identificador: `POST /videos` inicia o upload (pré-cadastro + `CreateMultipartUpload`) e devolve o `slug`; `POST /videos/:slug/upload/parts` assina as URLs de parte. Rationale: identificador público único em todas as rotas `/videos/...`, conforme a revisão do TD-09 (fecha IC-3).

---

## TD-03: Upload Completion & Processing Trigger

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** Com o upload direto ao storage (TD-02), a API não "vê" os bytes chegarem. É preciso decidir quem detecta o fim do upload e dispara o job de processamento. Esse evento também move o status `draft → processing` (TD-08). Depende de TD-01 e TD-02.

**Options:**

### Option A: Conclusão explícita pelo cliente via API
- O cliente chama `POST /videos/:id/upload/complete` com a lista `{ partNumber, etag }`. A API executa `CompleteMultipartUpload`, confere o objeto (`HeadObject`: existe, tamanho ≤ limite), muda o status para `processing` e publica o job.
- **Pros:** Determinístico e síncrono: o cliente recebe a confirmação de que o processamento foi agendado. Comportamento idêntico em MinIO e S3, sem configurar notificações. Fácil de testar ponta a ponta com supertest. A autorização (dono do vídeo) é aplicada no mesmo ponto.
- **Cons:** Se o cliente enviar as partes e não chamar `complete`, o vídeo fica em `draft` e as partes expiram (aceitável: o upload está de fato incompleto até o `CompleteMultipartUpload`, que só a API faz).

### Option B: Notificação de evento do bucket (ObjectCreated → fila)
- O MinIO/S3 publica `s3:ObjectCreated:CompleteMultipartUpload` num alvo (webhook, Redis, AMQP ou SQS) e um consumidor enfileira o processamento.
- **Pros:** Desacoplado do cliente: qualquer objeto que chegue dispara o processamento.
- **Cons:** O `CompleteMultipartUpload` ainda precisa ser chamado por alguém: com URLs pré-assinadas por parte, o cliente teria de receber também a URL de complete, abrindo mão da validação na API. A configuração de notificação difere entre MinIO e S3 (SNS/SQS/EventBridge), o que quebra a paridade dev/prod. Adiciona um consumidor a mais e é difícil de testar de forma determinística.

**Recommendation:** **Option A (conclusão explícita via API)**. Mantém a API como única autoridade sobre o ciclo de vida do vídeo (status, autorização e validação de tamanho no mesmo ponto), com paridade total MinIO↔S3 e testabilidade e2e direta. A notificação de bucket só se pagaria com produtores de objetos fora da API, o que não existe nesta fase.

**Decision:** A (Conclusão explícita pelo cliente via API) — aprovada pelo usuário em 2026-12-23, seguindo a Recommendation.

**Revisions:**
- 2026-12-23 — Rota de conclusão passa de `POST /videos/:id/upload/complete` para `POST /videos/:slug/upload/complete`. Rationale: o TD-09 rejeitou expor a PK UUID e o `slug` existe desde o pré-cadastro; ver a revisão do TD-09 (fecha IC-3).

---

## TD-04: Object Storage Layout & Endpoint Exposure

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** O storage guarda o arquivo original e a thumbnail gerada. Decide-se a organização de buckets e chaves e como os endpoints são expostos. Há uma restrição técnica relevante: URLs pré-assinadas SigV4 incluem o host na assinatura. Dentro da rede do Compose o storage responde em `http://minio:9000`, mas um cliente no host/navegador o alcança em `http://localhost:9000`. API e worker precisam do endpoint interno, e as URLs entregues ao cliente precisam do endpoint público. Isso é contrato entre env, `compose.yaml` e código.

**Options:**

### Option A: Bucket único privado, chaves por `videoId`, endpoints interno e público separados
- Um bucket (ex.: `streamtube-videos`) privado, com chaves `videos/{videoId}/original` e `videos/{videoId}/thumbnail.jpg`. O nome enviado pelo usuário nunca entra na chave (fica só como metadado no banco). Duas variáveis: `S3_ENDPOINT` (interno, usado para operações) e `S3_PUBLIC_ENDPOINT` (usado só para assinar URLs entregues ao cliente). Nos testes que rodam dentro do container, `S3_PUBLIC_ENDPOINT` aponta para o host interno.
- **Pros:** Chaves determinísticas: o worker regrava a mesma chave de thumbnail em retentativas (idempotente). Nenhum objeto público, todo acesso passa por URL pré-assinada emitida após autorização. Uma política e um lifecycle só. Sem path traversal nem colisão por nome de arquivo.
- **Cons:** Duas variáveis de endpoint para manter coerentes. Thumbnails e vídeos compartilham políticas de bucket (sem regras de retenção distintas por tipo).

### Option B: Dois buckets (`videos` privado + `thumbnails` público-leitura)
- Vídeos num bucket privado acessado por URL pré-assinada; thumbnails num bucket com leitura anônima, servidas por URL estável.
- **Pros:** Thumbnails cacheáveis por CDN com URL fixa. Políticas de lifecycle independentes por tipo.
- **Cons:** Expõe publicamente thumbnails de vídeos que, nesta fase, são rascunhos (a publicação só existe na Fase 04). Duas configurações de bucket e de políticas para criar e testar. A otimização de CDN não é requisito da fase.

**Recommendation:** **Option A (bucket único privado + endpoints interno/público)**. Ser privado por padrão casa com o fato de todo vídeo da Fase 03 ser um rascunho. As chaves por `videoId` dão idempotência ao worker. A separação interno/público é obrigatória de qualquer forma para as URLs pré-assinadas funcionarem dentro e fora da rede do Compose. Um bucket público de thumbnails pode ser reavaliado na Fase 04/05, quando houver visibilidade pública.

**Decision:** A (Bucket único privado, chaves por `videoId`, endpoints interno e público separados) — aprovada pelo usuário em 2026-12-23, seguindo a Recommendation.

**Revisions:**
- 2026-12-23 — Prefixo de chave configurável por env: `S3_KEY_PREFIX` (default vazio), aplicado antes do layout fixo, resultando em `{S3_KEY_PREFIX}videos/{videoId}/original` e `{S3_KEY_PREFIX}videos/{videoId}/thumbnail.jpg`; com o default, as chaves continuam `videos/{videoId}/original` e `videos/{videoId}/thumbnail.jpg`. As suítes de teste sobrescrevem o prefixo. Rationale: torna possível o isolamento por suíte do TD-12 sem mudar o layout de produção (fecha IC-4, opção a).

---

## TD-05: S3 Client Library

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** API e worker precisam de: criar, listar, concluir e abortar multipart; assinar URLs (`UploadPart`, `GetObject` com `ResponseContentDisposition`); `HeadObject`; `PutObject` (thumbnail). O storage local é MinIO e o de produção é S3.

**Options:**

### Option A: AWS SDK for JavaScript v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`)
- SDK oficial modular da AWS. Com `endpoint` customizado + `forcePathStyle: true`, fala com MinIO.
- **Pros:** É o cliente "nativo" do destino de produção (S3), então trocar MinIO por S3 é só mudar env. Cobertura completa das operações multipart e do presigner. Tipagem TypeScript forte. Amplamente documentado.
- **Cons:** Pacotes relativamente grandes. API verbosa (padrão `Command`).

### Option B: MinIO JavaScript SDK (`minio`)
- Cliente oficial da MinIO, compatível com S3.
- **Pros:** API mais enxuta (`presignedPutObject`, `fPutObject`). Leve.
- **Cons:** As URLs pré-assinadas por parte de multipart não são API de primeira classe (o SDK abstrai o multipart internamente, o que conflita com TD-02). Acopla o código ao fornecedor do ambiente local, cujo projeto community entrou em modo de manutenção em dez/2025 (ver TD-06), um risco de manutenção.

**Recommendation:** **Option A (AWS SDK v3)**. Expõe as primitivas de multipart exigidas por TD-02 e é o cliente do ambiente de produção, então MinIO vira um detalhe de ambiente, não de código. O risco do fornecedor local também pesa contra acoplar o código ao SDK da MinIO.

**Decision:** A (AWS SDK for JavaScript v3) — aprovada pelo usuário em 2026-12-23, seguindo a Recommendation.

**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

**Revisions:**
- 2026-12-23 — Bibliotecas fixadas: `@aws-sdk/client-s3@3.1197.0` e `@aws-sdk/s3-request-presigner@3.1197.0`, sempre na mesma versão. Rationale: os pacotes do SDK v3 são lançados em conjunto, e versões desalinhadas entre o client e o presigner geram tipos de `Command`/middleware incompatíveis (fecha IC-1).

---

## TD-06: Local S3-Compatible Server Image (Compose)
<!-- status: superseded-by: phase-03-videos/TD-13 -->

**Scope:** Repo-wide

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** O enunciado indica MinIO localmente. Fato relevante levantado na pesquisa: em out/2025 a MinIO deixou de publicar imagens Docker e binários da edição community, e em dez/2025 o repositório `minio/minio` entrou em modo de manutenção (distribuição apenas como código-fonte). As imagens já publicadas continuam disponíveis no Docker Hub, mas sem novas versões. A escolha afeta `compose.yaml`, a criação do bucket no bootstrap e a reprodutibilidade do ambiente do avaliador.

**Options:**

### Option A: Última imagem oficial `minio/minio` com tag fixa (pinned)
- Usar a última release publicada (ex.: `minio/minio:RELEASE.2025-09-07T16-13-09Z`) com tag imutável, mais um serviço one-shot `minio/mc` (tag fixa) que cria o bucket.
- **Pros:** Alinhado literalmente ao enunciado e ao diagrama ("S3 or MinIO"). Imagem conhecida, com console web. A tag fixa garante reprodutibilidade.
- **Cons:** Sem atualizações de segurança futuras: aceitável para dev/test local, não para produção (que usa S3, conforme o enunciado).

### Option B: Imagem MinIO mantida por terceiros (ex.: Chainguard `cgr.dev/chainguard/minio`)
- Build do mesmo código MinIO mantido por terceiro, com patches.
- **Pros:** Continua recebendo correções. Mesma API e comportamento do MinIO.
- **Cons:** O tier gratuito costuma oferecer só a tag `latest` (não fixável), o que prejudica a reprodutibilidade. Dependência de um registry de terceiro.

### Option C: Outro servidor S3-compatível (SeaweedFS, Garage, RustFS)
- Substituir o MinIO por um projeto S3-compatível ativamente mantido.
- **Pros:** Manutenção ativa e licenças permissivas.
- **Cons:** Diverge do que o enunciado e o diagrama indicam. A compatibilidade com multipart pré-assinado e presigner varia por projeto e precisa de validação própria. Menos material de referência.

**Recommendation:** **Option A (última `minio/minio` com tag fixa)**. O storage local é ferramenta de desenvolvimento/teste e não vai para produção (lá é S3), então o fim das atualizações não é risco operacional para o projeto. A tag fixa garante que o avaliador suba exatamente o mesmo ambiente. Como o código depende só da API S3 (TD-05), migrar para C no futuro é troca de imagem no Compose.

**Decision:** A (Última imagem oficial `minio/minio` com tag fixa) — aprovada pelo usuário em 2026-12-23, seguindo a Recommendation.

---

## TD-07: Video Worker Runtime & FFmpeg Integration

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** O diagrama define um container "Video Worker (FFmpeg)" separado da API, que consome a fila, lê e grava no storage e atualiza o banco. Decide-se: (1) onde o código do worker vive e como roda; (2) como ele invoca FFmpeg/ffprobe; (3) como lê o arquivo de origem de até 10GB. Depende de TD-01.

**Options:**

### Option A: Worker NestJS standalone no mesmo projeto, binários do sistema via `child_process`, leitura por URL pré-assinada
- Segundo entrypoint em `nestjs-project/` (`NestFactory.createApplicationContext`, sem HTTP) que registra só o processor BullMQ, rodando como serviço `video-worker` no Compose a partir da **mesma imagem** com FFmpeg instalado via `apt`. O worker gera uma URL GET pré-assinada interna e roda `ffprobe -print_format json -show_format -show_streams <url>` e `ffmpeg -ss <t> -i <url> -frames:v 1 thumb.jpg` via `execFile` (sem shell). O FFmpeg lê por HTTP com requisições Range: só o cabeçalho/índice e o trecho do frame são baixados, não os 10GB.
- **Pros:** Reaproveita entidades, config (Joi/`registerAs`), TypeORM e convenções de teste da API, sem duplicar o modelo de dados. Isola a carga de CPU num processo e container próprios, escaláveis à parte. Sem wrapper de terceiros (o `fluent-ffmpeg`, wrapper Node mais difundido, está deprecated/arquivado). Sem disco temporário de 10GB nem tempo de download completo.
- **Cons:** A imagem de dev fica maior (FFmpeg), e a API também a carrega. Arquivos com o índice (`moov`) no fim fazem o FFmpeg dar seeks extras por Range (funciona, só com mais requisições). Parsear stdout/JSON do ffprobe é código próprio.

### Option B: Worker no mesmo projeto, baixando o original para volume temporário
- Mesmo runtime da Option A, mas o worker faz o download completo do objeto para um volume (`/tmp`) antes de rodar ffprobe/ffmpeg localmente.
- **Pros:** O FFmpeg opera sobre arquivo local, com comportamento previsível para qualquer container (inclusive `moov` no fim). Facilita uma futura transcodificação, que precisa do arquivo inteiro.
- **Cons:** Para extrair metadados e um frame, baixa até 10GB por job: minutos de I/O e um volume de disco proporcional ao maior upload. Exige limpeza garantida do temporário em falhas. Transcodificação não é requisito desta fase.

### Option C: Processor BullMQ dentro do processo da API
- Registrar o `@Processor` no próprio app HTTP.
- **Pros:** Um container a menos. Configuração mínima.
- **Cons:** FFmpeg disputa CPU e memória com as requisições HTTP, o que contraria "sem bloquear o usuário" e o container separado do diagrama. Não escala worker e API de forma independente.

**Recommendation:** **Option A**. Atende ao container separado do diagrama sem duplicar código de domínio e invoca FFmpeg diretamente (sem dependência abandonada). A leitura por Range sobre URL pré-assinada evita copiar 10GB para extrair metadados e um frame. Parâmetros propostos:
- frame da thumbnail em `min(1s, duração/2)`, para não pegar o primeiro quadro (frequentemente preto) e funcionar em vídeos curtos;
- saída JPEG com largura de 1280px, mantendo a proporção;
- timeout por execução do FFmpeg configurável via env.

**Decision:** A (Worker NestJS standalone no mesmo projeto, binários do sistema via `child_process`, leitura por URL pré-assinada) — aprovada pelo usuário em 2026-12-23, seguindo a Recommendation.

**Revisions:**
- 2026-12-23 — Saída persistida do processamento: colunas tipadas `duration_seconds` (numeric, 3 casas decimais), `width` (int), `height` (int) e `size_bytes` (bigint, tamanho real obtido via `HeadObject` na conclusão), mais `metadata` (jsonb) com um resumo normalizado do ffprobe: `container` (`format_name`), `bit_rate`, `video_codec`, `frame_rate` e `audio_codec` (nullable). A saída bruta do ffprobe não é persistida. Rationale: colunas tipadas para o que as Fases 04/07 vão exibir e ordenar, e jsonb para o resto sem churn de schema (fecha AMB-1).
- 2026-12-23 — FFmpeg/ffprobe vêm do `apt` do Debian na imagem `node:25.6.0-slim` (sem lib npm); a versão exata do pacote é conferida na SI de implementação. Rationale: registra o pin não-npm do runtime do worker (IC-1).
- 2026-12-23 — Timeout de execução do FFmpeg/ffprobe: `FFMPEG_TIMEOUT_MS`, default `120000` (2 min) por execução. Rationale: ffprobe lê só cabeçalho/índice e a thumbnail lê um único frame via Range, então 2 min cobrem com folga arquivos de até 10GB com `moov` no fim; estourar o timeout é falha transitória, sujeita às retentativas do TD-08.

---

## TD-08: Video Status Lifecycle, Failure Handling & Job Delivery Guarantees

**Scope:** Backend

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** O vídeo é pré-cadastrado como rascunho ao iniciar o upload e deve refletir no banco o ciclo `draft → processing → ready | failed`. Decide-se o que acontece em falhas transitórias (rede, storage) e permanentes (arquivo que não é vídeo), e como garantir que todo vídeo em `processing` tenha um job, dado que Postgres e Redis não compartilham transação (TD-01). **Nota de fronteira com a Fase 04:** `status` aqui é o estado **técnico de processamento**. O fluxo editorial "rascunho → publicação" e a visibilidade (público/unlisted) da Fase 04 devem ser modelados num campo próprio na Fase 04, sem reaproveitar este enum.

**Options:**

### Option A: Enum de 4 estados + retentativas BullMQ + falha terminal registrada + reconciliação
- Estados: `draft` (criado no início do upload) → `processing` (após `complete`) → `ready` (metadados + thumbnail gravados) | `failed`.
- O job usa `jobId = videoId` (deduplica reenvios) com `attempts` (ex.: 3) e backoff exponencial. O worker é idempotente: se o vídeo já está `ready`, ignora o job; a chave da thumbnail é determinística.
- Erro permanente (ffprobe não acha stream de vídeo) falha sem retentar (`UnrecoverableError`). Esgotadas as tentativas, grava `status = failed` + `failure_reason`.
- Sequência na conclusão: atualiza para `processing` no banco **e depois** enfileira. Se o enfileiramento falhar, a requisição responde erro e um novo `complete` é idempotente (re-enfileira com o mesmo `jobId`).
- **Pros:** Estados exatamente os pedidos pelo enunciado, com motivo da falha auditável no banco. Cobre falhas transitórias e permanentes com primitivas nativas do BullMQ. Deduplicação e idempotência eliminam processamento duplo.
- **Cons:** Há uma janela (crash entre o commit e o enqueue) em que um vídeo fica `processing` sem job. É mitigada pelo `complete` idempotente, não eliminada. Reprocessar um `failed` exige um caminho explícito (endpoint/rotina), não incluído por padrão.

### Option B: Mesmo ciclo + Transactional Outbox
- Na conclusão, grava na mesma transação o status `processing` e uma linha em `outbox`. Um relay publica os pendentes no BullMQ e marca como enviados.
- **Pros:** Garantia forte: nenhum vídeo `processing` fica sem job, nem após crash.
- **Cons:** Tabela, relay (polling) e testes a mais, ou seja, infraestrutura significativa para um único tipo de evento. O ganho real sobre a Option A é pequeno, porque o gatilho já é uma chamada idempotente do cliente.

### Option C: Estados granulares (`draft`, `uploaded`, `queued`, `processing`, `ready`, `failed`)
- Cada etapa técnica vira um estado persistido.
- **Pros:** Observabilidade fina do pipeline.
- **Cons:** Diverge do ciclo pedido. Multiplica transições a validar e testar sem requisito que as exija. Informação de fila (`queued`) duplicaria o estado do BullMQ no banco.

**Recommendation:** **Option A**. Entrega o ciclo pedido com tratamento de falha completo usando só as primitivas da fila escolhida (attempts, backoff, `UnrecoverableError`, `jobId`). O `complete` idempotente cobre a janela de inconsistência sem o custo de um outbox. O outbox (Option B) fica registrado como evolução caso surjam produtores assíncronos de jobs sem retry do cliente.

**Decision:** A (Enum de 4 estados + retentativas BullMQ + falha terminal registrada + reconciliação) — aprovada pelo usuário em 2026-12-23, seguindo a Recommendation.

**Revisions:**
- 2026-12-23 — Parâmetros do job fixados: `attempts: 3`, `backoff: { type: 'exponential', delay: 10000 }` (10s, 20s), `removeOnComplete: { age: 86400, count: 1000 }` e `removeOnFail: { age: 604800 }` (falhas retidas 7 dias para diagnóstico). Rationale: 3 tentativas absorvem indisponibilidades curtas de storage e rede sem segurar um vídeo inválido por muito tempo (erros permanentes já saem via `UnrecoverableError`); a retenção limita a memória do Redis (`noeviction`, revisão do TD-01) e mantém o histórico de falhas auditável junto com o `failure_reason` no banco.

---

## TD-09: Unique Video URL Identifier

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** O plano pede "uma URL curta e única que nunca conflite com outro vídeo" (Pontos de Atenção). O identificador vira parte das rotas da API e, no futuro, das URLs do frontend (Fases 05/07). Logo, é contrato público e imutável. A PK das tabelas existentes é UUID.

**Options:**

### Option A: ID curto aleatório base62 (11 caracteres) via `crypto`, com unique constraint + retry
- Gera 11 caracteres de `[A-Za-z0-9]` com `crypto.randomInt`/`randomBytes` (≈65 bits de entropia), coluna `slug` `UNIQUE`. Em violação de unicidade (probabilidade desprezível), gera de novo (retry limitado).
- **Pros:** Curto, URL-safe, não enumerável, sem relação com ordem de criação. Sem dependência nova (`crypto` nativo; evita o `nanoid` v5, que é ESM-only, num projeto CommonJS). A unicidade é garantida pelo banco, não pela sorte.
- **Cons:** Requer o caminho de retry em colisão (simples, testável).

### Option B: Usar o UUID (PK) na URL
- **Pros:** Zero código e unicidade garantida.
- **Cons:** 36 caracteres não atendem "URL curta". Expõe a PK interna como identificador público.

### Option C: Sqids/Hashids sobre uma sequência numérica
- Codifica um `bigint` sequencial em string curta reversível.
- **Pros:** Curto e determinístico, sem colisão por construção.
- **Cons:** Reversível com o alfabeto, o que expõe ordem e volume de vídeos (enumerável). Exige uma sequência extra além da PK UUID. Adiciona dependência.

### Option D: Slug derivado do título + sufixo
- **Pros:** Legível e bom para SEO.
- **Cons:** O título é editável na Fase 04, então a URL mudaria ou ficaria inconsistente com o título. Na Fase 03 o título inicial é o nome do arquivo.

**Recommendation:** **Option A (base62 de 11 caracteres via `crypto`)**. É a única opção ao mesmo tempo curta, não enumerável, imutável e sem dependência, com a garantia de "nunca conflitar" delegada à constraint `UNIQUE` do PostgreSQL, como pede o Ponto de Atenção.

**Decision:** A (ID curto aleatório base62 de 11 caracteres via `crypto`, com unique constraint + retry) — aprovada pelo usuário em 2026-12-23, seguindo a Recommendation.

**Revisions:**
- 2026-12-23 — Todas as rotas HTTP `/videos/...` usam o `slug` como identificador de path: `POST /videos` (inicia e devolve o `slug`), `POST /videos/:slug/upload/parts`, `POST /videos/:slug/upload/complete`, `GET /videos/:slug`, `GET /videos/:slug/stream` e `GET /videos/:slug/download`. A PK UUID continua interna: FK no banco, `jobId` do BullMQ e chaves de storage `videos/{videoId}/...`. Rationale: o TD-09 rejeitou expor a PK, e o `slug` existe desde o pré-cadastro, então também está disponível para as rotas de upload (fecha IC-3; refletido nas revisões do TD-02 e do TD-03, enquanto o TD-10 já usava `:slug`).

---

## TD-10: Streaming & Download Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** O vídeo deve começar a tocar sem download completo, e o usuário deve poder baixá-lo. O diagrama já indica "Frontend → Object Storage: Streams (HTTPS)". A forma de entrega define o contrato HTTP consumido pelo player (Fase 05) e pelo botão de download. Depende de TD-04 e TD-11.

**Options:**

### Option A: API autoriza e redireciona (302) para URL GET pré-assinada
- `GET /videos/:slug/stream` → 302 para uma URL pré-assinada de curta duração. O storage atende requisições `Range` com `206 Partial Content` nativamente. `GET /videos/:slug/download` → 302 para URL pré-assinada com `ResponseContentDisposition=attachment; filename="..."`.
- **Pros:** Bytes de vídeo nunca passam pela API, o que segue o diagrama. Range/206, seek e retomada de download são do S3/MinIO (implementação madura). `<video>` e navegadores seguem 302 transparentemente. Em produção, encaixa diretamente num CDN.
- **Cons:** A URL pré-assinada pode ser compartilhada durante sua validade (mitigado com expiração curta, ex.: 15min). Os testes precisam seguir o redirect até o storage para verificar o 206.

### Option B: API faz proxy de Range
- A API lê o header `Range`, chama `GetObject` com o mesmo range e repassa o stream com `206`, `Content-Range` e `Accept-Ranges`.
- **Pros:** URL estável e sem segredo, e autorização em toda requisição. O storage nunca fica exposto ao cliente.
- **Cons:** Todo o tráfego de reprodução e download atravessa a API, o mesmo problema de carga evitado no upload. Reimplementa o parsing de Range e os casos de borda (`416`, ranges abertos). Contraria a seta do diagrama.

### Option C: HLS/DASH (transcodificação em segmentos + manifest)
- O worker transcodifica para segmentos `.ts`/`.m4s` + `.m3u8`, e o player consome streaming adaptativo.
- **Pros:** Bitrate adaptativo e o padrão de plataformas de vídeo em produção.
- **Cons:** Transcodificar até 10GB é ordens de magnitude mais caro que extrair metadados + frame. Multiplica o storage. Exige player com suporte a HLS. Nada no escopo da fase pede bitrate adaptativo: progressive download com Range já atende "sem necessidade de download completo".

**Recommendation:** **Option A (302 para URL pré-assinada)**. Satisfaz streaming (Range/206 nativo do storage) e download (`Content-Disposition: attachment`) sem que um byte de vídeo passe pela API, coerente com a decisão de upload (TD-02) e com o diagrama. HLS (Option C) fica como evolução fora do escopo.

**Decision:** A (API autoriza e redireciona 302 para URL GET pré-assinada) — aprovada pelo usuário em 2026-12-23, seguindo a Recommendation.

---

## TD-11: Access Policy for Stream/Download in Phase 03

**Scope:** Backend

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** O guard JWT é global e só `@Public()` libera rotas anônimas (phase-02-auth/TD-02). Acesso anônimo à visualização é capability da **Fase 05**, e visibilidade público/unlisted e publicação são da **Fase 04**. Nesta fase todo vídeo é um rascunho técnico. É preciso decidir quem pode obter as URLs de stream/download agora, sem antecipar regras de fases futuras.

**Options:**

### Option A: Somente o dono do canal (autenticado), e só para vídeos `ready`
- Stream e download exigem JWT, e o vídeo precisa pertencer ao canal do usuário. Para quem não é dono, a resposta é `404` (não revela existência). Vídeo que não está `ready` responde `409 VIDEO_NOT_READY`.
- **Pros:** Coerente com "rascunho": nada é exposto antes do fluxo de publicação da Fase 04. Reusa o guard global sem exceções. A Fase 04/05 relaxa a regra (público/unlisted/anônimo) de forma aditiva.
- **Cons:** Não há como demonstrar acesso anônimo nesta fase (não é capability dela).

### Option B: Público via URL única para vídeos `ready`
- Rotas `@Public()`: quem tem o slug assiste e baixa.
- **Pros:** Já antecipa o comportamento "unlisted via link".
- **Cons:** Expõe rascunhos publicamente, o que contradiz o fluxo de publicação da Fase 04. Antecipa regra de visibilidade sem a modelagem (campo de visibilidade) que é escopo da Fase 04.

**Recommendation:** **Option A (dono do canal, apenas vídeos `ready`)**. Mantém a fase dentro do seu escopo e trata o vídeo como o rascunho que ele é. A abertura para público, unlisted e anônimo fica com a Fase 04 (visibilidade) e a Fase 05 (acesso anônimo), como mudança aditiva na matriz de autorização.

**Decision:** A (Somente o dono do canal, apenas vídeos `ready`) — aprovada pelo usuário em 2026-12-23, seguindo a Recommendation.

**Revisions:**
- 2026-12-23 — A Fase 03 entrega um `GET /videos/:slug` mínimo, só para o dono, que devolve uma visão sem `id`: `slug`, `title`, `status`, `failure_reason` (quando `failed`), `duration_seconds`, `width`, `height`, `size_bytes`, `metadata`, `created_at` e `thumbnail_url` (GET pré-assinado de curta duração, só quando `status=ready`). Para quem não é dono, a resposta é `404` (igual a stream/download). Não há endpoint de listagem (painel e listagem do canal são da Fase 04). Rationale: o dono precisa consultar o status (polling) e os resultados do processamento para o ciclo assíncrono ser observável (fecha AMB-2, opção a).
- 2026-12-23 — Os controllers de vídeo (`VideoUploadsController` e `VideosController`) usam `@SkipThrottle()` no nível da classe. Rationale: o `ThrottlerGuard` do `AuthModule` é registrado como `APP_GUARD` e por isso vale para a aplicação inteira (10 req/min); o rate limit do phase-02-auth/TD-08 existe para os endpoints de autenticação (capability de login). Rotas de vídeo autenticadas e restritas ao dono precisam de várias chamadas legítimas por upload (assinatura de partes, polling do status de processamento), que esse limite bloquearia.

---

## TD-12: Testing Strategy for Storage, Queue and Worker

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de armazenamento de arquivos (vídeos e thumbnails)", "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** As regras do projeto exigem testes de integração contra serviços reais (`*.integration-spec.ts`) e e2e via supertest, rodando no container com `--runInBand`. O desafio exige que fila, worker e storage "sejam exercitados pelos testes". Decide-se como os testes obtêm a infra e os arquivos de vídeo, e como isolam estado entre suítes. Isso envolve `compose.yaml`, a imagem com FFmpeg, o `.env` de teste e os helpers de teste.

**Options:**

### Option A: Serviços reais do Compose + fixture de vídeo minúscula versionada + isolamento por prefixo
- Os testes usam o MinIO e o Redis do Compose (hosts `minio`/`redis`). Uma fixture MP4 de poucos KB (gerada uma vez com `ffmpeg -f lavfi -i testsrc=duration=2`) é versionada em `test/fixtures/`, mais uma fixture "não vídeo" para o caminho de falha. O isolamento usa nome de fila e prefixo de chave por suíte, com limpeza de objetos e jobs no `afterAll`. O caminho de 10GB é coberto por teste do contrato (cálculo de partes, limites, validação do tamanho declarado e do `HeadObject`), sem trafegar 10GB.
- **Pros:** Cumpre a regra do projeto e do enunciado (infra real, sem mocks do que dá para rodar). Rápido: a fixture tem KB. Determinístico e sem dependência de rede externa.
- **Cons:** Os testes exigem a stack do Compose de pé (já é verdade para o Postgres). Exige FFmpeg também na imagem que roda os testes (resolvido pela imagem compartilhada do TD-07).

### Option B: Testcontainers (sobe MinIO/Redis por suíte)
- **Pros:** Isolamento total por suíte.
- **Cons:** Exige acesso ao Docker de dentro do container de testes (socket montado / DinD), o que diverge do modelo atual do projeto, em que os testes usam os serviços do Compose. É mais lento.

### Option C: Mocks do S3/fila em integração (ex.: `aws-sdk-client-mock`) e FFmpeg stubado
- **Pros:** Testes rápidos sem infra.
- **Cons:** Viola a regra "não mocke o que dá para testar de verdade com a infra do Compose". Não detecta problemas reais de assinatura (host do presigned URL), de Range nem de parsing do ffprobe.

**Recommendation:** **Option A**. É o modelo que o projeto já usa com o Postgres, estendido aos novos serviços, e o único que exercita de fato presigned multipart, a fila e o FFmpeg, como exigido. Mocks ficam restritos aos testes unitários (`*.spec.ts`), conforme `.claude/rules/nestjs-testing.md`.

**Decision:** A (Serviços reais do Compose + fixture de vídeo minúscula versionada + isolamento por prefixo) — aprovada pelo usuário em 2026-12-23, seguindo a Recommendation.

**Revisions:**
- 2026-12-23 — Não existe driver de storage em filesystem local: os testes de integração e e2e rodam contra o MinIO e o Redis do Compose. O testing guide (`references/external-systems.md`: storage em fs local, fila "TBD") está desatualizado para esta fase, e o TD-12 prevalece na Fase 03. A atualização do guia é uma tarefa de follow-up separada e fora do escopo (CLAUDE.md, Scope Limits). Rationale: um driver de fs local não emite URLs pré-assinadas de multipart, então TD-02 e TD-10 ficariam sem teste (fecha IC-2).
- 2026-12-23 — Isolamento por suíte concretizado: cada suíte sobrescreve `VIDEO_PROCESSING_QUEUE` (revisão do TD-01) e `S3_KEY_PREFIX` (revisão do TD-04). Os testes de processamento ponta a ponta rodam o processor do worker in-process (Nest testing module) ligado à fila de teste, então o `video-worker` do Compose nunca consome jobs de teste. Rationale: torna executável o isolamento por "nome de fila e prefixo de chave por suíte" (fecha IC-4, opção a).

---

## TD-13: Local S3-Compatible Server Image (Compose) — MinIO Fork

**Scope:** Repo-wide

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** Este TD supersede `phase-03-videos/TD-06`. A Option A do TD-06 ("última imagem oficial `minio/minio` com tag fixa", mais um one-shot `minio/mc` para criar o bucket) ficou inviável: em 2026-12-23 os repositórios `minio/minio` e `minio/mc` não existem mais no Docker Hub (`hub.docker.com/v2/repositories/minio/minio/` responde "object not found" e `docker pull minio/minio:RELEASE.2025-09-07T16-13-09Z` responde "repository does not exist"). `quay.io/minio/*` também recusa acesso anônimo (ver `library-refs.md`). O enunciado e o diagrama indicam MinIO localmente (produção usa S3). A escolha afeta `compose.yaml`, o bootstrap do bucket e a reprodutibilidade do ambiente do avaliador. O código depende só da API S3 via AWS SDK v3 (TD-05), então a troca é de imagem e de bootstrap, não de código de domínio.

**Options:**

### Option A: Fork comunitário `pgsty/minio` com tag de release fixa + bucket criado pela aplicação via AWS SDK v3
- Imagem `pgsty/minio:RELEASE.2026-08-04T00-00-00Z`: fork comunitário do `minio/minio` mantido pelo projeto Pigsty (~9,6M pulls no Docker Hub), multi-arch (há variantes `-arm64`). O bucket deixa de ser criado por uma imagem `mc`: API e worker o criam de forma idempotente no startup (`HeadBucket` → `CreateBucket` se ausente, tratando `BucketAlreadyOwnedByYou`/`BucketAlreadyExists` como sucesso, já que os dois processos podem subir juntos), e os helpers de teste fazem o mesmo. Existe uma imagem `pgsty/mc:RELEASE.2026-12-16T00-00-00Z`, mas ela **não** é usada.
- **Pros:** Continua sendo MinIO (mesmo código, mesma API e mesmo comportamento de multipart e presign), então segue alinhado ao enunciado e ao diagrama. A tag de release é fixável e legível, o que mantém a reprodutibilidade. Tirar o `mc` remove um serviço one-shot do Compose e uma segunda imagem de terceiro. O bootstrap pelo SDK vale igual para MinIO local e S3.
- **Cons:** Depende de um mantenedor comunitário em vez do fornecedor original (risco de continuidade, mitigado pela tag fixa e pelo código depender só da API S3). O bootstrap do bucket passa a ser código da aplicação, com teste próprio. O formato do healthcheck no Compose (quais binários a imagem traz) precisa ser conferido na implementação.

### Option B: Chainguard `chainguard/minio`
- Build do MinIO mantido pela Chainguard, com patches.
- **Pros:** Recebe correções de segurança. Mesma API do MinIO.
- **Cons:** O tier gratuito só publica `latest`/`latest-dev`, então fixar exige pin por digest (opaco e sem semântica de versão). A imagem é distroless, sem shell, o que complica o healthcheck no Compose. Depende de um registry de terceiro.

### Option C: Outro servidor S3-compatível (RustFS 1.1.0, SeaweedFS)
- Trocar o MinIO por um projeto S3-compatível mantido ativamente.
- **Pros:** Manutenção ativa e tags fixáveis.
- **Cons:** Não é MinIO, então diverge do enunciado, que nomeia MinIO. A compatibilidade com multipart pré-assinado, presign de `GetObject` com `ResponseContentDisposition` e Range varia por projeto e precisaria de validação própria.

**Recommendation:** **Option A (`pgsty/minio` com tag fixa + bucket via AWS SDK v3)**. É a única opção que mantém o MinIO do enunciado com uma tag de release fixável. Criar o bucket pela aplicação elimina a dependência de uma imagem `mc` e funciona igual contra S3. O storage local é só de dev/test, então o risco de um mantenedor comunitário é aceitável, e migrar para C no futuro continua sendo troca de imagem no Compose (TD-05).

**Decision:** A (`pgsty/minio:RELEASE.2026-08-04T00-00-00Z` + bucket criado de forma idempotente via AWS SDK v3, sem imagem `mc`) — decidida pelo usuário em 2026-12-23.

**Note:** Supersedes phase-03-videos/TD-06 (Option A inviável: `minio/minio` e `minio/mc` removidos do Docker Hub). Alternativas rejeitadas pelo usuário: Chainguard (só `latest`/`latest-dev`, pin só por digest, distroless sem shell) e RustFS/SeaweedFS (não são MinIO).

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Message Queue Technology | A — BullMQ + Redis (`@nestjs/bullmq`) | A |
| TD-02 | Cross-layer | Large-File Upload Protocol (até 10GB) | A — S3 Multipart com URLs pré-assinadas por parte | A |
| TD-03 | Backend | Upload Completion & Processing Trigger | A — Conclusão explícita via API | A |
| TD-04 | Backend | Object Storage Layout & Endpoint Exposure | A — Bucket único privado, chaves por `videoId`, endpoint interno/público | A |
| TD-05 | Backend | S3 Client Library | A — AWS SDK v3 | A |
| TD-06 | Repo-wide | Local S3-Compatible Server Image | A — Última `minio/minio` com tag fixa | A — superseded-by phase-03-videos/TD-13 |
| TD-07 | Backend | Video Worker Runtime & FFmpeg Integration | A — Worker Nest standalone, mesma imagem, `execFile` + leitura por URL pré-assinada | A |
| TD-08 | Backend | Video Status Lifecycle & Failure Handling | A — 4 estados + retries BullMQ + `failed` com motivo + `complete` idempotente | A |
| TD-09 | Cross-layer | Unique Video URL Identifier | A — base62 de 11 caracteres via `crypto` + `UNIQUE` | A |
| TD-10 | Cross-layer | Streaming & Download Delivery | A — 302 para URL pré-assinada (Range/206 nativo) | A |
| TD-11 | Backend | Access Policy for Stream/Download in Phase 03 | A — Somente dono, apenas vídeos `ready` | A |
| TD-12 | Backend | Testing Strategy for Storage, Queue and Worker | A — Serviços reais do Compose + fixture minúscula | A |
| TD-13 | Repo-wide | Local S3-Compatible Server Image — MinIO Fork | A — `pgsty/minio` com tag fixa + bucket via AWS SDK v3 | A |
