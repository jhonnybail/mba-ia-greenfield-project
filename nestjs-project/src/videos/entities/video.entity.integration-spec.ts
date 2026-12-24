import { DataSource, Repository } from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { VIDEO_STATUS } from '../videos.constants';
import { Video } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let userRepository: Repository<User>;
  let channelRepository: Repository<Channel>;
  let videoRepository: Repository<Video>;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    userRepository = dataSource.getRepository(User);
    channelRepository = dataSource.getRepository(Channel);
    videoRepository = dataSource.getRepository(Video);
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
        email: `video_user_${suffix}@example.com`,
        password: 'hashed',
      }),
    );
    return channelRepository.save(
      channelRepository.create({
        name: `Channel ${suffix}`,
        nickname: `video_chan_${suffix}`,
        user_id: user.id,
      }),
    );
  }

  let slugCounter = 0;
  function buildVideo(
    channelId: string,
    overrides: Partial<Video> = {},
  ): Partial<Video> {
    return {
      channel_id: channelId,
      slug: `vslug${(++slugCounter).toString().padStart(5, '0')}`.slice(0, 11),
      title: 'clip',
      original_filename: 'clip.mp4',
      content_type: 'video/mp4',
      declared_size_bytes: 1024,
      part_count: 1,
      original_key: `videos/${channelId}/original`,
      ...overrides,
    };
  }

  it('should persist a draft video with default status and nullable processing columns', async () => {
    const channel = await createChannel();
    const video = await videoRepository.save(
      videoRepository.create(buildVideo(channel.id)),
    );

    expect(video.id).toBeDefined();
    expect(video.status).toBe(VIDEO_STATUS.DRAFT);
    expect(video.upload_id).toBeNull();
    expect(video.thumbnail_key).toBeNull();
    expect(video.size_bytes).toBeNull();
    expect(video.duration_seconds).toBeNull();
    expect(video.width).toBeNull();
    expect(video.height).toBeNull();
    expect(video.metadata).toBeNull();
    expect(video.failure_reason).toBeNull();
    expect(video.created_at).toBeInstanceOf(Date);
    expect(video.updated_at).toBeInstanceOf(Date);
  });

  it('should enforce unique slug constraint', async () => {
    const channel = await createChannel();
    await videoRepository.save(
      videoRepository.create(buildVideo(channel.id, { slug: 'duplicate01' })),
    );

    await expect(
      videoRepository.save(
        videoRepository.create(buildVideo(channel.id, { slug: 'duplicate01' })),
      ),
    ).rejects.toThrow();
  });

  it('should reject an invalid status enum value', async () => {
    const channel = await createChannel();
    const video = videoRepository.create(
      buildVideo(channel.id, {
        status: 'archived',
      } as unknown as Partial<Video>),
    );

    await expect(videoRepository.save(video)).rejects.toThrow();
  });

  it('should reject a video without an existing channel (FK violation)', async () => {
    const video = videoRepository.create(
      buildVideo('00000000-0000-0000-0000-000000000000'),
    );

    await expect(videoRepository.save(video)).rejects.toThrow();
  });

  it('should persist and read back a jsonb metadata object', async () => {
    const channel = await createChannel();
    const metadata = {
      container: 'mov,mp4,m4a,3gp,3g2,mj2',
      bit_rate: 123456,
      video_codec: 'h264',
      frame_rate: 30,
      audio_codec: 'aac',
    };
    const video = await videoRepository.save(
      videoRepository.create(
        buildVideo(channel.id, {
          status: VIDEO_STATUS.READY,
          metadata,
        }),
      ),
    );

    const found = await videoRepository.findOneByOrFail({ id: video.id });
    expect(found.metadata).toEqual(metadata);
  });

  it('should read bigint and numeric columns as numbers', async () => {
    const channel = await createChannel();
    const video = await videoRepository.save(
      videoRepository.create(
        buildVideo(channel.id, {
          declared_size_bytes: 10737418240,
          size_bytes: 10737418240,
          duration_seconds: 12.345,
        }),
      ),
    );

    const found = await videoRepository.findOneByOrFail({ id: video.id });
    expect(found.declared_size_bytes).toBe(10737418240);
    expect(typeof found.declared_size_bytes).toBe('number');
    expect(found.size_bytes).toBe(10737418240);
    expect(typeof found.size_bytes).toBe('number');
    expect(found.duration_seconds).toBe(12.345);
    expect(typeof found.duration_seconds).toBe('number');
  });

  it('should load the related channel via the ManyToOne relation', async () => {
    const channel = await createChannel();
    const video = await videoRepository.save(
      videoRepository.create(buildVideo(channel.id)),
    );

    const found = await videoRepository.findOne({
      where: { id: video.id },
      relations: ['channel'],
    });

    expect(found?.channel.id).toBe(channel.id);
  });
});
