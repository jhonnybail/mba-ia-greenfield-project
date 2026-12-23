import { Injectable } from '@nestjs/common';
import { VideoNotReadyException } from '../common/exceptions/domain.exception';
import { StorageService } from '../storage/storage.service';
import type { VideoViewDto } from './dto/video-view.dto';
import type { Video } from './entities/video.entity';
import { VIDEO_STATUS } from './videos.constants';
import { VideosService } from './videos.service';

// eslint-disable-next-line no-control-regex -- intentionally strips quotes and control characters from a Content-Disposition filename
const FILENAME_UNSAFE_CHARS = /["\x00-\x1f\x7f]/g;

function sanitizeFilename(filename: string): string {
  return filename.replace(FILENAME_UNSAFE_CHARS, '');
}

@Injectable()
export class VideoDeliveryService {
  constructor(
    private readonly videosService: VideosService,
    private readonly storageService: StorageService,
  ) {}

  async getOwnerView(userId: string, slug: string): Promise<VideoViewDto> {
    const video = await this.videosService.findOwnedBySlug(slug, userId);

    const thumbnailUrl =
      video.status === VIDEO_STATUS.READY && video.thumbnail_key
        ? await this.storageService.signGetUrl(video.thumbnail_key, {
            client: 'public',
          })
        : null;

    return {
      slug: video.slug,
      title: video.title,
      status: video.status,
      failure_reason:
        video.status === VIDEO_STATUS.FAILED ? video.failure_reason : null,
      duration_seconds: video.duration_seconds,
      width: video.width,
      height: video.height,
      size_bytes: video.size_bytes,
      metadata: video.metadata,
      created_at: video.created_at,
      thumbnail_url: thumbnailUrl,
    };
  }

  async getStreamUrl(userId: string, slug: string): Promise<string> {
    const video = await this.videosService.findOwnedBySlug(slug, userId);
    this.assertReady(video);

    return this.storageService.signGetUrl(video.original_key, {
      client: 'public',
      responseContentType: video.content_type,
    });
  }

  async getDownloadUrl(userId: string, slug: string): Promise<string> {
    const video = await this.videosService.findOwnedBySlug(slug, userId);
    this.assertReady(video);

    const filename = sanitizeFilename(video.original_filename);
    return this.storageService.signGetUrl(video.original_key, {
      client: 'public',
      responseContentDisposition: `attachment; filename="${filename}"`,
    });
  }

  private assertReady(video: Video): void {
    if (video.status !== VIDEO_STATUS.READY) {
      throw new VideoNotReadyException();
    }
  }
}
