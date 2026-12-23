import { deleteTestPrefix, ensureTestBucket } from '../src/test/minio';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import { MailService } from '../src/mail/mail.service';
import { cleanAllTables } from '../src/test/create-test-data-source';

interface AuthResponseBody {
  access_token?: string;
  refresh_token?: string;
}

interface InitiateResponseBody {
  slug?: string;
  status?: string;
  part_size?: number;
  part_count?: number;
  error?: string;
}

interface SignPartsResponseBody {
  parts?: { part_number: number; url: string }[];
  expires_in?: number;
  uploaded_parts?: { part_number: number; size: number }[];
  error?: string;
}

interface CompleteResponseBody {
  slug?: string;
  status?: string;
  error?: string;
}

describe('Video uploads (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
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
  });

  afterAll(async () => {
    await deleteTestPrefix();
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  async function registerConfirmAndLogin(): Promise<string> {
    const email = `video_upload_${++userCounter}@example.com`;
    const password = 'password123';

    const authService = app.get(AuthService);
    const mailServiceInstance = (
      authService as unknown as { mailService: MailService }
    ).mailService;
    let capturedToken = '';
    jest
      .spyOn(mailServiceInstance, 'sendConfirmationEmail')
      .mockImplementationOnce((_e: string, _n: string, t: string) => {
        capturedToken = t;
        return Promise.resolve();
      });

    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password });
    await request(app.getHttpServer())
      .get('/auth/confirm-email')
      .query({ token: capturedToken });
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password });

    return (res.body as AuthResponseBody).access_token!;
  }

  describe('POST /videos', () => {
    it('returns 201 with a draft video and the part plan', async () => {
      const token = await registerConfirmAndLogin();

      const res = await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          filename: 'my-clip.mp4',
          content_type: 'video/mp4',
          size_bytes: 1024,
        })
        .expect(201);

      const body = res.body as InitiateResponseBody;
      expect(body.slug).toHaveLength(11);
      expect(body.status).toBe('draft');
      expect(body.part_count).toBe(1);
      expect(body.part_size).toBeGreaterThan(0);
    });

    it('returns 401 without an access token', async () => {
      await request(app.getHttpServer())
        .post('/videos')
        .send({
          filename: 'my-clip.mp4',
          content_type: 'video/mp4',
          size_bytes: 1024,
        })
        .expect(401);
    });

    it('returns 400 VALIDATION_ERROR for an unsupported content type', async () => {
      const token = await registerConfirmAndLogin();

      const res = await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          filename: 'my-clip.exe',
          content_type: 'application/octet-stream',
          size_bytes: 1024,
        })
        .expect(400);

      expect((res.body as InitiateResponseBody).error).toBe('VALIDATION_ERROR');
    });

    it('returns 400 VIDEO_TOO_LARGE when size_bytes exceeds the configured limit', async () => {
      const token = await registerConfirmAndLogin();

      const res = await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          filename: 'huge.mp4',
          content_type: 'video/mp4',
          size_bytes: 20_000_000_000,
        })
        .expect(400);

      expect((res.body as InitiateResponseBody).error).toBe('VIDEO_TOO_LARGE');
    });
  });

  describe('upload flow: parts and complete', () => {
    it('signs parts, accepts the upload and starts processing once all parts are in', async () => {
      const token = await registerConfirmAndLogin();

      const initiateRes = await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          filename: 'my-clip.mp4',
          content_type: 'video/mp4',
          size_bytes: 10,
        })
        .expect(201);
      const slug = (initiateRes.body as InitiateResponseBody).slug!;

      const signRes = await request(app.getHttpServer())
        .post(`/videos/${slug}/upload/parts`)
        .set('Authorization', `Bearer ${token}`)
        .send({ part_numbers: [1] })
        .expect(200);
      const signBody = signRes.body as SignPartsResponseBody;
      expect(signBody.parts).toHaveLength(1);
      expect(signBody.uploaded_parts).toHaveLength(0);

      const uploadResponse = await fetch(signBody.parts![0].url, {
        method: 'PUT',
        body: Buffer.alloc(10, 'x'),
      });
      expect(uploadResponse.status).toBe(200);

      const completeRes = await request(app.getHttpServer())
        .post(`/videos/${slug}/upload/complete`)
        .set('Authorization', `Bearer ${token}`)
        .expect(202);
      expect((completeRes.body as CompleteResponseBody).status).toBe(
        'processing',
      );

      const secondCompleteRes = await request(app.getHttpServer())
        .post(`/videos/${slug}/upload/complete`)
        .set('Authorization', `Bearer ${token}`)
        .expect(202);
      expect((secondCompleteRes.body as CompleteResponseBody).status).toBe(
        'processing',
      );
    }, 30000);

    it('returns 409 UPLOAD_INCOMPLETE when completing before all parts are uploaded', async () => {
      const token = await registerConfirmAndLogin();

      const initiateRes = await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          filename: 'my-clip.mp4',
          content_type: 'video/mp4',
          size_bytes: 10,
        })
        .expect(201);
      const slug = (initiateRes.body as InitiateResponseBody).slug!;

      const res = await request(app.getHttpServer())
        .post(`/videos/${slug}/upload/complete`)
        .set('Authorization', `Bearer ${token}`)
        .expect(409);
      expect((res.body as CompleteResponseBody).error).toBe(
        'UPLOAD_INCOMPLETE',
      );
    });

    it('returns 400 INVALID_PART_NUMBER for a part number beyond part_count', async () => {
      const token = await registerConfirmAndLogin();

      const initiateRes = await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          filename: 'my-clip.mp4',
          content_type: 'video/mp4',
          size_bytes: 10,
        })
        .expect(201);
      const slug = (initiateRes.body as InitiateResponseBody).slug!;

      const res = await request(app.getHttpServer())
        .post(`/videos/${slug}/upload/parts`)
        .set('Authorization', `Bearer ${token}`)
        .send({ part_numbers: [2] })
        .expect(400);
      expect((res.body as SignPartsResponseBody).error).toBe(
        'INVALID_PART_NUMBER',
      );
    });

    it('returns 404 VIDEO_NOT_FOUND when another user tries to sign parts', async () => {
      const ownerToken = await registerConfirmAndLogin();
      const otherToken = await registerConfirmAndLogin();

      const initiateRes = await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          filename: 'my-clip.mp4',
          content_type: 'video/mp4',
          size_bytes: 10,
        })
        .expect(201);
      const slug = (initiateRes.body as InitiateResponseBody).slug!;

      const res = await request(app.getHttpServer())
        .post(`/videos/${slug}/upload/parts`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ part_numbers: [1] })
        .expect(404);
      expect((res.body as SignPartsResponseBody).error).toBe('VIDEO_NOT_FOUND');
    });
  });
});
