import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Job, UnrecoverableError } from 'bullmq';
import storageConfig from '../config/storage.config';
import { buildVideoKeys } from '../storage/storage-keys';
import { StorageService } from '../storage/storage.service';
import { VIDEO_FAILURE_REASON, VIDEO_STATUS } from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';
import { FfmpegService } from './ffmpeg.service';
import {
  NotAVideoError,
  thumbnailTimestamp,
  type ParsedVideoInfo,
} from './ffprobe-metadata.parser';
import { VIDEO_PROCESSING_QUEUE } from './video-processing.constants';
import type { VideoProcessingJobData } from './video-processing.types';

@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessingProcessor.name);

  constructor(
    private readonly videosService: VideosService,
    private readonly storageService: StorageService,
    private readonly ffmpegService: FfmpegService,
    @Inject(storageConfig.KEY)
    private readonly storage: ConfigType<typeof storageConfig>,
  ) {
    super();
  }

  async process(job: Job<VideoProcessingJobData>): Promise<void> {
    const { videoId } = job.data;
    const video = await this.videosService.findById(videoId);

    if (!video || video.status !== VIDEO_STATUS.PROCESSING) {
      return;
    }

    const sourceUrl = await this.storageService.signGetUrl(video.original_key, {
      client: 'internal',
    });

    let info: ParsedVideoInfo;
    try {
      info = await this.ffmpegService.probe(sourceUrl);
    } catch (error) {
      if (error instanceof NotAVideoError) {
        throw new UnrecoverableError(error.message);
      }
      throw error;
    }

    const atSeconds = thumbnailTimestamp(info.duration_seconds);
    const thumbnailBuffer = await this.ffmpegService.extractThumbnail(
      sourceUrl,
      atSeconds,
    );
    const thumbnailKey = buildVideoKeys(
      this.storage.keyPrefix,
      videoId,
    ).thumbnail;
    await this.storageService.putObject(
      thumbnailKey,
      thumbnailBuffer,
      'image/jpeg',
    );

    await this.videosService.markReady(videoId, {
      durationSeconds: info.duration_seconds,
      width: info.width,
      height: info.height,
      metadata: info.metadata,
      thumbnailKey,
    });
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<VideoProcessingJobData> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) {
      return;
    }

    const isTerminal =
      error instanceof UnrecoverableError ||
      job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!isTerminal) {
      return;
    }

    const reason =
      error instanceof UnrecoverableError
        ? VIDEO_FAILURE_REASON.NOT_A_VIDEO
        : VIDEO_FAILURE_REASON.PROCESSING_FAILED;

    try {
      await this.videosService.markFailed(job.data.videoId, reason);
    } catch (markError) {
      this.logger.error('Failed to mark video as failed', markError);
    }
  }
}
