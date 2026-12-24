import { readFileSync } from 'fs';
import { join } from 'path';
import { deleteTestPrefix, ensureTestBucket } from '../test/minio';
import { ConfigModule } from '@nestjs/config';
import { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import storageConfig from '../config/storage.config';
import { buildVideoKeys } from '../storage/storage-keys';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import { FfmpegService } from './ffmpeg.service';

const FIXTURES_DIR = join(__dirname, '../test/fixtures/videos');

describe('FfmpegService (integration)', () => {
  let app: INestApplicationContext;
  let storageService: StorageService;
  let sampleUrl: string;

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

    const key = buildVideoKeys('', randomUUID()).original;
    const buffer = readFileSync(join(FIXTURES_DIR, 'sample.mp4'));
    await storageService.putObject(key, buffer, 'video/mp4');
    sampleUrl = await storageService.signGetUrl(key, { client: 'internal' });
  });

  afterAll(async () => {
    await deleteTestPrefix();
    await app.close();
  });

  it('probes sample.mp4 and returns its duration and dimensions', async () => {
    const ffmpegService = new FfmpegService({
      ffmpegTimeoutMs: 15000,
    } as never);

    const info = await ffmpegService.probe(sampleUrl);

    expect(info.width).toBe(320);
    expect(info.height).toBe(240);
    expect(info.duration_seconds).toBeCloseTo(2, 1);
    expect(info.metadata.video_codec).toBe('h264');
    expect(info.metadata.audio_codec).toBe('aac');
  }, 30000);

  it('extracts a 1280px-wide JPEG thumbnail', async () => {
    const ffmpegService = new FfmpegService({
      ffmpegTimeoutMs: 15000,
    } as never);

    const buffer = await ffmpegService.extractThumbnail(sampleUrl, 1);

    expect(buffer.length).toBeGreaterThan(0);
    expect(buffer[0]).toBe(0xff);
    expect(buffer[1]).toBe(0xd8);
  }, 30000);

  it('aborts the process when the configured timeout elapses', async () => {
    const ffmpegService = new FfmpegService({ ffmpegTimeoutMs: 1 } as never);

    await expect(ffmpegService.probe(sampleUrl)).rejects.toThrow();
  }, 30000);
});
