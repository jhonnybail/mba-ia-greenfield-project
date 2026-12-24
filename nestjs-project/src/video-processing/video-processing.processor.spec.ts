import { Job, UnrecoverableError } from 'bullmq';
import { StorageService } from '../storage/storage.service';
import { VIDEO_FAILURE_REASON, VIDEO_STATUS } from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';
import { FfmpegService } from './ffmpeg.service';
import { NotAVideoError } from './ffprobe-metadata.parser';
import { VideoProcessingProcessor } from './video-processing.processor';
import type { VideoProcessingJobData } from './video-processing.types';

function makeDeps() {
  const videosService = {
    findById: jest.fn(),
    markReady: jest.fn(),
    markFailed: jest.fn(),
  } as unknown as jest.Mocked<VideosService>;

  const storageService = {
    signGetUrl: jest.fn(),
    putObject: jest.fn(),
  } as unknown as jest.Mocked<StorageService>;

  const ffmpegService = {
    probe: jest.fn(),
    extractThumbnail: jest.fn(),
  } as unknown as jest.Mocked<FfmpegService>;

  const storageConfig = { keyPrefix: '' } as never;

  const processor = new VideoProcessingProcessor(
    videosService,
    storageService,
    ffmpegService,
    storageConfig,
  );

  return { processor, videosService, storageService, ffmpegService };
}

function makeJob(
  data: VideoProcessingJobData,
  attemptsMade = 1,
  attempts = 3,
): Job<VideoProcessingJobData> {
  return {
    data,
    attemptsMade,
    opts: { attempts },
  } as unknown as Job<VideoProcessingJobData>;
}

describe('VideoProcessingProcessor', () => {
  describe('process', () => {
    it('ignores a video that is already ready, without touching storage or ffmpeg', async () => {
      const { processor, videosService, storageService, ffmpegService } =
        makeDeps();
      videosService.findById.mockResolvedValue({
        status: VIDEO_STATUS.READY,
      } as never);

      await processor.process(makeJob({ videoId: 'v1' }));

      expect(storageService.signGetUrl).not.toHaveBeenCalled();
      expect(ffmpegService.probe).not.toHaveBeenCalled();
    });

    it('ignores a video that no longer exists', async () => {
      const { processor, videosService, storageService } = makeDeps();
      videosService.findById.mockResolvedValue(null);

      await processor.process(makeJob({ videoId: 'v1' }));

      expect(storageService.signGetUrl).not.toHaveBeenCalled();
    });

    it('turns a NotAVideoError from probe into an UnrecoverableError', async () => {
      const { processor, videosService, storageService, ffmpegService } =
        makeDeps();
      videosService.findById.mockResolvedValue({
        status: VIDEO_STATUS.PROCESSING,
        original_key: 'videos/v1/original',
      } as never);
      storageService.signGetUrl.mockResolvedValue('https://internal/url');
      ffmpegService.probe.mockRejectedValue(new NotAVideoError());

      await expect(
        processor.process(makeJob({ videoId: 'v1' })),
      ).rejects.toThrow(UnrecoverableError);
    });

    it('processes a video in processing: probes, extracts a thumbnail and marks it ready', async () => {
      const { processor, videosService, storageService, ffmpegService } =
        makeDeps();
      videosService.findById.mockResolvedValue({
        status: VIDEO_STATUS.PROCESSING,
        original_key: 'videos/v1/original',
      } as never);
      storageService.signGetUrl.mockResolvedValue('https://internal/url');
      const metadata = {
        container: 'mov,mp4,m4a',
        bit_rate: 1000,
        video_codec: 'h264',
        frame_rate: 25,
        audio_codec: 'aac',
      };
      ffmpegService.probe.mockResolvedValue({
        duration_seconds: 2,
        width: 320,
        height: 240,
        metadata,
      });
      ffmpegService.extractThumbnail.mockResolvedValue(Buffer.from('jpeg'));

      await processor.process(makeJob({ videoId: 'v1' }));

      expect(ffmpegService.extractThumbnail).toHaveBeenCalledWith(
        'https://internal/url',
        1,
      );
      expect(storageService.putObject).toHaveBeenCalledWith(
        'videos/v1/thumbnail.jpg',
        Buffer.from('jpeg'),
        'image/jpeg',
      );
      expect(videosService.markReady).toHaveBeenCalledWith('v1', {
        durationSeconds: 2,
        width: 320,
        height: 240,
        metadata,
        thumbnailKey: 'videos/v1/thumbnail.jpg',
      });
    });
  });

  describe('onFailed', () => {
    it('marks the video as failed when the error is unrecoverable, even on the first attempt', async () => {
      const { processor, videosService } = makeDeps();
      const job = makeJob({ videoId: 'v1' }, 1, 3);

      await processor.onFailed(job, new UnrecoverableError('not a video'));

      expect(videosService.markFailed).toHaveBeenCalledWith(
        'v1',
        VIDEO_FAILURE_REASON.NOT_A_VIDEO,
      );
    });

    it('does not mark the video as failed on an intermediate retry', async () => {
      const { processor, videosService } = makeDeps();
      const job = makeJob({ videoId: 'v1' }, 1, 3);

      await processor.onFailed(job, new Error('transient'));

      expect(videosService.markFailed).not.toHaveBeenCalled();
    });

    it('marks the video as failed once attempts are exhausted', async () => {
      const { processor, videosService } = makeDeps();
      const job = makeJob({ videoId: 'v1' }, 3, 3);

      await processor.onFailed(job, new Error('transient'));

      expect(videosService.markFailed).toHaveBeenCalledWith(
        'v1',
        VIDEO_FAILURE_REASON.PROCESSING_FAILED,
      );
    });

    it('does nothing when there is no job', async () => {
      const { processor, videosService } = makeDeps();

      await processor.onFailed(undefined, new Error('transient'));

      expect(videosService.markFailed).not.toHaveBeenCalled();
    });
  });
});
