import '../src/test/queue';
import { deleteTestPrefix, ensureTestBucket } from '../src/test/minio';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, Repository } from 'typeorm';
import { AppModule } from '../src/app.module';
import { Channel } from '../src/channels/entities/channel.entity';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import queueConfig from '../src/config/queue.config';
import storageConfig from '../src/config/storage.config';
import videoConfig from '../src/config/video.config';
import { MailService } from '../src/mail/mail.service';
import { QueueModule } from '../src/queue/queue.module';
import { StorageModule } from '../src/storage/storage.module';
import {
  cleanAllTables,
  createTestDataSource,
} from '../src/test/create-test-data-source';
import { User } from '../src/users/entities/user.entity';
import { FfmpegService } from '../src/video-processing/ffmpeg.service';
import { VIDEO_PROCESSING_QUEUE } from '../src/video-processing/video-processing.constants';
import { VideoProcessingProcessor } from '../src/video-processing/video-processing.processor';
import type { VideoProcessingJobData } from '../src/video-processing/video-processing.types';
import { Video } from '../src/videos/entities/video.entity';
import { VIDEO_STATUS } from '../src/videos/videos.constants';
import { VideosService } from '../src/videos/videos.service';

const FIXTURES_DIR = join(__dirname, '../src/test/fixtures/videos');
const PRODUCTION_QUEUE_NAME = 'video-processing';
const REDIS_HOST = process.env.REDIS_HOST ?? 'redis';
const REDIS_PORT = Number(process.env.REDIS_PORT ?? 6379);
const PROCESSING_TIMEOUT_MS = 30_000;
const PASSWORD = 'password123';

interface ErrorBody {
  error?: string;
}

interface VideoBody {
  slug: string;
  status: string;
  failure_reason: string | null;
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
  size_bytes: number | null;
  metadata: Record<string, unknown> | null;
  thumbnail_url: string | null;
}

interface InitiateBody {
  slug: string;
  status: string;
  part_size: number;
  part_count: number;
}

interface SignPartsBody {
  parts: { part_number: number; url: string }[];
  expires_in: number;
}

interface CompleteBody {
  slug: string;
  status: string;
}

interface TokenBody {
  access_token?: string;
}

async function closeQuietly(
  label: string,
  close: () => Promise<unknown>,
): Promise<void> {
  try {
    await close();
  } catch (error) {
    console.error(`Failed to close ${label} in afterAll`, error);
  }
}

