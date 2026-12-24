import { QueryFailedError, Repository } from 'typeorm';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { Channel } from '../channels/entities/channel.entity';
import { Video } from './entities/video.entity';
import { VideosService } from './videos.service';

interface MockRepository {
  create: jest.Mock;
  save: jest.Mock;
  update: jest.Mock;
  findOne: jest.Mock;
  findOneBy: jest.Mock;
}

function makeRepository(
  overrides: Partial<MockRepository> = {},
): Repository<Video> {
  return {
    create: jest.fn((input: Partial<Video>) => input as Video),
    save: jest.fn(),
    update: jest.fn(),
    findOne: jest.fn(),
    findOneBy: jest.fn(),
    ...overrides,
  } as unknown as Repository<Video>;
}

function makeUniqueSlugError(): QueryFailedError {
  const err = new QueryFailedError(
    'INSERT',
    [],
    new Error(),
  ) as QueryFailedError & {
    code?: string;
    detail?: string;
  };
  err.code = '23505';
  err.detail = 'Key (slug)=(abc12345678) already exists.';
  return err;
}

describe('VideosService', () => {
  const baseInput = {
    channelId: 'channel-1',
    filename: 'my-clip.mp4',
    contentType: 'video/mp4',
    declaredSizeBytes: 1024,
    partCount: 1,
    keyFor: (videoId: string) => `videos/${videoId}/original`,
  };

  describe('createDraft', () => {
    it('should derive the title from the filename without its extension', async () => {
      const repository = makeRepository({
        save: jest.fn((entity: Partial<Video>) => Promise.resolve(entity)),
      });
      const service = new VideosService(repository);

      const video = await service.createDraft(baseInput);

      expect(video.title).toBe('my-clip');
    });

    it('should retry with a new slug after a unique violation on slug', async () => {
      const saved = { id: 'video-1', slug: 'xyz98765432' } as Video;
      const repository = makeRepository({
        save: jest
          .fn()
          .mockRejectedValueOnce(makeUniqueSlugError())
          .mockResolvedValueOnce(saved),
      });
      const service = new VideosService(repository);

      const video = await service.createDraft(baseInput);

      expect(video).toBe(saved);
      expect(repository.save).toHaveBeenCalledTimes(2);
    });

    it('should rethrow after exhausting the retry budget on repeated slug collisions', async () => {
      const repository = makeRepository({
        save: jest.fn().mockRejectedValue(makeUniqueSlugError()),
      });
      const service = new VideosService(repository);

      await expect(service.createDraft(baseInput)).rejects.toThrow();
      expect(repository.save).toHaveBeenCalledTimes(6);
    });

    it('should rethrow an error that is not a slug unique violation without retrying', async () => {
      const otherError = new Error('connection refused');
      const repository = makeRepository({
        save: jest.fn().mockRejectedValue(otherError),
      });
      const service = new VideosService(repository);

      await expect(service.createDraft(baseInput)).rejects.toBe(otherError);
      expect(repository.save).toHaveBeenCalledTimes(1);
    });
  });

  describe('findOwnedBySlug', () => {
    it('should return the video when the requesting user owns the channel', async () => {
      const video = {
        id: 'video-1',
        slug: 'abc12345678',
        channel: { user_id: 'user-1' } as Channel,
      } as Video;
      const repository = makeRepository({
        findOne: jest.fn().mockResolvedValue(video),
      });
      const service = new VideosService(repository);

      const found = await service.findOwnedBySlug('abc12345678', 'user-1');

      expect(found).toBe(video);
    });

    it('should throw VIDEO_NOT_FOUND when the slug does not exist', async () => {
      const repository = makeRepository({
        findOne: jest.fn().mockResolvedValue(null),
      });
      const service = new VideosService(repository);

      await expect(
        service.findOwnedBySlug('missing', 'user-1'),
      ).rejects.toThrow(VideoNotFoundException);
    });

    it('should throw VIDEO_NOT_FOUND when the video belongs to another user', async () => {
      const video = {
        id: 'video-1',
        slug: 'abc12345678',
        channel: { user_id: 'someone-else' } as Channel,
      } as Video;
      const repository = makeRepository({
        findOne: jest.fn().mockResolvedValue(video),
      });
      const service = new VideosService(repository);

      await expect(
        service.findOwnedBySlug('abc12345678', 'user-1'),
      ).rejects.toThrow(VideoNotFoundException);
    });
  });
});
