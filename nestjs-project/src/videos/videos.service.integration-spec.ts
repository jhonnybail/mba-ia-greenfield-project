import { DataSource, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video } from './entities/video.entity';
import { VIDEO_STATUS } from './videos.constants';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideosService (integration)', () => {
  let dataSource: DataSource;
  let videosService: VideosService;
  let videoRepository: Repository<Video>;
  let userRepository: Repository<User>;
  let channelRepository: Repository<Channel>;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
    userRepository = dataSource.getRepository(User);
    channelRepository = dataSource.getRepository(Channel);
    videosService = new VideosService(videoRepository);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  let userCounter = 0;
  async function createChannel(): Promise<Channel> {
    const suffix = ++userCounter;
    const user = await userRepository.save(
      userRepository.create({
        email: `videos_service_${suffix}@example.com`,
        password: 'hashed',
      }),
    );
    return channelRepository.save(
      channelRepository.create({
        name: `Channel ${suffix}`,
        nickname: `vs_chan_${suffix}`,
        user_id: user.id,
      }),
    );
  }

  const baseDraftInput = {
    filename: 'my-clip.mp4',
    contentType: 'video/mp4',
    declaredSizeBytes: 2048,
    partCount: 1,
    keyFor: (videoId: string) => `videos/${videoId}/original`,
  };

  describe('createDraft', () => {
    it('should persist a draft video with a unique 11-character slug', async () => {
      const channel = await createChannel();

      const video = await videosService.createDraft({
        ...baseDraftInput,
        channelId: channel.id,
      });

      expect(video.slug).toHaveLength(11);
      expect(video.status).toBe(VIDEO_STATUS.DRAFT);
      expect(video.title).toBe('my-clip');

      const found = await videoRepository.findOneBy({ id: video.id });
      expect(found?.slug).toBe(video.slug);
    });
  });

  describe('findOwnedBySlug', () => {
    it('should return the video for its owner', async () => {
      const channel = await createChannel();
      const video = await videosService.createDraft({
        ...baseDraftInput,
        channelId: channel.id,
      });

      const found = await videosService.findOwnedBySlug(
        video.slug,
        channel.user_id,
      );

      expect(found.id).toBe(video.id);
    });

    it('should throw VIDEO_NOT_FOUND for a different owner', async () => {
      const channel = await createChannel();
      const otherChannel = await createChannel();
      const video = await videosService.createDraft({
        ...baseDraftInput,
        channelId: channel.id,
      });

      await expect(
        videosService.findOwnedBySlug(video.slug, otherChannel.user_id),
      ).rejects.toThrow('Video not found');
    });
  });

  describe('markProcessing', () => {
    it('should only affect a video in draft status', async () => {
      const channel = await createChannel();
      const video = await videosService.createDraft({
        ...baseDraftInput,
        channelId: channel.id,
      });

      await videosService.markProcessing(video.id, 2048);
      let found = await videoRepository.findOneBy({ id: video.id });
      expect(found?.status).toBe(VIDEO_STATUS.PROCESSING);
      expect(found?.size_bytes).toBe(2048);
      expect(found?.upload_id).toBeNull();

      await videosService.markProcessing(video.id, 9999);
      found = await videoRepository.findOneBy({ id: video.id });
      expect(found?.size_bytes).toBe(2048);
    });
  });

  describe('markReady', () => {
    it('should only affect a video in processing status', async () => {
      const channel = await createChannel();
      const video = await videosService.createDraft({
        ...baseDraftInput,
        channelId: channel.id,
      });
      const outputs = {
        durationSeconds: 12.345,
        width: 1280,
        height: 720,
        metadata: {
          container: 'mov,mp4,m4a',
          bit_rate: 123456,
          video_codec: 'h264',
          frame_rate: 30,
          audio_codec: 'aac',
        },
        thumbnailKey: `videos/${video.id}/thumbnail.jpg`,
      };

      await videosService.markReady(video.id, outputs);
      let found = await videoRepository.findOneBy({ id: video.id });
      expect(found?.status).toBe(VIDEO_STATUS.DRAFT);

      await videosService.markProcessing(video.id, 2048);
      await videosService.markReady(video.id, outputs);
      found = await videoRepository.findOneBy({ id: video.id });
      expect(found?.status).toBe(VIDEO_STATUS.READY);
      expect(found?.duration_seconds).toBe(12.345);
      expect(found?.width).toBe(1280);
      expect(found?.height).toBe(720);
      expect(found?.thumbnail_key).toBe(outputs.thumbnailKey);
      expect(found?.metadata).toEqual(outputs.metadata);
    });
  });

  describe('markFailed', () => {
    it('should set the video to failed with the given reason', async () => {
      const channel = await createChannel();
      const video = await videosService.createDraft({
        ...baseDraftInput,
        channelId: channel.id,
      });

      await videosService.markFailed(
        video.id,
        'The uploaded file is not a valid video',
      );

      const found = await videoRepository.findOneBy({ id: video.id });
      expect(found?.status).toBe(VIDEO_STATUS.FAILED);
      expect(found?.failure_reason).toBe(
        'The uploaded file is not a valid video',
      );
    });
  });
});