describe('Video lifecycle (e2e)', () => {
  let app: INestApplication<App>;
  let workerModule: TestingModule;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let throttlerStorage: ThrottlerStorageService;
  let productionQueue: Queue<VideoProcessingJobData>;
  let userCounter = 0;

  beforeAll(async () => {
    await ensureTestBucket();

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(
      new DomainExceptionFilter(),
      new ValidationExceptionFilter(),
    );
    await app.init();

    dataSource = moduleFixture.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
    throttlerStorage =
      moduleFixture.get<ThrottlerStorageService>(ThrottlerStorage);

    // In-process worker consuming the suite's queue. The compose
    // `video-worker` only listens to the production queue name.
    workerModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, queueConfig, videoConfig],
        }),
        TypeOrmModule.forRoot(
          createTestDataSource([User, Channel, Video]).options,
        ),
        TypeOrmModule.forFeature([Video]),
        QueueModule,
        BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE }),
        StorageModule,
      ],
      providers: [VideosService, VideoProcessingProcessor, FfmpegService],
    }).compile();
    await workerModule.init();

    productionQueue = new Queue<VideoProcessingJobData>(PRODUCTION_QUEUE_NAME, {
      connection: { host: REDIS_HOST, port: REDIS_PORT },
    });
  });

  afterAll(async () => {
    // Each resource is closed independently: if one teardown step throws
    // (e.g. obliterating an already-empty queue), the rest must still run,
    // or whatever comes after it (the worker's DataSource/queue connection,
    // the app's HTTP server and DataSource) stays open and keeps Jest from
    // exiting.
    await closeQuietly('production queue', () => productionQueue.close());
    await closeQuietly('suite queue', () => {
      const suiteQueue: Queue = workerModule.get(
        getQueueToken(VIDEO_PROCESSING_QUEUE),
      );
      return suiteQueue.obliterate({ force: true });
    });
    await closeQuietly('worker module', () => workerModule.close());
    await closeQuietly('app', () => app.close());
    await closeQuietly('test storage prefix', () => deleteTestPrefix());
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    throttlerStorage.storage.clear();
  });

  async function registerAndLogin(): Promise<string> {
    const email = `owner_${++userCounter}_${Date.now()}@example.com`;
    const mailService = app.get(MailService);
    let confirmationToken = '';
    jest
      .spyOn(mailService, 'sendConfirmationEmail')
      .mockImplementationOnce((_email: string, _name: string, t: string) => {
        confirmationToken = t;
        return Promise.resolve();
      });

    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: PASSWORD })
      .expect(201);
    await request(app.getHttpServer())
      .get('/auth/confirm-email')
      .query({ token: confirmationToken })
      .expect(204);
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (login.body as TokenBody).access_token!;
  }

  async function initiate(
    token: string,
    filename: string,
    size: number,
    contentType = 'video/mp4',
  ): Promise<InitiateBody> {
    const res = await request(app.getHttpServer())
      .post('/videos')
      .set('Authorization', `Bearer ${token}`)
      .send({ filename, content_type: contentType, size_bytes: size })
      .expect(201);
    return res.body as InitiateBody;
  }

  async function uploadSingleObject(
    token: string,
    slug: string,
    content: Buffer,
  ): Promise<void> {
    const signed = await request(app.getHttpServer())
      .post(`/videos/${slug}/upload/parts`)
      .set('Authorization', `Bearer ${token}`)
      .send({ part_numbers: [1] })
      .expect(200);
    const { parts } = signed.body as SignPartsBody;
    expect(parts).toHaveLength(1);

    const put = await fetch(parts[0].url, {
      method: 'PUT',
      body: new Uint8Array(content),
    });
    expect(put.status).toBe(200);
  }

  async function complete(token: string, slug: string) {
    return request(app.getHttpServer())
      .post(`/videos/${slug}/upload/complete`)
      .set('Authorization', `Bearer ${token}`)
      .expect(202);
  }

  async function getVideo(token: string, slug: string): Promise<VideoBody> {
    const res = await request(app.getHttpServer())
      .get(`/videos/${slug}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return res.body as VideoBody;
  }

  async function waitForTerminalStatus(
    token: string,
    slug: string,
  ): Promise<VideoBody> {
    const deadline = Date.now() + PROCESSING_TIMEOUT_MS;
    let video = await getVideo(token, slug);
    while (
      video.status !== VIDEO_STATUS.READY &&
      video.status !== VIDEO_STATUS.FAILED
    ) {
      if (Date.now() > deadline) {
        throw new Error(
          `Video ${slug} still "${video.status}" after ${PROCESSING_TIMEOUT_MS}ms`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
      video = await getVideo(token, slug);
    }
    return video;
  }

  async function uploadAndProcess(
    token: string,
    filename: string,
  ): Promise<{ slug: string; content: Buffer }> {
    const content = readFileSync(join(FIXTURES_DIR, filename));
    const started = await initiate(token, filename, content.length);
    await uploadSingleObject(token, started.slug, content);
    await complete(token, started.slug);
    return { slug: started.slug, content };
  }

  describe('full cycle with sample.mp4', () => {
    it('uploads, processes to ready, then streams (206) and downloads', async () => {
      const token = await registerAndLogin();
      const content = readFileSync(join(FIXTURES_DIR, 'sample.mp4'));

      const started = await initiate(token, 'sample.mp4', content.length);
      expect(started.status).toBe(VIDEO_STATUS.DRAFT);
      expect(started.part_count).toBe(1);
      expect(started.slug).toMatch(/^[0-9A-Za-z]{11}$/);

      await uploadSingleObject(token, started.slug, content);

      const completed = await complete(token, started.slug);
      expect((completed.body as CompleteBody).status).toBe(
        VIDEO_STATUS.PROCESSING,
      );

      const video = await waitForTerminalStatus(token, started.slug);
      expect(video.status).toBe(VIDEO_STATUS.READY);
      expect(video.failure_reason).toBeNull();
      expect(video.duration_seconds).toBeGreaterThan(1);
      expect(video.duration_seconds).toBeLessThan(3);
      expect(video.width).toBe(320);
      expect(video.height).toBe(240);
      expect(video.size_bytes).toBe(content.length);
      expect(video.metadata).not.toBeNull();
      expect(video.thumbnail_url).toEqual(expect.any(String));

      const thumbnail = await fetch(video.thumbnail_url!);
      expect(thumbnail.status).toBe(200);
      const thumbnailBytes = Buffer.from(await thumbnail.arrayBuffer());
      expect(thumbnailBytes.length).toBeGreaterThan(0);
      // JPEG magic number
      expect(thumbnailBytes.subarray(0, 3).toString('hex')).toBe('ffd8ff');

      const stream = await request(app.getHttpServer())
        .get(`/videos/${started.slug}/stream`)
        .set('Authorization', `Bearer ${token}`)
        .redirects(0)
        .expect(302);
      const streamUrl = stream.headers['location'];
      expect(streamUrl).toEqual(expect.any(String));

      const ranged = await fetch(streamUrl, {
        headers: { Range: 'bytes=0-1023' },
      });
      expect(ranged.status).toBe(206);
      expect(ranged.headers.get('content-range')).toMatch(
        new RegExp(`^bytes 0-1023/${content.length}$`),
      );
      const rangedBytes = Buffer.from(await ranged.arrayBuffer());
      expect(rangedBytes.length).toBe(1024);
      expect(rangedBytes.equals(content.subarray(0, 1024))).toBe(true);

      const download = await request(app.getHttpServer())
        .get(`/videos/${started.slug}/download`)
        .set('Authorization', `Bearer ${token}`)
        .redirects(0)
        .expect(302);
      const downloadUrl = download.headers['location'];
      const downloaded = await fetch(downloadUrl);
      expect(downloaded.status).toBe(200);
      expect(downloaded.headers.get('content-disposition')).toMatch(
        /^attachment; filename="sample\.mp4"/,
      );
      const downloadedBytes = Buffer.from(await downloaded.arrayBuffer());
      expect(downloadedBytes.equals(content)).toBe(true);
    }, 60_000);

    it('does not enqueue the suite job on the production queue', async () => {
      const token = await registerAndLogin();
      const { slug } = await uploadAndProcess(token, 'sample.mp4');
      const video = await videoRepository.findOneByOrFail({ slug });

      await waitForTerminalStatus(token, slug);

      expect(await productionQueue.getJob(video.id)).toBeUndefined();
    }, 60_000);

    it('complete is idempotent while processing and once ready', async () => {
      const token = await registerAndLogin();
      const { slug } = await uploadAndProcess(token, 'sample.mp4');

      const again = await complete(token, slug);
      expect([VIDEO_STATUS.PROCESSING, VIDEO_STATUS.READY]).toContain(
        (again.body as CompleteBody).status,
      );

      await waitForTerminalStatus(token, slug);

      const afterReady = await complete(token, slug);
      expect((afterReady.body as CompleteBody).status).toBe(VIDEO_STATUS.READY);
      expect((await getVideo(token, slug)).status).toBe(VIDEO_STATUS.READY);
    }, 60_000);
  });

  describe('not a video', () => {
    it('ends as failed and exposes failure_reason', async () => {
      const token = await registerAndLogin();
      const { slug } = await uploadAndProcess(token, 'not-a-video.mp4');

      const video = await waitForTerminalStatus(token, slug);

      expect(video.status).toBe(VIDEO_STATUS.FAILED);
      expect(video.failure_reason).toEqual(expect.any(String));
      expect(video.failure_reason!.length).toBeGreaterThan(0);
      expect(video.thumbnail_url).toBeNull();

      const stream = await request(app.getHttpServer())
        .get(`/videos/${slug}/stream`)
        .set('Authorization', `Bearer ${token}`)
        .expect(409);
      expect((stream.body as ErrorBody).error).toBe('VIDEO_NOT_READY');

      // A failed upload cannot be completed again
      await request(app.getHttpServer())
        .post(`/videos/${slug}/upload/complete`)
        .set('Authorization', `Bearer ${token}`)
        .expect(409);
    }, 60_000);
  });

  describe('VIDEO_NOT_READY before processing finishes', () => {
    it.each(['stream', 'download'])(
      'GET /videos/:slug/%s returns 409 for a draft video',
      async (route) => {
        const token = await registerAndLogin();
        const started = await initiate(token, 'sample.mp4', 1024);

        const res = await request(app.getHttpServer())
          .get(`/videos/${started.slug}/${route}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(409);

        expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_READY');
      },
    );

    it.each(['stream', 'download'])(
      'GET /videos/:slug/%s returns 409 for a processing video',
      async (route) => {
        const token = await registerAndLogin();
        const started = await initiate(token, 'sample.mp4', 1024);
        await videoRepository.update(
          { slug: started.slug },
          { status: VIDEO_STATUS.PROCESSING },
        );

        const res = await request(app.getHttpServer())
          .get(`/videos/${started.slug}/${route}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(409);

        expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_READY');
      },
    );
  });

  describe('ownership and authentication', () => {
    it('returns 404 VIDEO_NOT_FOUND to a second user on every /videos/:slug route', async () => {
      const owner = await registerAndLogin();
      const other = await registerAndLogin();
      const { slug } = await uploadAndProcess(owner, 'sample.mp4');
      await waitForTerminalStatus(owner, slug);

      const calls: [string, string, object?][] = [
        ['get', `/videos/${slug}`],
        ['get', `/videos/${slug}/stream`],
        ['get', `/videos/${slug}/download`],
        ['post', `/videos/${slug}/upload/parts`, { part_numbers: [1] }],
        ['post', `/videos/${slug}/upload/complete`],
      ];

      for (const [method, path, body] of calls) {
        const req =
          method === 'get'
            ? request(app.getHttpServer()).get(path)
            : request(app.getHttpServer()).post(path).send(body);
        const res = await req
          .set('Authorization', `Bearer ${other}`)
          .redirects(0);
        expect([method, path, res.status]).toEqual([method, path, 404]);
        expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
      }
    }, 60_000);

    it('returns 404 VIDEO_NOT_FOUND for an unknown slug', async () => {
      const token = await registerAndLogin();

      const res = await request(app.getHttpServer())
        .get('/videos/doesnotexist')
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      expect((res.body as ErrorBody).error).toBe('VIDEO_NOT_FOUND');
    });

    it('returns 401 on every video route without a token', async () => {
      const calls: [string, string][] = [
        ['post', '/videos'],
        ['post', '/videos/someslug/upload/parts'],
        ['post', '/videos/someslug/upload/complete'],
        ['get', '/videos/someslug'],
        ['get', '/videos/someslug/stream'],
        ['get', '/videos/someslug/download'],
      ];

      for (const [method, path] of calls) {
        const res =
          method === 'get'
            ? await request(app.getHttpServer()).get(path).redirects(0)
            : await request(app.getHttpServer()).post(path).send({});
        expect([method, path, res.status]).toEqual([method, path, 401]);
      }
    });
  });

  describe('upload validation', () => {
    it('rejects a declared size above the limit with VIDEO_TOO_LARGE', async () => {
      const token = await registerAndLogin();

      const res = await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          filename: 'huge.mp4',
          content_type: 'video/mp4',
          size_bytes: 10 * 1024 ** 3 + 1,
        })
        .expect(400);

      expect((res.body as ErrorBody).error).toBe('VIDEO_TOO_LARGE');
    });

    it('rejects a non-video content type with VALIDATION_ERROR', async () => {
      const token = await registerAndLogin();

      const res = await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          filename: 'doc.pdf',
          content_type: 'application/pdf',
          size_bytes: 1024,
        })
        .expect(400);

      expect((res.body as ErrorBody).error).toBe('VALIDATION_ERROR');
    });

    it('returns 409 on complete when no part was uploaded', async () => {
      const token = await registerAndLogin();
      const started = await initiate(token, 'sample.mp4', 1024);

      await request(app.getHttpServer())
        .post(`/videos/${started.slug}/upload/complete`)
        .set('Authorization', `Bearer ${token}`)
        .expect(409);
    });
  });
});
