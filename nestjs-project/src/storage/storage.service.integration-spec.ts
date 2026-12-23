import { deleteTestPrefix, ensureTestBucket } from '../test/minio';
import { ConfigModule } from '@nestjs/config';
import { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import storageConfig from '../config/storage.config';
import { buildVideoKeys } from './storage-keys';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const PART_SIZE = 5 * 1024 * 1024;

describe('StorageService (integration)', () => {
  let app: INestApplicationContext;
  let storageService: StorageService;

  beforeAll(async () => {
    await ensureTestBucket();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    storageService = moduleRef.get(StorageService);
  });

  afterAll(async () => {
    await deleteTestPrefix();
    await app.close();
  });

  it('should upload a multipart object across two parts and read back its size', async () => {
    const key = buildVideoKeys('', randomUUID()).original;
    const uploadId = await storageService.createMultipartUpload(
      key,
      'video/mp4',
    );

    const partBuffers = [
      Buffer.alloc(PART_SIZE, 'a'),
      Buffer.alloc(PART_SIZE, 'b'),
    ];

    for (const [index, buffer] of partBuffers.entries()) {
      const partNumber = index + 1;
      const url = await storageService.signUploadPartUrl(
        key,
        uploadId,
        partNumber,
        3600,
      );
      const response = await fetch(url, { method: 'PUT', body: buffer });
      expect(response.status).toBe(200);
    }

    const uploadedParts = await storageService.listParts(key, uploadId);
    expect(uploadedParts).toHaveLength(2);
    expect(uploadedParts.map((part) => part.partNumber).sort()).toEqual([1, 2]);

    await storageService.completeMultipartUpload(
      key,
      uploadId,
      uploadedParts.map((part) => ({
        partNumber: part.partNumber,
        etag: part.etag,
      })),
    );

    const { contentLength } = await storageService.headObject(key);
    expect(contentLength).toBe(PART_SIZE * 2);
  }, 60000);

  it('should list parts across pagination', async () => {
    const key = buildVideoKeys('', randomUUID()).original;
    const uploadId = await storageService.createMultipartUpload(
      key,
      'video/mp4',
    );

    for (let partNumber = 1; partNumber <= 3; partNumber++) {
      const url = await storageService.signUploadPartUrl(
        key,
        uploadId,
        partNumber,
        3600,
      );
      const response = await fetch(url, {
        method: 'PUT',
        body: Buffer.alloc(PART_SIZE, String(partNumber)),
      });
      expect(response.status).toBe(200);
    }

    const uploadedParts = await storageService.listParts(key, uploadId);
    expect(uploadedParts).toHaveLength(3);

    await storageService.abortMultipartUpload(key, uploadId);
  }, 60000);

  it('should abort a multipart upload without error', async () => {
    const key = buildVideoKeys('', randomUUID()).original;
    const uploadId = await storageService.createMultipartUpload(
      key,
      'video/mp4',
    );

    await expect(
      storageService.abortMultipartUpload(key, uploadId),
    ).resolves.toBeUndefined();
  });

  it('should respond to a Range GET with 206 on a presigned URL', async () => {
    const key = buildVideoKeys('', randomUUID()).thumbnail;
    const body = Buffer.alloc(1000, 'x');
    await storageService.putObject(key, body, 'image/jpeg');

    const url = await storageService.signGetUrl(key, {
      client: 'public',
      expiresIn: 60,
    });
    const response = await fetch(url, {
      headers: { Range: 'bytes=0-99' },
    });

    expect(response.status).toBe(206);
    const buffer = Buffer.from(await response.arrayBuffer());
    expect(buffer).toHaveLength(100);
  });

  it('should reflect responseContentDisposition in the Content-Disposition header', async () => {
    const key = buildVideoKeys('', randomUUID()).original;
    await storageService.putObject(key, Buffer.alloc(10, 'y'), 'video/mp4');

    const url = await storageService.signGetUrl(key, {
      client: 'public',
      expiresIn: 60,
      responseContentDisposition: 'attachment; filename="clip.mp4"',
    });
    const response = await fetch(url);

    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="clip.mp4"',
    );
  });

  it('should allow ensureBucket to be called more than once without error', async () => {
    await expect(storageService.ensureBucket()).resolves.toBeUndefined();
    await expect(storageService.ensureBucket()).resolves.toBeUndefined();
  });
});
