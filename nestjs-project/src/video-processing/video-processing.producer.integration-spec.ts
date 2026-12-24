import { obliterateTestQueue } from '../test/queue';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_JOB_OPTIONS,
  VIDEO_PROCESSING_QUEUE,
} from './video-processing.constants';
import { VideoProcessingQueueModule } from './video-processing-queue.module';
import { VideoProcessingProducer } from './video-processing.producer';

describe('VideoProcessingProducer (integration)', () => {
  let moduleRef: TestingModule;
  let producer: VideoProcessingProducer;
  let queue: Queue;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        VideoProcessingQueueModule,
      ],
    }).compile();

    producer = moduleRef.get(VideoProcessingProducer);
    queue = moduleRef.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await obliterateTestQueue(queue);
    await moduleRef.close();
  });

  it('should enqueue a process-video job with jobId = videoId and the configured options', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);

    const job = await queue.getJob(videoId);
    expect(job).not.toBeNull();
    expect(job?.id).toBe(videoId);
    expect(job?.name).toBe(PROCESS_VIDEO_JOB);
    expect(job?.data).toEqual({ videoId });
    expect(job?.opts.attempts).toBe(VIDEO_PROCESSING_JOB_OPTIONS.attempts);
    expect(job?.opts.backoff).toEqual(VIDEO_PROCESSING_JOB_OPTIONS.backoff);
  });

  it('should not create a second job when enqueue is called twice for the same videoId', async () => {
    const videoId = randomUUID();
    const countBefore = await queue.count();

    await producer.enqueue(videoId);
    await producer.enqueue(videoId);

    const job = await queue.getJob(videoId);
    const countAfter = await queue.count();
    expect(job).not.toBeNull();
    expect(countAfter - countBefore).toBe(1);
  });

  it('should use the overridden test queue name, not the default video-processing queue', () => {
    expect(queue.name).not.toBe('video-processing');
    expect(queue.name).toBe(VIDEO_PROCESSING_QUEUE);
  });
});
