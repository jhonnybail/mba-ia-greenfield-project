import { StorageService } from '../storage/storage.service';
import { VideoDeliveryService } from './video-delivery.service';
import type { Video } from './entities/video.entity';
import { VIDEO_STATUS } from './videos.constants';
import { VideosService } from './videos.service';

function makeDeps() {
  const videosService = {
    findOwnedBySlug: jest.fn(),
  } as unknown as jest.Mocked<VideosService>;

  const storageService = {
    signGetUrl: jest.fn(),
  } as unknown as jest.Mocked<StorageService>;

  const service = new VideoDeliveryService(videosService, storageService);

  return { service, videosService, storageService };
}

function makeVideo(overrides: Partial<Video> = {}): Video {
  return {
    id: 'v1',
    slug: 'abcdefghijk',
    title: 'My clip',
    status: VIDEO_STATUS.READY,
    failure_reason: null,
    duration_seconds: 12.3,
    width: 1280,
    height: 720,
    size_bytes: 2048,
    metadata: null,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    thumbnail_key: 'videos/v1/thumbnail.jpg',
    original_key: 'videos/v1/original',
    content_type: 'video/mp4',
    original_filename: 'my-clip.mp4',
    ...overrides,
  } as Video;
}

describe('VideoDeliveryService', () => {
  describe('getOwnerView', () => {
    it('includes thumbnail_url only when the video is ready', async () => {
      const { service, videosService, storageService } = makeDeps();
      videosService.findOwnedBySlug.mockResolvedValue(
        makeVideo({ status: VIDEO_STATUS.READY }),
      );
      storageService.signGetUrl.mockResolvedValue('https://public/thumb.jpg');

      const view = await service.getOwnerView('u1', 'abcdefghijk');

      expect(view.thumbnail_url).toBe('https://public/thumb.jpg');
    });

    it.each([VIDEO_STATUS.DRAFT, VIDEO_STATUS.PROCESSING, VIDEO_STATUS.FAILED])(
      'returns a null thumbnail_url when the video is %s',
      async (status) => {
        const { service, videosService, storageService } = makeDeps();
        videosService.findOwnedBySlug.mockResolvedValue(makeVideo({ status }));

        const view = await service.getOwnerView('u1', 'abcdefghijk');

        expect(view.thumbnail_url).toBeNull();
        expect(storageService.signGetUrl).not.toHaveBeenCalled();
      },
    );

    it('includes failure_reason only when the video has failed', async () => {
      const { service, videosService } = makeDeps();
      videosService.findOwnedBySlug.mockResolvedValue(
        makeVideo({
          status: VIDEO_STATUS.FAILED,
          failure_reason: 'The uploaded file is not a valid video',
        }),
      );

      const view = await service.getOwnerView('u1', 'abcdefghijk');

      expect(view.failure_reason).toBe(
        'The uploaded file is not a valid video',
      );
    });

    it('returns a view with no id field', async () => {
      const { service, videosService } = makeDeps();
      videosService.findOwnedBySlug.mockResolvedValue(makeVideo());

      const view = await service.getOwnerView('u1', 'abcdefghijk');

      expect(view).not.toHaveProperty('id');
    });
  });

  describe('getStreamUrl / getDownloadUrl', () => {
    it.each([VIDEO_STATUS.DRAFT, VIDEO_STATUS.PROCESSING, VIDEO_STATUS.FAILED])(
      'throws VIDEO_NOT_READY for getStreamUrl when the video is %s',
      async (status) => {
        const { service, videosService } = makeDeps();
        videosService.findOwnedBySlug.mockResolvedValue(makeVideo({ status }));

        await expect(service.getStreamUrl('u1', 'abcdefghijk')).rejects.toThrow(
          'Video is not ready',
        );
      },
    );

    it.each([VIDEO_STATUS.DRAFT, VIDEO_STATUS.PROCESSING, VIDEO_STATUS.FAILED])(
      'throws VIDEO_NOT_READY for getDownloadUrl when the video is %s',
      async (status) => {
        const { service, videosService } = makeDeps();
        videosService.findOwnedBySlug.mockResolvedValue(makeVideo({ status }));

        await expect(
          service.getDownloadUrl('u1', 'abcdefghijk'),
        ).rejects.toThrow('Video is not ready');
      },
    );

    it('sanitizes quotes and control characters from the filename in Content-Disposition', async () => {
      const { service, videosService, storageService } = makeDeps();
      videosService.findOwnedBySlug.mockResolvedValue(
        makeVideo({
          status: VIDEO_STATUS.READY,
          original_filename: 'my "clip"\n.mp4',
        }),
      );
      storageService.signGetUrl.mockResolvedValue('https://public/video.mp4');

      await service.getDownloadUrl('u1', 'abcdefghijk');

      expect(storageService.signGetUrl).toHaveBeenCalledWith(
        'videos/v1/original',
        {
          client: 'public',
          responseContentDisposition: 'attachment; filename="my clip.mp4"',
        },
      );
    });
  });
});
