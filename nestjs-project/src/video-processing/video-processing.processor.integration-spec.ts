import { readFileSync } from 'fs';
import { join } from 'path';
import '../test/queue';
import { deleteTestPrefix, ensureTestBucket } from '../test/minio';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Queue, QueueEvents } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { QueueModule } from '../queue/queue.module';
import { buildVideoKeys } from '../storage/storage-keys';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { VIDEO_STATUS } from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';
import { FfmpegService } from './ffmpeg.service';
import { VIDEO_PROCESSING_QUEUE } from './video-processing.constants';
import { VideoProcessingProcessor } from './video-processing.processor';
import type { VideoProcessingJobData } from './video-processing.types';

const ALL_ENTITIES = [User, Channel, Video];
const FIXTURES_DIR = join(__dirname, '../test/fixtures/videos');
const REDIS_HOST = process.env.REDIS_HOST ?? 'redis';
const REDIS_PORT = Number(process.env.REDIS_PORT ?? 6379);

describe('VideoProcessingProcessor (integration)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let userRepository: Repository<User>;
  let channelRepository: Repository<Channel>;
  let storageService: StorageService;
  let queue: Queue<VideoProcessingJobData>;
  let queueEvents: QueueEvents;

  beforeAll(async () => {
    await ensureTestBucket();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, queueConfig, videoConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        TypeOrmModule.forFeature([Video]),
        QueueModule,
        BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE }),
        StorageModule,
      ],
      providers: [VideosService, VideoProcessingProcessor, FfmpegService],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();

    dataSource = moduleRef.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
    userRepository = dataSource.getRepository(User);
    channelRepository = dataSource.getRepository(Channel);
    storageService = moduleRef.get(StorageService);
    queue = moduleRef.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    queueEvents = new QueueEvents(VIDEO_PROCESSING_QUEUE, {
      connection: { host: REDIS_HOST, port: REDIS_PORT },
    });
    await queueEvents.waitUntilReady();
  });

  afterAll(async () => {
    await queueEvents.close();
    await deleteTestPrefix();
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  let userCounter = 0;
  async function createChannel(): Promise<Channel> {
    const suffix = ++userCounter;
    const user = await userRepository.save(
      userRepository.create({
        email: `video_processor_${suffix}@example.com`,
        password: 'hashed',
      }),
    );
    return channelRepository.save(
      channelRepository.create({
        name: `Channel ${suffix}`,
        nickname: `vp_chan_${suffix}`,
        user_id: user.id,
      }),
    );
  }

  function keyPrefix(): string {
    return process.env.S3_KEY_PREFIX ?? '';
  }

  async function createVideo(
    filename: string,
    status: (typeof VIDEO_STATUS)[keyof typeof VIDEO_STATUS],
  ): Promise<Video> {
    const channel = await createChannel();
    const videoId = randomUUID();
    const buffer = readFileSync(join(FIXTURES_DIR, filename));
    const keys = buildVideoKeys(keyPrefix(), videoId);
    await storageService.putObject(keys.original, buffer, 'video/mp4');

    return videoRepository.save(
      videoRepository.create({
        id: videoId,
        channel_id: channel.id,
        slug: videoId.replace(/-/g, '').slice(0, 11),
        title: filename,
        original_filename: filename,
        content_type: 'video/mp4',
        declared_size_bytes: buffer.length,
        part_count: 1,
        status,
        original_key: keys.original,
        size_bytes: buffer.length,
      }),
    );
  }

  async function enqueueAndWait(videoId: string, jobId: string): Promise<void> {
    const job = await queue.add(
      'process-video',
      { videoId },
      { jobId, attempts: 3 },
    );
    try {
      await job.waitUntilFinished(queueEvents, 30000);
    } catch {
      // The job itself may fail (not-a-video case); the DB assertions below
      // are what the test actually cares about. The onFailed handler runs as
      // a separate listener and may still be settling, so poll for it.
    }
  }

  async function waitForVideoStatus(
    videoId: string,
    status: (typeof VIDEO_STATUS)[keyof typeof VIDEO_STATUS],
    timeoutMs = 5000,
  ): Promise<Video> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = await videoRepository.findOneByOrFail({ id: videoId });
      if (found.status === status || Date.now() >= deadline) {
        return found;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  it('processes sample.mp4 and leaves the video ready with a thumbnail', async () => {
    const video = await createVideo('sample.mp4', VIDEO_STATUS.PROCESSING);

    await enqueueAndWait(video.id, randomUUID());
    const found = await waitForVideoStatus(video.id, VIDEO_STATUS.READY);

    expect(found.status).toBe(VIDEO_STATUS.READY);
    expect(found.duration_seconds).toBeCloseTo(2, 1);
    expect(found.width).toBe(320);
    expect(found.height).toBe(240);
    expect(found.metadata?.video_codec).toBe('h264');
    expect(found.thumbnail_key).toBe(
      buildVideoKeys(keyPrefix(), video.id).thumbnail,
    );

    const { contentLength } = await storageService.headObject(
      found.thumbnail_key!,
    );
    expect(contentLength).toBeGreaterThan(0);
  }, 45000);

  it('fails a non-video file in a single attempt, with a failure reason', async () => {
    const video = await createVideo('not-a-video.mp4', VIDEO_STATUS.PROCESSING);

    await enqueueAndWait(video.id, randomUUID());
    const found = await waitForVideoStatus(video.id, VIDEO_STATUS.FAILED);

    expect(found.status).toBe(VIDEO_STATUS.FAILED);
    expect(found.failure_reason).toBeTruthy();
  }, 45000);

  it('does nothing for a job targeting a video that is already ready', async () => {
    const video = await createVideo('sample.mp4', VIDEO_STATUS.READY);

    await enqueueAndWait(video.id, randomUUID());

    const found = await videoRepository.findOneBy({ id: video.id });
    expect(found?.status).toBe(VIDEO_STATUS.READY);
    expect(found?.thumbnail_key).toBeNull();
  }, 45000);
});
