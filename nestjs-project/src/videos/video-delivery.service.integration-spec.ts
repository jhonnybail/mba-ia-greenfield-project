import { deleteTestPrefix, ensureTestBucket } from '../test/minio';
import { ConfigModule } from '@nestjs/config';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import storageConfig from '../config/storage.config';
import { buildVideoKeys } from '../storage/storage-keys';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { VideoDeliveryService } from './video-delivery.service';
import { Video } from './entities/video.entity';
import { VIDEO_STATUS } from './videos.constants';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, Video];

describe('VideoDeliveryService (integration)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let userRepository: Repository<User>;
  let channelRepository: Repository<Channel>;
  let videoRepository: Repository<Video>;
  let storageService: StorageService;
  let videoDeliveryService: VideoDeliveryService;

  beforeAll(async () => {
    await ensureTestBucket();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        TypeOrmModule.forFeature([Video]),
        StorageModule,
      ],
      providers: [VideosService, VideoDeliveryService],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();

    dataSource = moduleRef.get(DataSource);
    userRepository = dataSource.getRepository(User);
    channelRepository = dataSource.getRepository(Channel);
    videoRepository = dataSource.getRepository(Video);
    storageService = moduleRef.get(StorageService);
    videoDeliveryService = moduleRef.get(VideoDeliveryService);
  });

  afterAll(async () => {
    await deleteTestPrefix();
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  let userCounter = 0;
  async function createReadyVideo(): Promise<{ video: Video; userId: string }> {
    const suffix = ++userCounter;
    const user = await userRepository.save(
      userRepository.create({
        email: `video_delivery_${suffix}@example.com`,
        password: 'hashed',
      }),
    );
    const channel = await channelRepository.save(
      channelRepository.create({
        name: `Channel ${suffix}`,
        nickname: `vd_chan_${suffix}`,
        user_id: user.id,
      }),
    );

    const videoId = randomUUID();
    const keys = buildVideoKeys('', videoId);
    const videoBuffer = Buffer.alloc(1000, 'v');
    await storageService.putObject(keys.original, videoBuffer, 'video/mp4');
    await storageService.putObject(
      keys.thumbnail,
      Buffer.from('jpeg'),
      'image/jpeg',
    );

    const video = await videoRepository.save(
      videoRepository.create({
        id: videoId,
        channel_id: channel.id,
        slug: videoId.replace(/-/g, '').slice(0, 11),
        title: 'clip',
        original_filename: 'clip.mp4',
        content_type: 'video/mp4',
        declared_size_bytes: videoBuffer.length,
        part_count: 1,
        status: VIDEO_STATUS.READY,
        original_key: keys.original,
        thumbnail_key: keys.thumbnail,
        size_bytes: videoBuffer.length,
      }),
    );

    return { video, userId: user.id };
  }

  it('signs a stream URL that answers a Range GET with 206 and the video content type', async () => {
    const { video, userId } = await createReadyVideo();

    const url = await videoDeliveryService.getStreamUrl(userId, video.slug);
    const response = await fetch(url, { headers: { Range: 'bytes=0-99' } });

    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe('video/mp4');
  });

  it('signs a download URL with Content-Disposition: attachment', async () => {
    const { video, userId } = await createReadyVideo();

    const url = await videoDeliveryService.getDownloadUrl(userId, video.slug);
    const response = await fetch(url);

    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="clip.mp4"',
    );
  });

  it('returns a thumbnail_url that downloads the JPEG', async () => {
    const { video, userId } = await createReadyVideo();

    const view = await videoDeliveryService.getOwnerView(userId, video.slug);
    const response = await fetch(view.thumbnail_url!);

    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(
      Buffer.from('jpeg'),
    );
  });
});
